import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { deterministicRoll, mulberry32, sha256 } from '../packages/core/shared.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { runActionProgram } from '../apps/sites/src/action-program-vm.js';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate, v4IndexKey } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';

const SITES = join(process.cwd(), 'apps', 'sites');
const OWNER = 'v4-owner';
const GODS = 'GODS';
const WL = 'wl-main';
const SEED = 20261208;
const CURSOR = 26;
const REVISION = 137;
const ACTION = 'kernel.numeric';
const SURFACE = 'kernel.panel';

const KERNEL_SOURCE_V1 = `
globalThis.noaAction = {
  run(ctx) {
    const roll = ctx.rng.draw();
    const prior = ctx.state.extension && ctx.state.extension.sdk && ctx.state.extension.sdk.score
      ? Number(ctx.state.extension.sdk.score.total) || 0 : 0;
    const total = prior + ctx.params.a + ctx.params.b + roll;
    ctx.emit({ op: 'set', path: 'extension.sdk.score.total', value: total });
    ctx.emit({ op: 'set', path: 'extension.sdk.score.label', value: ctx.params.label });
    return { outcome: roll >= 50 ? 'WIN' : 'LOSS', projection: { total, roll, label: ctx.params.label } };
  }
};`;
const KERNEL_SOURCE_V2 = KERNEL_SOURCE_V1.replace('prior + ctx.params.a + ctx.params.b + roll', 'prior + (ctx.params.a + ctx.params.b) * 2 + roll');
const programOf = (programId: string, version: number, source: string) => ({
  schema: 'noa-v4-action-program/v1', programId, version, language: 'javascript', source, digest: sha256(source)
});
const ASSET_V1 = {
  schema: 'noa-v4-ui-asset/v1',
  assetId: 'kernel.panel',
  version: 1,
  surface: SURFACE,
  format: 'html-fragment',
  html: '<section data-noa-surface="kernel.panel"><span data-noa-bind="match.state.extension.sdk.score.total">0</span><span data-noa-bind="match.result.roll">0</span><span data-noa-bind="action.outcome">-</span></section>',
  bindings: [
    { id: 'total', path: 'match.state.extension.sdk.score.total', label: '累计值' },
    { id: 'roll', path: 'match.result.roll', label: '权威 RNG' },
    { id: 'outcome', path: 'action.outcome', label: '本轮结果' }
  ]
};
const assetDigest = (asset: any) => sha256({ ...asset, digest: undefined });
const PROGRAM_V1 = programOf(ACTION, 1, KERNEL_SOURCE_V1);
const sdkConfigOf = (configActionId: string, version: number, program: any, asset: any) => ({
  schema: 'noa-v4-action-config/v1', actionId: configActionId, version, campaignId: GODS,
  rule: {
    kind: 'noa-v4-action-program/v1',
    program: { programId: program.programId, version: program.version, digest: program.digest },
    params: { a: 'integer', b: 'integer', label: 'string' },
    stateScope: { reads: ['extension.sdk.score.total'], writes: ['extension.sdk.score.total', 'extension.sdk.score.label'] },
    limits: { rngBudget: 1, maxEffects: 4 }
  },
  ui: { surface: asset.surface, assetId: asset.assetId, assetVersion: asset.version, assetDigest: assetDigest(asset) }
});
const CONFIG_V1 = sdkConfigOf(ACTION, 1, PROGRAM_V1, ASSET_V1);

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

async function publishAndActivate(s: any, config: any = CONFIG_V1, asset: any = ASSET_V1, program: any = PROGRAM_V1) {
  const programPublished = await s.call('action_manage', { op: 'publishProgram', campaignId: GODS, program });
  assert.equal(programPublished.ok, true, JSON.stringify(programPublished));
  const programActivated = await s.call('action_manage', { op: 'activateProgram', campaignId: GODS, programId: program.programId, version: program.version });
  assert.equal(programActivated.ok, true, JSON.stringify(programActivated));
  const assetPublished = await s.call('action_manage', { op: 'publishAsset', campaignId: GODS, asset });
  assert.equal(assetPublished.ok, true, JSON.stringify(assetPublished));
  const assetActivated = await s.call('action_manage', { op: 'activateAsset', campaignId: GODS, assetId: asset.assetId, version: asset.version, surface: asset.surface });
  assert.equal(assetActivated.ok, true, JSON.stringify(assetActivated));
  const published = await s.call('action_manage', { op: 'publishConfig', campaignId: GODS, config });
  assert.equal(published.ok, true, JSON.stringify(published));
  const activated = await s.call('action_manage', { op: 'activateConfig', campaignId: GODS, actionId: config.actionId, version: config.version });
  assert.equal(activated.ok, true, JSON.stringify(activated));
  return { published, activated, assetPublished, assetActivated, programPublished, programActivated };
}

const executeArgs = (revision: number, idempotencyKey: string, label: string) => ({
  campaignId: GODS, worldlineId: WL, actionId: ACTION, expectedRevision: revision,
  idempotencyKey, params: { a: 2, b: 3, label }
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
  const expected = mulberry32(SEED);
  for (let i = 0; i < before.rng_cursor; i++) expected();
  const roll = Math.floor(expected() * 100) + 1;
  assert.equal(data.roll.value, roll);
  assert.equal(data.receipt.rollValue, roll);
  assert.equal(data.outcome, roll >= 50 ? 'WIN' : 'LOSS');
  assert.equal(data.receipt.op, 'action_execute');
  assert.equal(data.receipt.configVersion, 1);
  assert.equal(data.receipt.program.version, 1);
  assert.equal(data.revision, before.revision + 1);

  const after = await s.revision();
  assert.equal(after.revision, before.revision + 1);
  assert.equal(after.rng_cursor, before.rng_cursor + 1);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_tx WHERE owner_id=? AND event_id=?', OWNER, data.event.id), 1);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_event WHERE owner_id=? AND event_id=?', OWNER, data.event.id), 1);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_rng WHERE owner_id=? AND receipt_id=?', OWNER, data.receipt.id), 1);

  const component: any = await s.db.prepare(`SELECT body FROM noa_v3_component WHERE owner_id=? AND campaign_id=? AND worldline_id=?
    AND component_type='state' AND component_key='extension'`).bind(OWNER, GODS, WL).first();
  assert.ok(component);
  const extension = JSON.parse(component.body);
  assert.equal(extension.sdk.score.total, 5 + roll);
  assert.equal(extension.sdk.score.label, 'M1');

  const view = await s.call('ui_view', { campaignId: GODS, worldlineId: WL, surface: SURFACE, receiptId: data.receipt.id });
  assert.equal(view.ok, true, JSON.stringify(view));
  assert.equal(view.data.asset.version, 1);
  assert.match(view.data.asset.html, /data-noa-bind="match\.result\.roll"/);
  const bindings = Object.fromEntries(view.data.bindings.map((binding: any) => [binding.id, binding]));
  assert.equal(bindings.total.found, true);
  assert.equal(bindings.total.value, 5 + roll);
  assert.equal(bindings.roll.value, roll);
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
  const conflict = await s.call('action_execute', { ...args, params: { a: 2, b: 3, label: 'M3' } });
  assert.equal(conflict.code, 'idempotency_conflict');
});

test('V4-04 a new config and asset version changes behavior without code changes', async t => {
  const s = await setup();
  t.after(s.close);
  const first = await publishAndActivate(s);
  const assetV2 = { ...ASSET_V1, version: 2, html: ASSET_V1.html.replace('data-noa-surface="kernel.panel"', 'data-noa-surface="kernel.panel" data-asset-version="2"') };
  const programV2 = programOf(ACTION, 2, KERNEL_SOURCE_V2);
  const configV2 = sdkConfigOf(ACTION, 2, programV2, assetV2);
  const second = await publishAndActivate(s, configV2, assetV2, programV2);
  assert.notEqual(second.published.data.digest, first.published.data.digest);
  const before = await s.revision();
  const result = await s.call('action_execute', executeArgs(before.revision, 'match-v2', 'M3'));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.data.projection.configVersion, 2);
  assert.equal(result.data.receipt.configDigest, second.published.data.digest);
  const expected = mulberry32(SEED);
  for (let i = 0; i < before.rng_cursor; i++) expected();
  const roll = Math.floor(expected() * 100) + 1;
  assert.equal(result.data.roll.value, roll);
  assert.equal(result.data.projection.data.total, 10 + roll);
  const view = await s.call('ui_view', { campaignId: GODS, worldlineId: WL, surface: SURFACE });
  assert.equal(view.data.asset.version, 2);
  assert.match(view.data.asset.html, /data-asset-version="2"/);
});

test('UI-01 dynamic HTML UI lifecycle completes without redeploy and pins old receipts to v1', async t => {
  const s = await setup();
  t.after(s.close);
  const assetV1 = {
    ...ASSET_V1,
    actions: [{ id: 'settle', actionId: ACTION, label: '结算本轮', params: { matchId: 'UI-M1' } }]
  };
  const configV1 = { ...CONFIG_V1, ui: { ...CONFIG_V1.ui, assetDigest: assetDigest(assetV1) } };
  await publishAndActivate(s, configV1, assetV1);
  const before = await s.revision();
  const first = await s.call('action_execute', executeArgs(before.revision, 'ui-v1-run', 'UI-M1'));
  assert.equal(first.ok, true, JSON.stringify(first));
  const view1 = await s.call('ui_view', { campaignId: GODS, worldlineId: WL, surface: SURFACE, receiptId: first.data.receipt.id });
  assert.equal(view1.ok, true, JSON.stringify(view1));
  assert.equal(view1.data.asset.version, 1);
  assert.deepEqual(view1.data.asset.actions, assetV1.actions);
  assert.equal(view1.data.bindings.find((b: any) => b.id === 'outcome').value, first.data.outcome);
  const revisionAfterView = (await s.revision()).revision;

  // Update and activate v2. No Worker redeploy, no new MCP tool, no state rewrite.
  const assetV2 = { ...assetV1, version: 2, html: assetV1.html.replace('data-noa-surface="kernel.panel"', 'data-noa-surface="kernel.panel" data-asset-version="2"') };
  const configV2 = { ...configV1, version: 2, ui: { ...configV1.ui, assetVersion: 2, assetDigest: assetDigest(assetV2) } };
  await publishAndActivate(s, configV2, assetV2);
  const second = await s.call('action_execute', executeArgs(revisionAfterView, 'ui-v2-run', 'UI-M2'));
  assert.equal(second.ok, true, JSON.stringify(second));
  const view2 = await s.call('ui_view', { campaignId: GODS, worldlineId: WL, surface: SURFACE, receiptId: second.data.receipt.id });
  assert.equal(view2.data.asset.version, 2);
  assert.match(view2.data.asset.html, /data-asset-version="2"/);

  // The old receipt still resolves to the exact immutable v1 asset and its own snapshot.
  const oldView = await s.call('ui_view', { campaignId: GODS, worldlineId: WL, surface: SURFACE, receiptId: first.data.receipt.id });
  assert.equal(oldView.data.asset.version, 1);
  assert.equal(oldView.data.asset.digest, view1.data.asset.digest);
  assert.equal(oldView.data.receiptId, first.data.receipt.id);
  assert.notEqual(oldView.data.asset.digest, view2.data.asset.digest);
  assert.equal((await s.revision()).revision, second.data.revision, 'ui_view 不得改变权威 revision');
});

test('RESUME-01 one bootstrap read supplies a continuable state without replaying history', async t => {
  const s = await setup();
  t.after(s.close);
  await publishAndActivate(s);
  const before = await s.revision();
  const run = await s.call('action_execute', executeArgs(before.revision, 'resume-run', 'RS1'));
  assert.equal(run.ok, true, JSON.stringify(run));

  const resume = await s.call('session_bootstrap', { campaignId: GODS, worldlineId: WL, resume: true });
  assert.equal(resume.ok, true, JSON.stringify(resume));
  const r = resume.data.resume;
  assert.ok(r, 'resume 摘要必须存在');
  assert.equal(r.scope.campaignId, GODS);
  assert.equal(r.scope.worldlineId, WL);
  assert.equal(r.scope.revision, run.data.revision);
  assert.equal(r.lastCommitted.receiptId, run.data.receipt.id);
  assert.equal(r.lastCommitted.committed, true);
  assert.equal(r.available.actions.length, 1);
  assert.equal(r.available.actions[0].actionId, ACTION);
  assert.equal(r.available.uis[0].assetId, ASSET_V1.assetId);
  assert.ok(r.available.readRefs.state.tool === 'state_read');
  assert.ok(r.available.readRefs.rules.tool === 'worldline_manage');
  assert.equal(r.effectiveRules.actions[0].version, 1);
  assert.ok(Array.isArray(r.waitingOn));
  assert.ok(Array.isArray(r.openItems));
  assert.equal(resume.data.revision, run.data.revision);

  const denied = await s.callAs('player', 'session_bootstrap', { campaignId: GODS, worldlineId: WL, resume: true });
  assert.ok(['permission_denied', 'worldline_not_found'].includes(denied.code), JSON.stringify(denied));

  // The previous multi-read reconstruction path needs five separate calls.
  const legacy = await Promise.all([
    s.call('session_bootstrap', { campaignId: GODS, worldlineId: WL }),
    s.call('session_recover', { campaignId: GODS, worldlineId: WL }),
    s.call('state_read', { campaignId: GODS, worldlineId: WL }),
    s.call('event_receipt', { campaignId: GODS, worldlineId: WL, lookup: run.data.receipt.id }),
    s.call('action_manage', { campaignId: GODS, op: 'listConfigs' })
  ]);
  const legacyBytes = legacy.reduce((total, item) => total + JSON.stringify(item).length, 0);
  assert.ok(JSON.stringify(resume).length < legacyBytes,
    `续局单读必须小于旧五读数据规模: ${JSON.stringify(resume).length} vs ${legacyBytes}`);
});

test('MCP-01 receipt lookup and stable pagination share one read tool', async t => {
  const s = await setup();
  t.after(s.close);
  const tools = await s.listTools();
  const receiptTool: any = tools.find((tool: any) => tool.name === 'event_receipt');
  assert.deepEqual(receiptTool.inputSchema.required, ['campaignId', 'worldlineId']);
  assert.equal(receiptTool.inputSchema.properties.cursor !== undefined, true);
  assert.equal(receiptTool.inputSchema.properties.limit !== undefined, true);

  await publishAndActivate(s);
  const receipts: string[] = [];
  for (const [index, key] of ['page-1', 'page-2', 'page-3'].entries()) {
    const revision = (await s.revision()).revision;
    const executed = await s.call('action_execute', executeArgs(revision, key, `PG-${index + 1}`));
    assert.equal(executed.ok, true, JSON.stringify(executed));
    receipts.push(executed.data.receipt.id);
  }
  const firstPage = await s.call('event_receipt', { campaignId: GODS, worldlineId: WL, limit: 2 });
  assert.equal(firstPage.ok, true, JSON.stringify(firstPage));
  assert.equal(firstPage.data.items.length, 2);
  assert.equal(firstPage.data.hasMore, true);
  assert.equal(typeof firstPage.data.nextCursor, 'number');
  const secondPage = await s.call('event_receipt', { campaignId: GODS, worldlineId: WL, limit: 2, cursor: firstPage.data.nextCursor });
  assert.equal(secondPage.ok, true, JSON.stringify(secondPage));
  assert.equal(secondPage.data.items.length, 1);
  assert.equal(secondPage.data.nextCursor, null);
  const ids = [...firstPage.data.items, ...secondPage.data.items].map((item: any) => item.id);
  assert.equal(new Set(ids).size, 3);
  assert.deepEqual([...ids].sort(), [...receipts].sort());
  // Exact lookup by idempotency key remains the legacy path; here it resolves
  // the first committed action without changing the paged result contract.
  const exact = await s.call('event_receipt', { campaignId: GODS, worldlineId: WL, lookup: 'page-1' });
  assert.equal(exact.ok, true, JSON.stringify(exact));
  assert.equal(exact.data.receipt.id, receipts[0]);
});

test('RESUME-02 legacy activation pointers keep usable actionId/programId/surface', async t => {
  const s = await setup();
  t.after(s.close);
  await publishAndActivate(s);
  const configRow: any = await s.db.prepare('SELECT value FROM noa_v3_index WHERE owner_id=? AND kind=?')
    .bind(OWNER, 'v4.action.config').first();
  const programRow: any = await s.db.prepare('SELECT value FROM noa_v3_index WHERE owner_id=? AND kind=?')
    .bind(OWNER, 'v4.action.program').first();
  const assetRow: any = await s.db.prepare('SELECT value FROM noa_v3_index WHERE owner_id=? AND kind=?')
    .bind(OWNER, 'v4.ui.asset').first();
  const config = JSON.parse(configRow.value);
  const program = JSON.parse(programRow.value);
  const asset = JSON.parse(assetRow.value);
  const at = new Date().toISOString();
  // Historical pointers carried only version/digest (and assetId for UI).
  await s.db.prepare('INSERT OR REPLACE INTO noa_v3_index VALUES (?,?,?,?)')
    .bind(OWNER, 'v4.action.active', v4IndexKey(GODS, ACTION), JSON.stringify({ version: 1, digest: config.digest, at })).run();
  await s.db.prepare('INSERT OR REPLACE INTO noa_v3_index VALUES (?,?,?,?)')
    .bind(OWNER, 'v4.action.program.active', v4IndexKey(GODS, program.programId), JSON.stringify({ version: 1, digest: program.digest, at })).run();
  await s.db.prepare('INSERT OR REPLACE INTO noa_v3_index VALUES (?,?,?,?)')
    .bind(OWNER, 'v4.ui.active', v4IndexKey(GODS, SURFACE), JSON.stringify({ assetId: asset.assetId, version: 1, digest: asset.digest, at })).run();

  const resume = await s.call('session_bootstrap', { campaignId: GODS, worldlineId: WL, resume: true });
  assert.equal(resume.ok, true, JSON.stringify(resume));
  const r = resume.data.resume;
  assert.equal(r.available.actions.length, 1);
  assert.equal(r.available.actions[0].actionId, ACTION);
  assert.equal(r.available.actions[0].surface, SURFACE);
  assert.equal(r.effectiveRules.programs.length, 1);
  assert.equal(r.effectiveRules.programs[0].programId, program.programId);
  assert.equal(r.available.uis.length, 1);
  assert.equal(r.available.uis[0].surface, SURFACE);
  assert.equal(r.effectiveRules.actions[0].actionId, ACTION);
  assert.equal(r.available.readRefs.ui.args.surface, SURFACE);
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

  const mutable = { ...CONFIG_V1, rule: { ...CONFIG_V1.rule, params: { a: 'integer', b: 'integer' } } };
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

const drawAt = (cursor: number) => {
  const rng = mulberry32(SEED);
  for (let i = 0; i < cursor; i++) rng();
  return Math.floor(rng() * 100) + 1;
};
const SDK_SOURCE_V1 = `
globalThis.noaAction = {
  run(ctx) {
    const roll = ctx.rng.draw();
    const total = ctx.params.a + ctx.params.b + roll;
    ctx.emit({ op: 'set', path: 'extension.sdk.score.total', value: total });
    return { outcome: 'SDK_OK', projection: { total, roll } };
  }
};`;
const SDK_SOURCE_V2 = `
globalThis.noaAction = {
  run(ctx) {
    const roll = ctx.rng.draw();
    const total = (ctx.params.a + ctx.params.b) * 2 + roll;
    ctx.emit({ op: 'set', path: 'extension.sdk.score.total', value: total });
    return { outcome: 'SDK_OK_V2', projection: { total, roll } };
  }
};`;
const SDK_SOURCE_TEXT = `
globalThis.noaAction = {
  run(ctx) {
    const prior = ctx.state.extension && ctx.state.extension.sdk && ctx.state.extension.sdk.score
      ? ctx.state.extension.sdk.score.total : 0;
    const text = ctx.params.text + ':' + prior;
    ctx.emit({ op: 'set', path: 'extension.sdk.label.text', value: text });
    ctx.emit({ op: 'set', path: 'extension.sdk.label.ready', value: true });
    return { outcome: 'SDK_TEXT', projection: { text } };
  }
};`;
const SDK_ASSET = {
  schema: 'noa-v4-ui-asset/v1', assetId: 'sdk.panel', version: 1, surface: 'sdk.panel', format: 'html-fragment',
  html: '<section data-noa-surface="sdk.panel"><span data-noa-bind="data.total">0</span><span data-noa-bind="data.text">-</span><span data-noa-bind="program.version">0</span></section>',
  bindings: [
    { id: 'total', path: 'data.total', label: '总分' },
    { id: 'text', path: 'data.text', label: '文本状态' },
    { id: 'version', path: 'program.version', label: '程序版本' }
  ]
};
const sdkProgram = (programId: string, version: number, source: string) => ({
  schema: 'noa-v4-action-program/v1', programId, version, language: 'javascript', source, digest: sha256(source)
});
const sdkConfig = (actionId: string, version: number, program: any, params: any, stateScope: any, limits: any = {}) => ({
  schema: 'noa-v4-action-config/v1', actionId, version, campaignId: GODS,
  rule: { kind: 'noa-v4-action-program/v1', program: { programId: program.programId, version: program.version, digest: program.digest }, params, stateScope, limits },
  ui: { surface: SDK_ASSET.surface, assetId: SDK_ASSET.assetId, assetVersion: SDK_ASSET.version, assetDigest: assetDigest(SDK_ASSET) }
});
async function publishSdk(s: any, program: any, config: any) {
  assert.equal((await s.call('action_manage', { op: 'publishAsset', campaignId: GODS, asset: SDK_ASSET })).ok, true);
  assert.equal((await s.call('action_manage', { op: 'publishProgram', campaignId: GODS, program })).ok, true);
  assert.equal((await s.call('action_manage', { op: 'activateProgram', campaignId: GODS, programId: program.programId, version: program.version })).ok, true);
  assert.equal((await s.call('action_manage', { op: 'publishConfig', campaignId: GODS, config })).ok, true, JSON.stringify(config));
  assert.equal((await s.call('action_manage', { op: 'activateConfig', campaignId: GODS, actionId: config.actionId, version: config.version })).ok, true);
}

test('SDK-01 NOA can publish, execute, update and project two distinct Action Program structures', async t => {
  const s = await setup();
  t.after(s.close);
  const p1 = sdkProgram('sdk.numeric', 1, SDK_SOURCE_V1);
  const c1 = sdkConfig('sdk.numeric', 1, p1, { a: 'integer', b: 'integer' },
    { reads: [], writes: ['extension.sdk.score.total'] }, { rngBudget: 1, maxEffects: 4 });
  await publishSdk(s, p1, c1);
  const before1 = await s.revision();
  const roll1 = drawAt(before1.rng_cursor);
  const first = await s.call('action_execute', {
    campaignId: GODS, worldlineId: WL, actionId: 'sdk.numeric', expectedRevision: before1.revision,
    idempotencyKey: 'sdk-numeric-v1', params: { a: 2, b: 3 }
  });
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.data.outcome, 'SDK_OK');
  assert.deepEqual(first.data.roll.draws, [{ cursor: before1.rng_cursor, value: roll1 }]);
  assert.equal(first.data.projection.data.total, 5 + roll1);
  assert.equal(first.data.receipt.program.version, 1);
  assert.equal((await s.revision()).rng_cursor, before1.rng_cursor + 1);
  const scoreComponent: any = await s.db.prepare(`SELECT body FROM noa_v3_component WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND component_type='state' AND component_key='extension'`)
    .bind(OWNER, GODS, WL).first();
  assert.equal(JSON.parse(scoreComponent.body).sdk.score.total, 5 + roll1);

  const p2 = sdkProgram('sdk.numeric', 2, SDK_SOURCE_V2);
  const c2 = sdkConfig('sdk.numeric', 2, p2, { a: 'integer', b: 'integer' },
    { reads: [], writes: ['extension.sdk.score.total'] }, { rngBudget: 1, maxEffects: 4 });
  await publishSdk(s, p2, c2);
  const before2 = await s.revision();
  const roll2 = drawAt(before2.rng_cursor);
  const second = await s.call('action_execute', {
    campaignId: GODS, worldlineId: WL, actionId: 'sdk.numeric', expectedRevision: before2.revision,
    idempotencyKey: 'sdk-numeric-v2', params: { a: 2, b: 3 }
  });
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(second.data.projection.data.total, 10 + roll2);
  assert.equal(second.data.receipt.program.version, 2);

  const firstView = await s.call('ui_view', { campaignId: GODS, worldlineId: WL, surface: SDK_ASSET.surface, receiptId: first.data.receipt.id });
  const secondView = await s.call('ui_view', { campaignId: GODS, worldlineId: WL, surface: SDK_ASSET.surface, receiptId: second.data.receipt.id });
  assert.equal(firstView.ok, true, JSON.stringify(firstView));
  assert.equal(firstView.data.viewData.data.total, 5 + roll1);
  assert.equal(firstView.data.viewData.program.version, 1);
  assert.equal(secondView.data.viewData.data.total, 10 + roll2);
  assert.equal(secondView.data.viewData.program.version, 2);

  const textProgram = sdkProgram('sdk.text', 1, SDK_SOURCE_TEXT);
  const textConfig = sdkConfig('sdk.text', 1, textProgram, { text: 'string' },
    { reads: ['extension.sdk.score.total'], writes: ['extension.sdk.label.text', 'extension.sdk.label.ready'] }, { maxEffects: 4 });
  await publishSdk(s, textProgram, textConfig);
  const before3 = await s.revision();
  const text = await s.call('action_execute', {
    campaignId: GODS, worldlineId: WL, actionId: 'sdk.text', expectedRevision: before3.revision,
    idempotencyKey: 'sdk-text-v1', params: { text: '斗破' }
  });
  assert.equal(text.ok, true, JSON.stringify(text));
  assert.equal(text.data.projection.data.text, `斗破:${10 + roll2}`);
  assert.equal((await s.revision()).rng_cursor, before3.rng_cursor);
  const textComponent: any = await s.db.prepare(`SELECT body FROM noa_v3_component WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND component_type='state' AND component_key='extension'`)
    .bind(OWNER, GODS, WL).first();
  assert.equal(JSON.parse(textComponent.body).sdk.label.ready, true);
});

test('SDK-02 L0 VM asserts exact effects, host RNG and deterministic non-determinism boundaries', async () => {
  const result = await runActionProgram({
    source: SDK_SOURCE_V1, params: { a: 2, b: 3 }, stateView: {}, rngSeed: SEED, rngCursor: CURSOR,
    rngBudget: 1, now: '2026-12-10T00:00:00.000Z'
  });
  const expected = drawAt(CURSOR);
  assert.equal(result.output.projection.total, 5 + expected);
  assert.deepEqual(result.effects, [{ op: 'set', path: 'extension.sdk.score.total', value: 5 + expected }]);
  assert.deepEqual(result.draws, [{ cursor: CURSOR, value: expected }]);
  await assert.rejects(runActionProgram({
    source: SDK_SOURCE_V1, params: { a: 2, b: 3 }, stateView: {}, rngSeed: SEED, rngCursor: CURSOR,
    rngBudget: 0, now: '2026-12-10T00:00:00.000Z'
  }), /rng_budget_exceeded/);
  const forbidden = 'globalThis.noaAction = { run() { return { value: Date.now() }; } };';
  await assert.rejects(runActionProgram({
    source: forbidden, params: {}, stateView: {}, rngSeed: SEED, rngCursor: 0, rngBudget: 0,
    now: '2026-12-10T00:00:00.000Z'
  }));
});

test('SDK-03 program failures are fail-closed and leave no state, RNG or receipt writes', async t => {
  const s = await setup();
  t.after(s.close);
  const program = sdkProgram('sdk.guard', 1, SDK_SOURCE_V1);
  const badScope = sdkConfig('sdk.guard', 1, program, { a: 'integer', b: 'integer' },
    { reads: [], writes: ['extension.other'] }, { rngBudget: 1 });
  await publishSdk(s, program, badScope);
  const before = await s.revision();
  const outOfScope = await s.call('action_execute', {
    campaignId: GODS, worldlineId: WL, actionId: 'sdk.guard', expectedRevision: before.revision,
    idempotencyKey: 'sdk-out-of-scope', params: { a: 1, b: 1 }
  });
  assert.equal(outOfScope.code, 'state_scope_violation');
  assert.deepEqual(await s.revision(), before);

  const noRngProgram = sdkProgram('sdk.guard', 2, SDK_SOURCE_V1);
  const noRngConfig = sdkConfig('sdk.guard', 2, noRngProgram, { a: 'integer', b: 'integer' },
    { reads: [], writes: ['extension.sdk.score.total'] }, { rngBudget: 0 });
  await publishSdk(s, noRngProgram, noRngConfig);
  const overBudget = await s.call('action_execute', {
    campaignId: GODS, worldlineId: WL, actionId: 'sdk.guard', expectedRevision: before.revision,
    idempotencyKey: 'sdk-rng-over', params: { a: 1, b: 1 }
  });
  assert.equal(overBudget.code, 'program_execution_failed');
  assert.deepEqual(await s.revision(), before);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_tx WHERE idempotency_key LIKE ?', '%sdk-rng-over%'), 0);
});

test('SDK-05 NOA can read active versions and historical definitions through action_manage', async t => {
  const s = await setup();
  t.after(s.close);
  const p1 = sdkProgram('sdk.read', 1, SDK_SOURCE_V1);
  const c1 = sdkConfig('sdk.read', 1, p1, { a: 'integer', b: 'integer' },
    { reads: [], writes: ['extension.sdk.score.total'] }, { rngBudget: 1, maxEffects: 4 });
  await publishSdk(s, p1, c1);
  const current = await s.call('action_manage', { campaignId: GODS, op: 'readConfig', actionId: 'sdk.read' });
  assert.equal(current.ok, true, JSON.stringify(current));
  assert.equal(current.data.active.version, 1);
  assert.equal(current.data.record.rule.program.programId, 'sdk.read');
  const activeProgram = await s.call('action_manage', { campaignId: GODS, op: 'readProgram', programId: 'sdk.read' });
  assert.equal(activeProgram.ok, true, JSON.stringify(activeProgram));
  assert.equal(activeProgram.data.active.version, 1);

  const p2 = sdkProgram('sdk.read', 2, SDK_SOURCE_V2);
  const c2 = sdkConfig('sdk.read', 2, p2, { a: 'integer', b: 'integer' },
    { reads: [], writes: ['extension.sdk.score.total'] }, { rngBudget: 1, maxEffects: 4 });
  await publishSdk(s, p2, c2);
  const rolledBack = await s.call('action_manage', { campaignId: GODS, op: 'activateConfig', actionId: 'sdk.read', version: 1 });
  assert.equal(rolledBack.ok, true);
  const afterRollback = await s.call('action_manage', { campaignId: GODS, op: 'readConfig', actionId: 'sdk.read' });
  assert.equal(afterRollback.data.active.version, 1);
  const historical = await s.call('action_manage', { campaignId: GODS, op: 'readConfig', actionId: 'sdk.read', version: 2 });
  assert.equal(historical.data.record.version, 2);
  assert.equal(historical.data.active.version, 1, '读取历史版本不得移动激活指针');
  const invalidId = await s.call('action_manage', { campaignId: GODS, op: 'readConfig', actionId: 'not a valid id' });
  assert.equal(invalidId.code, 'invalid_arguments');
  const inactive = await s.call('action_manage', { campaignId: GODS, op: 'readProgram', programId: 'sdk.absent' });
  assert.equal(inactive.ok, false);
});

test('SDK-04 hosted loader consumes a statically imported WASM module without runtime compilation', () => {
  const loader = readFileSync(new URL('../apps/sites/src/action-program-vm.js', import.meta.url), 'utf8');
  const entry = readFileSync(new URL('../apps/sites/src/worker-sites-entry.js', import.meta.url), 'utf8');
  assert.equal(loader.includes('quickjs-wasm.generated.js'), false);
  assert.equal(loader.includes('new WebAssembly.Module'), false);
  assert.match(loader, /newVariant\(RELEASE_SYNC, \{ wasmModule: injected \}\)/);
  assert.match(entry, /import wasmModule from '\.\/RELEASE_SYNC\.wasm'/);
  assert.match(entry, /globalThis\.__NOA_QUICKJS_WASM_MODULE__ = wasmModule/);
});

test('headless config commits once without an asset and rejects explicit invalid UI', async t => {
  const s = await setup();
  t.after(s.close);
  const manage = (op: string, args: any) => s.call('action_manage', { campaignId: GODS, op, ...args });
  const { ui, ...config } = CONFIG_V1;
  assert.ok((await manage('publishProgram', { program: PROGRAM_V1 })).ok);
  for (const bad of [null, {}, false, '']) {
    assert.equal((await manage('publishConfig', { config: { ...config, ui: bad } })).code, 'invalid_arguments');
  }
  assert.equal((await manage('publishConfig', { config: { ...config, ui: { ...ui, assetId: 'never.published' } } })).code, 'ui_asset_ref_missing');
  assert.ok((await manage('publishConfig', { config })).ok);
  assert.ok((await manage('activateConfig', { actionId: ACTION, version: 1 })).ok);
  const args = executeArgs(REVISION, 'headless-1', 'headless');
  assert.equal((await s.callAs('player', 'action_execute', args)).code, 'permission_denied');
  const run = await s.call('action_execute', args);
  assert.ok(run.ok, JSON.stringify(run));
  const { data } = run;
  assert.equal(data.projection.data.total, 5 + data.roll.value);
  assert.equal('uiView' in data, false);
  assert.equal('uiAssetDigest' in data.receipt, false);
  for (const key of Object.keys(ui)) assert.equal(key in data.projection, false);
  const replay = await s.call('action_execute', args);
  assert.equal(replay.data.duplicate, true);
  assert.equal(replay.data.receipt.id, data.receipt.id);
  assert.equal((await s.call('action_execute', { ...args, idempotencyKey: 'headless-stale' })).code, 'revision_conflict');
  assert.equal((await s.revision()).rng_cursor, CURSOR + 1);
  assert.equal((await s.revision()).revision, REVISION + 1);
  assert.equal(await s.count("SELECT count(*) n FROM noa_v3_index WHERE kind IN ('v4.ui.asset','v4.action.last')"), 0);
  assert.equal((await s.call('ui_view', { campaignId: GODS, worldlineId: WL, surface: SURFACE })).code, 'ui_binding_not_found');
});

test('headless execution leaves the previous UI snapshot intact', async t => {
  const s = await setup();
  t.after(s.close);
  await publishAndActivate(s);
  const first = await s.call('action_execute', executeArgs(REVISION, 'with-ui', 'visible'));
  const { ui, ...config } = CONFIG_V1;
  const manage = (op: string, args: any) => s.call('action_manage', { campaignId: GODS, op, ...args });
  assert.ok((await manage('publishConfig', { config: { ...config, version: 2 } })).ok);
  assert.ok((await manage('activateConfig', { actionId: ACTION, version: 2 })).ok);
  const second = await s.call('action_execute', executeArgs(first.data.revision, 'without-ui', 'silent'));
  assert.ok(second.ok);
  const view = await s.call('ui_view', { campaignId: GODS, worldlineId: WL, surface: ui.surface });
  assert.deepEqual(view.data.bindings, first.data.uiView.bindings);
  assert.equal(view.data.viewData.receipt.id, first.data.receipt.id);
});

test('native presentation is an optional natural-language brief with versioned config and receipt replay', async t => {
  const s = await setup();
  t.after(s.close);
  const manage = (op: string, args: any = {}) => s.call('action_manage', { campaignId: GODS, op, ...args });
  const { ui, ...config } = CONFIG_V1;
  const presentation = { mode: 'native', instructions: '紫银配色，使用指标卡与折线图，移动端优先。' };
  const theme = '星辰奇幻；正文高对比度，不使用装饰标签。';
  assert.equal((await manage('readCampaignPresentation')).data.revision, 0);
  assert.equal((await s.callAs('player', 'action_manage', { campaignId: GODS, op: 'setCampaignPresentation', expectedRevision: 0, instructions: theme })).code, 'permission_denied');
  assert.ok((await manage('setCampaignPresentation', { expectedRevision: 0, instructions: theme })).ok);
  assert.equal((await manage('setCampaignPresentation', { expectedRevision: 0, instructions: 'stale' })).code, 'revision_conflict');
  assert.equal((await manage('setCampaignPresentation', { expectedRevision: 1, instructions: '界'.repeat(700) })).code, 'invalid_arguments');
  assert.equal((await manage('readCampaignPresentation')).data.instructions, theme);
  assert.equal((await s.call('action_manage', { campaignId: 'OTHER', op: 'readCampaignPresentation' })).data.instructions, null);
  assert.ok((await manage('publishProgram', { program: PROGRAM_V1 })).ok);
  for (const bad of [null, {}, 'purple', { mode: 'html' }, { instructions: '' }, { instructions: ' ' }, { instructions: '界'.repeat(700) }, { instructions: 'ok', components: [] }]) {
    assert.equal((await manage('publishConfig', { config: { ...config, presentation: bad } })).code, 'invalid_arguments');
  }
  assert.equal((await manage('publishConfig', { config: { ...config, ui, presentation } })).code, 'invalid_arguments');
  const published = await manage('publishConfig', { config: { ...config, presentation } });
  assert.ok(published.ok, JSON.stringify(published));
  assert.equal((await manage('publishConfig', { config: { ...config, presentation: { instructions: 'different' } } })).code, 'config_version_conflict');
  assert.ok((await manage('activateConfig', { actionId: ACTION, version: 1 })).ok);
  const read = await manage('readConfig', { actionId: ACTION });
  assert.deepEqual(read.data.record.presentation, presentation);
  assert.equal(read.data.presentation.campaignInstructions, theme);
  assert.equal((await manage('listConfigs')).data.items.find((x: any) => x.actionId === ACTION).presentationMode, 'native');
  const bootstrap = await s.call('session_bootstrap', { campaignId: GODS, worldlineId: WL, viewer: 'gm', resume: true });
  assert.equal(bootstrap.data.resume.available.actions.find((x: any) => x.actionId === ACTION).presentationMode, 'native');
  const before = await s.revision();
  const args = executeArgs(before.revision, 'native-brief-1', 'native');
  const run = await s.call('action_execute', args);
  assert.ok(run.ok, JSON.stringify(run));
  assert.deepEqual(run.data.presentation, { ...presentation, campaignInstructions: theme, campaignPresentationRevision: 1 });
  assert.equal(run.data.projection.data.total, 5 + run.data.roll.value);
  assert.equal(run.data.uiView, undefined);
  assert.equal((await s.revision()).rng_cursor, before.rng_cursor + 1);
  assert.equal((await s.revision()).revision, before.revision + 1);
  assert.equal(await s.count("SELECT count(*) n FROM noa_v3_index WHERE kind IN ('v4.ui.asset','v4.action.last')"), 0);
  assert.ok((await manage('setCampaignPresentation', { expectedRevision: 1, instructions: 'new theme' })).ok);
  const duplicate = await s.call('action_execute', args);
  assert.equal(duplicate.data.duplicate, true);
  assert.deepEqual(duplicate.data.presentation, run.data.presentation);
  const receipt = await s.call('event_receipt', { campaignId: GODS, worldlineId: WL, lookup: run.data.receipt.id });
  assert.deepEqual(receipt.data.result.presentation, run.data.presentation);
  assert.equal((await manage('readConfig', { actionId: ACTION })).data.presentation.campaignInstructions, 'new theme');
  assert.ok((await manage('publishConfig', { config: { ...config, version: 2, presentation: { mode: 'native' } } })).ok);
  assert.ok((await manage('activateConfig', { actionId: ACTION, version: 2 })).ok);
  const inherited = await s.call('action_execute', executeArgs(run.data.revision, 'native-brief-2', 'native'));
  assert.equal(inherited.data.presentation.instructions, undefined);
  assert.equal(inherited.data.presentation.campaignInstructions, 'new theme');
  assert.ok((await manage('setCampaignPresentation', { expectedRevision: 2, instructions: null })).ok);
  assert.deepEqual((await manage('readConfig', { actionId: ACTION })).data.presentation, { mode: 'native' });
  assert.ok((await manage('publishConfig', { config: { ...config, version: 3 } })).ok);
  assert.ok((await manage('activateConfig', { actionId: ACTION, version: 3 })).ok);
  const old = await s.call('action_execute', executeArgs(inherited.data.revision, 'native-brief-3', 'old'));
  assert.ok(old.ok);
  assert.equal(old.data.presentation, undefined);
});
