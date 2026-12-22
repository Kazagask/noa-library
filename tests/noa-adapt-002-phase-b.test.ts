import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate, archiveImportV3 } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';

const SITES = join(process.cwd(), 'apps', 'sites');

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'noa-adapt-002-b-'));
  const db = new D1Sqlite(join(dir, 'phase-b.sqlite'));
  applyMigrations(db, SITES);
  const owner = 'adapt-owner';
  const doc = initialVault();
  await promoteVault(db, owner, { dryRun: false }, null, doc);
  await promoteV3AndActivate(db, owner, doc);
  // Independent campaign sharing the same worldline id — the exact scope
  // collision the audit requires us to fail closed on.
  await db.prepare('INSERT OR REPLACE INTO noa_v3_revision VALUES (?,?,?,?,?,?,?)').bind(owner, 'OTHER', 'wl-main', 0, 0, 0, 'x').run();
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
  const admin = async (input: Record<string, any>) => {
    const req = new Request('https://sites.local/api/admin', {
      method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': owner },
      body: JSON.stringify(input)
    });
    const res = await worker.fetch(req, env, {});
    return { status: res.status, body: await res.json() };
  };
  return { dir, db, owner, env, call, admin, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('ADAPT-B1/B2: idempotency and receipts are isolated by full campaign scope', async () => {
  const s = await setup();
  try {
    const first = await s.call('memory_record', { campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity', data: { id: 'scope-a', knownBy: ['*'] }, idempotencyKey: 'SHARED-IDEM' });
    assert.equal(first.ok, true, JSON.stringify(first));
    const second = await s.call('memory_record', { campaignId: 'OTHER', worldlineId: 'wl-main', kind: 'entity', data: { id: 'scope-b', knownBy: ['*'] }, idempotencyKey: 'SHARED-IDEM' });
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.equal(second.data.id, 'scope-b');
    const replay = await s.call('memory_record', { campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity', data: { id: 'scope-a', knownBy: ['*'] }, idempotencyKey: 'SHARED-IDEM' });
    assert.equal(replay.data.duplicate, true);
    const demoReceipt = await s.call('event_receipt', { campaignId: 'demo', worldlineId: 'wl-main', lookup: 'SHARED-IDEM' });
    const otherReceipt = await s.call('event_receipt', { campaignId: 'OTHER', worldlineId: 'wl-main', lookup: 'SHARED-IDEM' });
    assert.equal(demoReceipt.ok, true, JSON.stringify(demoReceipt));
    assert.equal(otherReceipt.ok, true, JSON.stringify(otherReceipt));
    assert.notEqual(demoReceipt.data.receipt.id, otherReceipt.data.receipt.id);
    const wrongScope = await s.call('event_receipt', { campaignId: 'MISSING', worldlineId: 'wl-main', lookup: 'SHARED-IDEM' });
    assert.equal(wrongScope.ok, false);
  } finally { s.close(); }
});

test('ADAPT-B3/B4: viewer=gm cannot self-elevate; graph filters expired, belief and superseded relations', async () => {
  const s = await setup();
  try {
    const escalate = await s.call('memory_recall', { campaignId: 'demo', worldlineId: 'wl-main', viewer: 'gm', query: 'x' }, 'unauthorized-user');
    assert.equal(escalate.ok, false);
    assert.ok(['permission_denied', 'gm_forbidden'].includes(escalate.code), JSON.stringify(escalate));
    const base = { campaignId: 'demo', worldlineId: 'wl-main', kind: 'relation', idempotencyKey: '' };
    // Graph endpoints must be recorded entities: hidden entities must not be
    // discoverable through otherwise-public relations.
    for (const id of ['A', 'B', 'C', 'D', 'E']) {
      const entity = await s.call('memory_record', { campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity', data: { id, knownBy: id === 'E' ? ['person.other'] : ['*'] }, idempotencyKey: `ENTITY-${id}` });
      assert.equal(entity.ok, true, JSON.stringify(entity));
    }
    const records: Array<[string, Record<string, any>]> = [
      ['visible-rel', { subject: 'A', object: 'B', predicate: 'knows', knownBy: ['*'], status: 'active' }],
      ['expired-rel', { subject: 'A', object: 'C', predicate: 'knows', knownBy: ['*'], status: 'active', validUntil: '2020-01-01T00:00:00.000Z' }],
      ['belief-rel', { subject: 'A', object: 'D', predicate: 'believes', knownBy: ['*'], epistemic: 'belief', status: 'active' }],
      ['private-rel', { subject: 'A', object: 'E', predicate: 'secret', knownBy: ['person.other'], status: 'active' }]
    ];
    for (const [key, data] of records) {
      const r = await s.call('memory_record', { ...base, idempotencyKey: key, data: { ...data, id: key } });
      assert.equal(r.ok, true, JSON.stringify(r));
    }
    const superseded = await s.call('memory_revise', { campaignId: 'demo', worldlineId: 'wl-main', kind: 'relation', id: 'visible-rel', patch: { status: 'superseded', validUntil: '2020-02-01T00:00:00.000Z' }, expectedRevision: 1, idempotencyKey: 'SUPERSEDE-1' });
    assert.equal(superseded.ok, true, JSON.stringify(superseded));
    const graph = await s.call('memory_traverse', { campaignId: 'demo', worldlineId: 'wl-main', start: 'A', viewer: 'person.player', hops: 2 });
    assert.equal(graph.ok, true, JSON.stringify(graph));
    const targets = graph.data.edges.map((e: any) => e.to);
    assert.equal(targets.includes('C'), false, '过期关系不得出现');
    assert.equal(targets.includes('E'), false, '非当前 Viewer 可见的私密关系不得出现');
    assert.equal(graph.data.edges.some((e: any) => e.relationId === 'visible-rel'), false, '被替代的旧关系不得通过邻接出现');
    assert.equal(targets.includes('B'), true, '修订后的有效关系仍可见');
  } finally { s.close(); }
});

test('ADAPT-B5: same idempotency key with a different fingerprint is rejected atomically', async () => {
  const s = await setup();
  try {
    const original = await s.call('memory_record', { campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity', data: { id: 'fp-a', knownBy: ['*'] }, idempotencyKey: 'FP-KEY' });
    assert.equal(original.ok, true, JSON.stringify(original));
    const conflict = await s.call('memory_record', { campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity', data: { id: 'fp-b', knownBy: ['*'] }, idempotencyKey: 'FP-KEY' });
    assert.equal(conflict.ok, false);
    assert.equal(conflict.code, 'idempotency_conflict');
    const unchanged = await s.call('memory_recall', { campaignId: 'demo', worldlineId: 'wl-main', viewer: 'person.player', query: 'fp-b', limit: 10 });
    assert.equal(unchanged.data.hits.length, 0);
  } finally { s.close(); }
});

test('ADAPT-B6/B7: checkpoint scope binding, atomic replay, restore CAS and archive split', async () => {
  const s = await setup();
  try {
    const cp = await s.call('save_checkpoint', { campaignId: 'demo', worldlineId: 'wl-main', label: 'phase-b', idempotencyKey: 'B-CP' });
    assert.equal(cp.ok, true, JSON.stringify(cp));
    const wrongScope = await s.call('save_restore', { campaignId: 'OTHER', worldlineId: 'wl-main', checkpointId: 'B-CP', idempotencyKey: 'B-RESTORE' });
    assert.equal(wrongScope.ok, false);
    assert.equal(wrongScope.code, 'scope_mismatch');
    const restored = await s.call('save_restore', { campaignId: 'demo', worldlineId: 'wl-main', checkpointId: 'B-CP', idempotencyKey: 'B-RESTORE' });
    assert.equal(restored.ok, true, JSON.stringify(restored));
    const replay = await s.call('save_restore', { campaignId: 'demo', worldlineId: 'wl-main', checkpointId: 'B-CP', idempotencyKey: 'B-RESTORE' });
    assert.equal(replay.data.duplicate, true);
    const unmaterialized = await s.call('archive_export', { materialize: false });
    assert.equal(unmaterialized.ok, false);
    assert.equal(unmaterialized.code, 'archive_not_materialized');
    const incomplete = await s.call('archive_export', {});
    assert.equal(incomplete.code, 'archive_incomplete');
    // OTHER is a synthetic orphan revision for the scope-collision probe above.
    await s.db.prepare('DELETE FROM noa_v3_revision WHERE owner_id=? AND campaign_id=?').bind(s.owner, 'OTHER').run();
    const materialized = await s.call('archive_export', {});
    assert.equal(materialized.ok, true, JSON.stringify(materialized));
    assert.equal(materialized.data.materialized, true);
    const download = await s.call('archive_export', { materialize: false, page: 0, archiveId: materialized.data.archiveId });
    assert.equal(download.ok, true, JSON.stringify(download));
    assert.equal(download.data.downloadReadOnly, true);
  } finally { s.close(); }
});

test('ADAPT-B6/B8: frozen authority denies writes, V2 persona write and archive unfreeze', async () => {
  const s = await setup();
  try {
    await s.db.prepare('UPDATE noa_authority_pointer SET frozen=1 WHERE owner_id=?').bind(s.owner).run();
    const write = await s.call('memory_record', { campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity', data: { id: 'frozen-probe', knownBy: ['*'] }, idempotencyKey: 'FROZEN-1' });
    assert.equal(write.ok, false);
    assert.equal(write.code, 'authority_frozen');
    const exportWrite = await s.call('archive_export', {});
    assert.equal(exportWrite.ok, false);
    assert.equal(exportWrite.code, 'authority_frozen');
    const adminPersona = await s.admin({ action: 'persona', expectedVersion: 0, persona: { id: 'x', version: 1 } });
    assert.equal(adminPersona.status, 409);
    assert.ok(['authority_frozen', 'unsupported_operation'].includes(adminPersona.body.code), JSON.stringify(adminPersona));
    const imported = await archiveImportV3(s.db, s.owner, { format: 'noa-archive-v3', revision: 0, document: {}, sha256: 'x' });
    assert.equal(imported.ok, false);
    assert.equal(imported.code, 'authority_v3_active');
  } finally { s.close(); }
});
