import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { deterministicRoll, sha256 } from '../packages/core/shared.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import {
  promoteV3AndActivate, actionManageV3, worldlineManageV3, worldlineRestartV3, worldlineSettingViewV3,
  v4IndexKey, v4IndexPrefix
} from '../apps/sites/src/storage-v3.js';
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
const makeAsset = (campaignId: string, assetId: string, version = 1, surface = SURFACE, html = '<section data-noa-bind="match.turn">0</section>') => ({
  schema: 'noa-v4-ui-asset/v1', assetId, version, surface, format: 'html-fragment', html,
  bindings: [{ id: 'turn', path: 'match.turn', label: '回合' }]
});
const makeConfig = (campaignId: string, actionId: string, version: number, asset: any) => ({
  schema: 'noa-v4-action-config/v1', actionId, version, campaignId,
  rule: {
    kind: 'gods.match.resolve/v1', skillKey: 'GODS', tagKey: 'tag', difficulty: 40,
    bonusByTag: { STAR: 5 }, winScore: 2, lossScore: 1, maxTurns: 10, historyLimit: 5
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
  const revision = () => db.prepare(
    'SELECT revision,rng_cursor FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?'
  ).bind(OWNER, CAMPAIGN, WORLD).first();
  return {
    dir, db, env, revision,
    call: (name: string, args: Record<string, any> = {}, activeEnv = env) => callAs(OWNER, name, args, activeEnv),
    callAs, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); }
  };
}

async function publishAssetAndConfig(s: any, asset: any, config: any) {
  const a = await s.call('action_manage', { campaignId: config.campaignId, op: 'publishAsset', asset });
  assert.equal(a.ok, true, JSON.stringify(a));
  const c = await s.call('action_manage', { campaignId: config.campaignId, op: 'publishConfig', config });
  assert.equal(c.ok, true, JSON.stringify(c));
  const ac = await s.call('action_manage', { campaignId: config.campaignId, op: 'activateConfig', actionId: config.actionId, version: config.version });
  assert.equal(ac.ok, true, JSON.stringify(ac));
  return { a, c, ac };
}

test('IS-01 action config keys isolate colon and LIKE-wildcard campaign/action collisions', async t => {
  const s = await setup();
  t.after(s.close);
  const cases = [
    { campaignId: 'A:B', actionId: 'C', collision: 'A:B:C:1' },
    { campaignId: 'A', actionId: 'B:C', collision: 'A:B:C:1' },
    { campaignId: 'C_A', actionId: 'wild', collision: 'C_A:wild:1' },
    { campaignId: 'CXA', actionId: 'wild', collision: 'CXA:wild:1' },
    { campaignId: 'GODS', actionId: 'case', collision: 'GODS:case:1' },
    { campaignId: 'gods', actionId: 'case', collision: 'gods:case:1' }
  ];
  for (const item of cases) {
    const asset = makeAsset(item.campaignId, `asset-${item.actionId}`);
    const config = makeConfig(item.campaignId, item.actionId, 1, asset);
    await publishAssetAndConfig(s, asset, config);
  }
  // A config published only in A:B must not be visible when activating A/B:C.
  const direct = await actionManageV3(s.db, OWNER, { campaignId: 'A', op: 'activateConfig', actionId: 'B:C', version: 2 });
  assert.equal(direct.code, 'action_config_not_found');
  for (const campaignId of ['A:B', 'A', 'C_A', 'CXA', 'GODS', 'gods']) {
    const listed = await actionManageV3(s.db, OWNER, { campaignId, op: 'listConfigs' });
    assert.equal(listed.ok, true, JSON.stringify(listed));
    assert.equal(listed.data.items.length, 1, `${campaignId} 只能看到本作用域配置`);
    assert.equal(listed.data.items[0].key.startsWith(v4IndexPrefix(campaignId)), true);
  }
});

test('IS-02 UI asset keys isolate asset-id collisions and list only own campaign', async t => {
  const s = await setup();
  t.after(s.close);
  const first = makeAsset('A:B', 'C', 1, SURFACE, '<section>scope-A:B</section>');
  const second = makeAsset('A', 'B:C', 1, SURFACE, '<section>scope-A</section>');
  const wildcard = makeAsset('C_A', 'asset', 1, SURFACE, '<section>scope-C_A</section>');
  const matched = makeAsset('CXA', 'asset', 1, SURFACE, '<section>scope-CXA</section>');
  for (const [campaignId, asset] of [['A:B', first], ['A', second], ['C_A', wildcard], ['CXA', matched]] as const) {
    const published = await actionManageV3(s.db, OWNER, { campaignId, op: 'publishAsset', asset });
    assert.equal(published.ok, true, JSON.stringify(published));
    const activated = await actionManageV3(s.db, OWNER, { campaignId, op: 'activateAsset', assetId: asset.assetId, version: 1, surface: SURFACE });
    assert.equal(activated.ok, true, JSON.stringify(activated));
  }
  const readA = await actionManageV3(s.db, OWNER, { campaignId: 'A', op: 'publishAsset', asset: second });
  assert.equal(readA.ok, true);
  assert.equal(readA.data.duplicate, true);
  const listedA = await actionManageV3(s.db, OWNER, { campaignId: 'A', op: 'listAssets' });
  assert.equal(listedA.data.items.length, 1);
  assert.equal(listedA.data.items[0].assetId, second.assetId);
  const listedWild = await actionManageV3(s.db, OWNER, { campaignId: 'C_A', op: 'listAssets' });
  assert.equal(listedWild.data.items.length, 1);
  assert.equal(listedWild.data.items[0].assetId, 'asset');
});

async function publishWorldlineFixture(s: any, campaignId: string, marker: string) {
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
      entities: [], relations: [], episodes: []
    }
  };
  const publishedTemplate = await worldlineManageV3(s.db, OWNER, { campaignId, op: 'publishTemplate', template });
  assert.equal(publishedTemplate.ok, true, JSON.stringify(publishedTemplate));
  return publishedTemplate.data;
}

test('IS-03 worldline binding keys isolate colon-colliding campaign/worldline scopes', async t => {
  const s = await setup();
  t.after(s.close);
  const templateA = await publishWorldlineFixture(s, 'W:B', 'campaign-W:B');
  const templateB = await publishWorldlineFixture(s, 'W', 'campaign-W');
  const first = await worldlineRestartV3(s.db, OWNER, {
    campaignId: 'W:B', worldlineId: 'L', templateId: templateA.templateId, templateVersion: 1,
    templateDigest: templateA.digest, idempotencyKey: 'restart-A', rngSeed: 1
  });
  const second = await worldlineRestartV3(s.db, OWNER, {
    campaignId: 'W', worldlineId: 'B:L', templateId: templateB.templateId, templateVersion: 1,
    templateDigest: templateB.digest, idempotencyKey: 'restart-B', rngSeed: 2
  });
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(second.ok, true, JSON.stringify(second));
  const viewA = await worldlineSettingViewV3(s.db, OWNER, { campaignId: 'W:B', worldlineId: 'L', viewer: 'gm' });
  const viewB = await worldlineSettingViewV3(s.db, OWNER, { campaignId: 'W', worldlineId: 'B:L', viewer: 'gm' });
  assert.equal(viewA.ok, true, JSON.stringify(viewA));
  assert.equal(viewB.ok, true, JSON.stringify(viewB));
  assert.equal(viewA.data.sections.worldBible[0].content.marker, 'campaign-W:B');
  assert.equal(viewB.data.sections.worldBible[0].content.marker, 'campaign-W');
});

test('REF-01 Action publish rejects missing, mismatched and wrong-digest UI references', async t => {
  const s = await setup();
  t.after(s.close);
  const asset = makeAsset(CAMPAIGN, 'panel');
  const published = await s.call('action_manage', { campaignId: CAMPAIGN, op: 'publishAsset', asset });
  assert.equal(published.ok, true, JSON.stringify(published));

  const missing = makeConfig(CAMPAIGN, 'missing-ref', 1, { ...asset, version: 9 });
  assert.equal((await s.call('action_manage', { campaignId: CAMPAIGN, op: 'publishConfig', config: missing })).code, 'ui_asset_ref_missing');
  const wrongSurface = makeConfig(CAMPAIGN, 'wrong-surface', 1, { ...asset, surface: 'other.surface' });
  assert.equal((await s.call('action_manage', { campaignId: CAMPAIGN, op: 'publishConfig', config: wrongSurface })).code, 'ui_asset_ref_mismatch');
  const wrongDigest = makeConfig(CAMPAIGN, 'wrong-digest', 1, asset);
  wrongDigest.ui.assetDigest = '0'.repeat(64);
  assert.equal((await s.call('action_manage', { campaignId: CAMPAIGN, op: 'publishConfig', config: wrongDigest })).code, 'ui_asset_digest_mismatch');
  const noDigest = makeConfig(CAMPAIGN, 'no-digest', 1, asset);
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
  const configV1 = makeConfig(CAMPAIGN, ACTION, 1, assetV1);
  await publishAssetAndConfig(s, assetV1, configV1);
  const assetV2 = makeAsset(CAMPAIGN, 'panel', 2, SURFACE, '<section data-version="2"></section>');
  const configV2 = makeConfig(CAMPAIGN, ACTION, 2, assetV2);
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
    idempotencyKey: 'race-001', params: { matchId: 'RACE' }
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
  const config = makeConfig(CAMPAIGN, ACTION, 1, asset);
  await publishAssetAndConfig(s, asset, config);
  const firstRevision = (await s.revision()).revision;
  const first = await s.call('action_execute', {
    campaignId: CAMPAIGN, worldlineId: WORLD, actionId: ACTION, expectedRevision: firstRevision,
    idempotencyKey: 'snapshot-1', params: { matchId: 'SNAP' }
  });
  assert.equal(first.ok, true, JSON.stringify(first));
  const second = await s.call('action_execute', {
    campaignId: CAMPAIGN, worldlineId: WORLD, actionId: ACTION, expectedRevision: firstRevision + 1,
    idempotencyKey: 'snapshot-2', params: { matchId: 'SNAP' }
  });
  assert.equal(second.ok, true, JSON.stringify(second));

  const historical = await s.call('ui_view', {
    campaignId: CAMPAIGN, worldlineId: WORLD, surface: SURFACE, receiptId: first.data.receipt.id
  });
  assert.equal(historical.ok, true, JSON.stringify(historical));
  assert.equal(historical.data.projection.revision, first.data.receipt.appliedRevision);
  assert.equal(historical.data.viewData.match.turn, 1);
  assert.equal(historical.data.viewData.match.score.player, first.data.projection.score.player);
  assert.equal(second.data.projection.revision, firstRevision + 2);
  assert.equal(second.data.projection.turn, 2);

  const expected = deterministicRoll({ skill: 55, difficulty: 40, seed: SEED, cursor: CURSOR });
  assert.equal(first.data.roll.value, expected.value);
});
