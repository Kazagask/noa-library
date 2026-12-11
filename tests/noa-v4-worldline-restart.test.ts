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
  promoteV3AndActivate, v4IndexKey, worldlineManageV3, worldlineRestartV3, worldlineSettingViewV3,
  checkpointV3, restoreCheckpointV3
} from '../apps/sites/src/storage-v3.js';
import { stateFromComponents } from '../apps/sites/src/state-core.js';
import worker from '../apps/sites/src/worker.js';

const SITES = join(process.cwd(), 'apps', 'sites');
const OWNER = 'epic-owner';
const CAMPAIGN = 'FADING-STARS';
const SOURCE = 'wl-main';
const TARGET = 'wl-ng-002';
const WORLD_ID = 'EPIC-WORLD';
const SOURCE_SEED = 20261209;
const SOURCE_CURSOR = 26;
const SOURCE_REVISION = 137;
const HEAD_SQL = 'SELECT version FROM noa_v3_head WHERE owner_id=?';

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'noa-v4-restart-'));
  const db = new D1Sqlite(join(dir, 'state.sqlite'));
  applyMigrations(db, SITES);
  const document = initialVault();
  const base = structuredClone(document.campaigns.demo.lines['wl-main']);
  base.state = {
    ...base.state,
    docId: `state-${CAMPAIGN}-main`, worldlineId: SOURCE, revision: SOURCE_REVISION,
    worldId: WORLD_ID, updatedAt: '2026-12-09T00:00:00.000Z',
    rng: { algorithm: 'mulberry32', seed: SOURCE_SEED, cursor: SOURCE_CURSOR },
    actors: { NOA: { name: '诺娅', tag: 'STAR', skills: { GODS: 42 } } },
    flags: { worldBible: 'legacy-bible-string', incident: 'old-run', secretRevealed: true },
    extension: { v4: { revealedSecrets: ['SECRET-FATE'], gods: { matches: { OLD: { turn: 9 } } } } }
  };
  base.working = { ...base.working, campaignId: CAMPAIGN, worldlineId: SOURCE, memoryRevision: 108, scene: '旧线终局',
    pendingEvents: [{ id: 'DECIDE-OLD', status: 'open', text: '旧线待决策' }] };
  base.manifest = { ...base.manifest, id: CAMPAIGN, title: '群星亦有黄昏·史诗篇', worldId: WORLD_ID };
  document.campaigns[CAMPAIGN] = { manifest: base.manifest, lines: { [SOURCE]: base } };
  await promoteVault(db, OWNER, { dryRun: false }, null, document);
  await promoteV3AndActivate(db, OWNER, document, { frozen: false });
  const env = { DB: db, NOA_REPAIR_OWNER: OWNER, NOA_REPAIR_SECRET: 'restart-secret' };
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
  const count = async (sql: string, ...params: any[]) => (await db.prepare(sql).bind(...params).first()).n;
  const revision = async (worldlineId = SOURCE) => db.prepare(
    'SELECT revision,memory_revision,rng_cursor FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?'
  ).bind(OWNER, CAMPAIGN, worldlineId).first();
  return {
    dir, db, env, count, revision,
    call: (name: string, args: Record<string, any> = {}) => callAs(OWNER, name, args),
    close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); }
  };
}

type Session = Awaited<ReturnType<typeof setup>>;

async function publishFixtures(s: Session) {
  const doc = (documentId: string, kind: string, visibility: 'public' | 'gm', content: any) => ({
    schema: 'noa-v4-library-document/v1', campaignId: CAMPAIGN, documentId, kind,
    version: 1, visibility, title: documentId, content
  });
  const definitions = [
    doc('epic.world-bible', 'worldBible', 'public', {
      canon: '群星在黄昏前迁徙', dating: '约三千年前', source: '正式图书馆'
    }),
    doc('epic.axiom.root', 'axioms', 'public', { text: '根源公理不可由局内事实上覆写' }),
    doc('epic.prehistory', 'prehistory', 'public', { text: '星门建造年代：待定' }),
    doc('epic.archetype.noa', 'archetypes', 'public', { name: '诺娅', role: '守夜人' }),
    doc('epic.factions', 'factions', 'public', [
      { name: '守夜人', founded: '待定', dissolved: null },
      { name: '黄昏议会', founded: '约一千二百年前' }
    ]),
    doc('epic.secret.fate', 'secrets', 'gm', { text: '星门由守夜人开启，玩家线不得提前得知' })
  ];
  const refs: any = {};
  const publishedDocs: any[] = [];
  for (const document of definitions) {
    const result = await worldlineManageV3(s.db, OWNER, { campaignId: CAMPAIGN, op: 'publishSettingDocument', document });
    assert.equal(result.ok, true, JSON.stringify(result));
    const ref = { documentId: document.documentId, version: 1, digest: result.data.digest };
    publishedDocs.push({ ...document, digest: result.data.digest });
    if (document.kind === 'worldBible') refs.worldBible = ref;
    else refs[document.kind] = [ref];
  }
  const template = {
    schema: 'noa-v4-worldline-template/v1', campaignId: CAMPAIGN, templateId: 'epic-opening', version: 1,
    worldId: WORLD_ID, title: '群星亦有黄昏·史诗篇开局', approvedBy: 'epic-author',
    approvedAt: '2026-12-09T00:00:00.000Z', settingRefs: refs, requiredRefs: [],
    initial: {
      actors: { NOA: { name: '诺娅', tag: 'STAR', skills: { GODS: 50 } } },
      inventory: [{ id: 'lantern', name: '守夜灯' }],
      resources: { essence: 10 }, quests: [{ id: 'Q-OPEN', title: '开启星门之前' }],
      flags: { opening: true }, extension: { v4: { revealedSecrets: [] } },
      clock: { turn: 0, date: '', period: 'day' }, scene: '星门前夜',
      pendingEvents: [{ id: 'DECIDE-GATE', status: 'open', text: '是否开启星门' }],
      entities: [{ id: 'entity-morning-star', name: '晨星', type: 'person', knownBy: ['*'] }],
      relations: [{ id: 'rel-noa-morning-star', subject: 'NOA', object: 'entity-morning-star', type: 'ally', knownBy: ['*'] }],
      episodes: [{ id: 'ep-opening', title: '开篇', summary: '星门尚未开启', at: '', knownBy: ['*'] }]
    }
  };
  const published = await worldlineManageV3(s.db, OWNER, { campaignId: CAMPAIGN, op: 'publishTemplate', template });
  assert.equal(published.ok, true, JSON.stringify(published));
  return { refs, docs: publishedDocs, template: published.data };
}

const restartArgs = (fixture: any, worldlineId: string, idempotencyKey: string, rngSeed: number) => ({
  campaignId: CAMPAIGN, worldlineId, templateId: fixture.template.templateId,
  templateVersion: fixture.template.version, templateDigest: fixture.template.digest,
  idempotencyKey, rngSeed
});

function onceSqlGate(db: any, match: (sql: string) => boolean) {
  const originalPrepare = db.prepare.bind(db);
  let armed = false, hit = false;
  let reachedResolve!: () => void;
  let releaseResolve!: () => void;
  const reached = new Promise<void>(resolve => { reachedResolve = resolve; });
  const gate = new Promise<void>(resolve => { releaseResolve = resolve; });
  db.prepare = (sql: string) => {
    const statement = originalPrepare(sql);
    if (!armed || hit || !match(sql)) return statement;
    hit = true;
    return {
      bind(...params: any[]) {
        const bound = statement.bind(...params);
        return {
          async all() { return bound.all(); },
          async first() { const value = await bound.first(); reachedResolve(); await gate; return value; },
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
    release() { armed = false; releaseResolve(); db.prepare = originalPrepare; }
  };
}

function dropBatchOnce(db: any) {
  const original = db.batch.bind(db);
  let armed = false, fired = false;
  db.batch = async (statements: any[]) => {
    const result = await original(statements);
    if (armed && !fired) { fired = true; armed = false; throw new Error('simulated_response_loss'); }
    return result;
  };
  return { arm() { armed = true; }, disarm() { armed = false; db.batch = original; } };
}

test('W-01 restart inherits confirmed settings only and starts a blank run from the approved template', async t => {
  const s = await setup();
  t.after(s.close);
  const fixture = await publishFixtures(s);
  const sourceBefore: any = await s.revision();
  const sourceStateBefore: any = await stateFromComponents(s.db, OWNER, { campaignId: CAMPAIGN, worldlineId: SOURCE });
  const sourceMemoryBefore = await s.count('SELECT count(*) n FROM noa_v3_doc WHERE owner_id=? AND family LIKE ?',
    OWNER, `%:${CAMPAIGN}:${SOURCE}`);
  const result = await worldlineRestartV3(s.db, OWNER, restartArgs(fixture, TARGET, 'restart-001', 777));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.data.revision, 1);
  assert.deepEqual(result.data.rng, { algorithm: 'mulberry32', seed: 777, cursor: 0 });
  assert.equal(result.data.receipt.op, 'worldline_restart');

  const state: any = await stateFromComponents(s.db, OWNER, { campaignId: CAMPAIGN, worldlineId: TARGET });
  assert.equal(state.revision, 1);
  assert.equal(state.flags.worldBible.source, 'library');
  assert.equal(state.flags.worldBible.ref.documentId, 'epic.world-bible');
  assert.equal(state.flags.worldBible.template.version, 1);
  assert.equal(state.flags.opening, true);
  assert.equal(state.flags.incident, undefined);
  assert.equal(state.flags.secretRevealed, undefined);
  assert.equal(state.extension.v4.revealedSecrets.length, 0);
  assert.equal(state.extension.v4.gods, undefined);
  assert.equal(state.actors.NOA.skills.GODS, 50);
  assert.equal(state.quests[0].id, 'Q-OPEN');
  assert.equal(state.clock.turn, 0);
  assert.equal(state.rng.cursor, 0);
  const targetWorking: any = await s.db.prepare('SELECT body FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot=?')
    .bind(OWNER, `working:${CAMPAIGN}:${TARGET}`, '').first();
  const pendingIds = JSON.parse(targetWorking.body).pendingEvents.map((event: any) => event.id);
  assert.deepEqual(pendingIds, ['DECIDE-GATE']);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_event WHERE owner_id=? AND campaign_id=? AND worldline_id=?', OWNER, CAMPAIGN, TARGET), 1);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_tx WHERE owner_id=? AND worldline_id=? AND json_extract(body,\'$.receipt.campaignId\')=?', OWNER, TARGET, CAMPAIGN), 1);

  const gm = await worldlineSettingViewV3(s.db, OWNER, { campaignId: CAMPAIGN, worldlineId: TARGET, viewer: 'gm' });
  assert.equal(gm.ok, true, JSON.stringify(gm));
  assert.equal(gm.data.template.version, 1);
  assert.equal(gm.data.sections.worldBible[0].content.dating, '约三千年前');
  assert.equal(gm.data.sections.prehistory[0].content.text, '星门建造年代：待定');
  assert.equal(gm.data.sections.secrets.length, 1);
  const player = await worldlineSettingViewV3(s.db, OWNER, { campaignId: CAMPAIGN, worldlineId: TARGET, viewer: 'player' });
  assert.equal(player.ok, true, JSON.stringify(player));
  assert.equal(player.data.sections.secrets.length, 0);
  assert.equal(JSON.stringify(player.data).includes('星门由守夜人开启'), false);
  const legacy = await worldlineSettingViewV3(s.db, OWNER, { campaignId: CAMPAIGN, worldlineId: TARGET, viewer: 'gm', legacyWorldBible: true });
  assert.equal(legacy.data.legacyRead.version, 1);
  assert.equal(legacy.data.legacyRead.digest, fixture.template.digest);

  const sourceAfter: any = await s.revision();
  assert.deepEqual(sourceAfter, sourceBefore);
  const sourceStateAfter: any = await stateFromComponents(s.db, OWNER, { campaignId: CAMPAIGN, worldlineId: SOURCE });
  assert.deepEqual(sourceStateAfter.flags, sourceStateBefore.flags);
  assert.deepEqual(sourceStateAfter.rng, sourceStateBefore.rng);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_doc WHERE owner_id=? AND family LIKE ?',
    OWNER, `%:${CAMPAIGN}:${SOURCE}`), sourceMemoryBefore);
});

test('W-02 identical business IDs commit in both lines; receipts, checkpoints and cursors cannot cross scopes', async t => {
  const s = await setup();
  t.after(s.close);
  const fixture = await publishFixtures(s);
  const created = await worldlineRestartV3(s.db, OWNER, restartArgs(fixture, TARGET, 'restart-002', 888));
  assert.equal(created.ok, true, JSON.stringify(created));

  const sharedEventId = 'epic-event-shared';
  const sharedIdem = 'epic-idem-shared';
  const sourceCommit = await s.call('event_commit', {
    campaignId: CAMPAIGN, worldlineId: SOURCE, eventId: sharedEventId, idempotencyKey: sharedIdem,
    expectedRevision: SOURCE_REVISION, statePatch: { flags: { epicRun: 'source' } }
  });
  const targetCommit = await s.call('event_commit', {
    campaignId: CAMPAIGN, worldlineId: TARGET, eventId: sharedEventId, idempotencyKey: sharedIdem,
    expectedRevision: 1, statePatch: { flags: { epicRun: 'target' } }
  });
  assert.equal(sourceCommit.ok, true, JSON.stringify(sourceCommit));
  assert.equal(targetCommit.ok, true, JSON.stringify(targetCommit));
  assert.notEqual(sourceCommit.data.receipt.id, targetCommit.data.receipt.id);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_event WHERE owner_id=? AND event_id=?', OWNER, sharedEventId), 2);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_tx WHERE owner_id=? AND idempotency_key=?', OWNER, `${CAMPAIGN}:${SOURCE}:${sharedIdem}`), 1);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_tx WHERE owner_id=? AND idempotency_key=?', OWNER, `${CAMPAIGN}:${TARGET}:${sharedIdem}`), 1);

  const wrongTarget = await s.call('event_receipt', { campaignId: CAMPAIGN, worldlineId: TARGET, lookup: sourceCommit.data.receipt.id });
  assert.equal(wrongTarget.code, 'receipt_not_found');
  const wrongSource = await s.call('event_receipt', { campaignId: CAMPAIGN, worldlineId: SOURCE, lookup: targetCommit.data.receipt.id });
  assert.equal(wrongSource.code, 'receipt_not_found');

  const checkpoint = await checkpointV3(s.db, OWNER, {
    campaignId: CAMPAIGN, worldlineId: SOURCE, id: 'epic-cp-001', label: '旧线检查点'
  });
  assert.equal(checkpoint.ok, true, JSON.stringify(checkpoint));
  const restore = await restoreCheckpointV3(s.db, OWNER, 'epic-cp-001', {
    campaignId: CAMPAIGN, worldlineId: TARGET, expectedRevision: 2
  });
  assert.equal(restore.ok, false);
  assert.equal(restore.code, 'scope_mismatch');

  const staleCursor = `v1:${Buffer.from(JSON.stringify({
    v: 'recall-v1', c: CAMPAIGN, w: SOURCE, q: hashText('晨星'), r: SOURCE_REVISION, o: 1
  })).toString('base64')}`;
  const cursorReplay = await s.call('memory_recall', {
    campaignId: CAMPAIGN, worldlineId: TARGET, viewer: 'gm', query: '晨星', cursor: staleCursor
  });
  assert.equal(cursorReplay.code, 'stale_cursor');

  const recovered = await s.call('session_recover', { campaignId: CAMPAIGN, worldlineId: TARGET, limit: 8 });
  assert.equal(recovered.ok, true, JSON.stringify(recovered));
  assert.equal(recovered.data.stateRevision, 2);
  assert.equal(recovered.data.campaignId, CAMPAIGN);
  assert.equal(recovered.data.worldlineId, TARGET);
  assert.equal(recovered.data.recentReceipts.some((receipt: any) => receipt.id === sourceCommit.data.receipt.id), false);

  const sourceRoll = await s.call('runtime_execute', {
    campaignId: CAMPAIGN, worldlineId: SOURCE, skill: 3, difficulty: 2,
    expectedRevision: SOURCE_REVISION + 1, idempotencyKey: 'source-continue'
  });
  assert.equal(sourceRoll.ok, true, JSON.stringify(sourceRoll));
  assert.equal((await s.revision(TARGET)).revision, 2);
});

test('W-03 concurrent creation, retry, pre-commit rejection and lost response leave one clean line', async t => {
  const s = await setup();
  t.after(s.close);
  const fixture = await publishFixtures(s);

  const concurrentTarget = 'wl-ng-concurrent';
  const gate = onceSqlGate(s.db, sql => sql === HEAD_SQL);
  gate.arm();
  const pending = worldlineRestartV3(s.db, OWNER, { ...restartArgs(fixture, concurrentTarget, 'race-a', 101) });
  await gate.wait();
  const winner = await worldlineRestartV3(s.db, OWNER, { ...restartArgs(fixture, concurrentTarget, 'race-b', 102) });
  gate.release();
  const loser = await pending;
  assert.equal(winner.ok, true, JSON.stringify(winner));
  assert.equal(loser.ok, false, JSON.stringify(loser));
  assert.equal(loser.code, 'worldline_exists');
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?', OWNER, CAMPAIGN, concurrentTarget), 1);

  const retryTarget = 'wl-ng-retry';
  const retryArgs = restartArgs(fixture, retryTarget, 'restart-retry', 303);
  const first = await worldlineRestartV3(s.db, OWNER, retryArgs);
  assert.equal(first.ok, true, JSON.stringify(first));
  const replay = await worldlineRestartV3(s.db, OWNER, retryArgs);
  assert.equal(replay.ok, true, JSON.stringify(replay));
  assert.equal(replay.data.duplicate, true);
  assert.equal(replay.data.receipt.id, first.data.receipt.id);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_tx WHERE owner_id=? AND idempotency_key=?', OWNER, `${CAMPAIGN}:${retryTarget}:restart-retry`), 1);

  const badHash = await worldlineRestartV3(s.db, OWNER, { ...restartArgs(fixture, 'wl-ng-bad-hash', 'bad-hash', 404), templateDigest: '0'.repeat(64) });
  assert.equal(badHash.ok, false);
  assert.equal(badHash.code, 'template_digest_mismatch');
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?', OWNER, CAMPAIGN, 'wl-ng-bad-hash'), 0);

  const missingRefTemplate = {
    ...fixture.template, templateId: 'epic-missing-ref', digest: undefined,
    requiredRefs: [{ kind: 'actionConfig', key: v4IndexKey(CAMPAIGN, 'missing.action', 1), version: 1, digest: '0'.repeat(64) }]
  };
  const missingRef = await worldlineManageV3(s.db, OWNER, {
    campaignId: CAMPAIGN, op: 'publishTemplate', template: missingRefTemplate
  });
  assert.equal(missingRef.ok, false);
  assert.equal(missingRef.code, 'template_ref_missing');

  const lostTarget = 'wl-ng-lost-response';
  const lostArgs = restartArgs(fixture, lostTarget, 'restart-lost', 505);
  const drop = dropBatchOnce(s.db);
  drop.arm();
  let lost: any = null;
  try { await worldlineRestartV3(s.db, OWNER, lostArgs); } catch (error) { lost = error; }
  drop.disarm();
  assert.equal(String(lost?.message), 'simulated_response_loss');
  const afterLoss = await worldlineRestartV3(s.db, OWNER, lostArgs);
  assert.equal(afterLoss.ok, true, JSON.stringify(afterLoss));
  assert.equal(afterLoss.data.duplicate, true);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?', OWNER, CAMPAIGN, lostTarget), 1);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_tx WHERE owner_id=? AND idempotency_key=?', OWNER, `${CAMPAIGN}:${lostTarget}:restart-lost`), 1);

  const source: any = await s.revision();
  assert.equal(source.revision, SOURCE_REVISION);
  assert.equal(source.rng_cursor, SOURCE_CURSOR);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_cas_guard'), 0);
});

test('W-04 resume reads the active worldline only; restart never inherits old flow state', async t => {
  const s = await setup();
  t.after(s.close);
  const fixture = await publishFixtures(s);
  const created = await worldlineRestartV3(s.db, OWNER, restartArgs(fixture, TARGET, 'restart-resume', 777));
  assert.equal(created.ok, true, JSON.stringify(created));

  const source = await s.call('session_bootstrap', { campaignId: CAMPAIGN, worldlineId: SOURCE, resume: true });
  const target = await s.call('session_bootstrap', { campaignId: CAMPAIGN, worldlineId: TARGET, resume: true });
  assert.equal(source.ok, true, JSON.stringify(source));
  assert.equal(target.ok, true, JSON.stringify(target));
  assert.equal(source.data.resume.scope.revision, SOURCE_REVISION);
  assert.equal(target.data.resume.scope.revision, 1);
  assert.equal(target.data.resume.scene, '星门前夜');
  assert.ok(target.data.resume.waitingOn.some((item: any) => item.id === 'DECIDE-GATE'));
  assert.equal(target.data.resume.waitingOn.some((item: any) => item.id === 'DECIDE-OLD'), false);
  assert.equal(target.data.resume.openItems.some((item: any) => item.id === 'DECIDE-OLD'), false);
  assert.equal(target.data.resume.lastCommitted, null);
  assert.equal(target.data.resume.effectiveRules.setting.templateId, 'epic-opening');
  // Global knowledge is referenced, not copied into worldline state.
  assert.equal(target.data.resume.effectiveRules.extensionKeys.includes('v4'), true);
});
