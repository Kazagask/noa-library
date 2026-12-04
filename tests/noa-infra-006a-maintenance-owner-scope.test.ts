import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { hashText } from '../packages/core/shared.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate } from '../apps/sites/src/storage-v3.js';
import { personaSourceFingerprint } from '../apps/sites/src/persona-migration.js';
import worker from '../apps/sites/src/worker.js';

const SITES = join(process.cwd(), 'apps', 'sites');
const REPAIR_OWNER = 'sites-repair-identity';
const RECOVERY_OWNER = 'd1-recovery-owner';
const OTHER_OWNER = 'unrelated-owner';
const REPAIR_SECRET = 'infra006a-secret';
const PERSONA_SECRET = 'infra006b-persona-secret';
const CAMPAIGN = 'SAVE-481-SYNTHETIC';
const SESSION_ID = 'infra006a-session';

const clone = value => JSON.parse(JSON.stringify(value));

function fixtureWithDecisions() {
  // Public synthetic fixture; never substituted for the verified SAVE-481 source fingerprint.
  const fixture = clone(JSON.parse(readFileSync(join(process.cwd(), 'tests', 'fixtures', 'r1550-persona.json'), 'utf8')));
  fixture.persona.id = 'noa';
  fixture.binding.id = 'noa';
  fixture.binding.parts.importedProfile.group_role ??= 'SYNTHETIC-NARRATIVE-IDENTITY';
  fixture.binding.parts.importedProfile.reward_flags ??= ['REUNION-01', 'SYNTHETIC-CAMPAIGN-REWARD'];
  return fixture;
}

async function seedV3(db, owner, docs = []) {
  await promoteVault(db, owner, { dryRun: false }, null, initialVault());
  await promoteV3AndActivate(db, owner, initialVault());
  for (const [family, value] of docs) {
    const body = JSON.stringify(value);
    await db.prepare('INSERT OR REPLACE INTO noa_v3_doc VALUES (?,?,?,?,?,?)')
      .bind(owner, family, '', 0, body, hashText(body)).run();
  }
}

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'noa-infra006a-'));
  const db = new D1Sqlite(join(dir, 'infra006a.sqlite'));
  applyMigrations(db, SITES);
  const fixture = fixtureWithDecisions();
  // The authenticated repair identity deliberately has no V3 Head/Authority.
  // V3 authority exists only on the fixed recovery data owner.
  await seedV3(db, RECOVERY_OWNER, [['persona', fixture.persona], [`persona:${CAMPAIGN}`, fixture.binding]]);
  await seedV3(db, OTHER_OWNER, [['persona', { id: 'noa', status: 'SENTINEL-OTHER-OWNER' }]]);
  await db.prepare('INSERT OR REPLACE INTO noa_v3_revision VALUES (?,?,?,?,?,?,?)')
    .bind(RECOVERY_OWNER, CAMPAIGN, 'wl-main', 1550, 876, 657, 'infra006a-anchor').run();
  const manifest = {
    format: 'noa-recovery-manifest', version: 1,
    ownerMapping: { target: RECOVERY_OWNER, env: 'NOA_RECOVERY_OWNER' },
    batches: [], evidence: { revision: 1550, rngCursor: 657, counts: {}, tableHashes: {} }
  };
  await db.prepare('INSERT OR REPLACE INTO noa_recovery_session VALUES (?,?,?,?,?,?,?,?,?,?,NULL)')
    .bind(RECOVERY_OWNER, SESSION_ID, 'a'.repeat(64), JSON.stringify(manifest), 'pushing', 0, 0, 0, 0, '2026-12-03T00:00:00.000Z').run();
  const env = {
    DB: db, NOA_REPAIR_OWNER: REPAIR_OWNER, NOA_REPAIR_SECRET: REPAIR_SECRET,
    NOA_PERSONA_MIGRATION_SECRET: PERSONA_SECRET,
    NOA_RECOVERY_MODE: 'isolated', NOA_RECOVERY_OWNER: RECOVERY_OWNER,
    NOA_ALLOW_LEGACY_GOVERNANCE: '0'
  };
  let id = 0;
  const callTool = async (activeEnv, user, name, args = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (user !== null) headers['oai-authenticated-user-id'] = user;
    const req = new Request('https://sites.local/mcp', {
      method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })
    });
    const json: any = await (await worker.fetch(req, activeEnv, {})).json();
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  const maintenance = async (input, options: any = {}) => {
    const activeEnv = options.env ?? env;
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    const secret = options.secret === undefined ? PERSONA_SECRET : options.secret;
    if (secret !== null) headers['x-noa-persona-migration-secret'] = secret;
    const user = options.user === undefined ? REPAIR_OWNER : options.user;
    if (user !== null) headers['oai-authenticated-user-id'] = user;
    const req = new Request('https://sites.local/api/persona-migrate', {
      method: 'POST', headers, body: JSON.stringify(input)
    });
    const response = await worker.fetch(req, activeEnv, {});
    return { status: response.status, body: await response.json() };
  };
  return {
    db, env, fixture, callTool, maintenance,
    fingerprint: personaSourceFingerprint(fixture.binding, CAMPAIGN),
    close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); }
  };
}

const inputFor = (s, key, overrides = {}) => ({
  op: 'dry-run', campaignId: CAMPAIGN, expectedSourceVersion: 2,
  expectedSourceHash: s.fixture.binding.hash, expectedSourceFingerprint: s.fingerprint,
  expectedGlobalRevision: 1, idempotencyKey: key, ...overrides
});

async function readDoc(db, owner, family) {
  const row = await db.prepare('SELECT body FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot=?').bind(owner, family, '').first();
  return row ? JSON.parse(row.body) : null;
}

async function snapshot(db, owner) {
  const docs = await db.prepare('SELECT family,slot,version,body,digest FROM noa_v3_doc WHERE owner_id=? ORDER BY family,slot').bind(owner).all();
  const items = await db.prepare('SELECT campaign_id,worldline_id,collection_id,item_key,body,digest,revision FROM noa_v3_collection_item WHERE owner_id=? ORDER BY campaign_id,worldline_id,collection_id,item_key').bind(owner).all();
  const head = await db.prepare('SELECT version FROM noa_v3_head WHERE owner_id=?').bind(owner).first();
  const tx = await db.prepare('SELECT idempotency_key,fingerprint,body FROM noa_v3_tx WHERE owner_id=? ORDER BY idempotency_key').bind(owner).all();
  return JSON.stringify({ docs: docs.results, items: items.results, head: head ?? null, tx: tx.results });
}

test('INFRA-006A dual owner: authenticated repair identity maps to fixed recovery data owner', async () => {
  const s = await setup();
  try {
    const repairHead = await s.db.prepare('SELECT version FROM noa_v3_head WHERE owner_id=?').bind(REPAIR_OWNER).first();
    assert.equal(repairHead ?? null, null);
    const repairPointer = await s.db.prepare('SELECT target FROM noa_authority_pointer WHERE owner_id=?').bind(REPAIR_OWNER).first();
    assert.equal(repairPointer ?? null, null);
    const recoveryHead = await s.db.prepare('SELECT version FROM noa_v3_head WHERE owner_id=?').bind(RECOVERY_OWNER).first();
    assert.ok(recoveryHead);
    const recoveryPointer = await s.db.prepare('SELECT target FROM noa_authority_pointer WHERE owner_id=?').bind(RECOVERY_OWNER).first();
    assert.equal(recoveryPointer?.target, 'v3');

    const read = await s.callTool(s.env, REPAIR_OWNER, 'persona_load', {});
    assert.equal(read.ok, true, JSON.stringify(read));
    assert.equal(read.data.id, 'noa');
    const status = await s.callTool(s.env, REPAIR_OWNER, 'recovery_status', { sessionId: SESSION_ID });
    assert.equal(status.ok, true, JSON.stringify(status));
    assert.equal(status.data.sessionId, SESSION_ID);

    const beforeRepair = await snapshot(s.db, REPAIR_OWNER);
    const beforeOther = await snapshot(s.db, OTHER_OWNER);
    const beforeRecovery = await snapshot(s.db, RECOVERY_OWNER);

    const migrateKey = 'INFRA006A-MIGRATE';
    const dry = await s.maintenance(inputFor(s, migrateKey));
    assert.equal(dry.status, 200, JSON.stringify(dry));
    assert.equal(dry.body.ok, true);
    assert.equal(dry.body.data.applied, false);
    assert.equal(await snapshot(s.db, RECOVERY_OWNER), beforeRecovery);
    assert.equal(await snapshot(s.db, REPAIR_OWNER), beforeRepair);
    assert.equal(await snapshot(s.db, OTHER_OWNER), beforeOther);

    const applied = await s.maintenance(inputFor(s, migrateKey, {
      op: 'apply', plan: dry.body.data.plan,
      owner: REPAIR_OWNER, ownerId: REPAIR_OWNER, dataOwner: REPAIR_OWNER
    }));
    assert.equal(applied.status, 200, JSON.stringify(applied));
    assert.equal(applied.body.ok, true, JSON.stringify(applied));
    assert.equal(applied.body.data.status, 'applied');
    assert.equal(applied.body.data.appliedRevision, 2);
    assert.equal((await readDoc(s.db, RECOVERY_OWNER, 'persona')).status, '正式人格；独立于 Campaign 与 Worldline 持久化');
    assert.equal((await readDoc(s.db, RECOVERY_OWNER, 'persona:migration:status')).status, 'applied');
    assert.equal(await readDoc(s.db, REPAIR_OWNER, 'persona:migration:status'), null);
    assert.equal(await readDoc(s.db, OTHER_OWNER, 'persona:migration:status'), null);
    assert.equal(await snapshot(s.db, REPAIR_OWNER), beforeRepair);
    assert.equal(await snapshot(s.db, OTHER_OWNER), beforeOther);

    const rolled = await s.maintenance(inputFor(s, migrateKey, {
      op: 'rollback', expectedGlobalRevision: applied.body.data.appliedRevision,
      owner: REPAIR_OWNER, dataOwner: REPAIR_OWNER
    }));
    assert.equal(rolled.status, 200, JSON.stringify(rolled));
    assert.equal(rolled.body.ok, true, JSON.stringify(rolled));
    assert.equal(rolled.body.data.status, 'rolled_back');
    assert.deepEqual(await readDoc(s.db, RECOVERY_OWNER, 'persona'), applied.body.data.previousDoc);
    assert.equal((await readDoc(s.db, RECOVERY_OWNER, 'persona:migration:status')).status, 'rolled_back');
    assert.equal(await snapshot(s.db, REPAIR_OWNER), beforeRepair);
    assert.equal(await snapshot(s.db, OTHER_OWNER), beforeOther);
  } finally { s.close(); }
});

test('INFRA-006A maintenance route rejects identity, secret, owner and isolation bypasses', async () => {
  const s = await setup();
  try {
    const wrongIdentity = await s.maintenance(inputFor(s, 'INFRA006A-WRONG-ID'), { user: OTHER_OWNER });
    assert.equal(wrongIdentity.status, 403);
    assert.equal(wrongIdentity.body.code, 'forbidden');
    const wrongSecret = await s.maintenance(inputFor(s, 'INFRA006A-WRONG-SECRET'), { secret: 'wrong' });
    assert.equal(wrongSecret.status, 403);
    assert.equal(wrongSecret.body.code, 'forbidden');
    const missingSecret = await s.maintenance(inputFor(s, 'INFRA006A-NO-SECRET'), { secret: null });
    assert.equal(missingSecret.status, 403);
    const noRecoveryOwner = await s.maintenance(inputFor(s, 'INFRA006A-NO-OWNER'), {
      env: { ...s.env, NOA_RECOVERY_OWNER: undefined }
    });
    assert.equal(noRecoveryOwner.status, 403);
    assert.equal(noRecoveryOwner.body.code, 'persona_migration_not_allowed');
    const notIsolated = await s.maintenance(inputFor(s, 'INFRA006A-NOT-ISOLATED'), {
      env: { ...s.env, NOA_RECOVERY_MODE: 'live' }
    });
    assert.equal(notIsolated.status, 403);
    assert.equal(notIsolated.body.code, 'persona_migration_not_allowed');

    const serviceAccess = await s.maintenance(inputFor(s, 'INFRA006A-SERVICE'), { user: null });
    assert.equal(serviceAccess.status, 200, JSON.stringify(serviceAccess));
    assert.equal(serviceAccess.body.ok, true);
    assert.equal(serviceAccess.body.data.applied, false);
  } finally { s.close(); }
});

test('INFRA-006B credentials are route-scoped and cannot cross maintenance routes', async () => {
  const s = await setup();
  try {
    const beforeRepair = await snapshot(s.db, REPAIR_OWNER);
    const beforeRecovery = await snapshot(s.db, RECOVERY_OWNER);
    const beforeOther = await snapshot(s.db, OTHER_OWNER);

    const post = async (path: string, headers: Record<string, string>, body: unknown) => {
      const req = new Request(`https://sites.local${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': REPAIR_OWNER, ...headers },
        body: JSON.stringify(body)
      });
      const response = await worker.fetch(req, s.env, {});
      return { status: response.status, body: await response.json() };
    };

    const legacyOnPersona = await post('/api/persona-migrate', { 'x-noa-repair-secret': REPAIR_SECRET }, inputFor(s, 'INFRA006B-LEGACY-CROSS'));
    assert.equal(legacyOnPersona.status, 403, JSON.stringify(legacyOnPersona));
    assert.equal(legacyOnPersona.body.code, 'forbidden');

    const personaOnRepair = await post('/api/repair-authority', { 'x-noa-persona-migration-secret': PERSONA_SECRET }, { action: 'apply' });
    assert.equal(personaOnRepair.status, 403, JSON.stringify(personaOnRepair));
    assert.equal(personaOnRepair.body.code, 'forbidden');

    const personaOnMigration = await post('/api/migrate-save-481', { 'x-noa-persona-migration-secret': PERSONA_SECRET }, { verify: true });
    assert.equal(personaOnMigration.status, 403, JSON.stringify(personaOnMigration));

    const personaOnMachine = await post('/api/maintenance', { 'x-noa-persona-migration-secret': PERSONA_SECRET }, { op: 'recovery_status', args: { sessionId: SESSION_ID } });
    assert.equal(personaOnMachine.status, 403, JSON.stringify(personaOnMachine));
    assert.equal(personaOnMachine.body.code, 'forbidden');

    const validPersona = await s.maintenance(inputFor(s, 'INFRA006B-VALID-CROSS'));
    assert.equal(validPersona.status, 200, JSON.stringify(validPersona));
    assert.equal(validPersona.body.ok, true);
    assert.equal(validPersona.body.data.applied, false);

    const read = await s.callTool(s.env, REPAIR_OWNER, 'persona_load', {});
    assert.equal(read.ok, true);
    assert.equal(await snapshot(s.db, REPAIR_OWNER), beforeRepair);
    assert.equal(await snapshot(s.db, RECOVERY_OWNER), beforeRecovery);
    assert.equal(await snapshot(s.db, OTHER_OWNER), beforeOther);
  } finally { s.close(); }
});

test('INFRA-006B legacy repair routes reject apply and verify without NOA_REPAIR_SECRET', async () => {
  const s = await setup();
  try {
    const env = { ...s.env, NOA_REPAIR_SECRET: undefined };
    for (const action of ['apply', 'verify']) {
      const req = new Request('https://sites.local/api/repair-authority', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-noa-repair-secret': REPAIR_SECRET,
          'oai-authenticated-user-id': REPAIR_OWNER
        },
        body: JSON.stringify({ action })
      });
      const response = await worker.fetch(req, env, {});
      assert.equal(response.status, 403);
      assert.equal((await response.json()).code, 'forbidden');
    }

    const beforeRepair = await snapshot(s.db, REPAIR_OWNER);
    const beforeRecovery = await snapshot(s.db, RECOVERY_OWNER);
    const beforeOther = await snapshot(s.db, OTHER_OWNER);
    const dry = await s.maintenance(inputFor(s, 'INFRA006B-NO-LEGACY-SECRET'), { env });
    assert.equal(dry.status, 200, JSON.stringify(dry));
    assert.equal(dry.body.ok, true);
    assert.equal(dry.body.data.applied, false);
    assert.equal(await snapshot(s.db, REPAIR_OWNER), beforeRepair);
    assert.equal(await snapshot(s.db, RECOVERY_OWNER), beforeRecovery);
    assert.equal(await snapshot(s.db, OTHER_OWNER), beforeOther);
  } finally { s.close(); }
});
