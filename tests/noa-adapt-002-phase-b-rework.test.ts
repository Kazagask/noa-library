import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { hashText } from '../packages/core/shared.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate, checkpointV3, commitEventV3 } from '../apps/sites/src/storage-v3.js';
import { AUTHORITY_MATRIX, ADMIN_API_MATRIX } from '../apps/sites/src/authority-matrix.js';
import worker from '../apps/sites/src/worker.js';

const SITES = join(process.cwd(), 'apps', 'sites');

const sortDeep = (value: any): any => Array.isArray(value) ? value.map(sortDeep)
  : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(k => [k, sortDeep(value[k])])) : value;
const fingerprint = (input: any) => { const request = { ...input }; delete request.actor; return hashText(JSON.stringify(sortDeep(request))); };

async function setup(frozen = false) {
  const dir = mkdtempSync(join(tmpdir(), 'noa-adapt-002-rework-'));
  const db = new D1Sqlite(join(dir, 'rework.sqlite'));
  applyMigrations(db, SITES);
  const owner = 'rework-owner';
  const doc = initialVault();
  await promoteVault(db, owner, { dryRun: false }, null, doc);
  await promoteV3AndActivate(db, owner, doc);
  await db.prepare('INSERT OR REPLACE INTO noa_v3_revision VALUES (?,?,?,?,?,?,?)').bind(owner, 'OTHER', 'wl-main', 0, 0, 0, 'x').run();
  if (frozen) await db.prepare('UPDATE noa_authority_pointer SET frozen=1 WHERE owner_id=?').bind(owner).run();
  const env = { DB: db, NOA_REPAIR_OWNER: owner, NOA_ALLOW_LEGACY_GOVERNANCE: '0' };
  let id = 0;
  const call = async (name: string, args: Record<string, any> = {}, as = owner) => {
    const req = new Request('https://sites.local/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': as },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })
    });
    const res = await worker.fetch(req, env, {});
    const json: any = await res.json();
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  const admin = async (input: Record<string, any>, as = owner) => {
    const req = new Request('https://sites.local/api/admin', {
      method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': as },
      body: JSON.stringify(input)
    });
    const res = await worker.fetch(req, env, {});
    return { status: res.status, body: await res.json() };
  };
  return { dir, db, owner, env, call, admin, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

function insertLegacy(s: Awaited<ReturnType<typeof setup>>, key: string, opts: {
  campaignId?: string; worldlineId?: string; fp?: string | null; id: string;
}) {
  const idem = key.split(':').pop()!;
  const receipt: any = { id: `legacy-${opts.id}`, op: 'memory_record', status: 'applied', idempotencyKey: idem };
  if (opts.campaignId) receipt.campaignId = opts.campaignId;
  if (opts.worldlineId) receipt.worldlineId = opts.worldlineId;
  const body: any = { receipt, result: { kind: 'entity', id: opts.id, deduplicated: false } };
  if (opts.fp !== null) body.fingerprint = opts.fp;
  s.db.prepare('INSERT OR REPLACE INTO noa_v3_tx VALUES (?,?,?,?,?,?,?,?)')
    .bind(s.owner, receipt.id, key, receipt.id, opts.worldlineId ?? 'wl-main', 0, opts.fp ?? '', JSON.stringify(body)).run();
}

test('P0-1: /api/admin is matrix-driven default-deny at the real Worker route', async () => {
  assert.ok(ADMIN_API_MATRIX['/api/admin'], 'admin route must be registered in ADMIN_API_MATRIX');
  const s = await setup();
  try {
    const v2Before = await s.db.prepare('SELECT version FROM noa_head WHERE owner_id=?').bind(s.owner).first();
    const v3Before = await s.db.prepare('SELECT version FROM noa_v3_head WHERE owner_id=?').bind(s.owner).first();
    for (const action of ['restore_backup', 'activate', 'fork', 'restore_checkpoint', 'import', 'persona', 'unknown_op']) {
      const result = await s.admin({ action, expectedVersion: v2Before?.version ?? 0 });
      assert.equal(result.status, 409, `${action}: ${JSON.stringify(result)}`);
      assert.equal(result.body.code, 'unsupported_operation', `${action}: ${JSON.stringify(result)}`);
    }
    const v2After = await s.db.prepare('SELECT version FROM noa_head WHERE owner_id=?').bind(s.owner).first();
    const v3After = await s.db.prepare('SELECT version FROM noa_v3_head WHERE owner_id=?').bind(s.owner).first();
    assert.equal(v2After?.version, v2Before?.version, 'V2 head must not move on denied admin writes');
    assert.equal(v3After?.version, v3Before?.version, 'V3 head must not move on denied admin writes');
    // The synthetic OTHER fixture is only a scope-collision revision, not a
    // complete worldline. V3 export must refuse an incomplete authority.
    const incomplete = await s.admin({ action: 'backup' });
    assert.equal(incomplete.status, 409);
    assert.equal(incomplete.body.code, 'archive_incomplete');
    await s.db.prepare('DELETE FROM noa_v3_revision WHERE owner_id=? AND campaign_id=?').bind(s.owner, 'OTHER').run();
    for (const action of ['overview', 'backup', 'export']) {
      const read = await s.admin({ action });
      assert.equal(read.status, 200, `${action}: ${JSON.stringify(read)}`);
      assert.notEqual(read.body.code, 'unsupported_operation', `${action}: ${JSON.stringify(read)}`);
      assert.ok(read.body.version !== undefined || read.body.backup !== undefined || read.body.manifest !== undefined, `${action}: ${JSON.stringify(read)}`);
    }
  } finally { s.close(); }

  const frozen = await setup(true);
  try {
    const denied = await frozen.admin({ action: 'activate', campaignId: 'demo', worldlineId: 'wl-main' });
    assert.equal(denied.status, 409);
    assert.equal(denied.body.code, 'authority_frozen', JSON.stringify(denied));
    const read = await frozen.admin({ action: 'overview' });
    assert.equal(read.status, 200);
    assert.notEqual(read.body.code, 'authority_frozen', JSON.stringify(read));
  } finally { frozen.close(); }
});

test('P0-2: legacy receipts replay only with provable scope and fingerprint; unverifiable scope fails closed', async () => {
  const s = await setup();
  try {
    const base = { campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity' };
    const assertNotWritten = async (id: string, key: string) => {
      const entity = await s.db.prepare('SELECT 1 AS ok FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot=?')
        .bind(s.owner, 'entity:demo:wl-main', id).first();
      const receipt = await s.db.prepare('SELECT 1 AS ok FROM noa_v3_tx WHERE owner_id=? AND idempotency_key=?')
        .bind(s.owner, `demo:wl-main:${key}`).first();
      assert.equal(entity?.ok ?? 0, 0, `${id} must not be written into the entity family`);
      assert.equal(receipt?.ok ?? 0, 0, `${key} must not produce a scoped receipt`);
    };
    const okRequest = { ...base, data: { id: 'legacy-ok', knownBy: ['*'] }, idempotencyKey: 'LEGACY-OK' };
    insertLegacy(s, 'wl-main:LEGACY-OK', { campaignId: 'demo', worldlineId: 'wl-main', fp: fingerprint({ ...okRequest, op: 'record' }), id: 'legacy-ok' });
    const replay = await s.call('memory_record', okRequest);
    assert.equal(replay.ok, true, JSON.stringify(replay));
    assert.equal(replay.data.duplicate, true, JSON.stringify(replay));
    assert.equal(replay.data.id, 'legacy-ok');

    const missingCampaign = { ...base, data: { id: 'new-no-campaign', knownBy: ['*'] }, idempotencyKey: 'LEGACY-NO-CAMPAIGN' };
    insertLegacy(s, 'wl-main:LEGACY-NO-CAMPAIGN', { worldlineId: 'wl-main', fp: fingerprint({ ...missingCampaign, op: 'record' }), id: 'stale-no-campaign' });
    const noCampaign = await s.call('memory_record', missingCampaign);
    assert.equal(noCampaign.ok, false, JSON.stringify(noCampaign));
    assert.equal(noCampaign.code, 'legacy_idempotency_unverifiable', JSON.stringify(noCampaign));
    await assertNotWritten('new-no-campaign', 'LEGACY-NO-CAMPAIGN');

    const missingWorldline = { ...base, data: { id: 'new-no-worldline', knownBy: ['*'] }, idempotencyKey: 'LEGACY-NO-WL' };
    insertLegacy(s, 'wl-main:LEGACY-NO-WL', { campaignId: 'demo', fp: fingerprint({ ...missingWorldline, op: 'record' }), id: 'stale-no-worldline' });
    const noWorldline = await s.call('memory_record', missingWorldline);
    assert.equal(noWorldline.ok, false, JSON.stringify(noWorldline));
    assert.equal(noWorldline.code, 'legacy_idempotency_unverifiable', JSON.stringify(noWorldline));
    await assertNotWritten('new-no-worldline', 'LEGACY-NO-WL');

    const wrongScope = { ...base, data: { id: 'new-wrong-scope', knownBy: ['*'] }, idempotencyKey: 'LEGACY-WRONG-SCOPE' };
    insertLegacy(s, 'wl-main:LEGACY-WRONG-SCOPE', { campaignId: 'OTHER', worldlineId: 'wl-main', fp: fingerprint({ ...wrongScope, op: 'record' }), id: 'stale-other' });
    const wrong = await s.call('memory_record', wrongScope);
    assert.equal(wrong.ok, true, JSON.stringify(wrong));
    assert.equal(wrong.data.id, 'new-wrong-scope');

    const missingFp = { ...base, data: { id: 'missing-fp', knownBy: ['*'] }, idempotencyKey: 'LEGACY-NO-FP' };
    insertLegacy(s, 'wl-main:LEGACY-NO-FP', { campaignId: 'demo', worldlineId: 'wl-main', fp: null, id: 'missing-fp' });
    const noFp = await s.call('memory_record', missingFp);
    assert.equal(noFp.ok, false);
    assert.equal(noFp.code, 'idempotency_conflict', JSON.stringify(noFp));

    const differentFp = { ...base, data: { id: 'different-fp', knownBy: ['*'] }, idempotencyKey: 'LEGACY-DIFF-FP' };
    insertLegacy(s, 'wl-main:LEGACY-DIFF-FP', { campaignId: 'demo', worldlineId: 'wl-main', fp: 'not-a-match', id: 'different-fp' });
    const diff = await s.call('memory_record', differentFp);
    assert.equal(diff.ok, false);
    assert.equal(diff.code, 'idempotency_conflict', JSON.stringify(diff));

    const shared = { ...base, idempotencyKey: 'CROSS-SCOPE' };
    const other = await s.call('memory_record', { ...shared, campaignId: 'OTHER', data: { id: 'cross-scope-other', knownBy: ['*'] } });
    const demo = await s.call('memory_record', { ...shared, data: { id: 'cross-scope-demo', knownBy: ['*'] } });
    assert.equal(other.ok, true, JSON.stringify(other));
    assert.equal(demo.ok, true, JSON.stringify(demo));
    assert.notEqual(other.data.id, demo.data.id);

    const noScope = await s.call('event_receipt', { lookup: 'CROSS-SCOPE' });
    assert.equal(noScope.ok, false);
    assert.equal(noScope.code, 'invalid_arguments', JSON.stringify(noScope));
    const wrongCampaign = await s.call('event_receipt', { campaignId: 'MISSING', worldlineId: 'wl-main', lookup: 'CROSS-SCOPE' });
    assert.equal(wrongCampaign.ok, false);
    assert.equal(wrongCampaign.code, 'receipt_not_found', JSON.stringify(wrongCampaign));
    const bound = await s.call('event_receipt', { campaignId: 'demo', worldlineId: 'wl-main', lookup: 'CROSS-SCOPE' });
    assert.equal(bound.ok, true, JSON.stringify(bound));
    assert.equal(bound.data.receipt.campaignId, 'demo');
  } finally { s.close(); }
});

test('P0-3: checkpoint CAS rejects interleaved writes and publishes atomically', async () => {
  const s = await setup();
  try {
    const revision = await s.db.prepare('SELECT revision FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?')
      .bind(s.owner, 'demo', 'wl-main').first();
    const originalBatch = s.db.batch.bind(s.db);
    let interleaved = false;
    (s.db as any).batch = async (statements: any[]) => {
      if (!interleaved && statements.some(st => /INSERT (?:OR REPLACE )?INTO noa_v3_checkpoint VALUES/.test(String(st.sql)))) {
        interleaved = true;
        const event = await commitEventV3(s.db, s.owner, {
          campaignId: 'demo', worldlineId: 'wl-main', eventId: 'INTERLEAVE-EVENT',
          expectedRevision: revision?.revision, idempotencyKey: 'INTERLEAVE-KEY',
          entities: [{ id: 'interleave-entity', type: 'person', name: '交错实体', worldlineId: 'wl-main', knownBy: ['*'], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }]
        });
        assert.equal(event.ok, true, JSON.stringify(event));
      }
      return originalBatch(statements);
    };
    try {
      const cp = await checkpointV3(s.db, s.owner, { campaignId: 'demo', worldlineId: 'wl-main', id: 'STALE-CP', label: 'stale' });
      assert.equal(cp.ok, false, JSON.stringify(cp));
      assert.equal(cp.code, 'concurrent_write', JSON.stringify(cp));
    } finally { (s.db as any).batch = originalBatch; }
    for (const [sql, params] of [
      ['SELECT count(*) n FROM noa_v3_checkpoint WHERE owner_id=? AND id=?', [s.owner, 'STALE-CP']],
      ['SELECT count(*) n FROM noa_v3_checkpoint_meta WHERE owner_id=? AND id=?', [s.owner, 'STALE-CP']],
      ['SELECT count(*) n FROM noa_v3_checkpoint_chunk WHERE owner_id=? AND checkpoint_id=?', [s.owner, 'STALE-CP']],
      ['SELECT count(*) n FROM noa_v3_tx WHERE owner_id=? AND idempotency_key=?', [s.owner, 'demo:wl-main:STALE-CP']]
    ]) {
      const row = await s.db.prepare(sql).bind(...params).first();
      assert.equal(row?.n, 0, `${sql} must have no partial publication`);
    }
  } finally { s.close(); }

  const parent = await setup();
  try {
    await parent.db.prepare('INSERT INTO noa_v3_checkpoint VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(parent.owner, 'NO-META-CP', null, 'x', 'y', 0, '{}', 'z', new Date().toISOString()).run();
    const cp = await checkpointV3(parent.db, parent.owner, { campaignId: 'demo', worldlineId: 'wl-main', id: 'CHILD-CP', parentId: 'NO-META-CP' });
    assert.equal(cp.ok, false);
    assert.equal(cp.code, 'scope_mismatch', JSON.stringify(cp));
  } finally { parent.close(); }

  const bounded = await setup();
  try {
    const working = await bounded.db.prepare('SELECT body FROM noa_v3_doc WHERE owner_id=? AND family=?').bind(bounded.owner, 'working:demo:wl-main').first();
    const parsed = JSON.parse(working.body);
    parsed.large = 'x'.repeat(3_100_000);
    const bodyText = JSON.stringify(parsed);
    await bounded.db.prepare('UPDATE noa_v3_doc SET body=?,digest=? WHERE owner_id=? AND family=?').bind(bodyText, hashText(bodyText), bounded.owner, 'working:demo:wl-main').run();
    const originalBatch = bounded.db.batch.bind(bounded.db);
    let batchCalls = 0;
    (bounded.db as any).batch = async (statements: any[]) => { batchCalls++; return originalBatch(statements); };
    try {
      const cp = await checkpointV3(bounded.db, bounded.owner, { campaignId: 'demo', worldlineId: 'wl-main', id: 'BOUNDED-CP', label: 'bounded' });
      assert.equal(cp.ok, true, JSON.stringify(cp));
    } finally { (bounded.db as any).batch = originalBatch; }
    assert.equal(batchCalls, 1, 'checkpoint publication must be a single atomic batch');
    const chunks = await bounded.db.prepare('SELECT ordinal,body FROM noa_v3_checkpoint_chunk WHERE owner_id=? AND checkpoint_id=? ORDER BY ordinal').bind(bounded.owner, 'BOUNDED-CP').all();
    assert.ok(chunks.results.length > 1);
    assert.ok(chunks.results.every((row: any) => row.body.length <= 64000), 'chunks must remain bounded');
  } finally { bounded.close(); }
});

test('P0-4: default viewer sees only player-known entities; gm-only links need explicit authorized GM', async () => {
  const s = await setup();
  try {
    const entities: Array<[string, string[]]> = [['public-a', ['*']], ['public-b', ['*']], ['hidden-c', ['person.other']]];
    for (const [id, knownBy] of entities) {
      const row = await s.call('memory_record', { campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity', data: { id, knownBy }, idempotencyKey: `ENT-${id}` });
      assert.equal(row.ok, true, JSON.stringify(row));
    }
    const links: Array<[string, string, string, string[]]> = [
      ['public-link', 'public-a', 'hidden-c', ['*']],
      ['gm-link', 'public-a', 'public-b', ['gm']]
    ];
    for (const [id, subject, object, knownBy] of links) {
      const row = await s.call('memory_record', { campaignId: 'demo', worldlineId: 'wl-main', kind: 'relation', data: { id, subject, object, predicate: 'knows', knownBy }, idempotencyKey: `REL-${id}` });
      assert.equal(row.ok, true, JSON.stringify(row));
    }
    for (const viewer of [undefined, 'person.player']) {
      const graph = await s.call('memory_traverse', { campaignId: 'demo', worldlineId: 'wl-main', start: 'public-a', hops: 2, ...(viewer ? { viewer } : {}) });
      assert.equal(graph.ok, true, JSON.stringify(graph));
      assert.equal(graph.data.nodes.some((n: any) => n.id === 'hidden-c'), false, 'public relation must not reveal a hidden entity');
      assert.equal(graph.data.edges.some((e: any) => e.relationId === 'public-link'), false);
      assert.equal(graph.data.edges.some((e: any) => e.relationId === 'gm-link'), false);
    }
    const hiddenStart = await s.call('memory_traverse', { campaignId: 'demo', worldlineId: 'wl-main', start: 'hidden-c', viewer: 'person.player' });
    assert.equal(hiddenStart.ok, true);
    assert.deepEqual(hiddenStart.data.nodes, []);
    const unauthorized = await s.call('memory_traverse', { campaignId: 'demo', worldlineId: 'wl-main', start: 'public-a', viewer: 'gm' }, 'other-user');
    assert.equal(unauthorized.ok, false);
    assert.ok(['permission_denied', 'gm_forbidden'].includes(unauthorized.code), JSON.stringify(unauthorized));
    const gm = await s.call('memory_traverse', { campaignId: 'demo', worldlineId: 'wl-main', start: 'public-a', viewer: 'gm', hops: 2 });
    assert.equal(gm.ok, true, JSON.stringify(gm));
    assert.equal(gm.data.edges.some((e: any) => e.relationId === 'gm-link'), true, JSON.stringify(gm));
    assert.equal(gm.data.nodes.some((n: any) => n.id === 'hidden-c'), true);
  } finally { s.close(); }
});

test('P1: registry/handler contracts require explicit scope, revision and expectedRevision', async () => {
  assert.equal(AUTHORITY_MATRIX['runtime_execute'].revision, 'expectedRevision');
  const s = await setup();
  try {
    const list = await s.call('tools/list', {});
    const tools = list.result?.tools ?? [];
    for (const tool of tools.filter((t: any) => AUTHORITY_MATRIX[t.name]?.access === 'write')) {
      const required = tool.inputSchema?.required ?? [];
      assert.ok(required.includes('campaignId') && required.includes('worldlineId'), `${tool.name} must require full scope`);
      if (tool.name === 'runtime_execute') assert.ok(required.includes('expectedRevision'));
      if (tool.name === 'memory_revise') assert.ok(required.includes('expectedRevision'));
    }
    const noScope = await s.call('memory_record', { kind: 'entity', data: { id: 'unscoped', knownBy: ['*'] }, idempotencyKey: 'UNSCOPED-KEY' });
    assert.equal(noScope.ok, false);
    assert.equal(noScope.code, 'invalid_arguments', JSON.stringify(noScope));
    const noRevision = await s.call('runtime_execute', { campaignId: 'demo', worldlineId: 'wl-main', skill: 1, difficulty: 1, idempotencyKey: 'NO-REV-KEY' });
    assert.equal(noRevision.ok, false);
    assert.equal(noRevision.code, 'invalid_arguments', JSON.stringify(noRevision));
    const stale = await s.call('runtime_execute', { campaignId: 'demo', worldlineId: 'wl-main', skill: 1, difficulty: 1, expectedRevision: 0, idempotencyKey: 'STALE-REV-KEY' });
    assert.equal(stale.ok, false);
    assert.equal(stale.code, 'revision_conflict', JSON.stringify(stale));
  } finally { s.close(); }
});
