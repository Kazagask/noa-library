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
import { promoteV3AndActivate, createWorldlineV3 } from '../apps/sites/src/storage-v3.js';
import { personaMigrateV3, personaSourceFingerprint } from '../apps/sites/src/persona-migration.js';
import worker from '../apps/sites/src/worker.js';

const PERSONA_FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/r1550-persona.json', import.meta.url), 'utf8'));
const PERSONA_POLICY = { maintenance: true, isolated: true };

const SITES = join(process.cwd(), 'apps', 'sites');
const OWNER = 'incident-owner';
const WL = 'wl-main';
const GODS = 'GODS';
const FADING = 'FADING-STARS';
const HEAD_SQL = 'SELECT version FROM noa_v3_head WHERE owner_id=?';

/**
 * Isolated QA reproduction on the real D1/SQLite adapter used by production.
 * No production D1, MCP endpoint or game state is touched.
 */
async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'noa-incident-001-'));
  const db = new D1Sqlite(join(dir, 'state.sqlite'));
  applyMigrations(db, SITES);
  const document = initialVault();
  const base = document.campaigns.demo;
  for (const [index, campaignId] of [GODS, FADING].entries()) {
    const snapshot = structuredClone(base.lines['wl-main']);
    snapshot.state = {
      ...snapshot.state,
      docId: `state-${campaignId}-main`, worldlineId: WL, revision: 137,
      worldId: campaignId.toLowerCase(),
      rng: { algorithm: 'mulberry32', seed: 20261206 + index, cursor: 26 }
    };
    snapshot.working = { ...snapshot.working, campaignId, worldlineId: WL, memoryRevision: 108 };
    snapshot.manifest = { ...snapshot.manifest, id: campaignId, title: campaignId, worldId: campaignId.toLowerCase() };
    document.campaigns[campaignId] = { manifest: snapshot.manifest, lines: { [WL]: snapshot } };
  }
  await promoteVault(db, OWNER, { dryRun: false }, null, document);
  await promoteV3AndActivate(db, OWNER, document, { frozen: false });
  const env = { DB: db, NOA_REPAIR_OWNER: OWNER, NOA_REPAIR_SECRET: 'incident-secret' };
  let id = 0;
  const callAs = async (caller: string | null, name: string, args: Record<string, any> = {}) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (caller) headers['oai-authenticated-user-id'] = caller;
    const request = new Request('https://sites.local/mcp', {
      method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })
    });
    const json: any = await (await worker.fetch(request, env, {})).json();
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  const revision = async (campaignId = FADING, worldlineId = WL) => {
    const row: any = await db.prepare('SELECT revision,memory_revision,rng_cursor FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?')
      .bind(OWNER, campaignId, worldlineId).first();
    return row;
  };
  return {
    dir, db, owner: OWNER, env, call: (name: string, args: Record<string, any> = {}) => callAs(OWNER, name, args),
    revision,
    close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); }
  };
}

type Session = Awaited<ReturnType<typeof setup>>;

/** Pause one request after it captured a stale head version, before its batch commits. */
function staleHeadGate(db: any) {
  const originalPrepare = db.prepare.bind(db);
  let armed = false;
  let hit = false;
  let reachedResolve!: () => void;
  let release!: () => void;
  const reached = new Promise<void>(resolve => { reachedResolve = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  let captured: any = null;
  db.prepare = (sql: string) => {
    const statement = originalPrepare(sql);
    if (sql !== HEAD_SQL || !armed || hit) return statement;
    hit = true;
    return {
      sql, params: [],
      bind(...params: any[]) {
        const bound = statement.bind(...params);
        return {
          async all() { return bound.all(); },
          async first() {
            captured = await bound.first();
            reachedResolve();
            await gate;
            return captured;
          },
          async run() { return bound.run(); }
        };
      },
      async all() { return statement.all(); },
      async first() { return statement.first(); },
      async run() { return statement.run(); }
    };
  };
  return {
    arm() { armed = true; },
    async wait() { await reached; },
    release() { armed = false; release(); db.prepare = originalPrepare; },
    captured: () => captured
  };
}

/** Pause one SQL read after it resolves, then resume only on release(). */
function onceSqlGate(db: any, match: (sql: string) => boolean) {
  const originalPrepare = db.prepare.bind(db);
  let armed = false;
  let hit = false;
  let reachedResolve!: () => void;
  let releaseResolve!: () => void;
  const reached = new Promise<void>(resolve => { reachedResolve = resolve; });
  const gate = new Promise<void>(resolve => { releaseResolve = resolve; });
  let captured: any = null;
  db.prepare = (sql: string) => {
    const statement = originalPrepare(sql);
    if (!armed || hit || !match(sql)) return statement;
    hit = true;
    const after = async (value: any) => {
      captured = value;
      reachedResolve();
      await gate;
      return value;
    };
    return {
      sql, params: [],
      bind(...params: any[]) {
        const bound = statement.bind(...params);
        return {
          async all() { return after(await bound.all()); },
          async first() { return after(await bound.first()); },
          async run() { return after(await bound.run()); }
        };
      },
      async all() { return after(await statement.all()); },
      async first() { return after(await statement.first()); },
      async run() { return after(await statement.run()); }
    };
  };
  return {
    arm() { armed = true; },
    disarm() { armed = false; },
    async wait() { await reached; },
    release() { releaseResolve(); db.prepare = originalPrepare; },
    captured: () => captured
  };
}

const authorityGate = (db: any) => onceSqlGate(db, sql => sql.includes('v3_generation,updated_at FROM noa_authority_pointer'));
const headGate = (db: any) => onceSqlGate(db, sql => sql === HEAD_SQL);
const txCount = (s: Session, key: string) => single(s, 'SELECT count(*) n FROM noa_v3_tx WHERE owner_id=? AND idempotency_key=?', s.owner, key);

async function preparePersonaMigration(s: Session, key = 'INC-PERSONA-MIG') {
  const fixture = structuredClone(PERSONA_FIXTURE);
  fixture.persona.id = 'noa';
  fixture.binding.id = 'noa';
  fixture.binding.parts.importedProfile.group_role ??= 'SYNTHETIC-NARRATIVE-IDENTITY';
  fixture.binding.parts.importedProfile.reward_flags ??= ['REUNION-01', 'SYNTHETIC-CAMPAIGN-REWARD'];
  for (const [family, value] of [['persona', fixture.persona], ['persona:demo', fixture.binding]]) {
    const body = JSON.stringify(value);
    await s.db.prepare('INSERT OR REPLACE INTO noa_v3_doc VALUES (?,?,?,?,?,?)')
      .bind(s.owner, family, '', 0, body, hashText(body)).run();
  }
  const currentRevision = Number(fixture.persona.revision ?? fixture.persona.version ?? 1);
  const base = {
    op: 'apply', campaignId: 'demo', expectedSourceVersion: 2,
    expectedSourceHash: fixture.binding.hash,
    expectedSourceFingerprint: personaSourceFingerprint(fixture.binding, 'demo'),
    expectedGlobalRevision: currentRevision, idempotencyKey: key
  };
  const dry = await personaMigrateV3(s.db, s.owner, { ...base, op: 'dry-run' }, PERSONA_POLICY);
  assert.equal(dry.ok, true, JSON.stringify(dry));
  return { fixture, base, dry, inputFor: (overrides: Record<string, any> = {}) => ({ ...base, ...overrides }) };
}

const roll = (campaignId: string, key: string, expectedRevision = 137, worldlineId = WL) => ({
  campaignId, worldlineId, skill: 3, difficulty: 2, expectedRevision, idempotencyKey: key
});
const stateCommit = (campaignId: string, key: string, expectedRevision = 137, worldlineId = WL) => ({
  campaignId, worldlineId, eventId: `ev-${key}`, idempotencyKey: key, expectedRevision,
  statePatch: { flags: { incident: key } }
});
const memory = (campaignId: string, key: string, worldlineId = WL) => ({
  campaignId, worldlineId, kind: 'entity', idempotencyKey: key,
  data: { id: `ent-${key}`, name: key, type: 'person', knownBy: ['*'] }
});
const personaPatch = (key: string, style: string, expectedRevision: number) => ({
  personaId: 'noa', expectedRevision, idempotencyKey: key,
  patch: { parts: { voice: { style } } }
});
const voiceStyle = (data: any) => data?.core?.voice?.style ?? data?.core?.protocol?.style;

const single = async (s: Session, sql: string, ...params: any[]) => (await s.db.prepare(sql).bind(...params).first()).n;
const residue = async (s: Session) => ({
  guard: await single(s, 'SELECT count(*) n FROM noa_v3_cas_guard'),
  head: (await s.db.prepare('SELECT version FROM noa_v3_head WHERE owner_id=?').bind(s.owner).first()).version
});

test('INC-01 single-campaign serial writes all succeed', async t => {
  const s = await setup();
  t.after(s.close);
  const a = await s.call('runtime_execute', roll(GODS, 'serial-roll-1'));
  assert.equal(a.ok, true, JSON.stringify(a));
  const b = await s.call('event_commit', stateCommit(GODS, 'serial-commit-1', 138));
  assert.equal(b.ok, true, JSON.stringify(b));
  const c = await s.call('memory_record', memory(GODS, 'serial-memory-1'));
  assert.equal(c.ok, true, JSON.stringify(c));
  const rev = await s.revision(GODS);
  assert.equal(rev.revision, 139);
  assert.equal(rev.memory_revision, 109);
  assert.equal(rev.rng_cursor, 27);
});

test('INC-02 same campaign concurrent writes report a semantic revision conflict and lose no update', async t => {
  const s = await setup();
  t.after(s.close);
  const gate = staleHeadGate(s.db);
  gate.arm();
  const pending = s.call('runtime_execute', roll(FADING, 'same-campaign-roll'));
  await gate.wait();
  const winner = await s.call('runtime_execute', roll(FADING, 'same-campaign-winner'));
  gate.release();
  assert.equal(winner.ok, true, JSON.stringify(winner));
  const loser = await pending;
  assert.equal(loser.ok, false, JSON.stringify(loser));
  assert.equal(loser.code, 'revision_conflict', 'scope conflict must be reported as revision_conflict, not masked by global CAS');
  const rev = await s.revision(FADING);
  assert.equal(rev.revision, 138);
  assert.equal(rev.rng_cursor, 27);
});

test('INC-03 different campaigns concurrent writes do not block each other', async t => {
  const s = await setup();
  t.after(s.close);
  const gate = staleHeadGate(s.db);
  gate.arm();
  const pendingGods = s.call('runtime_execute', roll(GODS, 'cross-gods-roll'));
  await gate.wait();
  const fading = await s.call('runtime_execute', roll(FADING, 'cross-fading-roll'));
  gate.release();
  const gods = await pendingGods;
  assert.equal(gods.ok, true, `GODS write blocked: ${JSON.stringify(gods)}`);
  assert.equal(fading.ok, true, `FADING-STARS write blocked: ${JSON.stringify(fading)}`);
  assert.equal((await s.revision(GODS)).rng_cursor, 27);
  assert.equal((await s.revision(FADING)).rng_cursor, 27);
});

test('INC-04 same campaign different worldlines are isolated', async t => {
  const s = await setup();
  t.after(s.close);
  const created = await createWorldlineV3(s.db, s.owner, { campaignId: FADING, from: WL, to: 'wl-alt' });
  assert.equal(created.ok, true, JSON.stringify(created));
  const gate = staleHeadGate(s.db);
  gate.arm();
  const pendingAlt = s.call('runtime_execute', roll(FADING, 'alt-roll', 137, 'wl-alt'));
  await gate.wait();
  const main = await s.call('runtime_execute', roll(FADING, 'main-roll', 137));
  gate.release();
  const alt = await pendingAlt;
  assert.equal(main.ok, true, JSON.stringify(main));
  assert.equal(alt.ok, true, `sibling worldline blocked: ${JSON.stringify(alt)}`);
  assert.equal((await s.revision(FADING)).rng_cursor, 27);
  assert.equal((await s.revision(FADING, 'wl-alt')).rng_cursor, 27);
});

test('INC-05 sustained GODS writes do not starve a FADING-STARS RNG check', async t => {
  const s = await setup();
  t.after(s.close);
  const gate = staleHeadGate(s.db);
  gate.arm();
  const pending = s.call('runtime_execute', roll(FADING, 'starved-roll'));
  await gate.wait();
  for (let i = 0; i < 5; i++) {
    const result = await s.call('runtime_execute', roll(GODS, `flood-${i}`, 137 + i));
    assert.equal(result.ok, true, JSON.stringify(result));
  }
  gate.release();
  const target = await pending;
  assert.equal(target.ok, true, `FADING-STARS RNG check starved: ${JSON.stringify(target)}`);
  assert.equal((await s.revision(FADING)).rng_cursor, 27);
});

test('INC-06 mixed state/memory/RNG writes across campaigns do not pollute domains', async t => {
  const s = await setup();
  t.after(s.close);
  await createWorldlineV3(s.db, s.owner, { campaignId: GODS, from: WL, to: 'wl-alt' });
  await createWorldlineV3(s.db, s.owner, { campaignId: FADING, from: WL, to: 'wl-alt' });
  const headBefore = (await s.db.prepare(HEAD_SQL).bind(s.owner).first()).version;
  const results = await Promise.all([
    s.call('runtime_execute', roll(GODS, 'mix-gods-roll')),
    s.call('event_commit', stateCommit(FADING, 'mix-fading-commit')),
    s.call('memory_record', memory(GODS, 'mix-gods-memory', 'wl-alt')),
    s.call('runtime_execute', roll(FADING, 'mix-fading-roll', 137, 'wl-alt'))
  ]);
  for (const [index, result] of results.entries()) assert.equal(result.ok, true, `result ${index}: ${JSON.stringify(result)}`);
  const headAfter = (await s.db.prepare(HEAD_SQL).bind(s.owner).first()).version;
  assert.equal(headAfter - headBefore, 4, 'global head counter must still advance once per committed write');
  const gods = await s.revision(GODS);
  const godsAlt = await s.revision(GODS, 'wl-alt');
  const fading = await s.revision(FADING);
  const fadingAlt = await s.revision(FADING, 'wl-alt');
  assert.equal(gods.rng_cursor, 27);
  assert.equal(godsAlt.memory_revision, 109);
  assert.equal(fading.revision, 138);
  assert.equal(fading.rng_cursor, 26, 'state commit must not advance RNG cursor');
  assert.equal(fadingAlt.rng_cursor, 27);
  const crossDomainFlag = async (campaignId: string) => single(s,
    "SELECT count(*) n FROM noa_v3_collection_item WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND collection_id=? AND item_key='incident' AND body LIKE '%mix-fading-commit%'",
    s.owner, campaignId, WL, `${WL}:state:flags`);
  assert.equal(await crossDomainFlag(GODS), 0, 'FADING state patch leaked into GODS');
  assert.equal(await crossDomainFlag(FADING), 1);
});

test('INC-07 serial write after high concurrency has no residual lock or stale CAS guard', async t => {
  const s = await setup();
  t.after(s.close);
  const gate = staleHeadGate(s.db);
  gate.arm();
  const pending = s.call('runtime_execute', roll(FADING, 'residue-roll'));
  await gate.wait();
  await s.call('runtime_execute', roll(GODS, 'residue-winner'));
  gate.release();
  const resumed = await pending;
  assert.equal(resumed.ok, true, `stale global version must not fail an unrelated scope: ${JSON.stringify(resumed)}`);
  const after = await s.call('runtime_execute', roll(FADING, 'residue-retry', 138));
  assert.equal(after.ok, true, JSON.stringify(after));
  const r = await residue(s);
  assert.equal(r.guard, 0, 'CAS guard rows leaked after failed transaction');
});

test('INC-08 multiple campaigns read the same global Persona consistently', async t => {
  const s = await setup();
  t.after(s.close);
  const [a, b] = await Promise.all([
    s.call('persona_load', { personaId: 'noa' }),
    s.call('persona_load', { personaId: 'noa', campaignId: GODS })
  ]);
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(b.ok, true, JSON.stringify(b));
  assert.equal(a.data.revision, b.data.revision);
  assert.equal(a.data.core.identity.id, 'noa');
});

test('INC-09 Persona update runs in parallel with worldline RNG checks', async t => {
  const s = await setup();
  t.after(s.close);
  const gate = staleHeadGate(s.db);
  gate.arm();
  const pendingPersona = s.call('persona_update', personaPatch('persona-parallel', '温和、简洁、严谨', 1));
  await gate.wait();
  const rollResult = await s.call('runtime_execute', roll(FADING, 'persona-parallel-roll'));
  gate.release();
  const persona = await pendingPersona;
  assert.equal(rollResult.ok, true, JSON.stringify(rollResult));
  assert.equal(persona.ok, true, `Persona update starved by worldline write: ${JSON.stringify(persona)}`);
  const loaded: any = await s.call('persona_load', { personaId: 'noa' });
  assert.equal(loaded.data.revision, 2);
  assert.equal(voiceStyle(loaded.data), '温和、简洁、严谨');
});

test('INC-10 concurrent Persona updates from different campaigns lose no update', async t => {
  const s = await setup();
  t.after(s.close);
  const gate = staleHeadGate(s.db);
  gate.arm();
  const pending = s.call('persona_update', personaPatch('persona-gods', '温和、活泼', 1));
  await gate.wait();
  const first = await s.call('persona_update', personaPatch('persona-fading', '严谨、克制', 1));
  gate.release();
  const second = await pending;
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(second.ok, false, JSON.stringify(second));
  assert.equal(second.code, 'revision_conflict', 'same Persona must conflict on its own revision');
  const retry = await s.call('persona_update', personaPatch('persona-fading-retry', '严谨、克制', 2));
  assert.equal(retry.ok, true, JSON.stringify(retry));
  const loaded: any = await s.call('persona_load', { personaId: 'noa' });
  assert.equal(loaded.data.revision, 3);
  assert.equal(voiceStyle(loaded.data), '严谨、克制');
});

test('INC-11 worldline restore and Persona update do not overwrite global personality', async t => {
  const s = await setup();
  t.after(s.close);
  const cp = await s.call('save_checkpoint', { campaignId: FADING, worldlineId: WL, idempotencyKey: 'incident-cp', label: 'incident' });
  assert.equal(cp.ok, true, JSON.stringify(cp));
  const gate = staleHeadGate(s.db);
  gate.arm();
  const pendingRestore = s.call('save_restore', { campaignId: FADING, worldlineId: WL, checkpointId: 'incident-cp', idempotencyKey: 'incident-restore' });
  await gate.wait();
  const persona = await s.call('persona_update', personaPatch('persona-after-restore', '严谨、活泼、克制', 1));
  gate.release();
  const restore = await pendingRestore;
  assert.equal(persona.ok, true, JSON.stringify(persona));
  assert.equal(restore.ok, true, `restore blocked by Persona update: ${JSON.stringify(restore)}`);
  const loaded: any = await s.call('persona_load', { personaId: 'noa' });
  assert.equal(loaded.data.revision, 2);
  assert.equal(voiceStyle(loaded.data), '严谨、活泼、克制');
});

test('INC-12 failed transaction retried with the original idempotency key recovers exactly once', async t => {
  const s = await setup();
  t.after(s.close);
  const gate = staleHeadGate(s.db);
  gate.arm();
  const pending = s.call('runtime_execute', roll(FADING, 'same-key-retry', 137));
  await gate.wait();
  const winner = await s.call('runtime_execute', roll(FADING, 'same-key-winner', 137));
  gate.release();
  assert.equal(winner.ok, true, JSON.stringify(winner));
  const failed = await pending;
  assert.equal(failed.ok, false);
  assert.equal(failed.code, 'revision_conflict');
  assert.equal((await s.revision(FADING)).rng_cursor, 27, 'failed check must not consume RNG');
  const replay = await s.call('event_receipt', { campaignId: FADING, worldlineId: WL, lookup: 'same-key-retry' });
  assert.equal(replay.ok, false, 'failed check must not create a receipt');

  const recovered = await s.call('runtime_execute', roll(FADING, 'same-key-retry', 138));
  assert.equal(recovered.ok, true, JSON.stringify(recovered));
  assert.equal((await s.revision(FADING)).rng_cursor, 28);
  const duplicate = await s.call('runtime_execute', roll(FADING, 'same-key-retry', 138));
  assert.equal(duplicate.ok, true, JSON.stringify(duplicate));
  assert.equal(duplicate.data.duplicate, true);
  assert.equal((await s.revision(FADING)).rng_cursor, 28, 'idempotent replay must not advance RNG twice');
});

test('INC-13 shared event id across campaigns is not a cross-campaign collision', async t => {
  const s = await setup();
  t.after(s.close);
  const first = await s.call('event_commit', { ...stateCommit(GODS, 'shared-event-gods'), eventId: 'EV-SHARED-001' });
  const second = await s.call('event_commit', { ...stateCommit(FADING, 'shared-event-fading'), eventId: 'EV-SHARED-001' });
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(second.ok, true, `same event id in another Campaign must not collide: ${JSON.stringify(second)}`);
  const godsReceipt: any = await s.call('event_receipt', { campaignId: GODS, worldlineId: WL, lookup: 'EV-SHARED-001' });
  const fadingReceipt: any = await s.call('event_receipt', { campaignId: FADING, worldlineId: WL, lookup: 'EV-SHARED-001' });
  assert.equal(godsReceipt.ok, true, `GODS receipt must resolve after FADING wrote the same event id: ${JSON.stringify(godsReceipt)}`);
  assert.equal(fadingReceipt.ok, true, `FADING receipt must resolve: ${JSON.stringify(fadingReceipt)}`);
  assert.equal(godsReceipt.data.receipt.campaignId, GODS);
  assert.equal(fadingReceipt.data.receipt.campaignId, FADING);
  assert.equal(godsReceipt.data.receipt.idempotencyKey, 'shared-event-gods');
  assert.equal(fadingReceipt.data.receipt.idempotencyKey, 'shared-event-fading');
  const duplicate = await s.call('event_commit', { ...stateCommit(GODS, 'shared-event-gods-again'), eventId: 'EV-SHARED-001' });
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.code, 'event_exists', 'same Campaign event id must still be rejected');
});

test('INC-14 authority freeze after precheck cannot commit a business write', async t => {
  const s = await setup();
  t.after(s.close);
  const gate = authorityGate(s.db);
  gate.arm();
  const pending = s.call('runtime_execute', roll(FADING, 'authority-freeze-race', 137));
  await gate.wait();
  gate.disarm();
  await s.db.prepare('UPDATE noa_authority_pointer SET frozen=1, updated_at=? WHERE owner_id=?')
    .bind('2026-12-06T21:00:00.000Z', s.owner).run();
  gate.release();
  const result = await pending;
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.equal(result.code, 'authority_state_conflict');
  const rev = await s.revision();
  assert.equal(rev.revision, 137);
  assert.equal(rev.rng_cursor, 26);
  assert.equal(await single(s, 'SELECT count(*) n FROM noa_v3_cas_guard'), 0);
  assert.equal(await single(s, 'SELECT count(*) n FROM noa_v3_tx WHERE owner_id=? AND idempotency_key LIKE ?', s.owner, '%:authority-freeze-race'), 0);
});

test('INC-15 authority generation change after precheck cannot commit a business write', async t => {
  const s = await setup();
  t.after(s.close);
  const gate = authorityGate(s.db);
  gate.arm();
  const pending = s.call('runtime_execute', roll(FADING, 'authority-generation-race', 137));
  await gate.wait();
  gate.disarm();
  await s.db.prepare('UPDATE noa_authority_pointer SET v3_generation=?, updated_at=? WHERE owner_id=?')
    .bind('incident-generation-changed', '2026-12-06T21:01:00.000Z', s.owner).run();
  gate.release();
  const result = await pending;
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.equal(result.code, 'authority_state_conflict');
  const rev = await s.revision();
  assert.equal(rev.revision, 137);
  assert.equal(rev.rng_cursor, 26);
  assert.equal(await single(s, 'SELECT count(*) n FROM noa_v3_cas_guard'), 0);
  assert.equal(await single(s, 'SELECT count(*) n FROM noa_v3_tx WHERE owner_id=? AND idempotency_key LIKE ?', s.owner, '%:authority-generation-race'), 0);
});

test('INC-16 authority target switch after precheck cannot commit a business write', async t => {
  const s = await setup();
  t.after(s.close);
  const gate = authorityGate(s.db);
  gate.arm();
  const pending = s.call('runtime_execute', roll(FADING, 'authority-target-race', 137));
  await gate.wait();
  gate.disarm();
  await s.db.prepare('UPDATE noa_authority_pointer SET target=?, updated_at=? WHERE owner_id=?')
    .bind('v2', '2026-12-06T21:02:00.000Z', s.owner).run();
  gate.release();
  const result = await pending;
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.equal(result.code, 'authority_state_conflict');
  const rev = await s.revision();
  assert.equal(rev.revision, 137);
  assert.equal(rev.rng_cursor, 26);
  assert.equal(await single(s, 'SELECT count(*) n FROM noa_v3_cas_guard'), 0);
  assert.equal(await single(s, 'SELECT count(*) n FROM noa_v3_tx WHERE owner_id=? AND idempotency_key LIKE ?', s.owner, '%:authority-target-race'), 0);
});

test('INC-17 concurrent checkpoint publish with the same id is scope-safe', async t => {
  const s = await setup();
  t.after(s.close);
  const gate = headGate(s.db);
  gate.arm();
  const pending = s.call('save_checkpoint', { campaignId: FADING, worldlineId: WL, idempotencyKey: 'cp-scope-race', label: 'scope-race' });
  await gate.wait();
  gate.disarm();
  const winner: any = await s.call('save_checkpoint', { campaignId: GODS, worldlineId: WL, idempotencyKey: 'cp-scope-race', label: 'scope-race' });
  gate.release();
  const loser: any = await pending;
  assert.equal(winner.ok, true, JSON.stringify(winner));
  assert.equal(loser.ok, false, JSON.stringify(loser));
  assert.equal(loser.code, 'scope_mismatch');
  const meta: any = await s.db.prepare('SELECT campaign_id,worldline_id FROM noa_v3_checkpoint_meta WHERE owner_id=? AND id=?')
    .bind(s.owner, 'cp-scope-race').first();
  assert.equal(meta.campaign_id, GODS);
  assert.equal(meta.worldline_id, WL);
  assert.equal(await single(s, 'SELECT count(*) n FROM noa_v3_cas_guard'), 0);
});

test('INC-18 concurrent checkpoint publish with the same id and scope is idempotent', async t => {
  const s = await setup();
  t.after(s.close);
  const gate = headGate(s.db);
  gate.arm();
  const pending = s.call('save_checkpoint', { campaignId: FADING, worldlineId: WL, idempotencyKey: 'cp-same-id', label: 'same-id' });
  await gate.wait();
  gate.disarm();
  const first: any = await s.call('save_checkpoint', { campaignId: FADING, worldlineId: WL, idempotencyKey: 'cp-same-id', label: 'same-id' });
  gate.release();
  const second: any = await pending;
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(first.data.checkpointId, 'cp-same-id');
  assert.equal(second.data.checkpointId, 'cp-same-id');
  assert.equal(await single(s, 'SELECT count(*) n FROM noa_v3_checkpoint WHERE owner_id=? AND id=?', s.owner, 'cp-same-id'), 1);
  assert.equal(await single(s, 'SELECT count(*) n FROM noa_v3_checkpoint_meta WHERE owner_id=? AND id=?', s.owner, 'cp-same-id'), 1);
  assert.equal(await single(s, 'SELECT count(*) n FROM noa_v3_tx WHERE owner_id=? AND idempotency_key=?', s.owner, `${FADING}:${WL}:cp-same-id`), 1);
  const replay: any = await s.call('save_checkpoint', { campaignId: FADING, worldlineId: WL, idempotencyKey: 'cp-same-id', label: 'same-id' });
  assert.equal(replay.data.duplicate, true, JSON.stringify(replay));
});

test('INC-19 authority-fenced checkpoint rejection leaves no partial write', async t => {
  const s = await setup();
  t.after(s.close);
  await s.db.prepare('UPDATE noa_authority_pointer SET frozen=1, updated_at=? WHERE owner_id=?')
    .bind('2026-12-06T21:03:00.000Z', s.owner).run();
  const result: any = await s.call('save_checkpoint', { campaignId: FADING, worldlineId: WL, idempotencyKey: 'cp-fenced', label: 'fenced' });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'authority_frozen');
  assert.equal(await single(s, 'SELECT count(*) n FROM noa_v3_checkpoint WHERE owner_id=? AND id=?', s.owner, 'cp-fenced'), 0);
  assert.equal(await single(s, 'SELECT count(*) n FROM noa_v3_checkpoint_meta WHERE owner_id=? AND id=?', s.owner, 'cp-fenced'), 0);
  assert.equal(await single(s, 'SELECT count(*) n FROM noa_v3_tx WHERE owner_id=? AND idempotency_key LIKE ?', s.owner, '%:cp-fenced'), 0);
  assert.equal(await single(s, 'SELECT count(*) n FROM noa_v3_cas_guard'), 0);
});

test('INC-20 in-flight Persona update cannot overwrite a migration applied concurrently', async t => {
  const s = await setup();
  t.after(s.close);
  const m = await preparePersonaMigration(s);
  const before: any = await s.call('persona_load', { personaId: 'noa' });
  assert.equal(before.ok, true, JSON.stringify(before));
  const gate = headGate(s.db);
  gate.arm();
  const pending = s.call('persona_update', personaPatch('persona-aba-apply', '并发风格', before.data.revision));
  await gate.wait();
  gate.disarm();
  const applied: any = await personaMigrateV3(s.db, s.owner, m.inputFor({ op: 'apply', plan: m.dry.data.plan }), PERSONA_POLICY);
  assert.equal(applied.ok, true, JSON.stringify(applied));
  gate.release();
  const update: any = await pending;
  assert.equal(update.ok, false, JSON.stringify(update));
  assert.equal(update.code, 'revision_conflict');
  const loaded: any = await s.call('persona_load', { personaId: 'noa' });
  assert.equal(loaded.data.revision, applied.data.appliedRevision, 'migration must remain authoritative');
  assert.equal(await txCount(s, 'persona:noa:persona-aba-apply'), 0, 'rejected update must not create a receipt');
});

test('INC-21 in-flight Persona update cannot survive a concurrent migration rollback', async t => {
  const s = await setup();
  t.after(s.close);
  const m = await preparePersonaMigration(s);
  const applied: any = await personaMigrateV3(s.db, s.owner, m.inputFor({ op: 'apply', plan: m.dry.data.plan }), PERSONA_POLICY);
  assert.equal(applied.ok, true, JSON.stringify(applied));
  const gate = headGate(s.db);
  gate.arm();
  const pending = s.call('persona_update', personaPatch('persona-aba-rollback', '回滚后风格', applied.data.appliedRevision));
  await gate.wait();
  gate.disarm();
  const rollback: any = await personaMigrateV3(s.db, s.owner, m.inputFor({ op: 'rollback', expectedGlobalRevision: applied.data.appliedRevision }), PERSONA_POLICY);
  assert.equal(rollback.ok, true, JSON.stringify(rollback));
  gate.release();
  const update: any = await pending;
  assert.equal(update.ok, false, JSON.stringify(update));
  assert.equal(update.code, 'revision_conflict');
  const loaded: any = await s.call('persona_load', { personaId: 'noa' });
  assert.equal(loaded.data.revision, rollback.data.restoredRevision, 'rollback must remain authoritative');
  assert.equal(await txCount(s, 'persona:noa:persona-aba-rollback'), 0, 'rejected update must not create a receipt');
  assert.equal(await single(s, 'SELECT count(*) n FROM noa_v3_cas_guard'), 0);
});

test('INC-22 migration rollback cannot overwrite a Persona update committed while rollback was in flight', async t => {
  const s = await setup();
  t.after(s.close);
  const m = await preparePersonaMigration(s);
  const applied: any = await personaMigrateV3(s.db, s.owner, m.inputFor({ op: 'apply', plan: m.dry.data.plan }), PERSONA_POLICY);
  assert.equal(applied.ok, true, JSON.stringify(applied));
  const gate = headGate(s.db);
  gate.arm();
  const pendingRollback = personaMigrateV3(s.db, s.owner, m.inputFor({ op: 'rollback', expectedGlobalRevision: applied.data.appliedRevision }), PERSONA_POLICY);
  await gate.wait();
  gate.disarm();
  const update: any = await s.call('persona_update', personaPatch('persona-aba-winner', '更新后风格', applied.data.appliedRevision));
  assert.equal(update.ok, true, JSON.stringify(update));
  gate.release();
  const rollback: any = await pendingRollback;
  assert.equal(rollback.ok, false, JSON.stringify(rollback));
  assert.ok(['rollback_conflict', 'concurrent_write'].includes(rollback.code), `rollback must reject a later Persona update: ${JSON.stringify(rollback)}`);
  const loaded: any = await s.call('persona_load', { personaId: 'noa' });
  assert.equal(loaded.data.revision, applied.data.appliedRevision + 1, 'successful Persona update must not be rolled back');
  assert.equal(voiceStyle(loaded.data), '更新后风格');
  assert.equal(await single(s, 'SELECT count(*) n FROM noa_v3_cas_guard'), 0);
});

/** Full artifact snapshot used to prove a concurrent publish never overwrote anything. */
const checkpointArtifacts = async (s: Session, id: string) => ({
  row: await s.db.prepare('SELECT parent_id,state_hash,memory_hash,rng_cursor,delta,digest,created_at FROM noa_v3_checkpoint WHERE owner_id=? AND id=?')
    .bind(s.owner, id).first(),
  meta: await s.db.prepare('SELECT campaign_id,worldline_id,label,created_at,source,source_version,format,revision,parent_id FROM noa_v3_checkpoint_meta WHERE owner_id=? AND id=?')
    .bind(s.owner, id).first(),
  chunks: await s.db.prepare('SELECT ordinal,body,digest FROM noa_v3_checkpoint_chunk WHERE owner_id=? AND checkpoint_id=? ORDER BY ordinal')
    .bind(s.owner, id).all(),
  tx: await s.db.prepare('SELECT event_id,idempotency_key,receipt_id,worldline_id,seq,fingerprint,body FROM noa_v3_tx WHERE owner_id=? AND idempotency_key=?')
    .bind(s.owner, `${FADING}:${WL}:${id}`).first()
});

test('INC-23 same-fingerprint checkpoint race replays the original result without a second publish', async t => {
  const s = await setup();
  t.after(s.close);
  const gate = headGate(s.db);
  gate.arm();
  const pending = s.call('save_checkpoint', { campaignId: FADING, worldlineId: WL, idempotencyKey: 'cp-idem-race', label: 'idem-race' });
  await gate.wait();
  gate.disarm();
  const winner: any = await s.call('save_checkpoint', { campaignId: FADING, worldlineId: WL, idempotencyKey: 'cp-idem-race', label: 'idem-race' });
  assert.equal(winner.ok, true, JSON.stringify(winner));
  const before = await checkpointArtifacts(s, 'cp-idem-race');
  gate.release();
  const loser: any = await pending;
  assert.equal(loser.ok, true, JSON.stringify(loser));
  assert.equal(loser.data.duplicate, true, 'loser must replay the original receipt');
  assert.equal(loser.data.checkpointId, winner.data.checkpointId);
  assert.equal(loser.data.stateHash, winner.data.stateHash);
  assert.equal(loser.data.memoryHash, winner.data.memoryHash);
  assert.equal(loser.data.label, winner.data.receipt.label);
  assert.equal(loser.data.at, winner.data.receipt.at);
  assert.deepEqual(await checkpointArtifacts(s, 'cp-idem-race'), before, 'no checkpoint, meta, chunk or receipt overwrite');
  assert.equal(await single(s, 'SELECT count(*) n FROM noa_v3_tx WHERE owner_id=? AND idempotency_key=?', s.owner, `${FADING}:${WL}:cp-idem-race`), 1);
  assert.equal(await single(s, 'SELECT count(*) n FROM noa_v3_cas_guard'), 0);
});

test('INC-24 different-fingerprint checkpoint race cannot overwrite committed artifacts', async t => {
  const s = await setup();
  t.after(s.close);
  const gate = headGate(s.db);
  gate.arm();
  const pending = s.call('save_checkpoint', { campaignId: FADING, worldlineId: WL, idempotencyKey: 'cp-fp-race', label: 'label-first' });
  await gate.wait();
  gate.disarm();
  const winner: any = await s.call('save_checkpoint', { campaignId: FADING, worldlineId: WL, idempotencyKey: 'cp-fp-race', label: 'label-second' });
  assert.equal(winner.ok, true, JSON.stringify(winner));
  const before = await checkpointArtifacts(s, 'cp-fp-race');
  gate.release();
  const loser: any = await pending;
  assert.equal(loser.ok, false, `different fingerprint must be rejected: ${JSON.stringify(loser)}`);
  assert.equal(loser.code, 'idempotency_conflict');
  assert.deepEqual(await checkpointArtifacts(s, 'cp-fp-race'), before, 'committed checkpoint, meta, chunks and receipt must stay untouched');
  const replayWinner: any = await s.call('save_checkpoint', { campaignId: FADING, worldlineId: WL, idempotencyKey: 'cp-fp-race', label: 'label-second' });
  assert.equal(replayWinner.data.duplicate, true);
  const replayLoser: any = await s.call('save_checkpoint', { campaignId: FADING, worldlineId: WL, idempotencyKey: 'cp-fp-race', label: 'label-first' });
  assert.equal(replayLoser.ok, false);
  assert.equal(replayLoser.code, 'idempotency_conflict');
  assert.equal(await single(s, 'SELECT count(*) n FROM noa_v3_cas_guard'), 0);
});

test('INC-25 full Persona ABA apply+rollback cannot revive a stale update token', async t => {
  const s = await setup();
  t.after(s.close);
  const m = await preparePersonaMigration(s, 'INC-PERSONA-FULL-ABA');
  const before: any = await s.call('persona_load', { personaId: 'noa' });
  assert.equal(before.ok, true, JSON.stringify(before));
  const baselineRevision = before.data.revision;
  const baselineStyle = voiceStyle(before.data);
  const storageVersion = async () => Number((await s.db.prepare('SELECT version FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot=?')
    .bind(s.owner, 'persona', '').first()).version);
  const v0 = await storageVersion();

  const gate = headGate(s.db);
  gate.arm();
  const pending = s.call('persona_update', personaPatch('persona-full-aba', '旧令牌风格', baselineRevision));
  await gate.wait();
  gate.disarm();
  const applied: any = await personaMigrateV3(s.db, s.owner, m.inputFor({ op: 'apply', plan: m.dry.data.plan }), PERSONA_POLICY);
  assert.equal(applied.ok, true, JSON.stringify(applied));
  const rollback: any = await personaMigrateV3(s.db, s.owner, m.inputFor({ op: 'rollback', expectedGlobalRevision: applied.data.appliedRevision }), PERSONA_POLICY);
  assert.equal(rollback.ok, true, JSON.stringify(rollback));
  const v2 = await storageVersion();
  assert.ok(v2 > v0, `independent storage token must advance across apply+rollback (${v0} -> ${v2})`);
  const mid: any = await s.call('persona_load', { personaId: 'noa' });
  assert.equal(mid.data.revision, baselineRevision, 'external revision must be restored to the ABA baseline');

  gate.release();
  const update: any = await pending;
  assert.equal(update.ok, false, `stale Persona token must be rejected: ${JSON.stringify(update)}`);
  assert.equal(update.code, 'revision_conflict');
  const final: any = await s.call('persona_load', { personaId: 'noa' });
  assert.equal(final.data.revision, baselineRevision);
  assert.equal(voiceStyle(final.data), baselineStyle, 'stale update must not change personality');
  assert.equal(await txCount(s, 'persona:noa:persona-full-aba'), 0, 'rejected update must not create a receipt');
  assert.equal(await single(s, 'SELECT count(*) n FROM noa_v3_cas_guard'), 0);
});

/** Matches both the current unified snapshot read and the prior two-read form. */
const personaSnapshotGate = (db: any) => onceSqlGate(db, sql => [
  'SELECT body,digest,version FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot=?',
  'SELECT body,digest FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot=?'
].includes(sql));

test('INC-26 stale Persona body cannot be paired with a refreshed storage token', async t => {
  const s = await setup();
  t.after(s.close);
  const m = await preparePersonaMigration(s, 'INC-PERSONA-SNAPSHOT-ABA');
  const before: any = await s.call('persona_load', { personaId: 'noa' });
  assert.equal(before.ok, true, JSON.stringify(before));
  const baselineRevision = before.data.revision;
  const baselineStyle = voiceStyle(before.data);
  const storageVersion = async () => Number((await s.db.prepare('SELECT version FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot=?')
    .bind(s.owner, 'persona', '').first()).version);
  const v0 = await storageVersion();

  // Pause immediately after the Persona body/digest/version snapshot is read.
  const gate = personaSnapshotGate(s.db);
  gate.arm();
  const pending = s.call('persona_update', personaPatch('persona-snapshot-aba', '旧正文风格', baselineRevision));
  await gate.wait();
  gate.disarm();
  const applied: any = await personaMigrateV3(s.db, s.owner, m.inputFor({ op: 'apply', plan: m.dry.data.plan }), PERSONA_POLICY);
  assert.equal(applied.ok, true, JSON.stringify(applied));
  const rollback: any = await personaMigrateV3(s.db, s.owner, m.inputFor({ op: 'rollback', expectedGlobalRevision: applied.data.appliedRevision }), PERSONA_POLICY);
  assert.equal(rollback.ok, true, JSON.stringify(rollback));
  const v2 = await storageVersion();
  assert.ok(v2 > v0, `storage token must advance while the request was paused (${v0} -> ${v2})`);
  const mid: any = await s.call('persona_load', { personaId: 'noa' });
  assert.equal(mid.data.revision, baselineRevision, 'external revision must be restored to the ABA baseline');

  gate.release();
  const update: any = await pending;
  assert.equal(update.ok, false, `stale body + refreshed token must be rejected: ${JSON.stringify(update)}`);
  assert.equal(update.code, 'revision_conflict');
  const final: any = await s.call('persona_load', { personaId: 'noa' });
  assert.equal(final.data.revision, baselineRevision);
  assert.equal(voiceStyle(final.data), baselineStyle, 'stale body must not overwrite authoritative personality');
  assert.equal(await txCount(s, 'persona:noa:persona-snapshot-aba'), 0, 'rejected update must not create a receipt');
  assert.equal(await single(s, 'SELECT count(*) n FROM noa_v3_cas_guard'), 0);
});
