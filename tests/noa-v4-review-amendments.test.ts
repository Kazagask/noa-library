import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { hashText, sha256 } from '../packages/core/shared.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import {
  promoteV3AndActivate, actionManageV3, worldlineManageV3, worldlineRestartV3, worldlineSettingViewV3,
  checkpointV3, restoreCheckpointV3, v4IndexKey, v4IndexPrefix, v4IndexRange
} from '../apps/sites/src/storage-v3.js';
import { stateFromComponents } from '../apps/sites/src/state-core.js';
import worker from '../apps/sites/src/worker.js';

const SITES = join(process.cwd(), 'apps', 'sites');
const OWNER = 'review-owner';
const CAMPAIGN = 'REVIEW';
const WORLD = 'wl-main';
const ACTION = 'gods.match.resolve';
const SURFACE = 'gods.match';
const SEED = 20261209;
const CURSOR = 26;
const REVISION = 137;
const configDigest = (config: any) => sha256({ ...config, digest: undefined });
const assetDigest = (asset: any) => sha256({ ...asset, digest: undefined });
const REVIEW_SOURCE = `
globalThis.noaAction = {
  run(ctx) {
    const prior = ctx.state.extension && ctx.state.extension.review && ctx.state.extension.review.counter
      ? Number(ctx.state.extension.review.counter) || 0 : 0;
    const counter = prior + 1;
    ctx.emit({ op: 'set', path: 'extension.review.counter', value: counter });
    return { outcome: 'REVIEW_OK', projection: { counter } };
  }
};`;
const makeProgram = (programId: string, version = 1) => ({
  schema: 'noa-v4-action-program/v1', programId, version, language: 'javascript', source: REVIEW_SOURCE, digest: sha256(REVIEW_SOURCE)
});
const makeAsset = (campaignId: string, assetId: string, version = 1, surface = SURFACE, html = '<section data-noa-bind="data.counter">0</section>') => ({
  schema: 'noa-v4-ui-asset/v1', assetId, version, surface, format: 'html-fragment', html,
  bindings: [{ id: 'counter', path: 'data.counter', label: '计数' }]
});
const makeConfig = (campaignId: string, actionId: string, version: number, asset: any, program: any) => ({
  schema: 'noa-v4-action-config/v1', actionId, version, campaignId,
  rule: {
    kind: 'noa-v4-action-program/v1',
    program: { programId: program.programId, version: program.version, digest: program.digest },
    params: {},
    stateScope: { reads: ['extension.review.counter'], writes: ['extension.review.counter'] },
    limits: { maxEffects: 2 }
  },
  ui: { surface: asset.surface, assetId: asset.assetId, assetVersion: asset.version, assetDigest: assetDigest(asset) }
});

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'noa-v4-review-'));
  const db = new D1Sqlite(join(dir, 'state.sqlite'));
  applyMigrations(db, SITES);
  const document = initialVault();
  const base = structuredClone(document.campaigns.demo.lines['wl-main']);
  base.state = {
    ...base.state, docId: `state-${CAMPAIGN}-main`, campaignId: CAMPAIGN, worldlineId: WORLD,
    revision: REVISION, worldId: 'review-world', updatedAt: '2026-12-09T00:00:00.000Z',
    rng: { algorithm: 'mulberry32', seed: SEED, cursor: CURSOR },
    actors: { [OWNER]: { name: '诺娅', tag: 'STAR', skills: { GODS: 50 } } }, extension: {}
  };
  base.working = { ...base.working, campaignId: CAMPAIGN, worldlineId: WORLD, memoryRevision: 0 };
  base.manifest = { ...base.manifest, id: CAMPAIGN, title: 'REVIEW', worldId: 'review-world' };
  document.campaigns[CAMPAIGN] = { manifest: base.manifest, lines: { [WORLD]: base } };
  await promoteVault(db, OWNER, { dryRun: false }, null, document);
  await promoteV3AndActivate(db, OWNER, document, { frozen: false });
  const env = { DB: db, NOA_REPAIR_OWNER: OWNER, NOA_REPAIR_SECRET: 'review-secret' };
  let id = 0;
  const callAs = async (caller: string | null, name: string, args: Record<string, any> = {}, activeEnv = env) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (caller) headers['oai-authenticated-user-id'] = caller;
    const request = new Request('https://sites.local/mcp', {
      method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })
    });
    const json: any = await (await worker.fetch(request, activeEnv, {})).json();
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  const revision = (worldlineId = WORLD) => db.prepare(
    'SELECT revision,rng_cursor FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?'
  ).bind(OWNER, CAMPAIGN, worldlineId).first();
  const count = async (sql: string, ...params: any[]) => Number((await db.prepare(sql).bind(...params).first()).n ?? 0);
  return {
    dir, db, env, revision, count,
    call: (name: string, args: Record<string, any> = {}, activeEnv = env) => callAs(OWNER, name, args, activeEnv),
    callAs, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); }
  };
}

async function publishAssetAndConfig(s: any, asset: any, config: any) {
  const program = makeProgram(`program:${config.actionId}`, config.version);
  const p = await s.call('action_manage', { campaignId: config.campaignId, op: 'publishProgram', program });
  assert.equal(p.ok, true, JSON.stringify(p));
  const ap = await s.call('action_manage', { campaignId: config.campaignId, op: 'activateProgram', programId: program.programId, version: program.version });
  assert.equal(ap.ok, true, JSON.stringify(ap));
  const a = await s.call('action_manage', { campaignId: config.campaignId, op: 'publishAsset', asset });
  assert.equal(a.ok, true, JSON.stringify(a));
  const c = await s.call('action_manage', { campaignId: config.campaignId, op: 'publishConfig', config });
  assert.equal(c.ok, true, JSON.stringify(c));
  const ac = await s.call('action_manage', { campaignId: config.campaignId, op: 'activateConfig', actionId: config.actionId, version: config.version });
  assert.equal(ac.ok, true, JSON.stringify(ac));
  return { a, c, ac };
}

test('IS-01 action config keys isolate V3-legal campaigns with colon action ids and LIKE wildcards', async t => {
  const s = await setup();
  t.after(s.close);
  const cases = [
    { campaignId: 'A', actionId: 'B:C' },
    { campaignId: 'AB', actionId: 'C' },
    { campaignId: 'C_A', actionId: 'wild' },
    { campaignId: 'CXA', actionId: 'wild' },
    { campaignId: 'GODS', actionId: 'case' },
    { campaignId: 'gods', actionId: 'case' }
  ];
  for (const item of cases) {
    const asset = makeAsset(item.campaignId, `asset-${item.actionId}`);
    const program = makeProgram(`program:${item.actionId}`);
    const config = makeConfig(item.campaignId, item.actionId, 1, asset, program);
    await publishAssetAndConfig(s, asset, config);
  }
  // A config published only in A must not be visible when activating AB/B:C.
  const direct = await actionManageV3(s.db, OWNER, { campaignId: 'AB', op: 'activateConfig', actionId: 'B:C', version: 2 });
  assert.equal(direct.code, 'action_config_not_found');
  for (const campaignId of ['A', 'AB', 'C_A', 'CXA', 'GODS', 'gods']) {
    const listed = await actionManageV3(s.db, OWNER, { campaignId, op: 'listConfigs' });
    assert.equal(listed.ok, true, JSON.stringify(listed));
    assert.equal(listed.data.items.length, 1, `${campaignId} 只能看到本作用域配置`);
    assert.equal(listed.data.items[0].key.startsWith(v4IndexPrefix(campaignId)), true);
    const programs = await actionManageV3(s.db, OWNER, { campaignId, op: 'listPrograms' });
    assert.equal(programs.ok, true, JSON.stringify(programs));
    assert.equal(programs.data.items.length, 1, `${campaignId} 只能看到本作用域 Program`);
    assert.equal(programs.data.items[0].key.startsWith(v4IndexPrefix(campaignId)), true);
  }
});

test('IDX-01 V4 list operations use indexed key ranges instead of LIKE', async t => {
  const s = await setup();
  t.after(s.close);
  const statements: string[] = [];
  const fakeDb = {
    prepare(sql: string) {
      statements.push(sql);
      return { bind() { return { async first(){return null;}, async all() { return { results: [] }; } }; } };
    }
  };
  const [fromKey, toKey] = v4IndexRange('RANGE_CAMPAIGN');
  for (const op of ['listPrograms', 'listConfigs', 'listAssets']) {
    statements.length = 0;
    const result = await actionManageV3(fakeDb as any, OWNER, { campaignId: 'RANGE_CAMPAIGN', op });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(statements.length, op==='listConfigs'?2:1);
    assert.equal(statements.at(-1).includes('LIKE'), false);
    assert.equal(statements.at(-1).includes('key>=? AND key<?'), true);
  }
  statements.length = 0;
  const fakeWorldlineDb = { prepare(sql: string) { statements.push(sql); return { bind() { return { async first(){return null;}, async all() { return { results: [] }; } }; } }; } };
  const templates = await worldlineManageV3(fakeWorldlineDb as any, OWNER, { campaignId: 'RANGE_CAMPAIGN', op: 'listTemplates' });
  assert.equal(templates.ok, true, JSON.stringify(templates));
  assert.equal(statements[0].includes('key>=? AND key<?'), true);
  assert.equal(v4IndexPrefix('RANGE_CAMPAIGN'), fromKey);
  assert.equal(toKey.startsWith(fromKey), true);
  const plan = await s.db.prepare(
    'EXPLAIN QUERY PLAN SELECT key,value FROM noa_v3_index WHERE owner_id=? AND kind=? AND key>=? AND key<? ORDER BY key LIMIT 200'
  ).bind(OWNER, 'v4.action.program', fromKey, toKey).all();
  assert.match(plan.results[0].detail, /USING INDEX sqlite_autoindex_noa_v3_index_1/);
});

test('IS-02 UI asset keys isolate V3-legal campaigns with colon asset ids and LIKE wildcards', async t => {
  const s = await setup();
  t.after(s.close);
  const first = makeAsset('A', 'B:C', 1, SURFACE, '<section>scope-A</section>');
  const second = makeAsset('AB', 'C', 1, SURFACE, '<section>scope-AB</section>');
  const wildcard = makeAsset('C_A', 'asset', 1, SURFACE, '<section>scope-C_A</section>');
  const matched = makeAsset('CXA', 'asset', 1, SURFACE, '<section>scope-CXA</section>');
  for (const [campaignId, asset] of [['A', first], ['AB', second], ['C_A', wildcard], ['CXA', matched]] as const) {
    const published = await actionManageV3(s.db, OWNER, { campaignId, op: 'publishAsset', asset });
    assert.equal(published.ok, true, JSON.stringify(published));
    const activated = await actionManageV3(s.db, OWNER, { campaignId, op: 'activateAsset', assetId: asset.assetId, version: 1, surface: SURFACE });
    assert.equal(activated.ok, true, JSON.stringify(activated));
  }
  const readA = await actionManageV3(s.db, OWNER, { campaignId: 'A', op: 'publishAsset', asset: first });
  assert.equal(readA.ok, true);
  assert.equal(readA.data.duplicate, true);
  const listedA = await actionManageV3(s.db, OWNER, { campaignId: 'A', op: 'listAssets' });
  assert.equal(listedA.data.items.length, 1);
  assert.equal(listedA.data.items[0].assetId, first.assetId);
  const listedWild = await actionManageV3(s.db, OWNER, { campaignId: 'C_A', op: 'listAssets' });
  assert.equal(listedWild.data.items.length, 1);
  assert.equal(listedWild.data.items[0].assetId, 'asset');
});

async function publishWorldlineFixture(s: any, campaignId: string, marker: string, initial: any = {}) {
  const document = {
    schema: 'noa-v4-library-document/v1', campaignId, documentId: 'world-bible', kind: 'worldBible',
    version: 1, visibility: 'public', title: '世界书', content: { marker }
  };
  const publishedDoc = await worldlineManageV3(s.db, OWNER, { campaignId, op: 'publishSettingDocument', document });
  assert.equal(publishedDoc.ok, true, JSON.stringify(publishedDoc));
  const template = {
    schema: 'noa-v4-worldline-template/v1', campaignId, templateId: 'opening', version: 1,
    worldId: 'world', title: '开局', approvedBy: 'author', approvedAt: '2026-12-09T00:00:00.000Z',
    settingRefs: {
      worldBible: { documentId: document.documentId, version: 1, digest: publishedDoc.data.digest },
      axioms: [], prehistory: [], archetypes: [], factions: [], secrets: []
    },
    requiredRefs: [{ kind: 'libraryDoc', key: v4IndexKey(campaignId, document.documentId, 1), version: 1, digest: publishedDoc.data.digest }],
    initial: {
      actors: {}, inventory: [], resources: {}, quests: [], flags: {}, extension: {},
      clock: { turn: 0, date: '', period: 'day' }, scene: '开篇', pendingEvents: [],
      entities: [], relations: [], episodes: [], ...initial
    }
  };
  const publishedTemplate = await worldlineManageV3(s.db, OWNER, { campaignId, op: 'publishTemplate', template });
  assert.equal(publishedTemplate.ok, true, JSON.stringify(publishedTemplate));
  return publishedTemplate.data;
}

async function scopeSnapshot(s: any, campaignId: string, worldlineId: string) {
  const all = async (sql: string, ...params: any[]) => (await s.db.prepare(sql).bind(...params).all()).results;
  const docs = async (...families: string[]) => all(
    `SELECT family,slot,version,digest,body FROM noa_v3_doc WHERE owner_id=? AND family IN (${families.map(() => '?').join(',')}) ORDER BY family,slot`,
    OWNER, ...families);
  return {
    manifest: await docs(`manifest:${campaignId}:${worldlineId}`),
    working: await docs(`working:${campaignId}:${worldlineId}`),
    memory: await docs(`entity:${campaignId}:${worldlineId}`, `relation:${campaignId}:${worldlineId}`, `episode:${campaignId}:${worldlineId}`),
    components: await all(
      'SELECT entity_id,component_type,component_key,digest,body FROM noa_v3_component WHERE owner_id=? AND campaign_id=? AND worldline_id=? ORDER BY entity_id,component_type,component_key',
      OWNER, campaignId, worldlineId),
    revision: await s.db.prepare(
      'SELECT revision,memory_revision,rng_cursor FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?'
    ).bind(OWNER, campaignId, worldlineId).first(),
    events: await all(
      'SELECT event_id,digest,body FROM noa_v3_event WHERE owner_id=? AND campaign_id=? AND worldline_id=? ORDER BY event_id',
      OWNER, campaignId, worldlineId),
    tx: await all(
      `SELECT idempotency_key,event_id,receipt_id,body FROM noa_v3_tx WHERE owner_id=? AND worldline_id=? AND json_extract(body,'$.receipt.campaignId')=? ORDER BY idempotency_key`,
      OWNER, worldlineId, campaignId),
    checkpoints: await all(
      'SELECT id,campaign_id,worldline_id,revision,parent_id FROM noa_v3_checkpoint_meta WHERE owner_id=? AND campaign_id=? AND worldline_id=? ORDER BY id',
      OWNER, campaignId, worldlineId)
  };
}

test('IS-03 V4 scope identifiers reject V3-unsafe forms before any write', async t => {
  const s = await setup();
  t.after(s.close);
  const totals = async () => ({
    index: await s.count('SELECT count(*) n FROM noa_v3_index'),
    doc: await s.count('SELECT count(*) n FROM noa_v3_doc'),
    revision: await s.count('SELECT count(*) n FROM noa_v3_revision'),
    tx: await s.count('SELECT count(*) n FROM noa_v3_tx'),
    event: await s.count('SELECT count(*) n FROM noa_v3_event')
  });

  const beforePublish = await totals();
  const badCampaign = 'W:B';
  const badDoc = {
    schema: 'noa-v4-library-document/v1', campaignId: badCampaign, documentId: 'world-bible', kind: 'worldBible',
    version: 1, visibility: 'public', title: '非法作用域', content: { marker: 'bad' }
  };
  const published = await worldlineManageV3(s.db, OWNER, {
    campaignId: badCampaign, op: 'publishSettingDocument', document: badDoc
  });
  assert.equal(published.ok, false, JSON.stringify(published));
  assert.equal(published.code, 'invalid_arguments');
  assert.deepEqual(await totals(), beforePublish);

  const fixture = await publishWorldlineFixture(s, CAMPAIGN, 'legal-template');
  const beforeScopeCalls = await totals();

  const badCampaignRestart = await worldlineRestartV3(s.db, OWNER, {
    campaignId: badCampaign, worldlineId: 'wl-safe', templateId: fixture.templateId, templateVersion: 1,
    templateDigest: fixture.digest, idempotencyKey: 'bad-campaign-restart', rngSeed: 1
  });
  assert.equal(badCampaignRestart.ok, false, JSON.stringify(badCampaignRestart));
  assert.equal(badCampaignRestart.code, 'invalid_arguments');

  const badWorldlineRestart = await worldlineRestartV3(s.db, OWNER, {
    campaignId: CAMPAIGN, worldlineId: 'B:L', templateId: fixture.templateId, templateVersion: 1,
    templateDigest: fixture.digest, idempotencyKey: 'bad-worldline-restart', rngSeed: 2
  });
  assert.equal(badWorldlineRestart.ok, false, JSON.stringify(badWorldlineRestart));
  assert.equal(badWorldlineRestart.code, 'invalid_arguments');

  const badView = await worldlineSettingViewV3(s.db, OWNER, { campaignId: CAMPAIGN, worldlineId: 'L', viewer: 'gm' });
  assert.equal(badView.ok, false, JSON.stringify(badView));
  assert.equal(badView.code, 'invalid_arguments');

  const badManage = await s.call('action_manage', { campaignId: badCampaign, op: 'listAssets' });
  assert.equal(badManage.ok, false, JSON.stringify(badManage));
  assert.equal(badManage.code, 'invalid_arguments');

  const badExecute = await s.call('action_execute', {
    campaignId: CAMPAIGN, worldlineId: 'L', actionId: ACTION, expectedRevision: REVISION,
    idempotencyKey: 'bad-scope-execute', params: {}
  });
  assert.equal(badExecute.ok, false, JSON.stringify(badExecute));
  assert.equal(badExecute.code, 'invalid_arguments');

  assert.deepEqual(await totals(), beforeScopeCalls);
});

test('IS-04 legal worldlines isolate V3 docs, state, memory, RNG, events, receipts and checkpoints', async t => {
  const s = await setup();
  t.after(s.close);
  const fixture = await publishWorldlineFixture(s, CAMPAIGN, 'scope-legal', {
    actors: { NOA: { name: '诺娅', tag: 'STAR', skills: { GODS: 50 } } },
    entities: [{ id: 'scope-entity', name: '晨星', type: 'person', knownBy: ['*'] }],
    relations: [{ id: 'scope-relation', subject: 'NOA', object: 'scope-entity', type: 'ally', knownBy: ['*'] }],
    episodes: [{ id: 'scope-episode', title: '开篇', summary: '初始', at: '', knownBy: ['*'] }]
  });
  const lineA = 'wl-scope-a';
  const lineB = 'wl-scope-b';

  const first = await worldlineRestartV3(s.db, OWNER, {
    campaignId: CAMPAIGN, worldlineId: lineA, templateId: fixture.templateId, templateVersion: 1,
    templateDigest: fixture.digest, idempotencyKey: 'scope-a', rngSeed: 101
  });
  assert.equal(first.ok, true, JSON.stringify(first));
  const firstBeforeSecond = await scopeSnapshot(s, CAMPAIGN, lineA);

  const second = await worldlineRestartV3(s.db, OWNER, {
    campaignId: CAMPAIGN, worldlineId: lineB, templateId: fixture.templateId, templateVersion: 1,
    templateDigest: fixture.digest, idempotencyKey: 'scope-b', rngSeed: 202
  });
  assert.equal(second.ok, true, JSON.stringify(second));
  // Creating the second line must not mutate any authoritative document of the first.
  assert.deepEqual(await scopeSnapshot(s, CAMPAIGN, lineA), firstBeforeSecond);

  const secondSnapshot = await scopeSnapshot(s, CAMPAIGN, lineB);
  assert.notDeepEqual(secondSnapshot.manifest, firstBeforeSecond.manifest);
  assert.notDeepEqual(secondSnapshot.working, firstBeforeSecond.working);
  assert.notDeepEqual(secondSnapshot.memory, firstBeforeSecond.memory);
  assert.notDeepEqual(secondSnapshot.events, firstBeforeSecond.events);
  assert.notDeepEqual(secondSnapshot.tx, firstBeforeSecond.tx);

  const stateA: any = await stateFromComponents(s.db, OWNER, { campaignId: CAMPAIGN, worldlineId: lineA });
  const stateB: any = await stateFromComponents(s.db, OWNER, { campaignId: CAMPAIGN, worldlineId: lineB });
  assert.equal(stateA.rng.seed, 101);
  assert.equal(stateB.rng.seed, 202);
  assert.equal((await s.revision(lineA)).rng_cursor, 0);
  assert.equal((await s.revision(lineB)).rng_cursor, 0);

  const sharedEventId = 'scope-shared-event';
  const sharedIdem = 'scope-shared-idem';
  const commitA = await s.call('event_commit', {
    campaignId: CAMPAIGN, worldlineId: lineA, eventId: sharedEventId, idempotencyKey: sharedIdem,
    expectedRevision: 1, statePatch: {
      flags: { scope: 'A' },
      extension: { business: { chat_groups: [{ name: '作用域组', group_alias: 'scope', restored_members: [], confirmed_members: [], member_list_complete: true }] } }
    }
  });
  const commitB = await s.call('event_commit', {
    campaignId: CAMPAIGN, worldlineId: lineB, eventId: sharedEventId, idempotencyKey: sharedIdem,
    expectedRevision: 1, statePatch: { flags: { scope: 'B' } }
  });
  assert.equal(commitA.ok, true, JSON.stringify(commitA));
  assert.equal(commitB.ok, true, JSON.stringify(commitB));
  assert.notEqual(commitA.data.receipt.id, commitB.data.receipt.id);
  // extension.sync must keep the original V3 composite key; V4 hashed keys are
  // only for V4-owned index kinds.
  const syncStamp: any = await s.db.prepare(
    'SELECT value FROM noa_v3_index WHERE owner_id=? AND kind=? AND key=?'
  ).bind(OWNER, 'extension.sync', `${CAMPAIGN}:${lineA}`).first();
  assert.ok(syncStamp, 'extension.sync 应保留 V3 原始复合键');
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_event WHERE owner_id=? AND event_id=?', OWNER, sharedEventId), 2);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_tx WHERE owner_id=? AND idempotency_key=?', OWNER, `${CAMPAIGN}:${lineA}:${sharedIdem}`), 1);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_tx WHERE owner_id=? AND idempotency_key=?', OWNER, `${CAMPAIGN}:${lineB}:${sharedIdem}`), 1);
  const wrongReceipt = await s.call('event_receipt', {
    campaignId: CAMPAIGN, worldlineId: lineB, lookup: commitA.data.receipt.id
  });
  assert.equal(wrongReceipt.code, 'receipt_not_found');

  const rollA = await s.call('runtime_execute', {
    campaignId: CAMPAIGN, worldlineId: lineA, skill: 1, difficulty: 1,
    expectedRevision: 2, idempotencyKey: 'scope-roll-a'
  });
  const rollB = await s.call('runtime_execute', {
    campaignId: CAMPAIGN, worldlineId: lineB, skill: 1, difficulty: 1,
    expectedRevision: 2, idempotencyKey: 'scope-roll-b'
  });
  assert.equal(rollA.ok, true, JSON.stringify(rollA));
  assert.equal(rollB.ok, true, JSON.stringify(rollB));
  assert.equal((await s.revision(lineA)).rng_cursor, 1);
  assert.equal((await s.revision(lineB)).rng_cursor, 1);

  const cpA = await checkpointV3(s.db, OWNER, {
    campaignId: CAMPAIGN, worldlineId: lineA, id: 'scope-cp-a', label: 'A'
  });
  const cpB = await checkpointV3(s.db, OWNER, {
    campaignId: CAMPAIGN, worldlineId: lineB, id: 'scope-cp-b', label: 'B'
  });
  assert.equal(cpA.ok, true, JSON.stringify(cpA));
  assert.equal(cpB.ok, true, JSON.stringify(cpB));
  const cpMetaA: any = await s.db.prepare(
    'SELECT campaign_id,worldline_id FROM noa_v3_checkpoint_meta WHERE owner_id=? AND id=?'
  ).bind(OWNER, 'scope-cp-a').first();
  const cpMetaB: any = await s.db.prepare(
    'SELECT campaign_id,worldline_id FROM noa_v3_checkpoint_meta WHERE owner_id=? AND id=?'
  ).bind(OWNER, 'scope-cp-b').first();
  assert.deepEqual([cpMetaA.campaign_id, cpMetaA.worldline_id], [CAMPAIGN, lineA]);
  assert.deepEqual([cpMetaB.campaign_id, cpMetaB.worldline_id], [CAMPAIGN, lineB]);
  const crossRestore = await restoreCheckpointV3(s.db, OWNER, 'scope-cp-a', {
    campaignId: CAMPAIGN, worldlineId: lineB, expectedRevision: 3
  });
  assert.equal(crossRestore.ok, false);
  assert.equal(crossRestore.code, 'scope_mismatch');
});

test('IS-05 orphan Manifest/Working docs block restart without UPSERT overwrite', async t => {
  const s = await setup();
  t.after(s.close);
  const fixture = await publishWorldlineFixture(s, CAMPAIGN, 'orphan-guard');
  const cases = [
    { target: 'wl-orphan-manifest', family: `manifest:${CAMPAIGN}:wl-orphan-manifest` },
    { target: 'wl-orphan-working', family: `working:${CAMPAIGN}:wl-orphan-working` }
  ];
  for (const item of cases) {
    const orphan = { orphan: true, family: item.family };
    const body = JSON.stringify(orphan);
    const digest = hashText(body);
    await s.db.prepare('INSERT INTO noa_v3_doc VALUES (?,?,?,?,?,?)')
      .bind(OWNER, item.family, '', 99, body, digest).run();

    const result = await worldlineRestartV3(s.db, OWNER, {
      campaignId: CAMPAIGN, worldlineId: item.target, templateId: fixture.templateId, templateVersion: 1,
      templateDigest: fixture.digest, idempotencyKey: `orphan-${item.target}`, rngSeed: 303
    });
    assert.equal(result.ok, false, JSON.stringify(result));
    assert.equal(result.code, 'worldline_exists');
    assert.equal(await s.count(
      'SELECT count(*) n FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?',
      OWNER, CAMPAIGN, item.target), 0);
    assert.equal(await s.count(
      `SELECT count(*) n FROM noa_v3_tx WHERE owner_id=? AND worldline_id=? AND json_extract(body,'$.receipt.campaignId')=?`,
      OWNER, item.target, CAMPAIGN), 0);
    assert.equal(await s.count(
      'SELECT count(*) n FROM noa_v3_event WHERE owner_id=? AND campaign_id=? AND worldline_id=?',
      OWNER, CAMPAIGN, item.target), 0);
    const after: any = await s.db.prepare(
      'SELECT version,body,digest FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot=?'
    ).bind(OWNER, item.family, '').first();
    assert.equal(after.version, 99);
    assert.equal(after.body, body);
    assert.equal(after.digest, digest);
  }
});

test('REF-01 Action publish rejects missing, mismatched and wrong-digest UI references', async t => {
  const s = await setup();
  t.after(s.close);
  const asset = makeAsset(CAMPAIGN, 'panel');
  const published = await s.call('action_manage', { campaignId: CAMPAIGN, op: 'publishAsset', asset });
  assert.equal(published.ok, true, JSON.stringify(published));

  const missing = makeConfig(CAMPAIGN, 'missing-ref', 1, { ...asset, version: 9 }, makeProgram('program:missing-ref'));
  assert.equal((await s.call('action_manage', { campaignId: CAMPAIGN, op: 'publishConfig', config: missing })).code, 'ui_asset_ref_missing');
  const wrongSurface = makeConfig(CAMPAIGN, 'wrong-surface', 1, { ...asset, surface: 'other.surface' }, makeProgram('program:wrong-surface'));
  assert.equal((await s.call('action_manage', { campaignId: CAMPAIGN, op: 'publishConfig', config: wrongSurface })).code, 'ui_asset_ref_mismatch');
  const wrongDigest = makeConfig(CAMPAIGN, 'wrong-digest', 1, asset, makeProgram('program:wrong-digest'));
  wrongDigest.ui.assetDigest = '0'.repeat(64);
  assert.equal((await s.call('action_manage', { campaignId: CAMPAIGN, op: 'publishConfig', config: wrongDigest })).code, 'ui_asset_digest_mismatch');
  const noDigest = makeConfig(CAMPAIGN, 'no-digest', 1, asset, makeProgram('program:no-digest'));
  delete noDigest.ui.assetDigest;
  assert.equal((await s.call('action_manage', { campaignId: CAMPAIGN, op: 'publishConfig', config: noDigest })).code, 'invalid_arguments');
});

function hookOnce(db: any, match: (sql: string, params: any[]) => boolean, action: () => Promise<void>) {
  let fired = false;
  let busy = false;
  const wrap = {
    prepare(sql: string) {
      const statement = db.prepare(sql);
      return {
        bind(...params: any[]) {
          const bound = statement.bind(...params);
          return {
            sql, params,
            async first() {
              const row = await bound.first();
              if (!fired && !busy && match(sql, params)) {
                fired = true;
                busy = true;
                try { await action(); } finally { busy = false; }
              }
              return row;
            },
            async all() { return bound.all(); },
            async run() { return bound.run(); }
          };
        }
      };
    },
    async batch(statements: any[]) { return db.batch(statements); }
  };
  return wrap;
}

test('REF-02 activation racing execution keeps one config/asset version per receipt', async t => {
  const s = await setup();
  t.after(s.close);
  const assetV1 = makeAsset(CAMPAIGN, 'panel', 1, SURFACE, '<section data-version="1"></section>');
  const configV1 = makeConfig(CAMPAIGN, ACTION, 1, assetV1, makeProgram(`program:${ACTION}`, 1));
  await publishAssetAndConfig(s, assetV1, configV1);
  const assetV2 = makeAsset(CAMPAIGN, 'panel', 2, SURFACE, '<section data-version="2"></section>');
  const configV2 = makeConfig(CAMPAIGN, ACTION, 2, assetV2, makeProgram(`program:${ACTION}`, 2));
  const programV2 = makeProgram(`program:${ACTION}`, 2);
  assert.equal((await s.call('action_manage', { campaignId: CAMPAIGN, op: 'publishProgram', program: programV2 })).ok, true);
  assert.equal((await s.call('action_manage', { campaignId: CAMPAIGN, op: 'activateProgram', programId: programV2.programId, version: 2 })).ok, true);
  const p2 = await s.call('action_manage', { campaignId: CAMPAIGN, op: 'publishAsset', asset: assetV2 });
  const c2 = await s.call('action_manage', { campaignId: CAMPAIGN, op: 'publishConfig', config: configV2 });
  assert.equal(p2.ok, true, JSON.stringify(p2));
  assert.equal(c2.ok, true, JSON.stringify(c2));

  const hookedDb = hookOnce(s.db,
    (sql, params) => sql.includes('noa_v3_index') && params[1] === 'v4.action.active',
    async () => {
      const switched = await s.call('action_manage', { campaignId: CAMPAIGN, op: 'activateConfig', actionId: ACTION, version: 2 });
      assert.equal(switched.ok, true, JSON.stringify(switched));
    });
  const hookedEnv = { ...s.env, DB: hookedDb };
  const before = await s.revision();
  const result = await s.call('action_execute', {
    campaignId: CAMPAIGN, worldlineId: WORLD, actionId: ACTION, expectedRevision: before.revision,
    idempotencyKey: 'race-001', params: {}
  }, hookedEnv);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.data.receipt.configVersion, 1);
  assert.equal(result.data.receipt.configDigest, configDigest(configV1));
  assert.equal(result.data.projection.configVersion, 1);
  assert.equal(result.data.projection.assetVersion, 1);
  assert.equal(result.data.projection.assetDigest, assetDigest(assetV1));

  const active = await actionManageV3(s.db, OWNER, { campaignId: CAMPAIGN, op: 'listConfigs' });
  assert.equal(active.data.items.length, 2);
  const current = await s.call('action_manage', { campaignId: CAMPAIGN, op: 'listConfigs' });
  assert.equal(current.ok, true);
});

test('PROJ-01 historical ui_view uses receipt snapshot, never current state', async t => {
  const s = await setup();
  t.after(s.close);
  const asset = makeAsset(CAMPAIGN, 'panel');
  const config = makeConfig(CAMPAIGN, ACTION, 1, asset, makeProgram(`program:${ACTION}`));
  await publishAssetAndConfig(s, asset, config);
  const firstRevision = (await s.revision()).revision;
  const first = await s.call('action_execute', {
    campaignId: CAMPAIGN, worldlineId: WORLD, actionId: ACTION, expectedRevision: firstRevision,
    idempotencyKey: 'snapshot-1', params: {}
  });
  assert.equal(first.ok, true, JSON.stringify(first));
  const second = await s.call('action_execute', {
    campaignId: CAMPAIGN, worldlineId: WORLD, actionId: ACTION, expectedRevision: firstRevision + 1,
    idempotencyKey: 'snapshot-2', params: {}
  });
  assert.equal(second.ok, true, JSON.stringify(second));

  const historical = await s.call('ui_view', {
    campaignId: CAMPAIGN, worldlineId: WORLD, surface: SURFACE, receiptId: first.data.receipt.id
  });
  assert.equal(historical.ok, true, JSON.stringify(historical));
  assert.equal(historical.data.projection.revision, first.data.receipt.appliedRevision);
  assert.equal(historical.data.viewData.data.counter, 1);
  assert.equal(historical.data.projection.data.counter, 1);
  assert.equal(second.data.projection.revision, firstRevision + 2);
  assert.equal(second.data.projection.data.counter, 2);
  assert.equal((await s.revision(WORLD)).rng_cursor, CURSOR, '无 RNG 预算的 Program 不得推进权威游标');
});
