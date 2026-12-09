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
import { stateFromComponents } from '../apps/sites/src/state-core.js';
import worker from '../apps/sites/src/worker.js';

const SITES = join(process.cwd(), 'apps', 'sites');
const OWNER = 'v4-owner';
const GODS = 'GODS';
const WL = 'wl-main';
const SEED = 20261209;
const CURSOR = 31;
const REVISION = 141;
const ACTION = 'gods.match.resolve';
const SURFACE = 'gods.match';
const ASSET = {
  schema: 'noa-v4-ui-asset/v1', assetId: 'gods.match.panel', version: 1, surface: SURFACE,
  format: 'html-fragment',
  html: '<section data-noa-surface="gods.match"><span data-noa-bind="match.score.player">0</span></section>',
  bindings: [{ id: 'score', path: 'match.score.player', label: '我方得分' }]
};
const CONFIG = {
  schema: 'noa-v4-action-config/v1', actionId: ACTION, version: 1, campaignId: GODS,
  rule: {
    kind: 'gods.match.resolve/v1', skillKey: 'GODS', tagKey: 'tag', difficulty: 40,
    bonusByTag: { STAR: 5 }, winScore: 2, lossScore: 1, maxTurns: 10, historyLimit: 5
  },
  ui: { surface: SURFACE, assetId: ASSET.assetId, assetVersion: 1, assetDigest: sha256({ ...ASSET, digest: undefined }) }
};

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'noa-v4-review-003-'));
  const db = new D1Sqlite(join(dir, 'state.sqlite'));
  applyMigrations(db, SITES);
  const document = initialVault();
  const base = document.campaigns.demo.lines['wl-main'];
  const snapshot = structuredClone(base);
  snapshot.state = {
    ...snapshot.state,
    docId: `state-${GODS}-main`, worldlineId: WL, campaignId: GODS, revision: REVISION,
    worldId: 'gods', updatedAt: '2026-12-09T00:00:00.000Z',
    rng: { algorithm: 'mulberry32', seed: SEED, cursor: CURSOR },
    actors: {
      [OWNER]: { name: 'NOA 测试标识', tag: 'GM', skills: { GODS: 10 } },
      Ruler: { name: 'Ruler', tag: 'STAR', skills: { GODS: 55 } },
      Faker: { name: 'Faker', tag: 'STAR', skills: { GODS: 61 } },
      TheShy: { name: 'TheShy', tag: 'TOP', skills: { GODS: 58 } },
      Levi: { name: 'Levi', tag: 'JUNGLE', skills: { GODS: 57 } }
    },
    extension: {}
  };
  snapshot.working = { ...snapshot.working, campaignId: GODS, worldlineId: WL, memoryRevision: 112 };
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
  const revision = async () => db.prepare(
    'SELECT revision,memory_revision,rng_cursor FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?'
  ).bind(OWNER, GODS, WL).first() as Promise<any>;
  const state = async () => stateFromComponents(db, OWNER, { campaignId: GODS, worldlineId: WL });
  const call = (name: string, args: Record<string, any> = {}) => callAs(OWNER, name, args);
  const publish = async () => {
    const publishedAsset = await call('action_manage', { op: 'publishAsset', campaignId: GODS, asset: ASSET });
    assert.equal(publishedAsset.ok, true, JSON.stringify(publishedAsset));
    const activatedAsset = await call('action_manage', { op: 'activateAsset', campaignId: GODS, assetId: ASSET.assetId, version: 1, surface: SURFACE });
    assert.equal(activatedAsset.ok, true, JSON.stringify(activatedAsset));
    const publishedConfig = await call('action_manage', { op: 'publishConfig', campaignId: GODS, config: CONFIG });
    assert.equal(publishedConfig.ok, true, JSON.stringify(publishedConfig));
    const activatedConfig = await call('action_manage', { op: 'activateConfig', campaignId: GODS, actionId: ACTION, version: 1 });
    assert.equal(activatedConfig.ok, true, JSON.stringify(activatedConfig));
  };
  return {
    dir, db, env, call, callAs, revision, state, publish,
    close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); }
  };
}

const executeArgs = (revision: number, key: string, actorId?: string) => ({
  campaignId: GODS, worldlineId: WL, actionId: ACTION, expectedRevision: revision,
  idempotencyKey: key, params: { matchId: 'M-R003' },
  ...(actorId ? { actorId } : {})
});

test('G-01 owner is storage authority only; Ruler executes in the target worldline', async t => {
  const s = await setup();
  t.after(s.close);
  await s.publish();
  const before = await s.revision();
  const result = await s.call('action_execute', executeArgs(before.revision, 'r003-ruler', 'Ruler'));
  assert.equal(result.ok, true, JSON.stringify(result));
  const expected = deterministicRoll({ skill: 60, difficulty: 40, seed: SEED, cursor: CURSOR });
  assert.equal(result.data.receipt.actor, OWNER);
  assert.equal(result.data.receipt.actorId, 'Ruler');
  assert.equal(result.data.roll.value, expected.value);
  assert.equal(result.data.roll.threshold, expected.threshold);
  const after = await s.revision();
  assert.equal(after.revision, before.revision + 1);
  assert.equal(after.rng_cursor, CURSOR + 1);
  const state: any = await s.state();
  assert.equal(state.extension.v4.gods.matches['M-R003'].history.length, 1);
  assert.equal(state.actors[OWNER].tag, 'GM');
  assert.equal(state.actors.Ruler.skills.GODS, 55);
});

test('G-01b distinct real roles can execute with their own authoritative skills', async t => {
  const s = await setup();
  t.after(s.close);
  await s.publish();
  const roles = [
    { actorId: 'Faker', skill: 66 },
    { actorId: 'TheShy', skill: 63 },
    { actorId: 'Levi', skill: 62 }
  ];
  let expectedRevision = (await s.revision()).revision;
  let cursor = CURSOR;
  for (const role of roles) {
    const result = await s.call('action_execute', executeArgs(expectedRevision, `r003-${role.actorId}`, role.actorId));
    assert.equal(result.ok, true, JSON.stringify(result));
    const expected = deterministicRoll({ skill: role.skill, difficulty: 40, seed: SEED, cursor });
    assert.equal(result.data.roll.threshold, expected.threshold);
    assert.equal(result.data.receipt.actorId, role.actorId);
    expectedRevision += 1;
    cursor += 1;
  }
  const after = await s.revision();
  assert.equal(after.revision, REVISION + roles.length);
  assert.equal(after.rng_cursor, CURSOR + roles.length);
});

test('G-08a unknown actor is rejected before any authority, RNG or state write', async t => {
  const s = await setup();
  t.after(s.close);
  await s.publish();
  const before = await s.revision();
  const result = await s.call('action_execute', executeArgs(before.revision, 'r003-unknown', 'NoSuchRole'));
  assert.equal(result.ok, false);
  assert.equal(result.code, 'actor_not_found');
  const after = await s.revision();
  assert.deepEqual(after, before);
  const tx: any = await s.db.prepare('SELECT count(*) AS n FROM noa_v3_tx WHERE owner_id=? AND worldline_id=?').bind(OWNER, WL).first();
  assert.equal(tx.n, 0);
});

test('G-08b actorId never bypasses owner authorization', async t => {
  const s = await setup();
  t.after(s.close);
  await s.publish();
  const before = await s.revision();
  const result = await s.callAs('not-owner', 'action_execute', executeArgs(before.revision, 'r003-non-owner', 'Ruler'));
  assert.equal(result.ok, false);
  assert.notEqual(result.code, undefined);
  const after = await s.revision();
  assert.deepEqual(after, before);
});
