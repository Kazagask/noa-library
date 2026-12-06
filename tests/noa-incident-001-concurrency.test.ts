import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate, createWorldlineV3 } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';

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
  const duplicate = await s.call('event_commit', { ...stateCommit(GODS, 'shared-event-gods-again'), eventId: 'EV-SHARED-001' });
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.code, 'event_exists', 'same Campaign event id must still be rejected');
});
