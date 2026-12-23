import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { sha256 } from '../packages/core/shared.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate, commitEventV3, v4IndexKey } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';

const ROOT = process.cwd();
const SITES = join(ROOT, 'apps', 'sites');
const OWNER = 'v5-slice-b-owner';
const CAMPAIGN = 'V5B';
const WL = 'wl-main';
const REVISION = 293;
const MEMORY_REVISION = 13;
const RNG_CURSOR = 17;
const encode = value => new TextEncoder().encode(value);

function buildV5() {
  return {
    actors: {
      'actor.subaru': {
        id: 'actor.subaru', name: '菜月昴', status: 'active',
        equipment: { weapon: '村好剑', armor: '旧外套' },
        location: { spaceId: 'space.capital' },
        goals: ['寻找回家的方法'],
        conditions: [{ name: '左手受伤', note: '持续疼痛，等待治疗排期', relatedScheduleId: 'sched.heal' }],
        knowledge: { 王都: '初次抵达' }
      },
      'actor.rem': { id: 'actor.rem', name: '蕾姆', status: 'active', goals: ['守护昴'] }
    },
    factions: {
      'faction.crown': {
        id: 'faction.crown', name: '铁冠王国势力', status: 'active',
        leaderIds: ['actor.subaru'], headquartersId: 'space.capital', territoryIds: ['space.capital'],
        treasury: { gold: 1200 }, conditions: [{ name: '国库紧张' }]
      }
    },
    spaces: {
      'space.capital': { id: 'space.capital', name: '王都', status: 'active', clockId: 'main', rules: ['禁止携带武器入宫'] },
      'space.village': { id: 'space.village', name: '新手村', status: 'active', parentId: 'space.capital' }
    },
    noa: { persona: 'noa', director: '保持权威、公正与节奏。' },
    clocks: {
      main: { id: 'main', name: '世界时间', now: 293, unit: 'day' },
      alt: { id: 'alt', name: '里世界', now: 7, unit: 'hour' }
    },
    schedules: {
      'sched.heal': { id: 'sched.heal', clockId: 'main', ownerRef: 'actor.subaru', dueAt: 300, recurrence: null, status: 'scheduled', description: '伤势恢复检查' },
      'sched.tax': { id: 'sched.tax', clockId: 'main', ownerRef: 'faction.crown', dueAt: 310, recurrence: 30, status: 'scheduled', description: '月度结算' },
      'sched.alt': { id: 'sched.alt', clockId: 'alt', ownerRef: 'space.capital', dueAt: 9, status: 'scheduled', description: '里世界事件' },
      'sched.done': { id: 'sched.done', clockId: 'alt', ownerRef: 'actor.rem', dueAt: 5, status: 'resolved', description: '已结算' }
    }
  };
}

function buildDocument(options = {}) {
  const document = initialVault();
  const snapshot = structuredClone(document.campaigns.demo.lines[WL]);
  const v5Enabled = options.v5Enabled !== false;
  const state = {
    ...snapshot.state,
    docId: `state-${CAMPAIGN}-main`, worldId: 'noa', worldlineId: WL,
    revision: REVISION, updatedAt: '2026-12-22T00:00:00.000Z',
    rng: { algorithm: 'mulberry32', seed: 20261222, cursor: RNG_CURSOR },
    clock: { turn: 4, date: 'V5-01', period: 'day' }
  };
  const v5 = buildV5();
  if (options.extra) options.extra(v5);
  if (v5Enabled) state.v5 = v5;
  snapshot.state = state;
  snapshot.working = { ...snapshot.working, campaignId: CAMPAIGN, worldlineId: WL, memoryRevision: MEMORY_REVISION, scene: '王都议事厅', pendingEvents: [{ id: 'legacy.todo', status: 'open', action: '等待情报' }] };
  snapshot.manifest = {
    ...snapshot.manifest, id: CAMPAIGN, title: 'V5-SLICE-B', worldId: 'noa', worldlineId: WL,
    ...(v5Enabled ? { v5: { enabled: true, migrationId: 'fixture-v5-slice-b', enabledAtRevision: REVISION } } : {})
  };
  document.campaigns = { [CAMPAIGN]: { manifest: snapshot.manifest, lines: { [WL]: snapshot } } };
  document.active = { campaignId: CAMPAIGN, worldlineId: WL };
  return document;
}

async function setup(options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'noa-v5-write-'));
  const db = new D1Sqlite(join(dir, 'v5.sqlite'));
  applyMigrations(db, SITES);
  const document = buildDocument(options);
  await promoteVault(db, OWNER, { dryRun: false }, null, document);
  const activated = await promoteV3AndActivate(db, OWNER, document, { frozen: false });
  assert.equal(activated.ok, true, `promoteV3AndActivate failed: ${JSON.stringify(activated)}`);
  const env = { DB: db, NOA_REPAIR_OWNER: OWNER, NOA_ALLOW_LEGACY_GOVERNANCE: '0' };
  let rid = 0;
  const callRawAs = async (caller, name, args = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (caller) headers['oai-authenticated-user-id'] = caller;
    const request = new Request('https://sites.local/mcp', {
      method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method: 'tools/call', params: { name, arguments: args } })
    });
    const text = await (await worker.fetch(request, env, {})).text();
    const json = JSON.parse(text);
    return { bytes: encode(text).length, payload: json.result?.content ? JSON.parse(json.result.content[0].text) : json };
  };
  const callAs = async (caller, name, args = {}) => (await callRawAs(caller, name, args)).payload;
  const call = (name, args = {}) => callAs(OWNER, name, args);
  const row = async (sql, ...params) => db.prepare(sql).bind(...params).first();
  const all = async (sql, ...params) => (await db.prepare(sql).bind(...params).all()).results;
  const revision = async () => (await row(
    'SELECT revision,memory_revision,rng_cursor,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?', OWNER, CAMPAIGN, WL));
  const fingerprint = async () => {
    const rev = await revision();
    const counts = await row(`SELECT
      (SELECT count(*) FROM noa_v3_collection_item WHERE owner_id=?) AS collections,
      (SELECT count(*) FROM noa_v3_doc WHERE owner_id=?) AS docs,
      (SELECT count(*) FROM noa_v3_event WHERE owner_id=?) AS events,
      (SELECT count(*) FROM noa_v3_tx WHERE owner_id=?) AS tx,
      (SELECT count(*) FROM noa_v3_rng WHERE owner_id=?) AS rng,
      (SELECT count(*) FROM noa_v3_head WHERE owner_id=?) AS heads`, OWNER, OWNER, OWNER, OWNER, OWNER, OWNER);
    const items = await all('SELECT collection_id,item_key,body,digest,revision FROM noa_v3_collection_item WHERE owner_id=? ORDER BY 1,2', OWNER);
    return { rev, counts, items: JSON.stringify(items) };
  };
  // CUTOVER-001: public state_commit is retired; the V5 deterministic kernel is
  // still exercised at storage level through commitEventV3 (the same entry the
  // Headless Action runtime uses), keeping every invariant assertion intact.
  const stateCommit = (operations, key, expectedRevision = REVISION) => commitEventV3(db, OWNER, {
    campaignId: CAMPAIGN, worldlineId: WL, eventId: `state-${key}`, expectedRevision, idempotencyKey: key, operations
  });
  const read = (args = {}) => call('state_read', { campaignId: CAMPAIGN, worldlineId: WL, ...args });
  const listTools = async () => {
    const request = new Request('https://sites.local/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method: 'tools/list', params: {} })
    });
    const json = JSON.parse(await (await worker.fetch(request, env, {})).text());
    return json.result.tools;
  };
  const publishProbeAction = async () => {
    const source = `globalThis.noaAction={run(){return {outcome:'APPLIED'};}};`;
    const program = { schema: 'noa-v4-action-program/v1', programId: 'v5b.probe', version: 1, language: 'javascript', source, digest: sha256(source) };
    const asset = { schema: 'noa-v4-ui-asset/v1', assetId: 'v5b.probe.surface', version: 1, surface: 'v5b.probe.surface', format: 'html-fragment', html: '<section data-noa-surface="v5b.probe.surface"></section>', bindings: [] };
    const assetDigest = sha256({ ...asset, digest: undefined });
    const config = {
      schema: 'noa-v4-action-config/v1', actionId: 'v5b.probe', version: 1, campaignId: CAMPAIGN,
      rule: { kind: 'noa-v4-action-program/v1', program: { programId: program.programId, version: 1, digest: program.digest }, params: {}, stateScope: { reads: [], writes: [] }, limits: { maxEffects: 1 } },
      ui: { surface: asset.surface, assetId: asset.assetId, assetVersion: 1, assetDigest }
    };
    // Historical unadapted Action already present before upgrading to FINAL.
    for(const [kind,key,value] of [
      ['v4.action.program',v4IndexKey(CAMPAIGN,program.programId,1),program],
      ['v4.ui.asset',v4IndexKey(CAMPAIGN,asset.assetId,1),{...asset,digest:assetDigest}],
      ['v4.action.config',v4IndexKey(CAMPAIGN,config.actionId,1),{...config,digest:sha256({...config,digest:undefined})}],
      ['v4.action.active',v4IndexKey(CAMPAIGN,config.actionId),{actionId:config.actionId,version:1,digest:sha256({...config,digest:undefined})}]
    ]) await db.prepare('INSERT INTO noa_v3_index VALUES (?,?,?,?)').bind(OWNER,kind,key,JSON.stringify(value)).run();
  };
  return {
    dir, db, env, document, call, callAs, row, all, revision, fingerprint, stateCommit, read, listTools, publishProbeAction,
    close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); }
  };
}

const noWrites = (before, after) => JSON.stringify(before) === JSON.stringify(after);

// WRITE-01 ------------------------------------------------------------------
test('V5-B WRITE-01: set one path preserves unloaded fields and reads back at the new revision', async () => {
  const s = await setup();
  try {
    const before = await s.read({ section: 'actors', view: 'card', id: 'actor.subaru' });
    const committed = await s.stateCommit([
      { op: 'set', section: 'actors', id: 'actor.subaru', path: '/equipment/weapon', value: '村好剑·改' }
    ], 'V5B-WRITE-01');
    assert.equal(committed.ok, true, JSON.stringify(committed));
    assert.equal(committed.data.revision, REVISION + 1);
    assert.equal(committed.data.previousRevision, REVISION);
    assert.deepEqual(committed.data.v5.changed, [{ section: 'actors', id: 'actor.subaru', op: 'set', paths: ['/equipment/weapon'] }]);
    const after = await s.read({ section: 'actors', view: 'card', id: 'actor.subaru' });
    assert.equal(after.ok, true, JSON.stringify(after));
    assert.equal(after.data.revision, REVISION + 1);
    assert.equal(after.data.card.equipment.weapon, '村好剑·改');
    assert.deepEqual(after.data.card.equipment.armor, before.data.card.equipment.armor);
    assert.deepEqual(after.data.card.conditions, before.data.card.conditions);
    assert.deepEqual(after.data.card.knowledge, before.data.card.knowledge);
    const memory = await s.row('SELECT memory_revision,rng_cursor FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?', OWNER, CAMPAIGN, WL);
    assert.equal(memory.memory_revision, MEMORY_REVISION, 'local card commit must not advance memoryRevision');
    assert.equal(memory.rng_cursor, RNG_CURSOR, 'local card commit must not consume RNG');
  } finally { s.close(); }
});

// WRITE-02 ------------------------------------------------------------------
test('V5-B WRITE-02: cross-card operations commit in one revision, event and receipt', async () => {
  const s = await setup();
  try {
    const committed = await s.stateCommit([
      { op: 'set', section: 'actors', id: 'actor.subaru', path: '/location/spaceId', value: 'space.village' },
      { op: 'set', section: 'factions', id: 'faction.crown', path: '/treasury/gold', value: 900 },
      { op: 'create', section: 'schedules', id: 'sched.new', value: { id: 'sched.new', clockId: 'main', ownerRef: 'actor.subaru', dueAt: 320, status: 'scheduled', description: '新排期' } }
    ], 'V5B-WRITE-02');
    assert.equal(committed.ok, true, JSON.stringify(committed));
    assert.equal(committed.data.v5.changed.length, 3);
    const tx = await s.row('SELECT body FROM noa_v3_tx WHERE owner_id=? AND idempotency_key=?', OWNER, `${CAMPAIGN}:${WL}:V5B-WRITE-02`);
    assert.ok(tx, 'one transaction receipt expected');
    const stored = JSON.parse(tx.body);
    assert.equal(stored.receipt.appliedRevision, REVISION + 1);
    const events = await s.all('SELECT body FROM noa_v3_event WHERE owner_id=? AND campaign_id=? AND worldline_id=?', OWNER, CAMPAIGN, WL);
    const event = events.map(row => JSON.parse(row.body)).find(body => body.id === `state-V5B-WRITE-02`);
    assert.ok(event, 'one event in the same batch');
    assert.equal(event.v5Operations.length, 3);
    const actor = await s.read({ section: 'actors', view: 'value', id: 'actor.subaru', path: '/location/spaceId' });
    const faction = await s.read({ section: 'factions', view: 'value', id: 'faction.crown', path: '/treasury/gold' });
    const schedule = await s.read({ section: 'schedules', view: 'card', id: 'sched.new' });
    assert.equal(actor.data.value, 'space.village');
    assert.equal(faction.data.value, 900);
    assert.equal(schedule.data.card.status, 'scheduled');
  } finally { s.close(); }
});

// WRITE-03 ------------------------------------------------------------------
test('V5-B WRITE-03: idempotent replay, conflicting payload and stale revision fail closed', async () => {
  const s = await setup();
  try {
    const ops = [{ op: 'set', section: 'actors', id: 'actor.subaru', path: '/equipment/weapon', value: '新剑' }];
    const first = await s.stateCommit(ops, 'V5B-WRITE-03');
    assert.equal(first.ok, true, JSON.stringify(first));
    const replay = await s.stateCommit(ops, 'V5B-WRITE-03');
    assert.equal(replay.ok, true);
    assert.equal(replay.data.receipt.duplicate, true);
    const afterReplay = await s.revision();
    assert.equal(afterReplay.revision, REVISION + 1);
    const conflict = await s.stateCommit([
      { op: 'set', section: 'actors', id: 'actor.subaru', path: '/equipment/weapon', value: '另一把剑' }
    ], 'V5B-WRITE-03');
    assert.equal(conflict.ok, false);
    assert.equal(conflict.code, 'idempotency_conflict');
    const stale = await s.stateCommit(ops, 'V5B-WRITE-03-STALE', REVISION);
    assert.equal(stale.ok, false);
    assert.equal(stale.code, 'revision_conflict');

    const before = await s.fingerprint();
    const bad = await s.stateCommit([
      { op: 'set', section: 'actors', id: 'actor.subaru', path: '/equipment/weapon', value: '允许' },
      { op: 'set', section: 'actors', id: 'actor.missing', path: '/name', value: '不存在' }
    ], 'V5B-WRITE-03-FAIL', REVISION + 1);
    assert.equal(bad.ok, false);
    assert.equal(bad.code, 'record_not_found');
    assert.ok(noWrites(before, await s.fingerprint()), 'failed batch must leave zero partial writes');
  } finally { s.close(); }
});

// WRITE-04 ------------------------------------------------------------------
test('V5-B WRITE-04: protected fields, unsafe paths, cycles and inbound references fail closed', async () => {
  const s = await setup();
  try {
    const base = REVISION;
    const cases = [
      { code: 'protected_field', operations: [{ op: 'set', section: 'actors', id: 'actor.subaru', path: '/id', value: 'actor.other' }] },
      { code: 'clock_state_field', operations: [{ op: 'set', section: 'clocks', id: 'main', path: '/now', value: 999 }] },
      { code: 'schedule_state_field', operations: [{ op: 'set', section: 'schedules', id: 'sched.heal', path: '/status', value: 'resolved' }] },
      { code: 'unsafe_path', operations: [{ op: 'set', section: 'actors', id: 'actor.subaru', path: '/knowledge/__proto__/polluted', value: true }] },
      { code: 'reference_not_found', operations: [{ op: 'set', section: 'actors', id: 'actor.subaru', path: '/location/spaceId', value: 'space.missing' }] },
      { code: 'reference_cycle', operations: [{ op: 'set', section: 'spaces', id: 'space.capital', path: '/parentId', value: 'space.village' }] },
      { code: 'referenced_record', operations: [{ op: 'delete', section: 'actors', id: 'actor.subaru' }] },
      { code: 'value_too_large', operations: [{ op: 'set', section: 'actors', id: 'actor.subaru', path: '/knowledge/blob', value: 'x'.repeat(70 * 1024) }] },
      { code: 'too_many_operations', operations: Array.from({ length: 65 }, (_, i) => ({ op: 'set', section: 'actors', id: 'actor.subaru', path: `/knowledge/k${i}`, value: i })) }
    ];
    for (let i = 0; i < cases.length; i++) {
      const before = await s.fingerprint();
      const result = await s.stateCommit(cases[i].operations, `V5B-WRITE-04-${i}`, base);
      assert.equal(result.ok, false, `case ${i} unexpectedly passed: ${JSON.stringify(result)}`);
      assert.equal(result.code, cases[i].code, `case ${i}: ${JSON.stringify(result)}`);
      assert.ok(noWrites(before, await s.fingerprint()), `case ${i} left partial writes`);
    }
  } finally { s.close(); }
});

test('V5-B create/unset/append and noa singleton guards', async () => {
  const s = await setup();
  try {
    const created = await s.stateCommit([
      { op: 'create', section: 'actors', id: 'actor.new', value: { id: 'actor.new', name: '新人物', goals: ['第一条'] } },
      { op: 'append', section: 'actors', id: 'actor.new', path: '/goals', value: '第二条' },
      { op: 'set', section: 'actors', id: 'actor.new', path: '/profile', value: '初稿' },
      { op: 'unset', section: 'actors', id: 'actor.new', path: '/profile' }
    ], 'V5B-CREATE-01');
    assert.equal(created.ok, true, JSON.stringify(created));
    const card = await s.read({ section: 'actors', view: 'card', id: 'actor.new' });
    assert.deepEqual(card.data.card.goals, ['第一条', '第二条']);
    assert.equal(Object.hasOwn(card.data.card, 'profile'), false);
    const duplicate = await s.stateCommit([
      { op: 'create', section: 'actors', id: 'actor.new', value: { id: 'actor.new', name: '重复' } }
    ], 'V5B-CREATE-DUP', REVISION + 1);
    assert.equal(duplicate.ok, false);
    assert.equal(duplicate.code, 'record_exists');
    const noaDuplicate = await s.stateCommit([
      { op: 'create', section: 'noa', value: { director: '第二份规则' } }
    ], 'V5B-NOA-DUP', REVISION + 1);
    assert.equal(noaDuplicate.ok, false);
    assert.equal(noaDuplicate.code, 'record_exists');
    const noaDelete = await s.stateCommit([{ op: 'delete', section: 'noa' }], 'V5B-NOA-DELETE', REVISION + 1);
    assert.equal(noaDelete.ok, false);
    assert.equal(noaDelete.code, 'protected_record');
  } finally { s.close(); }
});

test('V5-B event_commit applies operations and memory rows in the same transaction', async () => {
  const s = await setup();
  try {
    const eventId = 'V5B-EVENT-MEM-01';
    const at = new Date().toISOString();
    const episode = {
      id: 'ep-v5b01', at, turn: 294, title: '新章节', summary: '同一事务内写入。', worldlineId: WL,
      entities: [], relationIds: [], knownBy: ['*'], sourceEventId: eventId, path: 'ep-v5b01.md', tags: [], confidence: 1
    };
    const result = await commitEventV3(s.db, OWNER, {
      campaignId: CAMPAIGN, worldlineId: WL, eventId, expectedRevision: REVISION, idempotencyKey: eventId,
      operations: [{ op: 'set', section: 'actors', id: 'actor.rem', path: '/goals/0', value: '守护新目标' }],
      episodes: [episode]
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.data.v5.changed.length, 1);
    assert.equal(result.data.counts.episodes, 1);
    const rev = await s.revision();
    assert.equal(rev.revision, REVISION + 1);
    assert.equal(rev.memory_revision, MEMORY_REVISION + 1);
    const goals = await s.read({ section: 'actors', view: 'value', id: 'actor.rem', path: '/goals/0' });
    assert.equal(goals.data.value, '守护新目标');
  } finally { s.close(); }
});

// TIME-01 -------------------------------------------------------------------
test('V5-B TIME-01: advance stops at earliest dueAt; same-tick items become pending in stable order', async () => {
  const s = await setup({
    extra: v5 => {
      v5.schedules['sched.same-b'] = { id: 'sched.same-b', clockId: 'main', ownerRef: 'actor.rem', dueAt: 300, status: 'scheduled', description: '同刻乙' };
      v5.schedules['sched.same-a'] = { id: 'sched.same-a', clockId: 'main', ownerRef: 'actor.rem', dueAt: 300, status: 'scheduled', description: '同刻甲' };
    }
  });
  try {
    const result = await s.stateCommit([{ op: 'advance', clockId: 'main', ticks: 20 }], 'V5B-TIME-ADVANCE');
    assert.equal(result.ok, true, JSON.stringify(result));
    const progress = result.data.v5.scheduleProgress[0];
    assert.equal(progress.reachedAt, 300, 'never step past the earliest dueAt');
    assert.equal(progress.reachedTicks, 7);
    assert.equal(progress.remainingTicks, 13);
    assert.deepEqual(progress.pending.map(item => item.id), ['sched.heal', 'sched.same-a', 'sched.same-b']);
    const clock = await s.read({ section: 'clocks', view: 'value', id: 'main', path: '/now' });
    assert.equal(clock.data.value, 300);
    const altAdvance = await s.stateCommit([{ op: 'advance', clockId: 'alt', ticks: 2 }], 'V5B-TIME-ALT', REVISION + 1);
    assert.equal(altAdvance.ok, true, JSON.stringify(altAdvance));
    assert.equal(altAdvance.data.v5.scheduleProgress[0].reachedAt, 9);
    const altClock = await s.read({ section: 'clocks', view: 'value', id: 'alt', path: '/now' });
    assert.equal(altClock.data.value, 9, 'other clocks advance independently');
  } finally { s.close(); }
});

test('V5-B TIME-01: pending blocks further advance; resolve re-schedules recurrence and resumes', async () => {
  const s = await setup();
  try {
    const first = await s.stateCommit([{ op: 'advance', clockId: 'main', ticks: 30 }], 'V5B-TIME-BLOCK-1');
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.data.v5.scheduleProgress[0].reachedAt, 300);
    const blocked = await s.stateCommit([{ op: 'advance', clockId: 'main', ticks: 5 }], 'V5B-TIME-BLOCK-2', REVISION + 1);
    assert.equal(blocked.ok, true, JSON.stringify(blocked));
    assert.equal(blocked.data.v5.scheduleProgress[0].reachedTicks, 0);
    assert.equal(blocked.data.v5.scheduleProgress[0].remainingTicks, 5);
    assert.equal(blocked.data.v5.scheduleProgress[0].pending[0].id, 'sched.heal');
    const clockNow = await s.read({ section: 'clocks', view: 'value', id: 'main', path: '/now' });
    assert.equal(clockNow.data.value, 300);
    const resolved = await s.stateCommit([
      { op: 'resolve', id: 'sched.heal', outcome: 'resolved' },
      { op: 'advance', clockId: 'main', ticks: 20 }
    ], 'V5B-TIME-RESOLVE', REVISION + 2);
    assert.equal(resolved.ok, true, JSON.stringify(resolved));
    const heal = await s.read({ section: 'schedules', view: 'card', id: 'sched.heal' });
    assert.equal(heal.data.card.status, 'resolved', 'no recurrence: the occurrence is terminal');
    assert.equal(heal.data.card.dueAt, 300);
    assert.equal(resolved.data.v5.scheduleProgress[0].reachedAt, 310);
    assert.deepEqual(resolved.data.v5.scheduleProgress[0].pending.map(item => item.id), ['sched.tax']);
    const taxResolved = await s.stateCommit([{ op: 'resolve', id: 'sched.tax', outcome: 'resolved' }], 'V5B-TIME-TAX', REVISION + 3);
    assert.equal(taxResolved.ok, true, JSON.stringify(taxResolved));
    const tax = await s.read({ section: 'schedules', view: 'card', id: 'sched.tax' });
    assert.equal(tax.data.card.status, 'scheduled');
    assert.equal(tax.data.card.dueAt, 340, 'next period derives from the occurrence dueAt, not处理时刻');
    const cancelled = await s.stateCommit([{ op: 'resolve', id: 'sched.tax', outcome: 'cancelled' }], 'V5B-TIME-CANCEL', REVISION + 4);
    assert.equal(cancelled.ok, false);
    assert.equal(cancelled.code, 'schedule_not_pending');
  } finally { s.close(); }
});

test('V5-B TIME-01: overdue recurrence requires explicit nextDueAt; cancel is terminal', async () => {
  const s = await setup({
    extra: v5 => {
      v5.clocks.main.now = 350;
      v5.schedules['sched.tax'].dueAt = 310;
      v5.schedules['sched.tax'].status = 'pending';
    }
  });
  try {
    const blocked = await s.stateCommit([{ op: 'resolve', id: 'sched.tax', outcome: 'resolved' }], 'V5B-TIME-BACKLOG');
    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, 'schedule_backlog_requires_explicit_next');
    const explicit = await s.stateCommit([
      { op: 'resolve', id: 'sched.tax', outcome: 'resolved', nextDueAt: 380 }
    ], 'V5B-TIME-EXPLICIT');
    assert.equal(explicit.ok, true, JSON.stringify(explicit));
    const tax = await s.read({ section: 'schedules', view: 'card', id: 'sched.tax' });
    assert.equal(tax.data.card.dueAt, 380);
    assert.equal(tax.data.card.status, 'scheduled');
    const cancel = await s.stateCommit([{ op: 'resolve', id: 'sched.tax', outcome: 'cancelled' }], 'V5B-TIME-CANCEL-2', REVISION + 1);
    assert.equal(cancel.ok, false);
    assert.equal(cancel.code, 'schedule_not_pending');
    const again = await s.stateCommit([{ op: 'advance', clockId: 'main', ticks: 40 }], 'V5B-TIME-AFTER-CANCEL', REVISION + 1);
    assert.equal(again.ok, true, JSON.stringify(again));
  } finally { s.close(); }
});

test('FINAL V5 bootstrap waitingOn excludes retired working todos', async () => {
  const s = await setup();
  try {
    const bootstrap = await s.call('session_bootstrap', { campaignId: CAMPAIGN, worldlineId: WL, resume: true });
    assert.equal(bootstrap.ok, true, JSON.stringify(bootstrap));
    const waiting = bootstrap.data.waitingOn;
    assert.ok(Array.isArray(waiting) && waiting.length >= 3);
    assert.ok(!waiting.some(item => item.source === 'working'));
    assert.ok(waiting.some(item => item.source === 'schedules' && item.id === 'sched.heal'));
    assert.deepEqual(bootstrap.data.resume.waitingOn, waiting);
  } finally { s.close(); }
});

test('V5-B rejects legacy write surfaces, unadapted Programs and mode-mismatched restore', async () => {
  const s = await setup();
  try {
    // CUTOVER-001: the public commit tools are retired and rejected as unknown tools.
    const legacyStateCommit = await s.call('state_commit', {
      campaignId: CAMPAIGN, worldlineId: WL, expectedRevision: REVISION, idempotencyKey: 'V5B-LEGACY-STATE',
      changes: { flags: { shouldNotWrite: true } }
    });
    assert.equal(legacyStateCommit.ok, false);
    assert.equal(legacyStateCommit.code, 'unknown_tool');
    const legacyEventCommit = await s.call('event_commit', {
      campaignId: CAMPAIGN, worldlineId: WL, eventId: 'V5B-LEGACY-EVENT', expectedRevision: REVISION,
      idempotencyKey: 'V5B-LEGACY-EVENT', statePatch: { flags: { shouldNotWrite: true } }
    });
    assert.equal(legacyEventCommit.ok, false);
    assert.equal(legacyEventCommit.code, 'unknown_tool');
    // The deterministic kernel itself still fences legacy statePatch on V5 worldlines.
    const legacyPatch = await commitEventV3(s.db, OWNER, {
      campaignId: CAMPAIGN, worldlineId: WL, eventId: 'V5B-LEGACY-PATCH', expectedRevision: REVISION,
      idempotencyKey: 'V5B-LEGACY-PATCH', statePatch: { flags: { shouldNotWrite: true } }
    });
    assert.equal(legacyPatch.ok, false);
    assert.equal(legacyPatch.code, 'v5_operations_required');
    const before = await s.fingerprint();
    await s.publishProbeAction();
    const action = await s.call('action_execute', {
      campaignId: CAMPAIGN, worldlineId: WL, actionId: 'v5b.probe', expectedRevision: REVISION,
      idempotencyKey: 'V5B-ACTION-GATE', params: {}
    });
    assert.equal(action.ok, false);
    assert.equal(action.code, 'v5_action_adaptation_required');
    assert.ok(noWrites(before, await s.fingerprint()), 'fenced Action must leave zero writes');
    const legacy = await setup({ v5Enabled: false });
    try {
      const opsOnLegacy = await legacy.stateCommit([
        { op: 'set', section: 'actors', id: 'actor.subaru', path: '/equipment/weapon', value: '不可用' }
      ], 'V5B-OPS-ON-LEGACY');
      assert.equal(opsOnLegacy.ok, false);
      assert.equal(opsOnLegacy.code, 'invalid_arguments');
    } finally { legacy.close(); }
  } finally { s.close(); }
});

test('V5-B tool registry is converged to the 13-tool surface with no commit tools', async () => {
  const s = await setup();
  let tools: any[] = [];
  try {
    tools = await s.listTools();
  } finally { s.close(); }
  assert.deepEqual(tools.map(tool => tool.name), [
    'session_bootstrap', 'worldline_manage', 'state_read', 'memory_recall', 'memory_record',
    'action_manage', 'action_query', 'action_execute', 'event_receipt', 'a2ui_manage',
    'director_query', 'ui_view', 'persona_manage'
  ]);
  assert.equal(tools.some(tool => tool.name === 'state_commit' || tool.name === 'event_commit'), false);
  const actionExecute = tools.find(tool => tool.name === 'action_execute');
  assert.ok(actionExecute.inputSchema.properties.uiBinding, 'action_execute keeps the A2UI uiBinding extension');
  assert.equal(actionExecute.inputSchema.properties.operations, undefined);
});
