import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { hashText } from '../packages/core/shared.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate, personaLoadV3 } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';
import { MCP_TOOLS } from '../packages/server/mcp-tools.ts';
import { registryFor, validateRegistryArgs } from '../packages/core/mcp-registry.ts';

const SITES = join(process.cwd(), 'apps', 'sites');
const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/r1550-persona.json', import.meta.url), 'utf8'));
const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');

async function setup(withR1550Fixture = false) {
  const dir = mkdtempSync(join(tmpdir(), 'noa-adapt-003-'));
  const db = new D1Sqlite(join(dir, 'adapt003.sqlite'));
  applyMigrations(db, SITES);
  const owner = withR1550Fixture ? 'save481-recovery' : 'adapt-003-owner';
  const doc = initialVault();
  await promoteVault(db, owner, { dryRun: false }, null, doc);
  await promoteV3AndActivate(db, owner, doc);
  if (withR1550Fixture) {
    for (const [family, value] of [['persona', FIXTURE.persona], [`persona:${FIXTURE.campaignId}`, FIXTURE.binding]]) {
      const body = JSON.stringify(value);
      await db.prepare('INSERT OR REPLACE INTO noa_v3_doc VALUES (?,?,?,?,?,?)')
        .bind(owner, family, '', 0, body, hashText(body)).run();
    }
  }
  const env = { DB: db, NOA_REPAIR_OWNER: owner, NOA_ALLOW_LEGACY_GOVERNANCE: '0' };
  let id = 0;
  const call = async (name: string, args: Record<string, any> = {}) => {
    const req = new Request('https://sites.local/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': owner },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })
    });
    const res = await worker.fetch(req, env, {});
    const json: any = await res.json();
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  const list = async () => {
    const req = new Request('https://sites.local/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': owner },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/list' })
    });
    return (await (await worker.fetch(req, env, {})).json()).result.tools;
  };
  return { dir, db, owner, call, list, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

async function seedLedger(db: D1Sqlite, owner: string, count: number, personaId = 'noa') {
  const at = '2026-12-02T00:00:00.000Z';
  for (let i = 0; i < count; i++) {
    const body = JSON.stringify({ id: `ledger-${i}`, quantity: i, source: 'synthetic-persona-regression' });
    await db.prepare('INSERT OR REPLACE INTO noa_v3_collection_item VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(owner, 'persona', personaId, 'ledger', String(i).padStart(16, '0'), body, hashText(body), 0, at).run();
  }
}

test('ADAPT-003 P0: R1550-scale persona and binding load completely in one call', async () => {
  const s = await setup(true);
  try {
    assert.equal(bytes(FIXTURE.persona), 2750);
    assert.equal(bytes(FIXTURE.binding), 5793);
    const result = await personaLoadV3(s.db, s.owner, { campaignId: FIXTURE.campaignId, maxBytes: 16000 });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.ok(bytes(result.data) <= 16000, `payload ${bytes(result.data)} bytes`);
    assert.deepEqual(Object.keys(result.data.core), ['identity', 'protocol', 'boundaries', 'bond', 'preferences', 'summary']);
    assert.equal(result.data.core.identity.name, '测试人格');
    assert.ok(result.data.core.bond.confirmedFacts.includes('常用玩家称呼：测试用户'));
    assert.equal(result.data.budget.maxBytes, 16000);
    assert.equal(result.data.budget.requestedMaxBytes, 16000);
    assert.equal(result.data.budget.capped, false);
    assert.equal(result.data.budget.truncated, false);

    // Global profile and campaign binding are complete but authority-separate.
    assert.equal(result.data.domain, 'persona');
    assert.equal(result.data.binding.domain, 'persona_binding');
    assert.equal(result.data.binding.campaignId, FIXTURE.campaignId);
    assert.equal(result.data.binding.parts.importedProfile.inventory[0].id, 'SYNTHETIC_ITEM_01');
    assert.equal(result.data.core.persistentAcrossWorldlines, undefined);

    for (const part of ['identity', 'protocol', 'boundaries', 'bond', 'preferences', 'summary', 'ledger', 'episodes', 'artifacts', 'binding']) {
      assert.ok(result.data.refs[part], `missing ref ${part}`);
    }
    assert.equal(result.data.refs.binding.part, 'binding');
    assert.equal(result.data.refs.ledger.mode, 'collection');
    assert.equal(result.data.refs.ledger.total, null);
    assert.equal(result.data.history.bounded, true);
  } finally { s.close(); }
});

test('ADAPT-003 P0: bond/preferences and paged history are reachable by explicit refs', async () => {
  const s = await setup(true);
  try {
    await seedLedger(s.db, s.owner, 3, FIXTURE.persona.id);
    const bond = await personaLoadV3(s.db, s.owner, { part: 'bond', maxBytes: 16000 });
    assert.equal(bond.ok, true, JSON.stringify(bond));
    assert.ok(bond.data.value);
    const preferences = await personaLoadV3(s.db, s.owner, { part: 'preferences', maxBytes: 16000 });
    assert.equal(preferences.ok, true, JSON.stringify(preferences));
    assert.ok(Array.isArray(preferences.data.value.pending));

    const first = await personaLoadV3(s.db, s.owner, { part: 'inventory', limit: 2, maxBytes: 16000 });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.data.items.length, 2);
    assert.match(first.data.nextCursor, /^h1\./);
    assert.equal(first.data.read.sqlRows, 3);

    const second = await personaLoadV3(s.db, s.owner, { part: 'inventory', limit: 2, cursor: first.data.nextCursor, maxBytes: 16000 });
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.equal(second.data.items.length, 1);
    assert.equal(second.data.nextCursor, null);
    const stale = await personaLoadV3(s.db, s.owner, { part: 'episodes', cursor: first.data.nextCursor, maxBytes: 16000 });
    assert.equal(stale.ok, false);
    assert.equal(stale.code, 'stale_cursor');
  } finally { s.close(); }
});

test('ADAPT-003 P1: advertised schemas come from the registry, not a legacy compat layer', async () => {
  const s = await setup(false);
  try {
    const listed = await s.list();
    const byName = new Map(listed.map((tool: any) => [tool.name, tool]));
    const persona = byName.get('persona_load').inputSchema.properties;
    assert.equal('worldlineId' in persona, false, 'global Persona must not advertise worldlineId');
    for (const name of ['personaId', 'part', 'itemKey', 'cursor', 'maxBytes']) assert.ok(name in persona, `persona_load missing ${name}`);
    assert.deepEqual([...byName.get('memory_recall').inputSchema.properties.cursor.type].sort(), ['integer', 'string']);
    assert.ok(byName.get('archive_import').inputSchema.required.includes('revision'));

    const nodeRecall = MCP_TOOLS.find(tool => tool.name === 'memory_recall');
    assert.ok(nodeRecall);
    assert.equal('actor' in nodeRecall.inputSchema.properties, false);
    assert.deepEqual([...nodeRecall.inputSchema.properties.cursor.type].sort(), ['integer', 'string']);
    for (const registryTool of registryFor('sites')) {
      for (const alias of registryTool.aliases) {
        const advertised = byName.get(alias)?.inputSchema?.properties;
        assert.ok(advertised, `${alias} missing from tools/list`);
        assert.deepEqual(Object.keys(advertised).sort(), Object.keys(registryTool.schema).sort(), `${alias} schema drift`);
      }
    }
  } finally { s.close(); }
});

test('ADAPT-003: archive_import without revision fails explicitly at validation', async () => {
  const s = await setup(false);
  try {
    const base = { campaignId: 'demo', worldlineId: 'wl-main', format: 'noa-archive-v3', sha256: 'abc', document: {}, idempotencyKey: 'SMOKE-IMPORT' };
    const checked = validateRegistryArgs('archive_import', base);
    assert.equal(checked.ok, false);
    assert.match(JSON.stringify(checked.details), /revision/);
    const called = await s.call('archive_import', base);
    assert.equal(called.ok, false);
    assert.equal(called.code, 'invalid_arguments');
    assert.equal(validateRegistryArgs('archive_import', { ...base, revision: 0 }).ok, true);
  } finally { s.close(); }
});

test('ADAPT-003: duplicate-key cleanup keeps the scoped worldline authoritative', async () => {
  const s = await setup(false);
  try {
    const result = await s.call('memory_record', {
      campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity',
      data: { id: 'entity.spoof', name: 'spoof-probe', worldlineId: 'wl-evil', knownBy: ['*'] },
      idempotencyKey: 'SPOOF-WL-001'
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.data.entity.worldlineId, 'wl-main');
    assert.equal(result.data.entity.id, 'entity.spoof');
  } finally { s.close(); }
});
