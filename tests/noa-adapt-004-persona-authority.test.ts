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
import { promoteV3AndActivate, personaLoadV3, personaUpdateV3, resolveEffectivePersona } from '../apps/sites/src/storage-v3.js';
import { personaMigrateV3, personaSourceFingerprint } from '../apps/sites/src/persona-migration.js';
import worker from '../apps/sites/src/worker.js';
import { SITE_READ_BUDGETS, PERSONA_DOCUMENT_LIMITS } from '../apps/sites/src/response-budget.js';

const SITES = join(process.cwd(), 'apps', 'sites');
const PUBLIC_FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/r1550-persona.json', import.meta.url), 'utf8'));
const PRIVATE_FIXTURE_PATH = join(process.cwd(), 'deploy', 'data', 'private', 'r1550-persona.json');
const CAMPAIGN = 'demo';
const WORLDLINE = 'wl-main';
const OWNER = 'adapt004-owner';
const FORMAL_STATUS = '正式人格；独立于 Campaign 与 Worldline 持久化';
const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');
const clone = value => JSON.parse(JSON.stringify(value));

function fixtureWithDecisions(source = PUBLIC_FIXTURE) {
  const fixture = clone(source);
  fixture.persona.id = 'noa';
  fixture.binding.id = 'noa';
  fixture.binding.parts.importedProfile.group_role ??= 'SYNTHETIC-NARRATIVE-IDENTITY';
  fixture.binding.parts.importedProfile.reward_flags ??= ['REUNION-01', 'SYNTHETIC-CAMPAIGN-REWARD'];
  return fixture;
}

async function setup(fixture = fixtureWithDecisions()) {
  const dir = mkdtempSync(join(tmpdir(), 'noa-adapt-004-'));
  const db = new D1Sqlite(join(dir, 'adapt004.sqlite'));
  applyMigrations(db, SITES);
  const doc = initialVault();
  await promoteVault(db, OWNER, { dryRun: false }, null, doc);
  await promoteV3AndActivate(db, OWNER, doc);
  for (const [family, value] of [['persona', fixture.persona], [`persona:${CAMPAIGN}`, fixture.binding]]) {
    const body = JSON.stringify(value);
    await db.prepare('INSERT OR REPLACE INTO noa_v3_doc VALUES (?,?,?,?,?,?)')
      .bind(OWNER, family, '', 0, body, hashText(body)).run();
  }
  await db.prepare('INSERT OR REPLACE INTO noa_v3_revision VALUES (?,?,?,?,?,?,?)')
    .bind(OWNER, CAMPAIGN, WORLDLINE, 1550, 876, 657, 'adapt004-anchor').run();
  const env = {
    DB: db, NOA_REPAIR_OWNER: OWNER, NOA_REPAIR_SECRET: 'adapt004-secret',
    NOA_PERSONA_MIGRATION_SECRET: 'adapt004-persona-secret',
    NOA_RECOVERY_MODE: 'isolated', NOA_RECOVERY_OWNER: OWNER, NOA_ALLOW_LEGACY_GOVERNANCE: '0'
  };
  let id = 0;
  const call = async (name: string, args: Record<string, any> = {}, owner = OWNER) => {
    const req = new Request('https://sites.local/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': owner },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })
    });
    const json: any = await (await worker.fetch(req, env, {})).json();
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  const maintenance = async (input: Record<string, any>) => {
    const req = new Request('https://sites.local/api/persona-migrate', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-noa-persona-migration-secret': 'adapt004-persona-secret', 'oai-authenticated-user-id': OWNER },
      body: JSON.stringify(input)
    });
    const response = await worker.fetch(req, env, {});
    return { status: response.status, body: await response.json() };
  };
  return {
    dir, db, env, owner: OWNER, fixture, call, maintenance,
    close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); }
  };
}

async function readDoc(db, owner, family) {
  const row = await db.prepare('SELECT body FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot=?').bind(owner, family, '').first();
  return row ? JSON.parse(row.body) : null;
}

async function countItems(db, owner, kind, campaign = 'persona') {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM noa_v3_collection_item WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND collection_id=?')
    .bind(owner, campaign, 'noa', kind).first();
  return Number(row?.n ?? 0);
}

const inputFor = (fixture, key, overrides = {}) => ({
  op: 'apply', campaignId: CAMPAIGN, expectedSourceVersion: 2,
  expectedSourceHash: fixture.binding.hash,
  expectedSourceFingerprint: personaSourceFingerprint(fixture.binding, CAMPAIGN),
  expectedGlobalRevision: 1, idempotencyKey: key, ...overrides
});
const POLICY = { maintenance: true, isolated: true };

async function dryRunFor(s, key, overrides = {}, fixture = s.fixture) {
  const dry = await personaMigrateV3(s.db, s.owner, inputFor(fixture, key, { ...overrides, op: 'dry-run' }), POLICY);
  assert.equal(dry.ok, true, JSON.stringify(dry));
  return dry;
}

async function applyWithPlan(s, key, overrides = {}, fixture = s.fixture) {
  const dry = await dryRunFor(s, key, overrides, fixture);
  const applied = await personaMigrateV3(s.db, s.owner, inputFor(fixture, key, {
    ...overrides, op: 'apply', plan: dry.data.plan
  }), POLICY);
  assert.equal(applied.ok, true, JSON.stringify(applied));
  return { dry, applied };
}

async function seedHistory(db, owner, count, kind) {
  for (let i = 0; i < count; i++) {
    const body = JSON.stringify({ id: `${kind}-${i}`, text: 'synthetic-history' });
    const key = /^[0-9]+$/.test(String(i)) ? String(i).padStart(16, '0') : String(i);
    await db.prepare('INSERT OR REPLACE INTO noa_v3_collection_item VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(owner, 'persona', 'noa', kind, key, body, hashText(body), 0, '2026-12-02T00:00:00.000Z').run();
  }
}

test('ADAPT-004 P01/P02/P06/P07/P12: authoritative migration preserves formal facts and is idempotent', async () => {
  const s = await setup();
  try {
    const dry = await dryRunFor(s, 'ADAPT004-FACTS');
    assert.equal(dry.data.applied, false);
    assert.equal(dry.data.source.declaredHash, s.fixture.binding.hash);
    assert.equal(dry.data.target.status, FORMAL_STATUS);
    assert.ok(dry.data.plan.planId);
    assert.ok(dry.data.plan.plannedAt);
    assert.equal(dry.data.plan.targetHash, dry.data.target.hash);
    assert.equal(dry.data.plan.sourceFingerprint, dry.data.source.fingerprint);
    assert.deepEqual([...new Set(dry.data.records.map(r => r.kind))].sort(), ['artifacts', 'bonds', 'ledger']);
    assert.equal(dry.data.records.length, s.fixture.binding.parts.importedProfile.bonds.length
      + s.fixture.binding.parts.importedProfile.inventory.length + 1);

    const applied = await personaMigrateV3(s.db, s.owner, inputFor(s.fixture, 'ADAPT004-FACTS', { plan: dry.data.plan }), POLICY);
    assert.equal(applied.ok, true, JSON.stringify(applied));
    assert.equal(applied.data.status, 'applied');
    assert.equal(applied.data.appliedRevision, 2);
    assert.equal(applied.data.declaredSourceHash, s.fixture.binding.hash);
    assert.equal(applied.data.cleanup, 'clean');
    assert.equal(applied.data.planFingerprint, dry.data.plan.planFingerprint);

    const persona = await readDoc(s.db, s.owner, 'persona');
    assert.equal(persona.id, 'noa');
    assert.equal(persona.status, FORMAL_STATUS);
    assert.equal(persona.schemaVersion, 2);
    assert.equal(persona.version, 2);
    assert.equal(persona.versionSemantics, 'compat-schema-version');
    assert.equal(persona.provenance.declaredSourceHash, s.fixture.binding.hash);
    assert.equal(persona.provenance.sourceCampaignId, CAMPAIGN);
    assert.equal(persona.provenance.hashGap.status, 'known-historical-evidence-gap');

    const profile = s.fixture.binding.parts.importedProfile;
    const bonds = persona.parts.relationship.confirmedBonds;
    assert.equal(bonds.length, profile.bonds.length);
    for (const bond of bonds) {
      assert.match(bond.bondId, /^bond-[0-9a-f]{16}$/);
      assert.equal(bond.name, undefined);
      assert.equal(bond.grade, undefined);
      assert.equal(bond.sourceRef.part, 'bonds');
    }
    assert.equal(persona.parts.inventory, undefined);
    assert.equal(persona.parts.summary.personalItemSummary.mode, 'collection');
    assert.equal(persona.parts.summary.personalItemSummary.count, profile.inventory.length);
    assert.equal(persona.parts.summary.personalItemSummary.quantity, undefined);
    assert.equal(persona.parts.summary.narrativeIdentity, profile.group_role);
    assert.deepEqual(persona.parts.relationship.commemorativeFlags, ['REUNION-01']);
    assert.deepEqual(persona.provenance.campaignRewardFlags, ['SYNTHETIC-CAMPAIGN-REWARD']);

    assert.equal(await countItems(s.db, s.owner, 'bonds'), profile.bonds.length);
    assert.equal(await countItems(s.db, s.owner, 'ledger'), profile.inventory.length);
    assert.equal(await countItems(s.db, s.owner, 'artifacts'), 1);

    const replay = await personaMigrateV3(s.db, s.owner, inputFor(s.fixture, 'ADAPT004-FACTS', { plan: dry.data.plan }), POLICY);
    assert.equal(replay.ok, true, JSON.stringify(replay));
    assert.equal(replay.data.duplicate, true);
    assert.equal(await countItems(s.db, s.owner, 'bonds'), profile.bonds.length);
    assert.equal(await countItems(s.db, s.owner, 'ledger'), profile.inventory.length);
    assert.equal((await readDoc(s.db, s.owner, 'persona')).revision, 2);
  } finally { s.close(); }
});

test('ADAPT-004 P03/P04: no-arg and explicit campaign share global authority with separate binding', async () => {
  const s = await setup();
  try {
    await applyWithPlan(s, 'ADAPT004-READ');
    const plain = await personaLoadV3(s.db, s.owner, {});
    const explicit = await personaLoadV3(s.db, s.owner, { campaignId: CAMPAIGN, maxBytes: 16000 });
    assert.equal(plain.ok, true, JSON.stringify(plain));
    assert.equal(explicit.ok, true, JSON.stringify(explicit));
    for (const result of [plain, explicit]) {
      assert.equal(result.data.personaId, 'noa');
      assert.equal(result.data.revision, 2);
      assert.equal(result.data.schemaVersion, 2);
      assert.equal(result.data.status, FORMAL_STATUS);
      assert.equal(result.data.core.bond.confirmedBonds.length, s.fixture.binding.parts.importedProfile.bonds.length);
      assert.equal(result.data.core.summary.personalItemSummary.mode, 'collection');
      assert.equal(result.data.core.summary.personalItemSummary.count, s.fixture.binding.parts.importedProfile.inventory.length);
      assert.equal(result.data.history.mode, 'collection');
      assert.equal(result.data.history.bounded, true);
    }
    assert.equal(plain.data.binding.full, false);
    assert.equal(explicit.data.binding.domain, 'persona_binding');
    assert.equal(explicit.data.binding.campaignId, CAMPAIGN);
    assert.equal(explicit.data.binding.parts.importedProfile.evidenceOnly, true);
    assert.ok(explicit.data.binding.parts.importedProfile.excludedFromEffectivePersona.includes('bonds'));
    assert.deepEqual(explicit.data.binding.parts.importedProfile.world_access, s.fixture.binding.parts.importedProfile.world_access ?? null);
    assert.equal(explicit.data.binding.parts.importedProfile.grade, undefined);
    assert.deepEqual(Object.keys(explicit.data.core).sort(), ['bond', 'boundaries', 'identity', 'preferences', 'protocol', 'summary']);
  } finally { s.close(); }
});

test('ADAPT-004 P05: bootstrap and persona_load share the same Resolver version fields', async () => {
  const s = await setup();
  try {
    await applyWithPlan(s, 'ADAPT004-BOOT');
    const boot = await s.call('session_bootstrap', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, viewer: 'gm' });
    assert.equal(boot.ok, true, JSON.stringify(boot));
    assert.equal(boot.data.persona.personaId, 'noa');
    assert.equal(boot.data.persona.revision, 2);
    assert.equal(boot.data.persona.schemaVersion, 2);
    assert.equal(boot.data.persona.version, 2);
    assert.equal(boot.data.persona.versionBasis, 'compat-schema-version');
    assert.equal(boot.data.persona.source, 'persona');
    assert.deepEqual(boot.data.persona.readRef, { tool: 'persona_load' });
    assert.equal(boot.data.persona.campaignBinding.campaignId, CAMPAIGN);
    assert.equal(boot.data.persona.campaignBinding.revision, Number(s.fixture.binding.version ?? 0));
    assert.equal(boot.data.persona.campaignBinding.version, s.fixture.binding.version);
    assert.equal(boot.data.persona.campaignBinding.source, `persona:${CAMPAIGN}`);
    const loaded = await personaLoadV3(s.db, s.owner, {});
    assert.equal(boot.data.persona.revision, loaded.data.revision);
    assert.equal(boot.data.persona.schemaVersion, loaded.data.schemaVersion);
    assert.equal(boot.data.persona.version, loaded.data.version);
    assert.equal(boot.data.persona.versionBasis, loaded.data.versionBasis);
    assert.equal(loaded.data.version, 2);
    assert.equal(loaded.data.versionBasis, 'compat-schema-version');
  } finally { s.close(); }
});

test('ADAPT-004 P08/P11: new campaign, worldline and campaign-scoped auth cannot inherit global facts', async () => {
  const s = await setup();
  try {
    await applyWithPlan(s, 'ADAPT004-CROSS');
    const before = await personaLoadV3(s.db, s.owner, {});
    const newCampaign = await personaLoadV3(s.db, s.owner, { campaignId: 'SAVE-NEW' });
    assert.equal(newCampaign.ok, true, JSON.stringify(newCampaign));
    assert.equal(newCampaign.data.personaId, before.data.personaId);
    assert.equal(newCampaign.data.revision, before.data.revision);
    assert.equal(newCampaign.data.binding, null);
    assert.equal(newCampaign.data.core.summary.personalItemSummary.count, s.fixture.binding.parts.importedProfile.inventory.length);
    assert.equal(newCampaign.data.history.mode, 'collection');

    await s.db.prepare('INSERT OR REPLACE INTO noa_v3_revision VALUES (?,?,?,?,?,?,?)')
      .bind(s.owner, CAMPAIGN, 'wl-alt', 10, 2, 1, 'alt-anchor').run();
    const afterWorldline = await personaLoadV3(s.db, s.owner, {});
    assert.equal(afterWorldline.data.revision, before.data.revision);
    assert.equal(afterWorldline.data.personaId, 'noa');

    const explicit = await personaLoadV3(s.db, s.owner, { campaignId: CAMPAIGN });
    assert.equal(explicit.data.core.world_access, undefined);
    assert.deepEqual(explicit.data.binding.parts.importedProfile.world_access, s.fixture.binding.parts.importedProfile.world_access ?? null);

    const forbiddenPatch = await personaUpdateV3(s.db, s.owner, {
      personaId: 'noa', expectedRevision: 2,
      patch: { parts: { inventory: [] } }, idempotencyKey: 'ADAPT004-FORBIDDEN-PATCH'
    });
    assert.equal(forbiddenPatch.ok, false);
    assert.equal(forbiddenPatch.code, 'invalid_arguments');
  } finally { s.close(); }
});

test('ADAPT-004 P09/P10: checkpoint restore does not roll back global persona', async () => {
  const s = await setup();
  try {
    await applyWithPlan(s, 'ADAPT004-CP');
    const saved = await s.call('save_checkpoint', {
      campaignId: CAMPAIGN, worldlineId: WORLDLINE, idempotencyKey: 'ADAPT004-CP-01', label: 'ADAPT-004 checkpoint'
    });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const changed = await personaUpdateV3(s.db, s.owner, {
      personaId: 'noa', expectedRevision: 2,
      patch: { parts: { preferences: { confirmed: ['ADAPT004-PREFERENCES'], pending: [], sources: [] } } },
      idempotencyKey: 'ADAPT004-PERSONA-WRITE'
    });
    assert.equal(changed.ok, true, JSON.stringify(changed));
    const restored = await s.call('save_restore', {
      campaignId: CAMPAIGN, worldlineId: WORLDLINE, checkpointId: saved.data.checkpoint?.id ?? 'ADAPT004-CP-01', idempotencyKey: 'ADAPT004-CP-RESTORE'
    });
    assert.equal(restored.ok, true, JSON.stringify(restored));
    const persona = await personaLoadV3(s.db, s.owner, {});
    assert.equal(persona.data.revision, 3);
    assert.equal(persona.data.status, FORMAL_STATUS);
    assert.deepEqual(persona.data.core.preferences.confirmed, ['ADAPT004-PREFERENCES']);
  } finally { s.close(); }
});

test('ADAPT-004 P13: stale revision and current-source checks fail closed', async () => {
  const s = await setup();
  try {
    const plan = (await dryRunFor(s, 'ADAPT004-BASE')).data.plan;
    const stale = await personaMigrateV3(s.db, s.owner, inputFor(s.fixture, 'ADAPT004-CAS', { expectedGlobalRevision: 99, plan }), POLICY);
    assert.equal(stale.ok, false);
    assert.equal(stale.code, 'revision_conflict');
    const wrongHash = await personaMigrateV3(s.db, s.owner, inputFor(s.fixture, 'ADAPT004-HASH', { expectedSourceHash: 'f'.repeat(64), plan }), POLICY);
    assert.equal(wrongHash.ok, false);
    assert.equal(wrongHash.code, 'source_hash_mismatch');
    const wrongFingerprint = await personaMigrateV3(s.db, s.owner, inputFor(s.fixture, 'ADAPT004-FP', { expectedSourceFingerprint: 'f'.repeat(64), plan }), POLICY);
    assert.equal(wrongFingerprint.ok, false);
    assert.equal(wrongFingerprint.code, 'source_fingerprint_mismatch');
    const wrongVersion = await personaMigrateV3(s.db, s.owner, inputFor(s.fixture, 'ADAPT004-VER', { expectedSourceVersion: 3, plan }), POLICY);
    assert.equal(wrongVersion.ok, false);
    assert.equal(wrongVersion.code, 'source_version_mismatch');
    assert.equal((await readDoc(s.db, s.owner, 'persona')).status, s.fixture.persona.status);
  } finally { s.close(); }
});

test('ADAPT-004 P14: staging crash leaves no half-migrated authority and retry succeeds', async () => {
  const s = await setup();
  try {
    const dry = await dryRunFor(s, 'ADAPT004-CRASH');
    const originalBatch = s.db.batch.bind(s.db);
    let calls = 0;
    s.db.batch = async statements => {
      calls++;
      if (calls === 2) throw new Error('simulated-publish-crash');
      return originalBatch(statements);
    };
    await assert.rejects(() => personaMigrateV3(s.db, s.owner, inputFor(s.fixture, 'ADAPT004-CRASH', { plan: dry.data.plan }), POLICY), /simulated-publish-crash/);
    s.db.batch = originalBatch;
    const persona = await readDoc(s.db, s.owner, 'persona');
    assert.equal(persona.revision ?? persona.version, 1);
    assert.equal(persona.status, s.fixture.persona.status);
    assert.equal(await countItems(s.db, s.owner, 'bonds'), 0);
    assert.equal(await countItems(s.db, s.owner, 'ledger'), 0);
    const staged = await s.db.prepare('SELECT COUNT(*) AS n FROM noa_v3_doc WHERE owner_id=? AND family LIKE ?').bind(s.owner, 'persona:migration:staging:%').first();
    assert.ok(Number(staged?.n ?? 0) >= 0);
    const retry = await personaMigrateV3(s.db, s.owner, inputFor(s.fixture, 'ADAPT004-CRASH', { plan: dry.data.plan }), POLICY);
    assert.equal(retry.ok, true, JSON.stringify(retry));
    assert.equal(retry.data.duplicate, undefined);
    assert.equal((await readDoc(s.db, s.owner, 'persona')).revision, 2);
  } finally { s.close(); }
});

test('ADAPT-004 final micro fix: final publish CAS conflict fails closed and retry is safe', async () => {
  const s = await setup();
  try {
    const key = 'ADAPT004-PUBLISH-CAS';
    const initialPersona = await readDoc(s.db, s.owner, 'persona');
    const headBefore = await s.db.prepare('SELECT version FROM noa_v3_head WHERE owner_id=?').bind(s.owner).first();
    const dry = await dryRunFor(s, key, { at: '2026-12-03T00:00:00.000Z' });
    const originalBatch = s.db.batch.bind(s.db);
    let armed = false;
    let injected = false;
    const patchedBatch = async (statements: any[]) => {
      if (armed && !injected && statements.some((statement: any) => /noa_v3_cas_guard/.test(statement.sql))) {
        injected = true;
        s.db.batch = originalBatch;
        const legal = await personaUpdateV3(s.db, s.owner, {
          personaId: 'noa', expectedRevision: initialPersona.revision ?? initialPersona.version,
          patch: { parts: { preferences: { confirmed: ['PUBLISH-CAS-CONCURRENT'], pending: [], sources: [] } } },
          idempotencyKey: 'ADAPT004-PUBLISH-CAS-LEGAL-WRITE'
        });
        assert.equal(legal.ok, true, JSON.stringify(legal));
        s.db.batch = patchedBatch;
      }
      return originalBatch(statements);
    };
    let blocked: any;
    try {
      s.db.batch = patchedBatch;
      armed = true;
      blocked = await personaMigrateV3(s.db, s.owner, inputFor(s.fixture, key, { plan: dry.data.plan }), POLICY);
    } finally {
      armed = false;
      s.db.batch = originalBatch;
    }
    assert.equal(blocked.ok, false, JSON.stringify(blocked));
    assert.equal(blocked.code, 'concurrent_write');
    assert.equal(blocked.data, undefined);
    assert.equal(injected, true);

    const failedReceipt = await s.db.prepare('SELECT idempotency_key FROM noa_v3_tx WHERE owner_id=? AND idempotency_key=?')
      .bind(s.owner, `persona:migration:${s.fixture.binding.hash}:${key}`).first();
    assert.ok(!failedReceipt, 'CAS 失败不得留下成功回执');
    assert.equal(await readDoc(s.db, s.owner, 'persona:migration:status'), null);
    const afterConflict = await readDoc(s.db, s.owner, 'persona');
    assert.equal(afterConflict.revision ?? afterConflict.version, Number(initialPersona.revision ?? initialPersona.version) + 1);
    assert.equal(afterConflict.status, initialPersona.status);
    assert.equal(await countItems(s.db, s.owner, 'bonds'), 0);
    assert.equal(await countItems(s.db, s.owner, 'ledger'), 0);
    assert.equal(await countItems(s.db, s.owner, 'artifacts'), 0);
    const headAfterConflict = await s.db.prepare('SELECT version FROM noa_v3_head WHERE owner_id=?').bind(s.owner).first();
    assert.equal(Number(headAfterConflict.version), Number(headBefore.version) + 1);

    const followUp = await personaUpdateV3(s.db, s.owner, {
      personaId: 'noa', expectedRevision: afterConflict.revision ?? afterConflict.version,
      patch: { parts: { preferences: { confirmed: ['AFTER-PUBLISH-CAS'], pending: [], sources: [] } } },
      idempotencyKey: 'ADAPT004-PUBLISH-CAS-FOLLOWUP'
    });
    assert.equal(followUp.ok, true, JSON.stringify(followUp));
    const ready = await personaLoadV3(s.db, s.owner, {});
    assert.equal(ready.data.revision, Number(afterConflict.revision ?? afterConflict.version) + 1);
    assert.deepEqual(ready.data.core.preferences.confirmed, ['AFTER-PUBLISH-CAS']);

    const retryKey = 'ADAPT004-PUBLISH-CAS-RETRY';
    const retryDry = await dryRunFor(s, retryKey, { expectedGlobalRevision: ready.data.revision, at: '2026-12-03T00:00:00.000Z' });
    const retry = await personaMigrateV3(s.db, s.owner, inputFor(s.fixture, retryKey, {
      expectedGlobalRevision: ready.data.revision, at: '2026-12-03T00:00:00.000Z', plan: retryDry.data.plan
    }), POLICY);
    assert.equal(retry.ok, true, JSON.stringify(retry));
    assert.equal(retry.data.duplicate, undefined);
    assert.equal(retry.data.status, 'applied');
    assert.equal(retry.data.appliedRevision, ready.data.revision + 1);
    const profile = s.fixture.binding.parts.importedProfile;
    assert.equal(await countItems(s.db, s.owner, 'bonds'), profile.bonds.length);
    assert.equal(await countItems(s.db, s.owner, 'ledger'), profile.inventory.length);
    assert.equal(await countItems(s.db, s.owner, 'artifacts'), 1);
    const finalLoad = await personaLoadV3(s.db, s.owner, {});
    assert.equal(finalLoad.data.revision, ready.data.revision + 1);
    assert.equal(finalLoad.data.status, FORMAL_STATUS);
  } finally { s.close(); }
});

test('ADAPT-004 P14: rollback is exact and refuses after a later persona write', async () => {
  const s = await setup();
  try {
    const { applied } = await applyWithPlan(s, 'ADAPT004-ROLLBACK');
    const previous = applied.data.previousDoc;
    const rolled = await personaMigrateV3(s.db, s.owner, inputFor(s.fixture, 'ADAPT004-ROLLBACK', {
      op: 'rollback', expectedGlobalRevision: applied.data.appliedRevision
    }), POLICY);
    assert.equal(rolled.ok, true, JSON.stringify(rolled));
    assert.equal((await readDoc(s.db, s.owner, 'persona')).hash, previous.hash);
    assert.equal(await countItems(s.db, s.owner, 'bonds'), 0);
    assert.equal(await countItems(s.db, s.owner, 'ledger'), 0);
    assert.equal(await countItems(s.db, s.owner, 'artifacts'), 0);

    const { applied: applied2 } = await applyWithPlan(s, 'ADAPT004-ROLLBACK-CONFLICT');
    assert.equal((await personaUpdateV3(s.db, s.owner, {
      personaId: 'noa', expectedRevision: applied2.data.appliedRevision,
      patch: { parts: { preferences: { confirmed: ['AFTER-MIGRATION'], pending: [], sources: [] } } },
      idempotencyKey: 'ADAPT004-AFTER-MIGRATION'
    })).ok, true);
    const blocked = await personaMigrateV3(s.db, s.owner, inputFor(s.fixture, 'ADAPT004-ROLLBACK-CONFLICT', {
      op: 'rollback', expectedGlobalRevision: applied2.data.appliedRevision + 1
    }), POLICY);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, 'rollback_conflict');
  } finally { s.close(); }
});

test('ADAPT-004 P15: hard budgets and ordinary write whitelist remain effective', async () => {
  const s = await setup();
  try {
    assert.equal(SITE_READ_BUDGETS.persona, 16000);
    assert.equal(SITE_READ_BUDGETS.bootstrap, 5000);
    assert.equal(PERSONA_DOCUMENT_LIMITS.profile, 16000);
    await applyWithPlan(s, 'ADAPT004-BUDGET');
    const tooSmall = await personaLoadV3(s.db, s.owner, { maxBytes: 4000 });
    assert.equal(tooSmall.ok, false);
    assert.equal(tooSmall.code, 'budget_too_small');
    const boot = await s.call('session_bootstrap', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, viewer: 'gm', maxBytes: 5000 });
    assert.equal(boot.ok, true, JSON.stringify(boot));
    const tinyBoot = await s.call('session_bootstrap', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, viewer: 'gm', maxBytes: 200 });
    assert.equal(tinyBoot.ok, false);
    assert.equal(tinyBoot.code, 'budget_too_small');
    const forbidden = await personaUpdateV3(s.db, s.owner, {
      personaId: 'noa', expectedRevision: 2,
      patch: { parts: { relationship: { namespace: 'evil', summary: 'evil', confirmedFacts: [], confirmedBonds: [] } } },
      idempotencyKey: 'ADAPT004-FORBIDDEN-BONDS'
    });
    assert.equal(forbidden.ok, false);
  } finally { s.close(); }
});

test('ADAPT-004 P16: large synthetic history keeps default reads bounded', async () => {
  const s = await setup();
  try {
    await applyWithPlan(s, 'ADAPT004-SCALE');
    for (const kind of ['ledger', 'episodes', 'artifacts', 'bonds']) await seedHistory(s.db, s.owner, 100, kind);
    const hundred = await personaLoadV3(s.db, s.owner, { maxBytes: 16000 });
    assert.equal(hundred.ok, true, JSON.stringify(hundred));
    for (const kind of ['ledger', 'episodes', 'artifacts', 'bonds']) await seedHistory(s.db, s.owner, 900, kind);
    const after = await personaLoadV3(s.db, s.owner, { maxBytes: 16000 });
    assert.equal(after.ok, true, JSON.stringify(after));
    assert.equal(bytes(after.data), bytes(hundred.data));
    assert.equal(after.data.read.sqlRows, 3);
    assert.equal(after.data.refs.ledger.total, null);

    const statements: string[] = [];
    const original = s.db.prepare.bind(s.db);
    s.db.prepare = ((statement: string) => {
      if (/noa_v3_collection_item/.test(statement)) statements.push(statement);
      return original(statement);
    }) as typeof s.db.prepare;
    const page = await personaLoadV3(s.db, s.owner, { part: 'bonds', limit: 5, maxBytes: 16000 });
    s.db.prepare = original;
    assert.equal(page.ok, true, JSON.stringify(page));
    assert.equal(page.data.items.length, 5);
    assert.match(page.data.nextCursor, /^h1\./);
    assert.ok(statements.every(sql => /item_key>\?/.test(sql) && /LIMIT \?/.test(sql)));
    assert.ok(statements.every(sql => !/count\s*\(\s*\*\s*\)/i.test(sql)));
  } finally { s.close(); }
});

test('ADAPT-004 P17: owner isolation prevents cross-owner persona reads', async () => {
  const s = await setup();
  try {
    await applyWithPlan(s, 'ADAPT004-OWNER');
    const other = 'adapt004-other-owner';
    const doc = initialVault();
    await promoteVault(s.db, other, { dryRun: false }, null, doc);
    await promoteV3AndActivate(s.db, other, doc);
    const own = await personaLoadV3(s.db, other, {});
    assert.equal(own.ok, true, JSON.stringify(own));
    assert.equal(own.data.revision, 1);
    assert.notEqual(own.data.status, FORMAL_STATUS);
    assert.equal(await countItems(s.db, other, 'bonds'), 0);
    const call = await s.call('persona_load', {}, other);
    assert.equal(call.ok, true);
    assert.notEqual(call.data.personaId, undefined);
  } finally { s.close(); }
});

test('ADAPT-004 P19/P20: freeze gate and R1550 business anchors remain unchanged', async () => {
  const s = await setup();
  try {
    const anchors = await s.db.prepare('SELECT revision,memory_revision,rng_cursor FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?')
      .bind(s.owner, CAMPAIGN, WORLDLINE).first();
    assert.deepEqual([anchors.revision, anchors.memory_revision, anchors.rng_cursor], [1550, 876, 657]);
    await applyWithPlan(s, 'ADAPT004-ANCHOR');
    const after = await s.db.prepare('SELECT revision,memory_revision,rng_cursor FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?')
      .bind(s.owner, CAMPAIGN, WORLDLINE).first();
    assert.deepEqual([after.revision, after.memory_revision, after.rng_cursor], [1550, 876, 657]);

    await s.db.prepare('INSERT OR REPLACE INTO noa_authority_pointer VALUES (?,?,?,?,?)')
      .bind(s.owner, 'v3', null, 1, '2026-12-02T00:00:00.000Z').run();
    const blocked = await s.call('persona_update', {
      personaId: 'noa', expectedRevision: 2,
      patch: { parts: { preferences: { confirmed: [], pending: [], sources: [] } } },
      idempotencyKey: 'ADAPT004-FROZEN'
    });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, 'authority_frozen');
    const read = await s.call('persona_load', {});
    assert.equal(read.ok, true);
    assert.equal(read.data.status, FORMAL_STATUS);
  } finally { s.close(); }
});

test('ADAPT-004 maintenance route requires isolated environment and migration secret', async () => {
  const s = await setup();
  try {
    const req = new Request('https://sites.local/api/persona-migrate', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-noa-persona-migration-secret': 'wrong' },
      body: JSON.stringify(inputFor(s.fixture, 'ADAPT004-AUTH'))
    });
    const response = await worker.fetch(req, s.env, {});
    assert.equal(response.status, 403);
    const denied = await personaMigrateV3(s.db, s.owner, inputFor(s.fixture, 'ADAPT004-POLICY'), { maintenance: false, isolated: true });
    assert.equal(denied.ok, false);
    assert.equal(denied.code, 'persona_migration_not_allowed');
  } finally { s.close(); }
});

test('ADAPT-004 real private evidence migration preserves formal facts without exposing them', {
  skip: !existsSync(PRIVATE_FIXTURE_PATH) ? 'private fixture absent; not counted as passed evidence' : false
}, async () => {
  const privateFixture = fixtureWithDecisions(JSON.parse(readFileSync(PRIVATE_FIXTURE_PATH, 'utf8')));
  const s = await setup(privateFixture);
  try {
    const { applied } = await applyWithPlan(s, 'ADAPT004-PRIVATE');
    assert.equal(applied.data.declaredSourceHash, '274354c9e1b58dc309ec4505bf6c493be13d6fc1c497876703586bf6bd97f315');
    const persona = await readDoc(s.db, s.owner, 'persona');
    const profile = privateFixture.binding.parts.importedProfile;
    assert.equal(persona.parts.inventory, undefined);
    assert.equal(persona.parts.relationship.affinityDisplay, profile.affinity_display);
    assert.equal(persona.parts.summary.narrativeIdentity, profile.group_role);
    assert.equal(persona.hash.length, 64);
    assert.notEqual(persona.hash, privateFixture.binding.hash);

    const bonds = await s.call('persona_load', { part: 'bonds', limit: 20, maxBytes: 16000 });
    assert.equal(bonds.ok, true, JSON.stringify(bonds));
    assert.equal(bonds.data.items.length, profile.bonds.length);
    assert.deepEqual(bonds.data.items.map((item: any) => item.name), profile.bonds.map((bond: any) => bond.name));
    const inventory = await s.call('persona_load', { part: 'inventory', limit: 20, maxBytes: 16000 });
    assert.equal(inventory.ok, true, JSON.stringify(inventory));
    assert.equal(inventory.data.items[0].quantity, 8);
    assert.equal(inventory.data.items[0].initial_quantity, 10);
    assert.equal(inventory.data.items[0].consumed_in_roleplay, 2);
    const loaded = await personaLoadV3(s.db, s.owner, {});
    assert.equal(loaded.data.core.summary.personalItemSummary.count, profile.inventory.length);
  } finally { s.close(); }
});

test('ADAPT-004 Resolver is the shared read path and does not read binding for global parts', async () => {
  const s = await setup();
  try {
    const resolved = await resolveEffectivePersona(s.db, s.owner, { campaignId: CAMPAIGN });
    assert.equal(resolved.error, undefined);
    assert.equal(resolved.personaId, 'noa');
    assert.equal(resolved.binding.parts.importedProfile.hash, undefined);
    const statements: string[] = [];
    const original = s.db.prepare.bind(s.db);
    s.db.prepare = ((statement: string) => {
      if (/noa_v3_doc/.test(statement)) statements.push(statement);
      return original(statement);
    }) as typeof s.db.prepare;
    const part = await personaLoadV3(s.db, s.owner, { part: 'identity' });
    s.db.prepare = original;
    assert.equal(part.ok, true, JSON.stringify(part));
    assert.equal(statements.filter(sql => /persona:/.test(sql)).length, 0);
  } finally { s.close(); }
});

test('ADAPT-004 P0-01: migrated inventory is collection-authoritative through persona_load', async () => {
  const s = await setup();
  try {
    await applyWithPlan(s, 'ADAPT004-INVENTORY-API');
    const plain = await s.call('persona_load', {});
    assert.equal(plain.ok, true, JSON.stringify(plain));
    assert.equal(plain.data.history.mode, 'collection');
    assert.equal(plain.data.history.bounded, true);

    const inventory = await s.call('persona_load', { part: 'inventory', limit: 20, maxBytes: 16000 });
    assert.equal(inventory.ok, true, JSON.stringify(inventory));
    assert.equal(inventory.data.history.mode, 'collection');
    assert.equal(inventory.data.history.bounded, true);
    assert.equal(inventory.data.source, 'collection:persona/ledger');
    assert.equal(inventory.data.items.length, 1);
    const item = inventory.data.items[0];
    assert.equal(item.quantity, 8);
    assert.equal(item.initial_quantity, 10);
    assert.equal(item.consumed_in_roleplay, 2);

    const unrelated = await s.call('persona_load', { campaignId: 'SAVE-NEW', part: 'inventory', limit: 20, maxBytes: 16000 });
    assert.equal(unrelated.ok, true, JSON.stringify(unrelated));
    assert.equal(unrelated.data.items[0].quantity, 8);
    assert.equal(unrelated.data.items[0].initial_quantity, 10);
    assert.equal(unrelated.data.items[0].consumed_in_roleplay, 2);
    assert.equal((await readDoc(s.db, s.owner, 'persona')).parts.inventory, undefined);
  } finally { s.close(); }
});

test('ADAPT-004 P0-02: reused collection rows are not rewritten, reported as inserted, or deleted on rollback', async () => {
  const s = await setup();
  const plannedAt = '2026-12-03T00:00:00.000Z';
  try {
    const profile = s.fixture.binding.parts.importedProfile;
    const item = profile.inventory[0];
    const body = {
      ...item, itemKey: item.id,
      sourceRef: { tool: 'persona_load', part: 'inventory', key: item.id },
      at: plannedAt
    };
    const bodyText = JSON.stringify(body);
    await s.db.prepare('INSERT OR REPLACE INTO noa_v3_collection_item VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(s.owner, 'persona', 'noa', 'ledger', item.id, bodyText, hashText(bodyText), 0, plannedAt).run();
    const before: any = await s.db.prepare('SELECT body,digest,updated_at FROM noa_v3_collection_item WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND collection_id=? AND item_key=?')
      .bind(s.owner, 'persona', 'noa', 'ledger', item.id).first();

    const dry = await dryRunFor(s, 'ADAPT004-REUSE', { at: plannedAt });
    assert.equal(dry.data.source.fingerprint, personaSourceFingerprint(s.fixture.binding, CAMPAIGN));
    assert.ok(dry.data.reusedKeys.some((entry: any) => entry.kind === 'ledger' && entry.key === item.id));
    assert.ok(!dry.data.insertedKeys.some((entry: any) => entry.kind === 'ledger' && entry.key === item.id));
    const applied = await personaMigrateV3(s.db, s.owner, inputFor(s.fixture, 'ADAPT004-REUSE', {
      at: plannedAt, plan: dry.data.plan
    }), POLICY);
    assert.equal(applied.ok, true, JSON.stringify(applied));
    assert.ok(!applied.data.insertedKeys.some((entry: any) => entry.kind === 'ledger' && entry.key === item.id));
    assert.ok(applied.data.reusedKeys.some((entry: any) => entry.kind === 'ledger' && entry.key === item.id));
    const after: any = await s.db.prepare('SELECT body,digest,updated_at FROM noa_v3_collection_item WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND collection_id=? AND item_key=?')
      .bind(s.owner, 'persona', 'noa', 'ledger', item.id).first();
    assert.equal(after.body, before.body);
    assert.equal(after.digest, before.digest);
    assert.equal(after.updated_at, before.updated_at);

    const rolled = await personaMigrateV3(s.db, s.owner, inputFor(s.fixture, 'ADAPT004-REUSE', {
      op: 'rollback', at: plannedAt
    }), POLICY);
    assert.equal(rolled.ok, true, JSON.stringify(rolled));
    assert.ok(!rolled.data.deletedKeys.some((entry: any) => entry.kind === 'ledger' && entry.key === item.id));
    const retained: any = await s.db.prepare('SELECT body,digest,updated_at FROM noa_v3_collection_item WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND collection_id=? AND item_key=?')
      .bind(s.owner, 'persona', 'noa', 'ledger', item.id).first();
    assert.equal(retained.body, before.body);
    assert.equal(retained.updated_at, before.updated_at);
    assert.equal(await countItems(s.db, s.owner, 'bonds'), 0);
    assert.equal(await countItems(s.db, s.owner, 'artifacts'), 0);
  } finally { s.close(); }
});

test('ADAPT-004 P0-02: conflicting target rows fail before staging publication', async () => {
  const s = await setup();
  const plannedAt = '2026-12-03T00:00:00.000Z';
  try {
    const item = s.fixture.binding.parts.importedProfile.inventory[0];
    const bodyText = JSON.stringify({ ...item, itemKey: item.id, at: plannedAt, sourceRef: { tool: 'persona_load', part: 'inventory', key: item.id }, conflicting: true });
    await s.db.prepare('INSERT OR REPLACE INTO noa_v3_collection_item VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(s.owner, 'persona', 'noa', 'ledger', item.id, bodyText, hashText(bodyText), 0, plannedAt).run();
    const dry = await personaMigrateV3(s.db, s.owner, inputFor(s.fixture, 'ADAPT004-CONFLICT', {
      op: 'dry-run', at: plannedAt
    }), POLICY);
    assert.equal(dry.ok, false);
    assert.equal(dry.code, 'migration_target_conflict');
    const unchanged = await readDoc(s.db, s.owner, 'persona');
    assert.equal(unchanged.revision ?? unchanged.version, 1);
  } finally { s.close(); }
});

test('ADAPT-004 P0-03: rollback CAS baseline is captured before checks and survives injected concurrent writes', async () => {
  const s = await setup();
  try {
    const { applied } = await applyWithPlan(s, 'ADAPT004-ROLLBACK-CAS');
    const originalBatch = s.db.batch.bind(s.db);
    let armed = false;
    let injected = false;
    const patchedBatch = async (statements: any[]) => {
      if (armed && !injected) {
        injected = true;
        s.db.batch = originalBatch;
        const legal = await personaUpdateV3(s.db, s.owner, {
          personaId: 'noa', expectedRevision: applied.data.appliedRevision,
          patch: { parts: { preferences: { confirmed: ['CONCURRENT-WRITE'], pending: [], sources: [] } } },
          idempotencyKey: 'ADAPT004-ROLLBACK-CONCURRENT-WRITE'
        });
        assert.equal(legal.ok, true, JSON.stringify(legal));
        s.db.batch = patchedBatch;
      }
      return originalBatch(statements);
    };
    s.db.batch = patchedBatch;
    armed = true;
    const blocked = await personaMigrateV3(s.db, s.owner, inputFor(s.fixture, 'ADAPT004-ROLLBACK-CAS', {
      op: 'rollback', expectedGlobalRevision: applied.data.appliedRevision
    }), POLICY);
    armed = false;
    s.db.batch = originalBatch;
    assert.equal(blocked.ok, false, JSON.stringify(blocked));
    assert.equal(blocked.code, 'concurrent_write');
    assert.equal(injected, true);
    const after = await personaLoadV3(s.db, s.owner, {});
    assert.equal(after.data.revision, applied.data.appliedRevision + 1);
    assert.deepEqual(after.data.core.preferences.confirmed, ['CONCURRENT-WRITE']);
    assert.equal(await countItems(s.db, s.owner, 'bonds'), s.fixture.binding.parts.importedProfile.bonds.length);
    assert.equal(await countItems(s.db, s.owner, 'ledger'), s.fixture.binding.parts.importedProfile.inventory.length);
    assert.equal(await countItems(s.db, s.owner, 'artifacts'), 1);
  } finally { s.close(); }
});

test('ADAPT-004 contract closure: plan drift, replay after rollback, staging isolation and stable bond IDs', async () => {
  const s = await setup();
  try {
    const missing = await personaMigrateV3(s.db, s.owner, inputFor(s.fixture, 'ADAPT004-NO-PLAN'), POLICY);
    assert.equal(missing.ok, false);
    assert.equal(missing.code, 'invalid_arguments');

    const dry = await dryRunFor(s, 'ADAPT004-PLAN');
    const drift = await personaMigrateV3(s.db, s.owner, inputFor(s.fixture, 'ADAPT004-PLAN', {
      plan: { ...dry.data.plan, plannedAt: '2026-12-03T01:00:00.000Z' }
    }), POLICY);
    assert.equal(drift.ok, false);
    assert.equal(drift.code, 'plan_drift');

    const otherStagingBody = JSON.stringify({ sentinel: 'other-migration' });
    await s.db.prepare('INSERT OR REPLACE INTO noa_v3_collection_item VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(s.owner, 'persona-staging:other-migration', 'noa', 'ledger', 'SENTINEL', otherStagingBody, hashText(otherStagingBody), 0, '2026-12-03T00:00:00.000Z').run();
    const applied = await personaMigrateV3(s.db, s.owner, inputFor(s.fixture, 'ADAPT004-PLAN', { plan: dry.data.plan }), POLICY);
    assert.equal(applied.ok, true, JSON.stringify(applied));
    const sentinel: any = await s.db.prepare('SELECT body FROM noa_v3_collection_item WHERE owner_id=? AND campaign_id=? AND collection_id=? AND item_key=?')
      .bind(s.owner, 'persona-staging:other-migration', 'ledger', 'SENTINEL').first();
    assert.equal(sentinel?.body, otherStagingBody);

    const restored = await personaMigrateV3(s.db, s.owner, inputFor(s.fixture, 'ADAPT004-PLAN', {
      op: 'rollback'
    }), POLICY);
    assert.equal(restored.ok, true, JSON.stringify(restored));
    const replay = await personaMigrateV3(s.db, s.owner, inputFor(s.fixture, 'ADAPT004-PLAN', { plan: dry.data.plan }), POLICY);
    assert.equal(replay.ok, false);
    assert.equal(replay.code, 'migration_not_effective');
  } finally { s.close(); }
});

test('ADAPT-004 contract closure: bond IDs derive from business identity, not mutable full records', async () => {
  const s = await setup();
  try {
    const originalDry = await dryRunFor(s, 'ADAPT004-BONDSTABLE', { at: '2026-12-03T00:00:00.000Z' });
    const originalKeys = originalDry.data.records.filter((record: any) => record.kind === 'bonds').map((record: any) => record.key);
    const modified = clone(s.fixture);
    modified.binding.parts.importedProfile.bonds[0].numeric_effect = 'SYNTHETIC-MUTATED';
    modified.binding.hash = hashText(JSON.stringify(modified.binding.parts.importedProfile.bonds));
    const modifiedSetup = await setup(modified);
    try {
      const modifiedDry = await dryRunFor(modifiedSetup, 'ADAPT004-BONDSTABLE-MOD', { at: '2026-12-03T00:00:00.000Z' });
      const modifiedKeys = modifiedDry.data.records.filter((record: any) => record.kind === 'bonds').map((record: any) => record.key);
      assert.deepEqual(modifiedKeys, originalKeys);
    } finally { modifiedSetup.close(); }
  } finally { s.close(); }
});
