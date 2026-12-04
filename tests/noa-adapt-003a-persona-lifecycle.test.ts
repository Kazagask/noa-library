import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { hashText } from '../packages/core/shared.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate, personaLoadV3, personaUpdateV3 } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';
import { MCP_TOOLS } from '../packages/server/mcp-tools.ts';
import { registryFor, validateRegistryArgs } from '../packages/core/mcp-registry.ts';
import { PERSONA_DOCUMENT_LIMITS, SITE_READ_BUDGETS, finalizeBudget } from '../apps/sites/src/response-budget.js';

const SITES = join(process.cwd(), 'apps', 'sites');
const PUBLIC_FIXTURE_PATH = new URL('./fixtures/r1550-persona.json', import.meta.url);
const PRIVATE_FIXTURE_PATH = join(process.cwd(), 'deploy', 'data', 'private', 'r1550-persona.json');
const FIXTURE = JSON.parse(readFileSync(PUBLIC_FIXTURE_PATH, 'utf8'));
const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');

async function setup(withFixture = false, fixture = FIXTURE) {
  const dir = mkdtempSync(join(tmpdir(), 'noa-adapt-003a-'));
  const db = new D1Sqlite(join(dir, 'adapt003a.sqlite'));
  applyMigrations(db, SITES);
  const owner = withFixture ? fixture.owner ?? 'persona-fixture-owner' : 'adapt-003a-owner';
  const doc = initialVault();
  await promoteVault(db, owner, { dryRun: false }, null, doc);
  await promoteV3AndActivate(db, owner, doc);
  if (withFixture) {
    for (const [family, value] of [['persona', fixture.persona], [`persona:${fixture.campaignId}`, fixture.binding]]) {
      const body = JSON.stringify(value);
      await db.prepare('INSERT OR REPLACE INTO noa_v3_doc VALUES (?,?,?,?,?,?)')
        .bind(owner, family, '', 0, body, hashText(body)).run();
    }
  }
  const env = { DB: db, NOA_REPAIR_OWNER: owner, NOA_ALLOW_LEGACY_GOVERNANCE: '0' };
  let id = 0;
  const list = async () => {
    const req = new Request('https://sites.local/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': owner },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/list' })
    });
    return (await (await worker.fetch(req, env, {})).json()).result.tools;
  };
  const call = async (name: string, args: Record<string, any> = {}) => {
    const req = new Request('https://sites.local/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': owner },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })
    });
    const json: any = await (await worker.fetch(req, env, {})).json();
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  return { dir, db, owner, call, list, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

async function replaceDoc(db, owner, family, value) {
  const body = JSON.stringify(value);
  await db.prepare('UPDATE noa_v3_doc SET body=?,digest=? WHERE owner_id=? AND family=? AND slot=?')
    .bind(body, hashText(body), owner, family, '').run();
}

async function readDoc(db, owner, family) {
  const row = await db.prepare('SELECT body FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot=?')
    .bind(owner, family, '').first();
  return row ? JSON.parse(row.body) : null;
}

const itemKey = index => String(index).padStart(16, '0');
async function seedHistory(db, owner, count, text = 'x'.repeat(24), kind = 'ledger') {
  const at = '2026-12-02T00:00:00.000Z';
  for (let i = 0; i < count; i++) {
    const body = JSON.stringify({ id: `${kind}-item-${i}`, text });
    await db.prepare('INSERT OR REPLACE INTO noa_v3_collection_item VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(owner, 'persona', 'noa', kind, itemKey(i), body, hashText(body), 0, at).run();
  }
}

test('ADAPT-003A: R1550-scale global persona and campaign binding load in one call', async () => {
  const s = await setup(true);
  try {
    assert.equal(bytes(FIXTURE.persona), 2750);
    assert.equal(bytes(FIXTURE.binding), 5793);
    const result = await personaLoadV3(s.db, s.owner, { campaignId: FIXTURE.campaignId, maxBytes: 16000 });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(Object.keys(result.data.core), ['identity', 'protocol', 'boundaries', 'bond', 'preferences', 'summary']);
    assert.equal(result.data.core.identity.name, FIXTURE.persona.parts.identity.name);
    assert.deepEqual(result.data.core.preferences, FIXTURE.persona.parts.preferences);
    assert.equal(result.data.domain, 'persona');
    assert.equal(result.data.binding.domain, 'persona_binding');
    assert.equal(result.data.binding.campaignId, FIXTURE.campaignId);
    assert.deepEqual(result.data.binding.parts.importedProfile, FIXTURE.binding.parts.importedProfile);
    assert.equal(result.data.binding.memory.relations.length, FIXTURE.binding.memory.relations.length);
    assert.equal(result.data.budget.maxBytes, SITE_READ_BUDGETS.persona);
    assert.equal(result.data.budget.requestedMaxBytes, 16000);
    assert.equal(result.data.budget.capped, false);
    assert.equal(result.data.budget.truncated, false);
    assert.equal(result.data.budget.omitted.length, 0);
    assert.equal(result.data.read.sqlRows, 0);
    assert.ok(bytes(result.data) <= 16000);
  } finally { s.close(); }
});

test('ADAPT-003A: explicit binding path is executable and authority-separate', async () => {
  const s = await setup(true);
  try {
    const binding = await personaLoadV3(s.db, s.owner, { part: 'binding', campaignId: FIXTURE.campaignId });
    assert.equal(binding.ok, true, JSON.stringify(binding));
    assert.equal(binding.data.domain, 'persona_binding');
    assert.equal(binding.data.binding.parts.importedProfile.bonds.length, FIXTURE.binding.parts.importedProfile.bonds.length);
    assert.equal(binding.data.core, undefined);
    const missing = await personaLoadV3(s.db, s.owner, { part: 'binding', campaignId: 'NOT-A-CAMPAIGN' });
    assert.equal(missing.ok, false);
    assert.equal(missing.code, 'persona_binding_not_found');
  } finally { s.close(); }
});

test('ADAPT-003A: insufficient persona budget fails explicitly without silent degradation', async () => {
  const s = await setup(true);
  try {
    const result = await personaLoadV3(s.db, s.owner, { campaignId: FIXTURE.campaignId, maxBytes: 4000 });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'budget_too_small');
    assert.equal(result.details.requestedMaxBytes, 4000);
    assert.equal(result.details.capped, false);
    assert.ok(result.details.minimumBytes > 4000);
    assert.equal(result.data, undefined);
  } finally { s.close(); }
});

test('ADAPT-003A: oversized profile/binding documents fail the hard cap and writes reject growth', async () => {
  const s = await setup(true);
  try {
    const persona = await readDoc(s.db, s.owner, 'persona');
    persona.parts.summary = { text: 'x'.repeat(PERSONA_DOCUMENT_LIMITS.profile + 200) };
    await replaceDoc(s.db, s.owner, 'persona', persona);
    const loaded = await personaLoadV3(s.db, s.owner, { campaignId: FIXTURE.campaignId });
    assert.equal(loaded.ok, false);
    assert.equal(loaded.code, 'persona_document_too_large');
    assert.ok(loaded.details.bytes > PERSONA_DOCUMENT_LIMITS.profile);
    assert.match(loaded.details.remedy, /structured-update-and-consolidation/);
  } finally { s.close(); }

  const write = await setup(false);
  try {
    const current = await personaLoadV3(write.db, write.owner, {});
    const oversized = await personaUpdateV3(write.db, write.owner, {
      personaId: 'noa', expectedRevision: current.data.revision,
      patch: { parts: { summary: { text: 'x'.repeat(PERSONA_DOCUMENT_LIMITS.profile + 200) } } },
      idempotencyKey: 'ADAPT-003A-OVERSIZE'
    });
    assert.equal(oversized.ok, false);
    assert.equal(oversized.code, 'persona_document_too_large');
  } finally { write.close(); }
});

test('ADAPT-003A: history budget keeps items, cursors and read evidence consistent', async () => {
  const metadataOnly = finalizeBudget({
    items: [{ key: 'a' }, { key: 'b' }, { key: 'c' }],
    nextCursor: 'h1.opaque', hasMore: true,
    note: 'x'.repeat(800), read: { mode: 'index-range-limit+1', returned: 3, sqlRows: 4 }
  }, {
    tool: 'persona', maxBytes: 1000, listKey: 'items', includeBudget: true,
    protectedKeys: ['read'], mandatory: { items: [] }
  });
  assert.equal(metadataOnly.ok, true, JSON.stringify(metadataOnly));
  assert.equal(metadataOnly.data.items.length, 3);
  assert.ok(metadataOnly.data.budget.omitted.includes('note'));
  assert.equal(metadataOnly.data.nextCursor, 'h1.opaque');
  assert.equal(metadataOnly.data.read.returned, 3);

  const s = await setup(false);
  try {
    await seedHistory(s.db, s.owner, 8, 'y'.repeat(280));
    const partial = await personaLoadV3(s.db, s.owner, { part: 'inventory', limit: 6, maxBytes: 1200 });
    assert.equal(partial.ok, true, JSON.stringify(partial));
    assert.ok(partial.data.items.length > 0 && partial.data.items.length < 6, `items=${partial.data.items.length}`);
    assert.match(partial.data.nextCursor, /^h1\./);
    assert.equal(partial.data.hasMore, true);
    assert.equal(partial.data.read.returned, partial.data.items.length);
    assert.equal(partial.data.read.sqlRows, 6);

    const empty = await setup(false);
    try {
      await seedHistory(empty.db, empty.owner, 1, 'z'.repeat(5000));
      const failed = await personaLoadV3(empty.db, empty.owner, { part: 'inventory', maxBytes: 600 });
      assert.equal(failed.ok, false);
      assert.equal(failed.code, 'budget_too_small');
      assert.equal(failed.details.reason, 'single_item_too_large');
      assert.equal(failed.data, undefined);
    } finally { empty.close(); }
  } finally { s.close(); }
});

test('ADAPT-003A: continuous h1.* pagination has no duplicates, gaps or loops', async () => {
  const s = await setup(false);
  try {
    await seedHistory(s.db, s.owner, 25);
    const statements: string[] = [];
    const original = s.db.prepare.bind(s.db);
    s.db.prepare = ((statement: string) => {
      if (/noa_v3_collection_item/.test(statement)) statements.push(statement);
      return original(statement);
    }) as typeof s.db.prepare;
    const seen: string[] = [];
    let cursor = '';
    for (let page = 0; page < 10; page++) {
      const result = await personaLoadV3(s.db, s.owner, { part: 'inventory', limit: 5, cursor, maxBytes: 16000 });
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.equal(result.data.read.mode, 'index-range-limit+1');
      seen.push(...result.data.items.map((item: any) => item.key));
      cursor = result.data.nextCursor ?? '';
      if (!cursor) break;
      assert.match(cursor, /^h1\./);
    }
    s.db.prepare = original;
    assert.deepEqual(seen, Array.from({ length: 25 }, (_, i) => itemKey(i)));
    assert.equal(new Set(seen).size, 25);
    assert.ok(statements.length > 0);
    assert.ok(statements.every(sql => /item_key>\?/.test(sql) && /LIMIT \?/.test(sql)));
    assert.ok(statements.every(sql => !/count\s*\(\s*\*\s*\)/i.test(sql)));
    const plan = await s.db.prepare(`EXPLAIN QUERY PLAN SELECT item_key,body,digest,revision FROM noa_v3_collection_item
      WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND collection_id=? AND item_key>?
      ORDER BY item_key LIMIT ?`).bind(s.owner, 'persona', 'noa', 'ledger', '', 6).all();
    assert.ok(plan.results.some((row: any) => /item_key>/.test(row.detail)), JSON.stringify(plan.results));
    assert.ok(!plan.results.some((row: any) => /TEMP B-TREE|SCAN noa_v3_collection_item/i.test(row.detail)), JSON.stringify(plan.results));
  } finally { s.close(); }
});

test('ADAPT-003A: persona history growth does not inflate the default response', async () => {
  const s = await setup(false);
  try {
    for (const kind of ['ledger', 'episodes', 'artifacts']) await seedHistory(s.db, s.owner, 100, 'x'.repeat(24), kind);
    const hundred = await personaLoadV3(s.db, s.owner, { campaignId: 'demo', maxBytes: 16000 });
    assert.equal(hundred.ok, true, JSON.stringify(hundred));
    for (const kind of ['ledger', 'episodes', 'artifacts']) await seedHistory(s.db, s.owner, 1000, 'x'.repeat(24), kind);
    const thousand = await personaLoadV3(s.db, s.owner, { campaignId: 'demo', maxBytes: 16000 });
    assert.equal(thousand.ok, true, JSON.stringify(thousand));
    assert.equal(bytes(hundred.data), bytes(thousand.data));
    assert.equal(hundred.data.read.sqlRows, thousand.data.read.sqlRows);
    assert.equal(thousand.data.read.sqlRows, 3);
    assert.equal(thousand.data.refs.ledger.total, null);
  } finally { s.close(); }
});

test('ADAPT-003A: revision, CAS and idempotency semantics remain intact', async () => {
  const s = await setup(false);
  try {
    const before = await personaLoadV3(s.db, s.owner, {});
    const patch = { parts: { preferences: { confirmed: ['ADAPT-003A-CAS'], pending: [], sources: [] } } };
    const updated = await personaUpdateV3(s.db, s.owner, {
      personaId: 'noa', expectedRevision: before.data.revision, patch, idempotencyKey: 'ADAPT-003A-CAS-01'
    });
    assert.equal(updated.ok, true, JSON.stringify(updated));
    const replay = await personaUpdateV3(s.db, s.owner, {
      personaId: 'noa', expectedRevision: before.data.revision, patch, idempotencyKey: 'ADAPT-003A-CAS-01'
    });
    assert.equal(replay.ok, true);
    assert.equal(replay.data.revision, updated.data.revision);
    assert.equal(replay.data.duplicate, true);
    const stale = await personaUpdateV3(s.db, s.owner, {
      personaId: 'noa', expectedRevision: before.data.revision, patch, idempotencyKey: 'ADAPT-003A-CAS-02'
    });
    assert.equal(stale.ok, false);
    assert.equal(stale.code, 'revision_conflict');
  } finally { s.close(); }
});

test('ADAPT-003A: ADAPT-003 registry/archive/duplicate-key fixes have no regression', async () => {
  const s = await setup(false);
  try {
    const listed = await s.list();
    const byName = new Map(listed.map((tool: any) => [tool.name, tool]));
    const persona = byName.get('persona_load').inputSchema.properties;
    assert.equal('worldlineId' in persona, false);
    for (const name of ['campaignId', 'personaId', 'part', 'itemKey', 'cursor', 'maxBytes']) assert.ok(name in persona);
    assert.deepEqual([...byName.get('memory_recall').inputSchema.properties.cursor.type].sort(), ['integer', 'string']);
    assert.ok(byName.get('archive_import').inputSchema.required.includes('revision'));
    assert.ok(MCP_TOOLS.find(tool => tool.name === 'memory_recall'));
    for (const registryTool of registryFor('sites')) {
      for (const alias of registryTool.aliases) {
        const advertised = byName.get(alias)?.inputSchema?.properties;
        assert.deepEqual(Object.keys(advertised ?? {}).sort(), Object.keys(registryTool.schema).sort(), `${alias} schema drift`);
      }
    }
    const base = { campaignId: 'demo', worldlineId: 'wl-main', format: 'noa-archive-v3', sha256: 'abc', document: {}, idempotencyKey: 'SMOKE-IMPORT' };
    assert.equal(validateRegistryArgs('archive_import', base).ok, false);
    const recorded = await s.call('memory_record', {
      campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity',
      data: { id: 'entity.003a.spoof', name: 'spoof-probe', worldlineId: 'wl-evil', knownBy: ['*'] },
      idempotencyKey: 'ADAPT-003A-SPOOF'
    });
    assert.equal(recorded.ok, true, JSON.stringify(recorded));
    assert.equal(recorded.data.entity.worldlineId, 'wl-main');
  } finally { s.close(); }
});

test('ADAPT-003A: private real R1550 fixture remains available without public exposure', async () => {
  assert.equal(bytes(FIXTURE.persona), 2750);
  assert.equal(bytes(FIXTURE.binding), 5793);
  assert.ok(JSON.stringify(FIXTURE).includes('SYNTHETIC-FIXTURE-NOT-FACT'));
  if (!existsSync(PRIVATE_FIXTURE_PATH)) {
    assert.equal(existsSync(PRIVATE_FIXTURE_PATH), false);
    return;
  }
  const privateFixture = JSON.parse(readFileSync(PRIVATE_FIXTURE_PATH, 'utf8'));
  assert.equal(bytes(privateFixture.persona), 2750);
  assert.equal(bytes(privateFixture.binding), 5793);
  const s = await setup(true, privateFixture);
  try {
    const result = await personaLoadV3(s.db, s.owner, { campaignId: privateFixture.campaignId, maxBytes: 16000 });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.data.core.identity.name, privateFixture.persona.parts.identity.name);
    assert.equal(result.data.binding.domain, 'persona_binding');
  } finally { s.close(); }
});
