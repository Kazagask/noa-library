import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate, personaLoadV3, personaUpdateV3 } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';

const SITES = join(process.cwd(), 'apps', 'sites');

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'noa-phase-c-amend-'));
  const db = new D1Sqlite(join(dir, 'amend.sqlite'));
  applyMigrations(db, SITES);
  const owner = 'phase-c-amend';
  const doc = initialVault();
  await promoteVault(db, owner, { dryRun: false }, null, doc);
  await promoteV3AndActivate(db, owner, doc);
  return { dir, db, owner, env: { DB: db, NOA_REPAIR_OWNER: owner, NOA_ALLOW_LEGACY_GOVERNANCE: '0' }, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

async function tableCount(db: D1Sqlite, table: string) {
  const row = await db.prepare(`SELECT count(*) AS n FROM ${table}`).first();
  return Number(row?.n ?? 0);
}

async function snapshot(db: D1Sqlite, owner: string) {
  const personaDoc = await db.prepare('SELECT body,digest,version FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot=?')
    .bind(owner, 'persona', '').first();
  const head = await db.prepare('SELECT version FROM noa_v3_head WHERE owner_id=?').bind(owner).first();
  return {
    personaDoc,
    headVersion: head?.version,
    tx: await tableCount(db, 'noa_v3_tx'),
    events: await tableCount(db, 'noa_v3_event'),
    collections: await tableCount(db, 'noa_v3_collection_item')
  };
}

test('A1: correct personaId reads and updates; wrong personaId read is rejected', async () => {
  const s = await setup();
  try {
    const loaded = await personaLoadV3(s.db, s.owner, { personaId: 'noa' });
    assert.equal(loaded.ok, true, JSON.stringify(loaded));
    assert.equal(loaded.data.personaId, 'noa');

    const wrong = await personaLoadV3(s.db, s.owner, { personaId: 'not-noa' });
    assert.equal(wrong.ok, false, JSON.stringify(wrong));
    assert.equal(wrong.code, 'scope_mismatch');
    assert.equal(wrong.details.actual, 'noa');

    const wrongPart = await personaLoadV3(s.db, s.owner, { personaId: 'not-noa', part: 'identity' });
    assert.equal(wrongPart.ok, false, JSON.stringify(wrongPart));
    assert.equal(wrongPart.code, 'scope_mismatch');

    const updated = await personaUpdateV3(s.db, s.owner, {
      personaId: 'noa', expectedRevision: loaded.data.revision,
      patch: { parts: { preferences: { confirmed: ['quiet tea'], pending: [], sources: [] } } },
      idempotencyKey: 'AMEND-A1-OK'
    });
    assert.equal(updated.ok, true, JSON.stringify(updated));
    assert.equal(updated.data.personaId, 'noa');
    assert.equal(updated.data.persona.parts.preferences.confirmed[0], 'quiet tea');
  } finally { s.close(); }
});

test('A1: wrong personaId write is rejected with no receipt, tx or collection side effects', async () => {
  const s = await setup();
  try {
    const loaded = await personaLoadV3(s.db, s.owner, {});
    const before = await snapshot(s.db, s.owner);
    const rejected = await personaUpdateV3(s.db, s.owner, {
      personaId: 'not-noa', expectedRevision: loaded.data.revision,
      patch: { parts: { preferences: { confirmed: ['wrong'], pending: [], sources: [] } } },
      idempotencyKey: 'AMEND-A1-BAD'
    });
    assert.equal(rejected.ok, false, JSON.stringify(rejected));
    assert.equal(rejected.code, 'scope_mismatch');
    assert.deepEqual(await snapshot(s.db, s.owner), before);
  } finally { s.close(); }
});

test('A2: identity/protocol/boundaries/relationship reject null, empty and wrong-type values', async () => {
  const s = await setup();
  try {
    const loaded = await personaLoadV3(s.db, s.owner, {});
    const revision = loaded.data.revision;
    const fields = ['identity', 'protocol', 'boundaries', 'relationship'];
    const invalidValues = [null, {}, 'bad', []];
    for (const field of fields) {
      for (let i = 0; i < invalidValues.length; i++) {
        const before = await snapshot(s.db, s.owner);
        const rejected = await personaUpdateV3(s.db, s.owner, {
          personaId: 'noa', expectedRevision: revision,
          patch: { parts: { [field]: invalidValues[i] } },
          idempotencyKey: `AMEND-A2-${field}-${i}`
        });
        assert.equal(rejected.ok, false, JSON.stringify(rejected));
        assert.equal(rejected.code, 'invalid_arguments');
        assert.ok(Array.isArray(rejected.details?.invalid));
        assert.ok(rejected.details.invalid.includes(field === 'protocol' ? 'voice' : field));
        assert.deepEqual(await snapshot(s.db, s.owner), before);
      }
    }
  } finally { s.close(); }
});

test('A3: protected and undeclared top-level patch fields are rejected without writes', async () => {
  const s = await setup();
  try {
    const loaded = await personaLoadV3(s.db, s.owner, {});
    const protectedPatches = [
      { id: 'other' }, { domain: 'world' }, { revision: 99 }, { version: 99 },
      { persistentAcrossWorldlines: false }, { status: 'x' }, { unknownField: 'x' },
      { ledger: [] }, { memory: [] }
    ];
    for (let i = 0; i < protectedPatches.length; i++) {
      const before = await snapshot(s.db, s.owner);
      const rejected = await personaUpdateV3(s.db, s.owner, {
        personaId: 'noa', expectedRevision: loaded.data.revision,
        patch: protectedPatches[i], idempotencyKey: `AMEND-A3-${i}`
      });
      assert.equal(rejected.ok, false, JSON.stringify(rejected));
      assert.equal(rejected.code, 'invalid_arguments');
      assert.ok(Array.isArray(rejected.details?.rejected));
      assert.equal(rejected.details.rejected[0], Object.keys(protectedPatches[i])[0]);
      assert.deepEqual(await snapshot(s.db, s.owner), before);
    }
  } finally { s.close(); }
});

test('A1/A3: valid protocol alias writes canonical voice and MCP schema requires personaId', async () => {
  const s = await setup();
  try {
    const loaded = await personaLoadV3(s.db, s.owner, {});
    const protocol = { ...loaded.data.core.protocol, style: '严谨、克制' };
    const updated = await personaUpdateV3(s.db, s.owner, {
      personaId: 'noa', expectedRevision: loaded.data.revision,
      patch: { parts: { protocol } }, idempotencyKey: 'AMEND-ALIAS-OK'
    });
    assert.equal(updated.ok, true, JSON.stringify(updated));
    assert.equal(updated.data.persona.parts.voice.style, '严谨、克制');
    assert.equal(updated.data.persona.parts.protocol, undefined);

    const listReq = new Request('https://sites.local/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': s.owner },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    });
    const listed: any = await (await worker.fetch(listReq, s.env, {})).json();
    const tool = listed.result.tools.find((t: any) => t.name === 'persona_manage');
    assert.ok(tool, 'persona_manage must be exposed');
    assert.equal(listed.result.tools.some((t: any) => t.name === 'persona_update'), false);
    assert.ok(tool.inputSchema.properties.personaId, 'personaId must be declared for op=update');
    assert.ok(tool.inputSchema.required.includes('op'));
  } finally { s.close(); }
});
