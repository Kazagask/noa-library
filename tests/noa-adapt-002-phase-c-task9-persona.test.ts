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
import {
  promoteV3AndActivate, personaLoadV3, personaUpdateV3, checkpointV3, restoreCheckpointV3
} from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';

const SITES = join(process.cwd(), 'apps', 'sites');
const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'noa-phase-c-task9-'));
  const db = new D1Sqlite(join(dir, 'task9.sqlite'));
  applyMigrations(db, SITES);
  const owner = 'phase-c-task9';
  const doc = initialVault();
  await promoteVault(db, owner, { dryRun: false }, null, doc);
  await promoteV3AndActivate(db, owner, doc);
  const bindingBody = JSON.stringify({ id: 'binding-noa', version: 2, name: 'demo binding' });
  await db.prepare('INSERT OR REPLACE INTO noa_v3_doc VALUES (?,?,?,?,?,?)')
    .bind(owner, 'persona:demo', '', 0, bindingBody, hashText(bindingBody)).run();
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
  return { dir, db, owner, call, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

async function seedLedger(db: D1Sqlite, owner: string, count: number) {
  const at = '2026-11-25T00:00:00.000Z';
  for (let start = 0; start < count; start += 500) {
    const statements = [];
    for (let i = start; i < Math.min(count, start + 500); i++) {
      const body = JSON.stringify({ id: `ledger-${i}`, quantity: i % 7, source: 'test' });
      statements.push(db.prepare('INSERT OR REPLACE INTO noa_v3_collection_item VALUES (?,?,?,?,?,?,?,?,?)')
        .bind(owner, 'persona', 'noa', 'ledger', String(i).padStart(16, '0'), body, hashText(body), 0, at));
    }
    await db.batch(statements);
  }
}

test('Task 9: persona load returns the complete profile, not the full history', async () => {
  const s = await setup();
  try {
    await seedLedger(s.db, s.owner, 10_000);
    const result = await personaLoadV3(s.db, s.owner, { campaignId: 'demo', maxBytes: 16000 });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.data.domain, 'persona');
    assert.equal(result.data.id, 'noa');
    assert.ok(result.data.core.identity);
    assert.ok(result.data.core.protocol);
    assert.ok(result.data.core.preferences !== undefined);
    assert.ok(result.data.core.summary !== undefined);
    assert.equal(result.data.memory, undefined);
    assert.ok(bytes(result.data) <= 16000, `${bytes(result.data)}`);
    assert.equal(result.data.refs.ledger.nonEmpty, true);
    assert.equal(result.data.refs.ledger.total, null);
    assert.equal(result.data.history.mode, 'collection');
    assert.equal(result.data.history.bounded, true);
    assert.equal(result.data.binding.campaignId, 'demo');
    assert.ok(result.data.budget.bytes <= 16000);
  } finally { s.close(); }
});

test('Task 9: exact persona subcomponents and ledger pages are bounded', async () => {
  const s = await setup();
  try {
    await seedLedger(s.db, s.owner, 10_000);
    const identity = await personaLoadV3(s.db, s.owner, { part: 'identity' });
    assert.equal(identity.ok, true, JSON.stringify(identity));
    assert.equal(identity.data.part, 'identity');
    assert.equal(identity.data.value.id, 'noa');

    const ledger = await personaLoadV3(s.db, s.owner, { part: 'inventory', limit: 20, maxBytes: 4000 });
    assert.equal(ledger.ok, true, JSON.stringify(ledger));
    assert.equal(ledger.data.part, 'inventory');
    assert.equal(ledger.data.items.length, 20);
    assert.equal(ledger.data.hasMore, true);
    assert.equal(ledger.data.total, null);
    assert.ok(ledger.data.nextCursor.startsWith('h1.'));
    assert.equal(ledger.data.read.sqlRows, 21);
    assert.ok(bytes(ledger.data) <= 4000);

    const second = await personaLoadV3(s.db, s.owner, { part: 'inventory', limit: 20, cursor: ledger.data.nextCursor, maxBytes: 4000 });
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.equal(second.data.items[0].key, '0000000000000020');
    assert.notEqual(second.data.items[0].key, ledger.data.items[0].key);

    const unknown = await personaLoadV3(s.db, s.owner, { part: 'not-a-part' });
    assert.equal(unknown.ok, false);
    assert.equal(unknown.code, 'unsupported_section');
  } finally { s.close(); }
});

test('Task 9: persona update uses independent revision, CAS and idempotency', async () => {
  const s = await setup();
  try {
    const before = await personaLoadV3(s.db, s.owner, {});
    const revision = before.data.revision;
    const patch = { parts: { preferences: { confirmed: ['quiet tea'] } } };
    const updated = await personaUpdateV3(s.db, s.owner, { personaId: 'noa', expectedRevision: revision, patch, idempotencyKey: 'PERSONA-UPD' });
    assert.equal(updated.ok, true, JSON.stringify(updated));
    assert.equal(updated.data.revision, revision + 1);
    assert.equal(updated.data.persona.parts.preferences.confirmed[0], 'quiet tea');

    const replay = await personaUpdateV3(s.db, s.owner, { personaId: 'noa', expectedRevision: revision, patch, idempotencyKey: 'PERSONA-UPD' });
    assert.equal(replay.ok, true, JSON.stringify(replay));
    assert.equal(replay.data.duplicate, true);
    assert.equal(replay.data.revision, revision + 1);

    const stale = await personaUpdateV3(s.db, s.owner, { personaId: 'noa', expectedRevision: revision, patch: { parts: { preferences: { confirmed: ['other'] } } }, idempotencyKey: 'PERSONA-STALE' });
    assert.equal(stale.ok, false, JSON.stringify(stale));
    assert.equal(stale.code, 'revision_conflict');

    const removeCore = await personaUpdateV3(s.db, s.owner, { personaId: 'noa', expectedRevision: revision + 1, patch: { parts: { identity: undefined } }, idempotencyKey: 'PERSONA-CORE' });
    assert.equal(removeCore.ok, false, JSON.stringify(removeCore));
    assert.equal(removeCore.code, 'invalid_arguments');

    const ledgerPatch = await personaUpdateV3(s.db, s.owner, { personaId: 'noa', expectedRevision: revision + 1, patch: { ledger: [] }, idempotencyKey: 'PERSONA-LEDGER' });
    assert.equal(ledgerPatch.ok, false);
    assert.equal(ledgerPatch.code, 'invalid_arguments');
  } finally { s.close(); }
});

test('Task 9: persona authority is not reset by a worldline checkpoint restore', async () => {
  const s = await setup();
  try {
    const cp = await checkpointV3(s.db, s.owner, { campaignId: 'demo', worldlineId: 'wl-main', id: 'TASK9-CP', idempotencyKey: 'TASK9-CP' });
    assert.equal(cp.ok, true, JSON.stringify(cp));
    const before = await personaLoadV3(s.db, s.owner, {});
    const updated = await personaUpdateV3(s.db, s.owner, { personaId: 'noa', expectedRevision: before.data.revision, patch: { parts: { preferences: { confirmed: ['restore-independent'] } } }, idempotencyKey: 'TASK9-UPD' });
    assert.equal(updated.ok, true, JSON.stringify(updated));
    const restore = await restoreCheckpointV3(s.db, s.owner, 'TASK9-CP', { campaignId: 'demo', worldlineId: 'wl-main', idempotencyKey: 'TASK9-RESTORE' });
    assert.equal(restore.ok, true, JSON.stringify(restore));
    const after = await personaLoadV3(s.db, s.owner, {});
    assert.equal(after.data.revision, updated.data.revision);
    assert.equal(after.data.optional.preferences.confirmed[0], 'restore-independent');
  } finally { s.close(); }
});

test('Task 9: persona_update is exposed only through the V3 Sites tool and respects freeze', async () => {
  const s = await setup();
  try {
    const listReq = new Request('https://sites.local/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': s.owner },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    });
    const tools = (await (await worker.fetch(listReq, { DB: s.db, NOA_REPAIR_OWNER: s.owner }, {})).json()).result.tools;
    assert.ok(tools.some(tool => tool.name === 'persona_manage'));
    assert.equal(tools.some(tool => tool.name === 'persona_update'), false);

    const loaded = await s.call('persona_manage', { op: 'load', campaignId: 'demo' });
    assert.equal(loaded.ok, true, JSON.stringify(loaded));
    const updated = await s.call('persona_manage', { op: 'update', personaId: 'noa', expectedRevision: loaded.data.revision, patch: { parts: { preferences: { confirmed: ['via-tool'] } } }, idempotencyKey: 'TASK9-TOOL' });
    assert.equal(updated.ok, true, JSON.stringify(updated));

    await s.db.prepare('UPDATE noa_authority_pointer SET frozen=1 WHERE owner_id=?').bind(s.owner).run();
    const frozen = await s.call('persona_manage', { op: 'update', personaId: 'noa', expectedRevision: updated.data.revision, patch: { parts: { preferences: { confirmed: ['frozen'] } } }, idempotencyKey: 'TASK9-FROZEN' });
    assert.equal(frozen.ok, false, JSON.stringify(frozen));
    assert.equal(frozen.code, 'authority_frozen');
  } finally { s.close(); }
});
