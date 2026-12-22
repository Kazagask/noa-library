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
import { promoteV3AndActivate } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';
import { page } from '../apps/sites/src/page.js';

const SITES = join(process.cwd(), 'apps', 'sites');
const OWNER = 'v5-action-owner';
const CAMPAIGN = 'V5A';
const WL = 'wl-main';
const REVISION = 611;

const SOURCE = `
globalThis.noaAction = {
  run(ctx) {
    const name = ctx.state.v5.actors['actor.a'].name;
    ctx.emit({ op: 'set', path: 'v5.actors.a.name', value: name + '·改' });
    ctx.emit({ op: 'set', path: 'v5.factions.f.treasury', value: 77 });
    ctx.emit({ op: 'advance', path: 'v5.clocks.main', ticks: 3 });
    ctx.emit({ op: 'resolve', path: 'v5.schedules.heal', outcome: 'resolved' });
    return { outcome: 'SETTLED', projection: { name: name + '·改' } };
  }
};`;

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'noa-v5-action-'));
  const db = new D1Sqlite(join(dir, 'state.sqlite'));
  applyMigrations(db, SITES);
  const document = initialVault();
  const base = structuredClone(document.campaigns.demo.lines[WL]);
  base.state = {
    ...base.state, docId: `state-${CAMPAIGN}-main`, worldId: CAMPAIGN, worldlineId: WL,
    revision: REVISION, updatedAt: '2026-12-22T00:00:00.000Z',
    rng: { algorithm: 'mulberry32', seed: 611, cursor: 9 },
    v5: {
      actors: { 'actor.a': { id: 'actor.a', name: '甲', status: 'active' } },
      factions: { 'faction.f': { id: 'faction.f', name: '势力', treasury: 10 } },
      spaces: { 'space.s': { id: 'space.s', name: '空间' } },
      noa: { rules: '导演规则' },
      clocks: { main: { id: 'main', name: '主时钟', now: 10, unit: 'day' } },
      schedules: { 'sched.heal': { id: 'sched.heal', clockId: 'main', ownerRef: 'actor.a', dueAt: 12, status: 'scheduled', description: '治疗' } }
    }
  };
  base.working = { ...base.working, campaignId: CAMPAIGN, worldlineId: WL, memoryRevision: 4 };
  base.manifest = { ...base.manifest, id: CAMPAIGN, title: 'V5 Action 验收', worldId: CAMPAIGN, worldlineId: WL,
    v5: { enabled: true, migrationId: 'fixture-action', enabledAtRevision: REVISION } };
  document.campaigns = { [CAMPAIGN]: { manifest: base.manifest, lines: { [WL]: base } } };
  document.active = { campaignId: CAMPAIGN, worldlineId: WL };
  await promoteVault(db, OWNER, { dryRun: false }, null, document);
  await promoteV3AndActivate(db, OWNER, document, { frozen: false });
  const env = { DB: db, NOA_REPAIR_OWNER: OWNER, NOA_ALLOW_LEGACY_GOVERNANCE: '0' };
  let id = 0;
  const call = async (name: string, args: Record<string, any> = {}) => {
    const request = new Request('https://sites.local/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': OWNER },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })
    });
    const json: any = await (await worker.fetch(request, env, {})).json();
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  return { dir, db, env, call, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

const EFFECTS = {
  'v5.actors.a.name': { section: 'actors', id: 'actor.a', path: '/name' },
  'v5.factions.f.treasury': { section: 'factions', id: 'faction.f', path: '/treasury' },
  'v5.clocks.main': { section: 'clocks', id: 'main', op: 'advance' },
  'v5.schedules.heal': { section: 'schedules', id: 'sched.heal', op: 'resolve' }
};
const WRITES = Object.keys(EFFECTS);

function configOf(actionId: string, version: number, adapted: boolean) {
  return {
    schema: 'noa-v4-action-config/v1', actionId, version, campaignId: CAMPAIGN,
    rule: {
      kind: 'noa-v4-action-program/v1',
      program: { programId: 'v5.program', version: 1, digest: sha256(SOURCE) },
      params: {},
      stateScope: { reads: ['v5.actors.a.name'], writes: WRITES },
      limits: { rngBudget: 0, maxEffects: 8 },
      ...(adapted ? { v5: { adapter: 'noa-v5-operations/v1', effects: EFFECTS } } : {})
    }
  };
}

async function publish(s: any, actionId: string, adapted: boolean) {
  const program = { schema: 'noa-v4-action-program/v1', programId: 'v5.program', version: 1, language: 'javascript', source: SOURCE, digest: sha256(SOURCE) };
  const asset = {
    schema: 'noa-v4-ui-asset/v1', assetId: 'v5.panel', version: 1, surface: 'v5.surface',
    format: 'html-fragment', html: '<section data-noa-surface="v5.surface">结算</section>', bindings: []
  };
  const config = configOf(actionId, 1, adapted);
  for (const [op, args] of [
    ['publishProgram', { program }], ['activateProgram', { programId: program.programId, version: 1 }],
    ['publishAsset', { asset }], ['activateAsset', { assetId: asset.assetId, version: 1, surface: asset.surface }],
    ['publishConfig', { config }], ['activateConfig', { actionId, version: 1 }]
  ] as const) {
    const result = await s.call('action_manage', { campaignId: CAMPAIGN, op, ...args });
    assert.equal(result.ok, true, JSON.stringify(result));
  }
  return config;
}

test('C3-01 adapted Program settles V5 cards and schedules in one transaction', async t => {
  const s = await setup();
  t.after(s.close);
  await publish(s, 'v5.adapted', true);
  const before = await s.db.prepare('SELECT revision,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?').bind(OWNER, CAMPAIGN, WL).first();
  const result = await s.call('action_execute', {
    campaignId: CAMPAIGN, worldlineId: WL, actionId: 'v5.adapted',
    expectedRevision: REVISION, params: {}, idempotencyKey: 'V5-ACTION-01'
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.data.revision, REVISION + 1);
  assert.equal(result.data.receipt.adapter, 'noa-v5-operations/v1');
  assert.equal(result.data.event.v5Changed.length, 4);
  assert.equal(result.data.event.v5ScheduleProgress[0].reachedAt, 12);
  const after = await s.db.prepare('SELECT revision,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?').bind(OWNER, CAMPAIGN, WL).first();
  assert.notEqual(after.state_hash, before.state_hash);

  const actor = await s.call('state_read', { campaignId: CAMPAIGN, worldlineId: WL, section: 'actors', view: 'value', id: 'actor.a', path: '/name' });
  assert.equal(actor.data.value, '甲·改');
  const faction = await s.call('state_read', { campaignId: CAMPAIGN, worldlineId: WL, section: 'factions', view: 'value', id: 'faction.f', path: '/treasury' });
  assert.equal(faction.data.value, 77);
  const clock = await s.call('state_read', { campaignId: CAMPAIGN, worldlineId: WL, section: 'clocks', view: 'value', id: 'main', path: '/now' });
  assert.equal(clock.data.value, 12);
  const schedule = await s.call('state_read', { campaignId: CAMPAIGN, worldlineId: WL, section: 'schedules', view: 'value', id: 'sched.heal', path: '/status' });
  assert.equal(schedule.data.value, 'resolved');
  const receipt = await s.call('event_receipt', { campaignId: CAMPAIGN, worldlineId: WL, lookup: 'V5-ACTION-01' });
  assert.equal(receipt.ok, true);

  const replay = await s.call('action_execute', {
    campaignId: CAMPAIGN, worldlineId: WL, actionId: 'v5.adapted',
    expectedRevision: REVISION, params: {}, idempotencyKey: 'V5-ACTION-01'
  });
  assert.equal(replay.ok, true);
  assert.equal(replay.data.duplicate, true);
  assert.equal(replay.data.revision, REVISION + 1);
});

test('C3-03 default admin page uses the same progressive V5 tool semantics', () => {
  assert.match(page, /data-tab="v5"/);
  assert.match(page, /op:'worldList'/);
  assert.match(page, /op:'worldCard'/);
  assert.match(page, /op:'listSettingDocuments'/);
  assert.match(page, /view:'value'/);
  assert.match(page, /operations:\[\{op:'set'/);
  assert.match(page, /expectedRevision:v5Context\.revision/);
  assert.doesNotMatch(page, /saveWholeCard|saveCard/);
  assert.match(page, /@media\(max-width:780px\)/);
  assert.match(page, /grid,\.v5-grid\{grid-template-columns:1fr\}/);
});

test('C3-02 unadapted Program and unmapped effects stay fenced with zero partial writes', async t => {
  const s = await setup();
  t.after(s.close);
  await publish(s, 'v5.unadapted', false);
  const before = await s.db.prepare('SELECT revision,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?').bind(OWNER, CAMPAIGN, WL).first();
  const fenced = await s.call('action_execute', {
    campaignId: CAMPAIGN, worldlineId: WL, actionId: 'v5.unadapted',
    expectedRevision: REVISION, params: {}, idempotencyKey: 'V5-ACTION-FENCED'
  });
  assert.equal(fenced.ok, false);
  assert.equal(fenced.code, 'v5_action_adaptation_required');
  const after = await s.db.prepare('SELECT revision,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?').bind(OWNER, CAMPAIGN, WL).first();
  assert.deepEqual(after, before);
});
