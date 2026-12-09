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
import { promoteV3AndActivate } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';

const SITES = join(process.cwd(), 'apps', 'sites');
const OWNER = 'v4-owner';
const GODS = 'GODS';
const WL = 'wl-main';
const SEED = 20261208;
const CURSOR = 26;
const REVISION = 137;
const ACTION = 'gods.match.resolve';
const SURFACE = 'gods.match';

const ASSET_V1 = {
  schema: 'noa-v4-ui-asset/v1',
  assetId: 'gods.match.panel',
  version: 1,
  surface: SURFACE,
  format: 'html-fragment',
  html: '<section data-noa-surface="gods.match"><span data-noa-bind="match.score.player">0</span><span data-noa-bind="match.turn">0</span><span data-noa-bind="action.outcome">-</span></section>',
  bindings: [
    { id: 'playerScore', path: 'match.score.player', label: '我方得分' },
    { id: 'turn', path: 'match.turn', label: '回合' },
    { id: 'outcome', path: 'action.outcome', label: '本轮结果' }
  ]
};
const assetDigest = (asset: any) => sha256({ ...asset, digest: undefined });

const CONFIG_V1 = {
  schema: 'noa-v4-action-config/v1',
  actionId: ACTION,
  version: 1,
  campaignId: GODS,
  rule: {
    kind: 'gods.match.resolve/v1', skillKey: 'GODS', tagKey: 'tag', difficulty: 40,
    bonusByTag: { STAR: 5 }, winScore: 2, lossScore: 1, maxTurns: 10, historyLimit: 5
  },
  ui: { surface: SURFACE, assetId: 'gods.match.panel', assetVersion: 1, assetDigest: assetDigest(ASSET_V1) }
};

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'noa-v4-action-'));
  const db = new D1Sqlite(join(dir, 'state.sqlite'));
  applyMigrations(db, SITES);
  const document = initialVault();
  const base = document.campaigns.demo.lines['wl-main'];
  const snapshot = structuredClone(base);
  snapshot.state = {
    ...snapshot.state,
    docId: `state-${GODS}-main`, worldlineId: WL, campaignId: GODS, revision: REVISION,
    worldId: 'gods', updatedAt: '2026-12-08T00:00:00.000Z',
    rng: { algorithm: 'mulberry32', seed: SEED, cursor: CURSOR },
    actors: { [OWNER]: { name: '诺娅', tag: 'STAR', skills: { GODS: 50 } } },
    extension: {}
  };
  snapshot.working = { ...snapshot.working, campaignId: GODS, worldlineId: WL, memoryRevision: 108 };
  snapshot.manifest = { ...snapshot.manifest, id: GODS, title: 'GODS', worldId: 'gods' };
  document.campaigns[GODS] = { manifest: snapshot.manifest, lines: { [WL]: snapshot } };
  await promoteVault(db, OWNER, { dryRun: false }, null, document);
  await promoteV3AndActivate(db, OWNER, document, { frozen: false });
  const env = { DB: db, NOA_REPAIR_OWNER: OWNER, NOA_REPAIR_SECRET: 'v4-secret' };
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
  const listTools = async () => {
    const request = new Request('https://sites.local/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/list', params: {} })
    });
    const json: any = await (await worker.fetch(request, env, {})).json();
    return json.result.tools;
  };
  const revision = async () => {
    const row: any = await db.prepare('SELECT revision,memory_revision,rng_cursor FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?')
      .bind(OWNER, GODS, WL).first();
    return row;
  };
  const count = async (sql: string, ...params: any[]) => (await db.prepare(sql).bind(...params).first()).n;
  return {
    dir, db, env, callAs, listTools, revision, count,
    call: (name: string, args: Record<string, any> = {}) => callAs(OWNER, name, args),
    close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); }
  };
}

async function publishAndActivate(s: any, config: any = CONFIG_V1, asset: any = ASSET_V1) {
  const assetPublished = await s.call('action_manage', { op: 'publishAsset', campaignId: GODS, asset });
  assert.equal(assetPublished.ok, true, JSON.stringify(assetPublished));
  const assetActivated = await s.call('action_manage', { op: 'activateAsset', campaignId: GODS, assetId: asset.assetId, version: asset.version, surface: asset.surface });
  assert.equal(assetActivated.ok, true, JSON.stringify(assetActivated));
  const published = await s.call('action_manage', { op: 'publishConfig', campaignId: GODS, config });
  assert.equal(published.ok, true, JSON.stringify(published));
  const activated = await s.call('action_manage', { op: 'activateConfig', campaignId: GODS, actionId: config.actionId, version: config.version });
  assert.equal(activated.ok, true, JSON.stringify(activated));
  return { published, activated, assetPublished, assetActivated };
}

const executeArgs = (revision: number, idempotencyKey: string, matchId: string) => ({
  campaignId: GODS, worldlineId: WL, actionId: ACTION, expectedRevision: revision,
  idempotencyKey, params: { matchId, opponentId: 'team-b' }
});

test('V4-01 Manage/Execute/UI entries are registered with an explicit admin contract', async t => {
  const s = await setup();
  t.after(s.close);
  const tools = await s.listTools();
  const byName = new Map(tools.map((tool: any) => [tool.name, tool]));
  const expected: Record<string, string[]> = {
    action_manage: ['campaignId', 'op'],
    action_execute: ['campaignId', 'worldlineId', 'actionId', 'expectedRevision', 'idempotencyKey'],
    ui_view: ['campaignId', 'worldlineId', 'surface']
  };
  for (const [name, required] of Object.entries(expected)) {
    assert.ok(byName.has(name), `${name} 必须出现在 tools/list`);
    assert.deepEqual((byName.get(name) as any).inputSchema.required, required);
    assert.equal((byName.get(name) as any).annotations.readOnlyHint, name === 'ui_view');
  }
});

test('V4-02 one Action commits RNG, state, event and receipt atomically with a resolvable UI binding', async t => {
  const s = await setup();
  t.after(s.close);
  await publishAndActivate(s);
  const before = await s.revision();
  const result = await s.call('action_execute', executeArgs(before.revision, 'match-001', 'M1'));
  assert.equal(result.ok, true, JSON.stringify(result));
  const data = result.data;
  const expected = deterministicRoll({ skill: 55, difficulty: 40, seed: SEED, cursor: CURSOR });
  assert.equal(data.roll.value, expected.value);
  assert.equal(data.roll.threshold, expected.threshold);
  assert.equal(data.outcome, expected.success ? 'WIN' : 'LOSS');
  assert.equal(data.receipt.op, 'action_execute');
  assert.equal(data.receipt.configVersion, 1);
  assert.equal(data.revision, before.revision + 1);

  const after = await s.revision();
  assert.equal(after.revision, before.revision + 1);
  assert.equal(after.rng_cursor, CURSOR + 1);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_tx WHERE owner_id=? AND event_id=?', OWNER, data.event.id), 1);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_event WHERE owner_id=? AND event_id=?', OWNER, data.event.id), 1);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_rng WHERE owner_id=? AND receipt_id=?', OWNER, data.receipt.id), 1);

  const component: any = await s.db.prepare(`SELECT body FROM noa_v3_component WHERE owner_id=? AND campaign_id=? AND worldline_id=?
    AND component_type='state' AND component_key='extension'`).bind(OWNER, GODS, WL).first();
  assert.ok(component);
  const extension = JSON.parse(component.body);
  assert.equal(extension.v4.gods.matches.M1.turn, 1);
  assert.equal(extension.v4.gods.activeMatchId, 'M1');

  const view = await s.call('ui_view', { campaignId: GODS, worldlineId: WL, surface: SURFACE, receiptId: data.receipt.id });
  assert.equal(view.ok, true, JSON.stringify(view));
  assert.equal(view.data.asset.version, 1);
  assert.match(view.data.asset.html, /data-noa-bind="match\.score\.player"/);
  const bindings = Object.fromEntries(view.data.bindings.map((binding: any) => [binding.id, binding]));
  assert.equal(bindings.playerScore.found, true);
  assert.equal(bindings.playerScore.value, extension.v4.gods.matches.M1.score.player);
  assert.equal(bindings.turn.value, 1);
  assert.equal(bindings.outcome.value, data.outcome);
});

test('V4-03 idempotent replay returns the original receipt without a second settlement', async t => {
  const s = await setup();
  t.after(s.close);
  await publishAndActivate(s);
  const before = await s.revision();
  const args = executeArgs(before.revision, 'match-idem', 'M2');
  const first = await s.call('action_execute', args);
  assert.equal(first.ok, true, JSON.stringify(first));
  const afterFirst = await s.revision();
  const replay = await s.call('action_execute', args);
  assert.equal(replay.ok, true);
  assert.equal(replay.data.duplicate, true);
  assert.equal(replay.data.receipt.id, first.data.receipt.id);
  assert.equal((await s.revision()).revision, afterFirst.revision);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_tx WHERE owner_id=? AND idempotency_key=?', OWNER, `${GODS}:${WL}:match-idem`), 1);
  const conflict = await s.call('action_execute', { ...args, params: { matchId: 'M3' } });
  assert.equal(conflict.code, 'idempotency_conflict');
});

test('V4-04 a new config and asset version changes behavior without code changes', async t => {
  const s = await setup();
  t.after(s.close);
  const first = await publishAndActivate(s);
  const assetV2 = { ...ASSET_V1, version: 2, html: ASSET_V1.html.replace('data-noa-surface="gods.match"', 'data-noa-surface="gods.match" data-asset-version="2"') };
  const configV2 = { ...CONFIG_V1, version: 2, rule: { ...CONFIG_V1.rule, difficulty: 10, winScore: 3 }, ui: { ...CONFIG_V1.ui, assetVersion: 2, assetDigest: assetDigest(assetV2) } };
  const second = await publishAndActivate(s, configV2, assetV2);
  assert.notEqual(second.published.data.digest, first.published.data.digest);
  const before = await s.revision();
  const result = await s.call('action_execute', executeArgs(before.revision, 'match-v2', 'M3'));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.data.projection.configVersion, 2);
  assert.equal(result.data.receipt.configDigest, second.published.data.digest);
  const expected = deterministicRoll({ skill: 55, difficulty: 10, seed: SEED, cursor: before.rng_cursor });
  assert.equal(result.data.roll.value, expected.value);
  assert.equal(result.data.projection.scoreDelta, expected.success ? 3 : -1);
  const view = await s.call('ui_view', { campaignId: GODS, worldlineId: WL, surface: SURFACE });
  assert.equal(view.data.asset.version, 2);
  assert.match(view.data.asset.html, /data-asset-version="2"/);
});

test('V4-05 stale anchors, non-owners and mutable definitions are rejected', async t => {
  const s = await setup();
  t.after(s.close);
  await publishAndActivate(s);
  const before = await s.revision();

  const stale = await s.call('action_execute', executeArgs(before.revision - 1, 'match-stale', 'M4'));
  assert.equal(stale.code, 'revision_conflict');
  assert.deepEqual(await s.revision(), before);

  const nonOwner = await s.callAs('player', 'action_execute', executeArgs(before.revision, 'match-player', 'M5'));
  assert.equal(nonOwner.code, 'permission_denied');
  const nonOwnerView = await s.callAs('player', 'ui_view', { campaignId: GODS, worldlineId: WL, surface: SURFACE });
  assert.equal(nonOwnerView.code, 'permission_denied');

  const mutable = { ...CONFIG_V1, rule: { ...CONFIG_V1.rule, winScore: 4 } };
  assert.equal((await s.call('action_manage', { op: 'publishConfig', campaignId: GODS, config: mutable })).code, 'config_version_conflict');
  const unknownRule = { ...CONFIG_V1, version: 3, rule: { ...CONFIG_V1.rule, kind: 'unregistered/v1' } };
  assert.equal((await s.call('action_manage', { op: 'publishConfig', campaignId: GODS, config: unknownRule })).code, 'unsupported_rule_kind');
  assert.deepEqual(await s.revision(), before);
});

test('V4-06 concurrent execution commits one settlement and one receipt', async t => {
  const s = await setup();
  t.after(s.close);
  await publishAndActivate(s);
  const before = await s.revision();
  const args = executeArgs(before.revision, 'match-concurrent', 'M6');
  const [first, second] = await Promise.all([
    s.call('action_execute', args),
    s.call('action_execute', args)
  ]);
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.ok(second.ok === true
    ? second.data.duplicate === true && second.data.receipt.id === first.data.receipt.id
    : ['concurrent_write', 'revision_conflict'].includes(second.code), JSON.stringify(second));
  const after = await s.revision();
  assert.equal(after.revision, before.revision + 1);
  assert.equal(after.rng_cursor, before.rng_cursor + 1);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_tx WHERE owner_id=? AND idempotency_key=?', OWNER, `${GODS}:${WL}:match-concurrent`), 1);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_rng WHERE owner_id=? AND receipt_id=?', OWNER, first.data.receipt.id), 1);
});
