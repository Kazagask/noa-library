#!/usr/bin/env node
/**
 * NOA-V5-AKASHA-001 Slice B isolated acceptance.
 *
 * Real Worker MCP JSON-RPC over a temp SQLite D1-compatible database built
 * from repository schema + isolated fixtures. Never touches SAVE-481, DEMO,
 * formal campaign state, production or a hosted environment.
 */
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import '../apps/sites/src/shared-hash.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';

const ROOT = resolve(import.meta.dirname, '..');
const SITES = join(ROOT, 'apps', 'sites');
const OUT = join(ROOT, 'reports', 'noa-v5-slice-b-acceptance.json');
const OWNER = 'v5-slice-b-acceptance';
const CAMPAIGN = 'V5B';
const WL = 'wl-main';
const REVISION = 293;
const MEMORY_REVISION = 13;
const RNG_CURSOR = 17;
const SOURCE_COMMIT = process.env.NOA_V5_SOURCE_COMMIT ?? null;

function buildDocument(options = {}) {
  const document = initialVault();
  const snapshot = structuredClone(document.campaigns.demo.lines[WL]);
  const state = {
    ...snapshot.state,
    docId: `state-${CAMPAIGN}-main`, worldId: 'noa', worldlineId: WL,
    revision: REVISION, updatedAt: '2026-12-22T00:00:00.000Z',
    rng: { algorithm: 'mulberry32', seed: 20261222, cursor: RNG_CURSOR },
    clock: { turn: 4, date: 'V5-01', period: 'day' }
  };
  const v5 = {
    actors: {
      'actor.subaru': { id: 'actor.subaru', name: '菜月昴', status: 'active', equipment: { weapon: '村好剑', armor: '旧外套' }, location: { spaceId: 'space.capital' }, goals: ['寻找回家的方法'], conditions: [{ name: '左手受伤', note: '等待治疗排期' }], knowledge: { 王都: '初次抵达' } },
      'actor.rem': { id: 'actor.rem', name: '蕾姆', status: 'active', goals: ['守护昴'] }
    },
    factions: {
      'faction.crown': { id: 'faction.crown', name: '铁冠王国势力', status: 'active', leaderIds: ['actor.subaru'], headquartersId: 'space.capital', territoryIds: ['space.capital'], treasury: { gold: 1200 } }
    },
    spaces: {
      'space.capital': { id: 'space.capital', name: '王都', status: 'active', clockId: 'main', rules: ['禁止携带武器入宫'] },
      'space.village': { id: 'space.village', name: '新手村', status: 'active', parentId: 'space.capital' }
    },
    noa: { persona: 'noa', director: '保持权威、公正与节奏。' },
    clocks: {
      main: { id: 'main', name: '世界时间', now: REVISION, unit: 'day' },
      alt: { id: 'alt', name: '里世界', now: 7, unit: 'hour' }
    },
    schedules: {
      'sched.heal': { id: 'sched.heal', clockId: 'main', ownerRef: 'actor.subaru', dueAt: 300, status: 'scheduled', description: '伤势恢复检查' },
      'sched.tax': { id: 'sched.tax', clockId: 'main', ownerRef: 'faction.crown', dueAt: 310, recurrence: 30, status: 'scheduled', description: '月度结算' },
      'sched.alt': { id: 'sched.alt', clockId: 'alt', ownerRef: 'space.capital', dueAt: 9, status: 'scheduled', description: '里世界事件' },
      'sched.same': { id: 'sched.same', clockId: 'main', ownerRef: 'actor.rem', dueAt: 300, status: 'scheduled', description: '同刻到期' }
    }
  };
  if (options.extra) options.extra(v5);
  if (options.v5Enabled !== false) state.v5 = v5;
  snapshot.state = state;
  snapshot.working = { ...snapshot.working, campaignId: CAMPAIGN, worldlineId: WL, memoryRevision: MEMORY_REVISION, scene: '王都议事厅', pendingEvents: [{ id: 'legacy.todo', status: 'open', action: '等待情报' }] };
  snapshot.manifest = {
    ...snapshot.manifest, id: CAMPAIGN, title: 'V5-SLICE-B-ACCEPTANCE', worldId: 'noa', worldlineId: WL,
    ...(options.v5Enabled !== false ? { v5: { enabled: true, migrationId: 'fixture-v5-slice-b', enabledAtRevision: REVISION } } : {})
  };
  document.campaigns = { [CAMPAIGN]: { manifest: snapshot.manifest, lines: { [WL]: snapshot } } };
  document.active = { campaignId: CAMPAIGN, worldlineId: WL };
  return document;
}

const checks = [];
const record = (name, pass, details = {}) => checks.push({ name, pass: Boolean(pass), ...details });
const dir = mkdtempSync(join(tmpdir(), 'noa-v5-slice-b-acceptance-'));
const db = new D1Sqlite(join(dir, 'acceptance.sqlite'));
let exitCode = 0;
try {
  applyMigrations(db, SITES);
  const document = buildDocument();
  const activated = await promoteVault(db, OWNER, { dryRun: false }, null, document)
    .then(() => promoteV3AndActivate(db, OWNER, document, { frozen: false }));
  record('isolated_promote', activated.ok === true, { revision: REVISION, campaign: CAMPAIGN, worldline: WL });
  const env = { DB: db, NOA_REPAIR_OWNER: OWNER, NOA_ALLOW_LEGACY_GOVERNANCE: '0' };
  let rid = 0;
  const callRaw = async (name, args = {}) => {
    const request = new Request('https://sites.local/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': OWNER },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method: 'tools/call', params: { name, arguments: args } })
    });
    const text = await (await worker.fetch(request, env, {})).text();
    const json = JSON.parse(text);
    return { rawBytes: text.length, payload: json.result?.content ? JSON.parse(json.result.content[0].text) : json };
  };
  const call = async (name, args = {}) => (await callRaw(name, args)).payload;
  const read = (args = {}) => call('state_read', { campaignId: CAMPAIGN, worldlineId: WL, ...args });
  const commit = (operations, key, expectedRevision = REVISION) => call('state_commit', {
    campaignId: CAMPAIGN, worldlineId: WL, expectedRevision, idempotencyKey: key, operations
  });
  const row = (sql, ...params) => db.prepare(sql).bind(...params).first();
  const all = async (sql, ...params) => (await db.prepare(sql).bind(...params).all()).results;
  const fingerprint = async () => {
    const rev = await row('SELECT revision,memory_revision,rng_cursor,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?', OWNER, CAMPAIGN, WL);
    const items = await all('SELECT collection_id,item_key,body,digest,revision FROM noa_v3_collection_item WHERE owner_id=? ORDER BY 1,2', OWNER);
    const counts = await row(`SELECT
      (SELECT count(*) FROM noa_v3_doc WHERE owner_id=?) AS docs,
      (SELECT count(*) FROM noa_v3_event WHERE owner_id=?) AS events,
      (SELECT count(*) FROM noa_v3_tx WHERE owner_id=?) AS tx,
      (SELECT count(*) FROM noa_v3_rng WHERE owner_id=?) AS rng`, OWNER, OWNER, OWNER, OWNER);
    return { rev, counts, items: JSON.stringify(items) };
  };
  const unchanged = (before, after) => JSON.stringify(before) === JSON.stringify(after);

  // WRITE-01
  const cardBefore = await read({ section: 'actors', view: 'card', id: 'actor.subaru' });
  const write01 = await commit([{ op: 'set', section: 'actors', id: 'actor.subaru', path: '/equipment/weapon', value: '村好剑·改' }], 'ACCEPT-WRITE-01');
  const cardAfter = await read({ section: 'actors', view: 'card', id: 'actor.subaru' });
  record('WRITE-01_field_local_set', write01.ok && write01.data.previousRevision === REVISION
    && write01.data.revision === REVISION + 1 && cardAfter.data.card.equipment.weapon === '村好剑·改'
    && JSON.stringify(cardAfter.data.card.knowledge) === JSON.stringify(cardBefore.data.card.knowledge)
    && JSON.stringify(cardAfter.data.card.conditions) === JSON.stringify(cardBefore.data.card.conditions),
  { revision: write01.data?.revision, changed: write01.data?.v5?.changed });

  // WRITE-02
  const write02 = await commit([
    { op: 'set', section: 'actors', id: 'actor.subaru', path: '/location/spaceId', value: 'space.village' },
    { op: 'set', section: 'factions', id: 'faction.crown', path: '/treasury/gold', value: 900 },
    { op: 'create', section: 'schedules', id: 'sched.new', value: { id: 'sched.new', clockId: 'main', ownerRef: 'actor.subaru', dueAt: 320, status: 'scheduled' } }
  ], 'ACCEPT-WRITE-02', REVISION + 1);
  const tx = await row('SELECT body FROM noa_v3_tx WHERE owner_id=? AND idempotency_key=?', OWNER, `${CAMPAIGN}:${WL}:ACCEPT-WRITE-02`);
  const events = await all('SELECT body FROM noa_v3_event WHERE owner_id=? AND campaign_id=? AND worldline_id=?', OWNER, CAMPAIGN, WL);
  const event02 = events.map(entry => JSON.parse(entry.body)).find(body => body.id === 'state-ACCEPT-WRITE-02');
  record('WRITE-02_cross_card_atomic', write02.ok && write02.data.revision === REVISION + 2
    && write02.data.v5.changed.length === 3 && Boolean(tx) && Boolean(event02)
    && event02.v5Operations.length === 3,
  { revision: write02.data?.revision, changed: write02.data?.v5?.changed?.length, eventOps: event02?.v5Operations?.length });

  // WRITE-03
  const idemOps = [{ op: 'set', section: 'actors', id: 'actor.rem', path: '/goals/0', value: '新目标' }];
  const idemFirst = await commit(idemOps, 'ACCEPT-WRITE-03', REVISION + 2);
  const idemReplay = await commit(idemOps, 'ACCEPT-WRITE-03', REVISION + 2);
  const idemConflict = await commit([{ op: 'set', section: 'actors', id: 'actor.rem', path: '/goals/0', value: '别的目标' }], 'ACCEPT-WRITE-03', REVISION + 2);
  const stale = await commit(idemOps, 'ACCEPT-WRITE-03-STALE', REVISION + 2);
  const beforeFail = await fingerprint();
  const failBatch = await commit([
    { op: 'set', section: 'actors', id: 'actor.rem', path: '/goals/0', value: '允许' },
    { op: 'set', section: 'actors', id: 'actor.absent', path: '/name', value: '不存在' }
  ], 'ACCEPT-WRITE-03-FAIL', REVISION + 3);
  record('WRITE-03_idempotency_cas_zero_partial', idemFirst.ok && idemReplay.data.receipt.duplicate === true
    && idemConflict.code === 'idempotency_conflict' && stale.code === 'revision_conflict'
    && failBatch.code === 'record_not_found' && unchanged(beforeFail, await fingerprint()),
  { replayDuplicate: idemReplay.data?.receipt?.duplicate, conflict: idemConflict.code, stale: stale.code, fail: failBatch.code });

  // WRITE-04
  const rejectionCases = [
    ['protected_field', [{ op: 'set', section: 'actors', id: 'actor.subaru', path: '/id', value: 'x' }]],
    ['clock_state_field', [{ op: 'set', section: 'clocks', id: 'main', path: '/now', value: 999 }]],
    ['reference_not_found', [{ op: 'set', section: 'actors', id: 'actor.subaru', path: '/location/spaceId', value: 'space.missing' }]],
    ['reference_cycle', [{ op: 'set', section: 'spaces', id: 'space.capital', path: '/parentId', value: 'space.village' }]],
    ['referenced_record', [{ op: 'delete', section: 'actors', id: 'actor.subaru' }]],
    ['unsafe_path', [{ op: 'set', section: 'actors', id: 'actor.subaru', path: '/knowledge/__proto__/x', value: 1 }]]
  ];
  const rejected = [];
  for (let i = 0; i < rejectionCases.length; i++) {
    const [expected, operations] = rejectionCases[i];
    const snapshot = await fingerprint();
    const result = await commit(operations, `ACCEPT-WRITE-04-${i}`, REVISION + 3);
    rejected.push({ expected, actual: result.code, clean: unchanged(snapshot, await fingerprint()) });
  }
  record('WRITE-04_references_and_protection', rejected.every(item => item.actual === item.expected && item.clean), { rejected });

  // TIME-01
  const advance = await commit([{ op: 'advance', clockId: 'main', ticks: 20 }], 'ACCEPT-TIME-ADVANCE', REVISION + 3);
  const progress = advance.data?.v5?.scheduleProgress?.[0];
  record('TIME-01_earliest_due_and_stable_pending', advance.ok && progress?.reachedAt === 300
    && progress.reachedTicks === 7 && progress.remainingTicks === 13
    && progress.pending.map(item => item.id).join(',') === 'sched.heal,sched.same',
  { progress });
  const blocked = await commit([{ op: 'advance', clockId: 'main', ticks: 5 }], 'ACCEPT-TIME-BLOCK', REVISION + 4);
  record('TIME-01_pending_blocks_advance', blocked.ok && blocked.data.v5.scheduleProgress[0].reachedTicks === 0
    && blocked.data.v5.scheduleProgress[0].pending[0].id === 'sched.heal',
  { progress: blocked.data?.v5?.scheduleProgress?.[0] });
  const resolved = await commit([
    { op: 'resolve', id: 'sched.heal', outcome: 'resolved' },
    { op: 'resolve', id: 'sched.same', outcome: 'cancelled' },
    { op: 'advance', clockId: 'main', ticks: 20 }
  ], 'ACCEPT-TIME-RESOLVE', REVISION + 5);
  const taxPending = await read({ section: 'schedules', view: 'card', id: 'sched.tax' });
  record('TIME-01_resolve_recurrence_and_resume', resolved.ok
    && resolved.data.v5.scheduleProgress[0].reachedAt === 310
    && taxPending.data.card.status === 'pending' && taxPending.data.card.dueAt === 310,
  { progress: resolved.data?.v5?.scheduleProgress?.[0], taxStatus: taxPending.data?.card?.status });
  const taxResolved = await commit([{ op: 'resolve', id: 'sched.tax', outcome: 'resolved' }], 'ACCEPT-TIME-TAX', REVISION + 6);
  const taxCard = await read({ section: 'schedules', view: 'card', id: 'sched.tax' });
  record('TIME-01_recurring_next_period', taxResolved.ok && taxCard.data.card.status === 'scheduled'
    && taxCard.data.card.dueAt === 340,
  { status: taxCard.data?.card?.status, dueAt: taxCard.data?.card?.dueAt });

  // event_commit with memory in the same batch
  const eventId = 'ACCEPT-EVENT-MEM-01';
  const at = new Date().toISOString();
  const episode = { id: 'ep-accept01', at, turn: 294, title: '验收章节', summary: '同批写入。', worldlineId: WL, entities: [], relationIds: [], knownBy: ['*'], sourceEventId: eventId, path: 'ep-accept01.md', tags: [], confidence: 1 };
  const memoryCommit = await call('event_commit', {
    campaignId: CAMPAIGN, worldlineId: WL, eventId, expectedRevision: REVISION + 7, idempotencyKey: eventId,
    operations: [{ op: 'set', section: 'factions', id: 'faction.crown', path: '/treasury/gold', value: 800 }],
    episodes: [episode]
  });
  const revAfterMemory = await row('SELECT revision,memory_revision FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?', OWNER, CAMPAIGN, WL);
  record('EVENT-COMMIT_operations_with_memory', memoryCommit.ok && memoryCommit.data.counts.episodes === 1
    && revAfterMemory.revision === REVISION + 8 && revAfterMemory.memory_revision === MEMORY_REVISION + 1,
  { revision: revAfterMemory.revision, memoryRevision: revAfterMemory.memory_revision });

  // Boundary fences
  const legacyPatch = await call('event_commit', {
    campaignId: CAMPAIGN, worldlineId: WL, eventId: 'ACCEPT-LEGACY-EVENT', expectedRevision: REVISION + 8,
    idempotencyKey: 'ACCEPT-LEGACY-EVENT', statePatch: { flags: { x: true } }
  });
  const bootstrap = await call('session_bootstrap', { campaignId: CAMPAIGN, worldlineId: WL, resume: true });
  const waiting = bootstrap.data?.waitingOn ?? [];
  record('BOUNDARY_legacy_patch_rejected_and_waiting_projection',
    legacyPatch.code === 'v5_operations_required'
    && waiting.some(item => item.source === 'working' && item.id === 'legacy.todo')
    && waiting.some(item => item.source === 'schedules' && item.id === 'sched.tax'),
  { legacyCode: legacyPatch.code, waitingSources: waiting.map(item => item.source) });

  // Read-only zero side effects: snapshot immediately around a read-only burst.
  const readBefore = await fingerprint();
  await read({ section: 'actors', view: 'card', id: 'actor.subaru' });
  await read({ section: 'actors', view: 'fields', id: 'actor.subaru', path: '/equipment' });
  await call('session_bootstrap', { campaignId: CAMPAIGN, worldlineId: WL, resume: true });
  const readAfter = await fingerprint();
  record('READ_zero_side_effects', unchanged(readBefore, readAfter),
    { note: 'Read calls did not mutate revision, counters or V5 collection rows.' });

  const toolsRequest = new Request('https://sites.local/mcp', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method: 'tools/list', params: {} })
  });
  const toolsJson = JSON.parse(await (await worker.fetch(toolsRequest, env, {})).text());
  const stateCommitTool = toolsJson.result.tools.find(tool => tool.name === 'state_commit');
  record('REGISTRY_38_tools_and_operations_schema', toolsJson.result.tools.length === 38
    && Boolean(stateCommitTool.inputSchema.properties.operations)
    && !stateCommitTool.inputSchema.required.includes('changes'),
  { tools: toolsJson.result.tools.length });

  const passed = checks.filter(item => item.pass).length;
  exitCode = passed === checks.length ? 0 : 1;
  const report = {
    slice: 'NOA-V5-AKASHA-001 Slice B',
    sourceCommit: SOURCE_COMMIT, baseline: '0991b4c0eb5a2b915331f3ba86c7027debcb7f4a',
    branch: 'feature/noa-v5-akasha-001', isolated: true, at: new Date().toISOString(),
    passed, failed: checks.length - passed, total: checks.length, checks
  };
  writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`Slice B acceptance ${passed}/${checks.length} -> ${OUT}\n`);
} catch (error) {
  exitCode = 1;
  process.stderr.write(`Slice B acceptance harness error: ${error?.stack ?? error}\n`);
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
process.exit(exitCode);
