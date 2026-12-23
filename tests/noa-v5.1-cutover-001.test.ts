import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import '../apps/sites/src/shared-hash.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate, v4IndexKey } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';
import { RETIRED_MCP_TOOLS, tools as TOOLS } from '../apps/sites/src/tools.js';
import { RETIRED_ROUTES } from '../apps/sites/src/authority-matrix.js';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const SITES = join(ROOT, 'apps', 'sites');
const OWNER = 'v51-cutover-owner';
const CAMPAIGN = 'CUT1';
const WL = 'wl-main';
const REVISION = 300;
const A2UI_URI = 'ui://noa/a2ui/v1.html';
const TOOL_NAMES = [
  'session_bootstrap', 'worldline_manage', 'state_read', 'memory_recall', 'memory_record',
  'action_manage', 'action_query', 'action_execute', 'event_receipt', 'a2ui_manage',
  'director_query', 'ui_view', 'persona_manage'
];

async function setup(withLegacyWorldline = false) {
  const dir = mkdtempSync(join(tmpdir(), 'noa-v51-cutover-'));
  const db = new D1Sqlite(join(dir, 'state.sqlite'));
  applyMigrations(db, SITES);
  const document = initialVault();
  const base = structuredClone(document.campaigns.demo.lines['wl-main']);
  base.state = {
    ...base.state, docId: `state-${CAMPAIGN}-main`, campaignId: CAMPAIGN, worldId: CAMPAIGN, worldlineId: WL,
    revision: REVISION, updatedAt: '2026-12-24T00:00:00.000Z',
    rng: { algorithm: 'mulberry32', seed: 9241, cursor: 2 },
    v5: {
      actors: {
        'actor.a': { id: 'actor.a', name: '甲', training: 0 },
        'actor.b': { id: 'actor.b', name: '乙', training: 10 }
      },
      factions: {}, spaces: {}, noa: { rules: '导演规则' },
      clocks: { main: { id: 'main', name: '主时钟', now: 1, unit: 'day' } }, schedules: {}
    }
  };
  base.working = { ...base.working, campaignId: CAMPAIGN, worldlineId: WL, memoryRevision: 2 };
  base.manifest = {
    ...base.manifest, id: CAMPAIGN, title: 'V5.1 收敛验收世界', worldId: CAMPAIGN, worldlineId: WL,
    v5: { enabled: true, migrationId: 'fixture-cutover-001', enabledAtRevision: REVISION }
  };
  // Keep the legacy demo worldline alongside the V5 worldline to prove isolation.
  const lines: Record<string, any> = { [WL]: base };
  if (withLegacyWorldline) {
    // Mixed Campaign: one V5 worldline and one non-V5 worldline share a campaignId.
    const legacy = structuredClone(document.campaigns.demo.lines['wl-main']);
    legacy.manifest = { ...legacy.manifest, id: CAMPAIGN, title: '旧世界线', campaignId: CAMPAIGN, worldlineId: 'wl-legacy' };
    delete legacy.manifest.v5;
    legacy.working = { ...legacy.working, campaignId: CAMPAIGN, worldlineId: 'wl-legacy' };
    legacy.state = { ...legacy.state, campaignId: CAMPAIGN, worldlineId: 'wl-legacy' };
    lines['wl-legacy'] = legacy;
  }
  document.campaigns = {
    demo: document.campaigns.demo,
    [CAMPAIGN]: { manifest: base.manifest, lines }
  };
  await promoteVault(db, OWNER, { dryRun: false }, null, document);
  const activated = await promoteV3AndActivate(db, OWNER, document, { frozen: false });
  assert.equal(activated.ok, true, JSON.stringify(activated));
  const objects = new Map<string, string>();
  const NOA_ASSETS = {
    put: async (key: string, value: string) => { objects.set(key, value); },
    get: async (key: string) => (objects.has(key) ? { text: async () => objects.get(key) } : null)
  };
  const env: any = { DB: db, NOA_REPAIR_OWNER: OWNER, NOA_ASSETS, NOA_ALLOW_LEGACY_GOVERNANCE: '0' };
  let id = 0;
  const rpc = async (method: string, params: Record<string, any> = {}, caller: string | null = OWNER, modern = false) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (caller) headers['oai-authenticated-user-id'] = caller;
    if (modern) {
      headers['mcp-protocol-version'] = '2026-07-28';
      headers['mcp-method'] = method;
      if (method === 'resources/read') headers['mcp-name'] = params.uri;
      if (method === 'tools/call') headers['mcp-name'] = params.name;
      params = { ...params, _meta: {
        'io.modelcontextprotocol/protocolVersion': '2026-07-28',
        'io.modelcontextprotocol/clientInfo': { name: 'noa-cutover-test', version: '1' },
        'io.modelcontextprotocol/clientCapabilities': {}
      } };
    }
    const request = new Request('https://sites.local/mcp', {
      method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params })
    });
    return (await (await worker.fetch(request, env, {})).json()) as any;
  };
  const callAs = async (caller: string | null, name: string, args: Record<string, any> = {}) => {
    const json = await rpc('tools/call', { name, arguments: args }, caller);
    if (json.error) return { ok: false, code: 'rpc_error', message: json.error.message };
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  const call = (name: string, args: Record<string, any> = {}) => callAs(OWNER, name, args);
  const adminAs = async (as: string | null, body: Record<string, any>) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (as) headers['oai-authenticated-user-id'] = as;
    const res = await worker.fetch(new Request('https://sites.local/api/admin', { method: 'POST', headers, body: JSON.stringify(body) }), env, {});
    return { status: res.status, json: await res.json() as any };
  };
  const route = async (pathname: string, method = 'POST') => {
    const res = await worker.fetch(new Request('https://sites.local' + pathname, {
      method, headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': OWNER },
      body: method === 'GET' ? undefined : '{}'
    }), env, {});
    return { status: res.status, json: await res.json() as any };
  };
  const row = (sql: string, ...p: any[]) => db.prepare(sql).bind(...p).first();
  const fingerprint = async () => {
    const rev = await row('SELECT revision,memory_revision,rng_cursor,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?', OWNER, CAMPAIGN, WL);
    const counts = await row(`SELECT
      (SELECT count(*) FROM noa_v3_index WHERE owner_id=?) AS idx,
      (SELECT count(*) FROM noa_v3_collection_item WHERE owner_id=?) AS items,
      (SELECT count(*) FROM noa_v3_doc WHERE owner_id=?) AS docs,
      (SELECT count(*) FROM noa_v3_event WHERE owner_id=?) AS events,
      (SELECT count(*) FROM noa_v3_tx WHERE owner_id=?) AS tx`, OWNER, OWNER, OWNER, OWNER, OWNER);
    return JSON.stringify({ rev, counts });
  };
  return { dir, db, env, objects, rpc, call, callAs, adminAs, route, row, fingerprint, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

function cardTemplate(over: Record<string, any> = {}) {
  return {
    assetId: 'cutover.card', surface: 'cutover.card', version: 1, label: '收敛卡片', director: '查看人物时使用',
    rule: { scenes: ['星港'], intents: ['查看人物'], keywords: ['人物'], roles: ['owner', 'gm'], priority: 60, budget: 1200 },
    mounts: ['inline', 'page', 'drawer', 'modal'],
    query: { section: 'actors', idParameter: 'actorId' },
    actionBindings: { train: 'cutover.train' },
    draft: { note: '' },
    components: [
      { id: 'root', component: 'Column', children: ['name', 'train'] },
      { id: 'name', component: 'Text', text: { '@path': '/card/name' } },
      { id: 'label', component: 'Text', text: '确认训练' },
      { id: 'train', component: 'Button', child: 'label', action: { event: { name: 'train', context: { amount: 7 } } } }
    ],
    ...over
  };
}

const makeConfig = (effect: Record<string, any>, extra: Record<string, any> = {}) => ({
  rule: {
    kind: 'noa-v4-action-program/v1', params: { amount: 'integer' },
    stateScope: { reads: [], writes: ['x'] }, limits: { rngBudget: 1, maxEffects: 1 },
    v5: { adapter: 'noa-v5-operations/v1', effects: { x: effect } }
  },
  ...extra
});

async function saveTrainAction(s: any) {
  const config = makeConfig({ section: 'actors', id: 'actor.a', path: '/training' });
  const source = "globalThis.noaAction={run:function(ctx){var r=ctx.rng.draw();ctx.emit({op:'set',path:'x',value:r+ctx.params.amount});return {outcome:'SETTLED',projection:{draw:r}};}};";
  const saved = await s.call('action_manage', { campaignId: CAMPAIGN, op: 'saveAction', actionId: 'cutover.train', expectedRevision: 0, config, program: { language: 'javascript', source } });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  return saved.data;
}

async function publishActive(s: any, template: any) {
  const published = await s.call('a2ui_manage', { campaignId: CAMPAIGN, op: 'publishA2ui', template });
  assert.equal(published.ok, true, JSON.stringify(published));
  const activated = await s.call('a2ui_manage', { campaignId: CAMPAIGN, op: 'activateA2ui', surface: template.surface, assetId: template.assetId, version: template.version, expectedDigest: null });
  assert.equal(activated.ok, true, JSON.stringify(activated));
  return { digest: published.data.digest as string, published: published.data };
}

// ---------------------------------------------------------------------------
// 1. Final MCP Tool List, stable schema, retired tools rejected
// ---------------------------------------------------------------------------
test('CUT-01 final MCP tool list is the 13-tool surface, stable, compact and excludes every retired tool', async t => {
  const s = await setup();
  t.after(s.close);

  const legacy = await s.rpc('tools/list', {}, null);
  const names = legacy.result.tools.map((tool: any) => tool.name);
  assert.deepEqual(names, TOOL_NAMES);
  assert.deepEqual(TOOLS.map(t2 => t2.name), TOOL_NAMES);
  const serialized = JSON.stringify(legacy.result.tools);
  const bytes = Buffer.byteLength(serialized, 'utf8');
  assert.ok(bytes > 4000 && bytes < 16000, `schema bytes ${bytes}`);
  // Reference baseline: pre-CUTOVER-001 38-tool surface was 26,807 serialized bytes.
  assert.ok(bytes < 26807, 'converged schema must be smaller than the retired 38-tool surface');

  const modern = await s.rpc('tools/list', {}, OWNER, true);
  assert.deepEqual(modern.result.tools.map((tool: any) => tool.name), TOOL_NAMES);
  assert.equal(JSON.stringify(modern.result.tools), serialized, 'tools/list serialization must be deterministic');

  const retiredInList = (legacy.result.tools as any[]).map(tool => tool.name).filter(name => (RETIRED_MCP_TOOLS as readonly string[]).includes(name));
  assert.deepEqual(retiredInList, []);
  for (const name of [...RETIRED_MCP_TOOLS, 'ui_manage']) {
    assert.equal(names.includes(name), false, name + ' must be absent from tools/list');
    const rejected = await s.call(name, { campaignId: CAMPAIGN, worldlineId: WL });
    assert.equal(rejected.ok, false, name + ' call result: ' + JSON.stringify(rejected));
    assert.equal(rejected.code, 'unknown_tool', name);
  }
  assert.equal((RETIRED_MCP_TOOLS as readonly string[]).length >= 32, true);

  // Retired ops / parameters on the converged tools are rejected instead of falling back.
  const oldOp = await s.call('action_manage', { campaignId: CAMPAIGN, op: 'publishConfig', config: {} });
  assert.equal(oldOp.ok, false);
  assert.equal(oldOp.code, 'invalid_arguments');
  assert.ok(oldOp.details.some((line: string) => line.includes('$.op')));
  const oldA2uiOp = await s.call('a2ui_manage', { campaignId: CAMPAIGN, op: 'directorQuery' });
  assert.equal(oldA2uiOp.ok, false);
  assert.equal(oldA2uiOp.code, 'invalid_arguments');
  const oldWorldOp = await s.call('worldline_manage', { op: 'publishTemplate', campaignId: CAMPAIGN });
  assert.equal(oldWorldOp.ok, false);
  assert.equal(oldWorldOp.code, 'invalid_arguments');
  const unknownField = await s.call('action_execute', { campaignId: CAMPAIGN, worldlineId: WL, actionId: 'x', expectedRevision: REVISION, idempotencyKey: 'K', surprise: true });
  assert.equal(unknownField.ok, false);
  assert.equal(unknownField.code, 'invalid_arguments');
  assert.ok(unknownField.details.some((line: string) => line.includes('surprise')));
});

// ---------------------------------------------------------------------------
// 2. Retired routes and independent admin governance
// ---------------------------------------------------------------------------
test('CUT-02 retired routes return 410 route_retired; admin API is owner-only and matrix-driven', async t => {
  const s = await setup();
  t.after(s.close);

  assert.deepEqual([...RETIRED_ROUTES].sort(), ['/api/diagnostics', '/api/maintenance', '/api/migrate-save-481', '/api/persona-migrate', '/api/production-maintenance', '/api/repair-authority']);
  for (const pathname of RETIRED_ROUTES as readonly string[]) {
    const post = await s.route(pathname, 'POST');
    assert.equal(post.status, 410, pathname);
    assert.equal(post.json.code, 'route_retired', pathname);
    const get = await s.route(pathname, 'GET');
    assert.equal(get.status, 410, 'GET ' + pathname);
  }

  // Admin API is not in the ordinary Agent tool list and still requires owner identity.
  assert.equal(TOOL_NAMES.some(name => /admin|backup|restore|repair/i.test(name)), false);
  const unauthenticated = await s.adminAs(null, { action: 'export_catalog' });
  assert.equal(unauthenticated.status, 401);
  const nonOwner = await s.adminAs('intruder-owner', { action: 'export_catalog' });
  assert.equal(nonOwner.status, 403);
  assert.equal(nonOwner.json.code, 'permission_denied');
  for (const action of ['overview', 'persona', 'restore_backup', 'activate', 'fork', 'restore_checkpoint', 'import', 'unknown_action']) {
    const retired = await s.adminAs(OWNER, { action, campaignId: CAMPAIGN });
    assert.equal(retired.status, 409, action);
    assert.equal(retired.json.code, 'operation_retired', action);
  }
  const catalog = await s.adminAs(OWNER, { action: 'export_catalog' });
  assert.equal(catalog.status, 200);
  assert.equal(catalog.json.source, 'v5-authority');
  assert.ok(catalog.json.campaigns.some((c: any) => c.id === CAMPAIGN && c.worldlines.includes(WL)));
  const actions = await s.adminAs(OWNER, { action: 'export_actions' });
  assert.equal(actions.status, 200, JSON.stringify(actions.json).slice(0, 300));
  const backup = await s.adminAs(OWNER, { action: 'backup' });
  assert.equal(backup.status, 200, JSON.stringify(backup.json).slice(0, 300));
  assert.equal(backup.json.format, 'noa-archive-v3');
  assert.equal(backup.json.source, 'v5-authority');
  assert.ok(backup.json.pages >= 1);
});

// ---------------------------------------------------------------------------
// 3. V5-only authority, worldline isolation, freeze and authority fence
// ---------------------------------------------------------------------------
test('CUT-03 V5 is the only online authority: legacy sections rejected, worldlines isolated, frozen writes denied', async t => {
  const s = await setup();
  t.after(s.close);

  // V5 worldline: only the six V5 sections plus bounded session fragments are readable.
  const legacySection = await s.call('state_read', { campaignId: CAMPAIGN, worldlineId: WL, section: 'inventory' });
  assert.equal(legacySection.ok, false);
  assert.equal(legacySection.code, 'unsupported_section');
  assert.equal(legacySection.details.v5, true);
  const noSection = await s.call('state_read', { campaignId: CAMPAIGN, worldlineId: WL });
  assert.equal(noSection.ok, false);
  assert.equal(noSection.code, 'unsupported_section');
  for (const section of ['actors', 'factions', 'spaces', 'noa', 'clocks', 'schedules']) {
    const read = await s.call('state_read', { campaignId: CAMPAIGN, worldlineId: WL, section, view: 'list' });
    assert.equal(read.ok, true, section + ': ' + JSON.stringify(read));
    assert.equal(read.data.revision, REVISION);
  }

  // Legacy worldline stays on legacy state and never gains V5 views or V5 business tools.
  const legacyRead = await s.call('state_read', { campaignId: 'demo', worldlineId: 'wl-main', section: 'manifest' });
  assert.equal(legacyRead.ok, true, JSON.stringify(legacyRead));
  const legacyV5View = await s.call('state_read', { campaignId: 'demo', worldlineId: 'wl-main', section: 'actors', view: 'list' });
  assert.equal(legacyV5View.ok, false);
  assert.equal(legacyV5View.code, 'invalid_arguments');
  const legacyA2ui = await s.call('a2ui_manage', { campaignId: 'demo', op: 'listA2ui' });
  assert.equal(legacyA2ui.ok, false);
  assert.equal(legacyA2ui.code, 'v5_required');
  const legacyActions = await s.call('action_manage', { campaignId: 'demo', op: 'listActions' });
  assert.equal(legacyActions.ok, false);
  assert.equal(legacyActions.code, 'v5_required');

  // Worldline isolation: actor.b reads only actor.b; unknown campaign/scope never leaks.
  const actorB = await s.call('state_read', { campaignId: CAMPAIGN, worldlineId: WL, section: 'actors', view: 'card', id: 'actor.b' });
  assert.equal(actorB.ok, true, JSON.stringify(actorB));
  assert.equal(actorB.data.card.name, '乙');
  const crossCampaign = await s.call('state_read', { campaignId: 'OTHER', worldlineId: WL, section: 'actors', view: 'list' });
  assert.equal(crossCampaign.ok, false);
  const crossWorldline = await s.call('state_read', { campaignId: CAMPAIGN, worldlineId: 'wl-other', section: 'actors', view: 'list' });
  assert.equal(crossWorldline.ok, false);

  // Authority pointer that is not v3 is refused before any tool logic runs.
  await s.db.prepare("UPDATE noa_authority_pointer SET target='v2' WHERE owner_id=?").bind(OWNER).run();
  try {
    const notV3 = await s.call('state_read', { campaignId: CAMPAIGN, worldlineId: WL, section: 'actors', view: 'list' });
    assert.equal(notV3.ok, false);
    assert.equal(notV3.code, 'v3_governance_not_adapted');
  } finally {
    await s.db.prepare("UPDATE noa_authority_pointer SET target='v3' WHERE owner_id=?").bind(OWNER).run();
  }

  // Frozen authority denies writes but still serves reads and read-only backup pages.
  await s.db.prepare('UPDATE noa_authority_pointer SET frozen=1 WHERE owner_id=?').bind(OWNER).run();
  try {
    const read = await s.call('state_read', { campaignId: CAMPAIGN, worldlineId: WL, section: 'actors', view: 'list' });
    assert.equal(read.ok, true, JSON.stringify(read));
    const write = await s.call('action_execute', { campaignId: CAMPAIGN, worldlineId: WL, actionId: 'cutover.train', expectedRevision: REVISION, idempotencyKey: 'CUT-FROZEN', params: { amount: 1 } });
    assert.equal(write.ok, false);
    assert.equal(write.code, 'authority_frozen');
    const templateWrite = await s.call('a2ui_manage', { campaignId: CAMPAIGN, op: 'publishA2ui', template: cardTemplate() });
    assert.equal(templateWrite.ok, false);
    assert.equal(templateWrite.code, 'authority_frozen');
    const backup = await s.adminAs(OWNER, { action: 'backup' });
    assert.equal(backup.status, 409);
    assert.equal(backup.json.code, 'authority_frozen');
  } finally {
    await s.db.prepare('UPDATE noa_authority_pointer SET frozen=0 WHERE owner_id=?').bind(OWNER).run();
  }
});

// ---------------------------------------------------------------------------
// 4. Action CAS / RNG / idempotency / transaction atomicity / receipts / A2UI binding
// ---------------------------------------------------------------------------
test('CUT-04 Action runtime keeps CAS, RNG determinism, idempotency, atomic rollback, receipts and uiBinding checks', async t => {
  const s = await setup();
  t.after(s.close);

  await saveTrainAction(s);
  const template = cardTemplate();
  const active = await publishActive(s, template);
  const scope = { campaignId: CAMPAIGN, worldlineId: WL };
  const binding = { surface: 'cutover.card', digest: active.digest, sourceComponentId: 'train', event: 'train' };

  // Unbound / stale uiBinding never mutates state.
  const before = await s.fingerprint();
  const staleBinding = await s.call('action_execute', { ...scope, actionId: 'cutover.train', expectedRevision: REVISION, idempotencyKey: 'CUT-BIND-STALE', params: { amount: 7 }, uiBinding: { ...binding, digest: 'f'.repeat(64) } });
  assert.equal(staleBinding.ok, false);
  assert.equal(staleBinding.code, 'revision_conflict');
  const forgedBinding = await s.call('action_execute', { ...scope, actionId: 'cutover.train', expectedRevision: REVISION, idempotencyKey: 'CUT-BIND-FORGED', params: { amount: 7 }, uiBinding: { ...binding, sourceComponentId: 'other' } });
  assert.equal(forgedBinding.ok, false);
  assert.ok(['permission_denied', 'invalid_arguments'].includes(forgedBinding.code), JSON.stringify(forgedBinding));
  const extraParam = await s.call('action_execute', { ...scope, actionId: 'cutover.train', expectedRevision: REVISION, idempotencyKey: 'CUT-BIND-PARAM', params: { amount: 7 }, uiBinding: { ...binding, event: 'unknown' } });
  assert.equal(extraParam.ok, false);
  assert.ok(['permission_denied', 'invalid_arguments'].includes(extraParam.code), JSON.stringify(extraParam));
  assert.equal(await s.fingerprint(), before, 'rejected bindings must not touch state');

  // Successful bound execution: RNG draw is recorded in the roll and applied atomically.
  const input = { ...scope, actionId: 'cutover.train', expectedRevision: REVISION, idempotencyKey: 'CUT-ACT-1', params: { amount: 7 }, uiBinding: binding };
  const executed = await s.call('action_execute', input);
  assert.equal(executed.ok, true, JSON.stringify(executed));
  assert.equal(executed.data.outcome, 'SETTLED');
  assert.equal(executed.data.revision, REVISION + 1);
  const draw = executed.data.roll.draws[0].value;
  assert.ok(Number.isInteger(draw) && draw >= 1 && draw <= 100, JSON.stringify(executed.data.roll));
  const card = await s.call('state_read', { ...scope, section: 'actors', view: 'card', id: 'actor.a' });
  assert.equal(card.data.revision, REVISION + 1);
  assert.equal(card.data.card.training, draw + 7);
  const other = await s.call('state_read', { ...scope, section: 'actors', view: 'card', id: 'actor.b' });
  assert.equal(other.data.card.training, 10, 'unrelated actor must stay untouched');

  // Receipt lookup by idempotency key and recent activity derived from committed receipts.
  const receipt = await s.call('event_receipt', { ...scope, lookup: 'CUT-ACT-1' });
  assert.equal(receipt.ok, true, JSON.stringify(receipt));
  assert.equal(receipt.data.receipt.id, executed.data.receipt.id);
  assert.equal(receipt.data.receipt.appliedRevision, REVISION + 1);
  const recent = await s.call('event_receipt', { ...scope, limit: 5 });
  assert.equal(recent.ok, true, JSON.stringify(recent));
  assert.ok(recent.data.items.some((item: any) => item.id === executed.data.receipt.id));
  const session = await s.call('session_bootstrap', { ...scope, resume: true, includeA2ui: true, maxBytes: 20000 });
  assert.equal(session.ok, true, JSON.stringify(session));
  assert.equal(session.data.a2ui.items[0].surface, 'cutover.card');
  assert.ok(session.data.resume.recent.some((item: any) => item.receiptId === executed.data.receipt.id && item.revision === REVISION + 1));

  // Idempotent replay returns the same receipt/roll without a second RNG draw.
  const revAfterFirst = await s.row('SELECT revision,rng_cursor FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?', OWNER, CAMPAIGN, WL);
  const replay = await s.call('action_execute', input);
  assert.equal(replay.ok, true, JSON.stringify(replay));
  assert.equal(replay.data.duplicate, true);
  assert.equal(replay.data.revision, REVISION + 1);
  assert.deepEqual(replay.data.roll, executed.data.roll);
  assert.deepEqual(await s.row('SELECT revision,rng_cursor FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?', OWNER, CAMPAIGN, WL), revAfterFirst);
  const conflict = await s.call('action_execute', { ...input, params: { amount: 99 } });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.code, 'idempotency_conflict');
  const stale = await s.call('action_execute', { ...input, idempotencyKey: 'CUT-ACT-STALE' });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'revision_conflict');

  // Atomic rollback: a multi-effect Action that fails on the second effect leaves zero writes.
  const badConfig = {
    rule: {
      kind: 'noa-v4-action-program/v1', params: { amount: 'integer' },
      stateScope: { reads: [], writes: ['x', 'y'] }, limits: { rngBudget: 1, maxEffects: 2 },
      v5: { adapter: 'noa-v5-operations/v1', effects: {
        x: { section: 'actors', id: 'actor.a', path: '/training' },
        y: { section: 'actors', id: 'actor.missing', path: '/training' }
      } }
    }
  };
  const badSource = "globalThis.noaAction={run:function(ctx){var r=ctx.rng.draw();ctx.emit({op:'set',path:'x',value:r});ctx.emit({op:'set',path:'y',value:r});return {outcome:'SETTLED'};}};";
  const badSaved = await s.call('action_manage', { campaignId: CAMPAIGN, op: 'saveAction', actionId: 'cutover.partial', expectedRevision: 0, config: badConfig, program: { language: 'javascript', source: badSource } });
  assert.equal(badSaved.ok, true, JSON.stringify(badSaved));
  const beforePartial = await s.fingerprint();
  const partial = await s.call('action_execute', { ...scope, actionId: 'cutover.partial', expectedRevision: REVISION + 1, idempotencyKey: 'CUT-PARTIAL', params: { amount: 1 } });
  assert.equal(partial.ok, false);
  assert.equal(partial.code, 'record_not_found');
  assert.equal(await s.fingerprint(), beforePartial, 'failed Action batch must roll back completely (state, RNG, receipts)');
  const noReceipt = await s.call('event_receipt', { ...scope, lookup: 'CUT-PARTIAL' });
  assert.equal(noReceipt.ok, false);

  // Headless execution without uiBinding keeps the same runtime contract.
  const headless = await s.call('action_execute', { ...scope, actionId: 'cutover.train', expectedRevision: REVISION + 1, idempotencyKey: 'CUT-HEADLESS', params: { amount: 1 } });
  assert.equal(headless.ok, true, JSON.stringify(headless));
  assert.equal(headless.data.revision, REVISION + 2);
  assert.equal(headless.data.roll.draws.length, 1);
});

// ---------------------------------------------------------------------------
// 5. A2UI governance, four mounts, director discovery, R2 template versions and rollback
// ---------------------------------------------------------------------------
test('CUT-05 A2UI is the only business renderer: R2 versions, CAS activation, rollback, four mounts and director discovery', async t => {
  const s = await setup();
  t.after(s.close);
  const scope = { campaignId: CAMPAIGN, worldlineId: WL };

  // Validation rejects malformed templates before any write.
  const invalid = await s.call('a2ui_manage', { campaignId: CAMPAIGN, op: 'validateA2ui', template: { assetId: 'bad', surface: 'bad', version: 1, components: [{ id: 'root', component: 'NotARealComponent' }] } });
  assert.equal(invalid.ok, true, JSON.stringify(invalid));
  assert.equal(invalid.data.valid, false);
  assert.equal(s.objects.size, 0);

  const v1 = cardTemplate();
  const v2 = cardTemplate({ version: 2, label: '收敛卡片 v2' });
  const first = await publishActive(s, v1);
  assert.equal(s.objects.size, 1, 'one immutable R2 template object per published version');
  const storedKey = [...s.objects.keys()][0];
  assert.ok(storedKey.startsWith('a2ui/'));
  assert.equal(JSON.parse(s.objects.get(storedKey) as string).version, 1);

  // Read / list management surfaces.
  const read = await s.call('a2ui_manage', { campaignId: CAMPAIGN, op: 'readA2ui', assetId: 'cutover.card', surface: 'cutover.card', version: 1, active: false });
  assert.equal(read.ok, true, JSON.stringify(read));
  assert.equal(read.data.template.version, 1);
  const listed = await s.call('a2ui_manage', { campaignId: CAMPAIGN, op: 'listA2ui' });
  assert.deepEqual(listed.data.items.map((item: any) => item.surface), ['cutover.card']);
  const versions = await s.call('a2ui_manage', { campaignId: CAMPAIGN, op: 'listA2uiVersions', surface: 'cutover.card' });
  assert.deepEqual(versions.data.items.map((item: any) => [item.version, item.active]), [[1, true]]);

  // R2 digest mismatch / missing object fails closed.
  s.objects.set(storedKey, (s.objects.get(storedKey) as string).replace('确认训练', '被篡改'));
  const tampered = await s.call('ui_view', { ...scope, surface: 'cutover.card', params: { actorId: 'actor.a' } });
  assert.equal(tampered.ok, false);
  assert.ok(['asset_unavailable', 'ui_asset_digest_mismatch'].includes(tampered.code), JSON.stringify(tampered));
  s.objects.set(storedKey, JSON.stringify(await read.data.template));
  // Restore exact original bytes (stable stringify stored by storeTemplate).
  const objects = s.objects;
  const exactText = (await import('../apps/sites/src/a2ui-template.js')).templateObject(OWNER, CAMPAIGN, v1).text;
  objects.set(storedKey, exactText);

  // Four mounts render the same template layout with scoped data.
  for (const mount of ['inline', 'page', 'drawer', 'modal']) {
    const view = await s.call('ui_view', { ...scope, surface: 'cutover.card', params: { actorId: 'actor.b' }, mount });
    assert.equal(view.ok, true, mount + ': ' + JSON.stringify(view));
    assert.equal(view.data.builtin, 'a2ui');
    assert.equal(view.data.mount, mount);
    assert.equal(view.data.asset.digest, first.digest);
    assert.equal(view.data.asset.html, undefined);
    assert.equal(view.data.messages[0].createSurface.surfaceId, 'noa');
    const text = JSON.stringify(view.data.messages);
    assert.ok(text.includes('乙'), mount + ' must bind actor.b data');
    assert.equal(text.includes('甲'), false, mount + ' must not leak actor.a data');
  }
  const defaultMount = await s.call('ui_view', { ...scope, surface: 'cutover.card', params: { actorId: 'actor.a' } });
  assert.equal(defaultMount.data.mount, 'inline');
  const missingParam = await s.call('ui_view', { ...scope, surface: 'cutover.card' });
  assert.equal(missingParam.ok, false);
  assert.equal(missingParam.code, 'invalid_arguments');
  const limitedMounts = await s.call('a2ui_manage', { campaignId: CAMPAIGN, op: 'publishA2ui', template: cardTemplate({ assetId: 'inline.only', surface: 'inline.only', version: 1, mounts: ['inline'] }) });
  assert.equal(limitedMounts.ok, true, JSON.stringify(limitedMounts));
  const activatedLimited = await s.call('a2ui_manage', { campaignId: CAMPAIGN, op: 'activateA2ui', surface: 'inline.only', assetId: 'inline.only', version: 1, expectedDigest: null });
  assert.equal(activatedLimited.ok, true, JSON.stringify(activatedLimited));
  const allowedMount = await s.call('ui_view', { ...scope, surface: 'inline.only', params: { actorId: 'actor.a' }, mount: 'inline' });
  assert.equal(allowedMount.ok, true, JSON.stringify(allowedMount));
  const deniedMount = await s.call('ui_view', { ...scope, surface: 'inline.only', params: { actorId: 'actor.a' }, mount: 'modal' });
  assert.equal(deniedMount.ok, false);
  assert.equal(deniedMount.code, 'invalid_arguments');
  await s.call('a2ui_manage', { campaignId: CAMPAIGN, op: 'deactivateA2ui', surface: 'inline.only', expectedDigest: limitedMounts.data.digest });

  // Built-in V5 surface panel is always available.
  const v5Panel = await s.call('ui_view', { ...scope, surface: 'v5' });
  assert.equal(v5Panel.ok, true, JSON.stringify(v5Panel));
  assert.equal(v5Panel.data.builtin, 'v5');
  const v5WithParams = await s.call('ui_view', { ...scope, surface: 'v5', params: { a: 1 } });
  assert.equal(v5WithParams.ok, false);
  assert.equal(v5WithParams.code, 'invalid_arguments');

  // Director discovery returns only call references (no template bodies) and filters by role.
  const directorOwner = await s.call('director_query', { campaignId: CAMPAIGN, scene: '星港', intent: '查看人物', role: 'owner' });
  assert.equal(directorOwner.ok, true, JSON.stringify(directorOwner));
  assert.ok(directorOwner.data.items.some((item: any) => item.id === 'cutover.card' && item.call?.tool === 'ui_view' && item.call?.arguments?.surface === 'cutover.card'));
  assert.equal(JSON.stringify(directorOwner.data).includes('确认训练'), false, 'director discovery must not load template bodies');
  const directorPlayer = await s.call('director_query', { campaignId: CAMPAIGN, scene: '星港', intent: '查看人物', role: 'player' });
  assert.equal(directorPlayer.ok, true, JSON.stringify(directorPlayer));
  assert.equal(directorPlayer.data.items.length, 0);
  assert.ok(directorPlayer.data.denied >= 1);

  // Publish v2 and activate with CAS, then rollback with CAS.
  const publishedV2 = await s.call('a2ui_manage', { campaignId: CAMPAIGN, op: 'publishA2ui', template: v2 });
  assert.equal(publishedV2.ok, true, JSON.stringify(publishedV2));
  assert.equal(s.objects.size, 3, 'cutover.card v1 + inline.only v1 + cutover.card v2 are immutable distinct objects');
  const staleActivate = await s.call('a2ui_manage', { campaignId: CAMPAIGN, op: 'activateA2ui', surface: 'cutover.card', assetId: 'cutover.card', version: 2, expectedDigest: 'a'.repeat(64) });
  assert.equal(staleActivate.ok, false);
  assert.equal(staleActivate.code, 'revision_conflict');
  const activateV2 = await s.call('a2ui_manage', { campaignId: CAMPAIGN, op: 'activateA2ui', surface: 'cutover.card', assetId: 'cutover.card', version: 2, expectedDigest: first.digest });
  assert.equal(activateV2.ok, true, JSON.stringify(activateV2));
  assert.equal(activateV2.data.active.version, 2);
  const viewV2 = await s.call('ui_view', { ...scope, surface: 'cutover.card', params: { actorId: 'actor.a' }, mount: 'page' });
  assert.equal(viewV2.data.asset.version, 2);
  assert.equal(viewV2.data.asset.digest, publishedV2.data.digest);
  const rollback = await s.call('a2ui_manage', { campaignId: CAMPAIGN, op: 'rollbackA2ui', surface: 'cutover.card', expectedDigest: publishedV2.data.digest });
  assert.equal(rollback.ok, true, JSON.stringify(rollback));
  assert.equal(rollback.data.rolledBack, true);
  assert.equal(rollback.data.active.version, 1);
  assert.equal(rollback.data.active.digest, first.digest);
  const staleRollback = await s.call('a2ui_manage', { campaignId: CAMPAIGN, op: 'rollbackA2ui', surface: 'cutover.card', expectedDigest: publishedV2.data.digest });
  assert.equal(staleRollback.ok, false);
  assert.equal(staleRollback.code, 'revision_conflict');

  // Deactivation disables the surface without activating anything or replaying transactions.
  const training = await s.call('action_manage', { campaignId: CAMPAIGN, op: 'saveAction', actionId: 'cutover.train', expectedRevision: 0, config: makeConfig({ section: 'actors', id: 'actor.a', path: '/training' }), program: { language: 'javascript', source: "globalThis.noaAction={run:function(ctx){var r=ctx.rng.draw();ctx.emit({op:'set',path:'x',value:r+ctx.params.amount});return {outcome:'SETTLED',projection:{draw:r}};}};" } });
  assert.equal(training.ok, true, JSON.stringify(training));
  const beforeDeactivate = await s.fingerprint();
  const deactivate = await s.call('a2ui_manage', { campaignId: CAMPAIGN, op: 'deactivateA2ui', surface: 'cutover.card', expectedDigest: first.digest });
  assert.equal(deactivate.ok, true, JSON.stringify(deactivate));
  assert.equal(deactivate.data.active, null);
  const afterDeactivate = await s.fingerprint();
  const stateOnly = (fp: string) => { const o = JSON.parse(fp); delete o.counts.idx; return JSON.stringify(o); };
  assert.equal(stateOnly(afterDeactivate), stateOnly(beforeDeactivate), 'deactivation must not touch world state');
  assert.equal(JSON.parse(afterDeactivate).counts.idx, JSON.parse(beforeDeactivate).counts.idx - 1, 'deactivation only removes the active template pointer (no auto-activation)');
  const disabledView = await s.call('ui_view', { ...scope, surface: 'cutover.card', params: { actorId: 'actor.a' } });
  assert.equal(disabledView.ok, false);
  assert.equal(disabledView.code, 'ui_binding_not_found');
  const disabledBind = await s.call('action_execute', { ...scope, actionId: 'cutover.train', expectedRevision: REVISION, idempotencyKey: 'CUT-DISABLED', params: { amount: 7 }, uiBinding: { surface: 'cutover.card', digest: first.digest, sourceComponentId: 'train', event: 'train' } });
  assert.equal(disabledBind.ok, false);
  assert.equal(disabledBind.code, 'revision_conflict');
  assert.equal(await s.fingerprint(), afterDeactivate, 'deactivated card Action must not replay or re-activate anything');
  const listAfter = await s.call('a2ui_manage', { campaignId: CAMPAIGN, op: 'listA2ui' });
  assert.equal(listAfter.data.items.some((item: any) => item.surface === 'cutover.card'), false);
});

// ---------------------------------------------------------------------------
// 6. MCP App resource registration (single A2UI host)
// ---------------------------------------------------------------------------
test('CUT-06 MCP App registry exposes only the A2UI host and marks ui_view as its binding', async t => {
  const s = await setup();
  t.after(s.close);
  const resources = await s.rpc('resources/list', {}, null);
  assert.deepEqual(resources.result.resources.map((r: any) => r.uri), [A2UI_URI]);
  const read = await s.rpc('resources/read', { uri: A2UI_URI }, null);
  assert.equal(read.result.contents[0].mimeType, 'text/html;profile=mcp-app');
  assert.match(read.result.contents[0].text, /id="noa-mcp-root"/);
  for (const uri of ['ui://noa/host/v1.html', 'ui://noa/host/v2.html', 'ui://noa/host/v3.html', 'ui://noa/a2ui/v0.html']) {
    const retired = await s.rpc('resources/read', { uri }, null);
    assert.equal(retired.error?.code, -32602, uri);
    assert.equal(retired.result, undefined);
  }
  const listed = await s.rpc('tools/list', {}, null);
  const byName = new Map<string, any>((listed.result.tools as any[]).map(tool => [tool.name, tool]));
  assert.equal(byName.get('ui_view')._meta.ui.resourceUri, A2UI_URI);
  for (const name of ['state_read', 'worldline_manage', 'action_execute', 'action_manage', 'a2ui_manage', 'director_query']) {
    assert.deepEqual(byName.get(name)._meta.ui.visibility, ['model', 'app'], name);
    assert.equal(byName.get(name)._meta['openai/widgetAccessible'], true, name);
  }
  for (const name of ['session_bootstrap', 'memory_recall', 'memory_record', 'action_query', 'event_receipt', 'persona_manage']) {
    assert.equal(byName.get(name)._meta, undefined, name + ' keeps the prompt-cache friendly compact schema');
  }
});

// ---------------------------------------------------------------------------
// 7. Persona CAS, persistence isolation and owner-only update
// ---------------------------------------------------------------------------
test('CUT-07 persona_manage keeps independent revision CAS, idempotency and part isolation', async t => {
  const s = await setup();
  t.after(s.close);
  const loaded = await s.call('persona_manage', { op: 'load', campaignId: CAMPAIGN });
  assert.equal(loaded.ok, true, JSON.stringify(loaded));
  const baseRevision = loaded.data.revision;
  const optionalBefore = JSON.stringify(loaded.data.optional ?? null);
  const coreBefore = JSON.stringify(loaded.data.core ?? null);
  assert.equal(loaded.data.readRef ?? JSON.stringify(loaded.data).includes('persona_manage') !== false, true);

  // Stale revision fails closed with the actual revision.
  const stale = await s.call('persona_manage', { op: 'update', personaId: 'noa', expectedRevision: baseRevision - 1, patch: { parts: { preferences: { confirmed: ['stale'] } } }, idempotencyKey: 'CUT-PERSONA-STALE' });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'revision_conflict');
  assert.equal(stale.details?.actual, baseRevision);

  // Missing personaId / expectedRevision / idempotencyKey is rejected.
  const noKey = await s.call('persona_manage', { op: 'update', personaId: 'noa', expectedRevision: baseRevision, patch: { parts: {} } });
  assert.equal(noKey.ok, false);
  assert.equal(noKey.code, 'invalid_arguments');

  const updated = await s.call('persona_manage', { op: 'update', personaId: 'noa', expectedRevision: baseRevision, patch: { parts: { preferences: { confirmed: ['cutover'] } } }, idempotencyKey: 'CUT-PERSONA-1' });
  assert.equal(updated.ok, true, JSON.stringify(updated));
  assert.equal(updated.data.revision, baseRevision + 1);
  const replay = await s.call('persona_manage', { op: 'update', personaId: 'noa', expectedRevision: baseRevision, patch: { parts: { preferences: { confirmed: ['cutover'] } } }, idempotencyKey: 'CUT-PERSONA-1' });
  assert.equal(replay.ok, true, JSON.stringify(replay));
  assert.equal(replay.data.duplicate, true);
  assert.equal(replay.data.revision, baseRevision + 1);

  const reloaded = await s.call('persona_manage', { op: 'load', campaignId: CAMPAIGN });
  assert.equal(reloaded.data.revision, baseRevision + 1);
  assert.ok(JSON.stringify(reloaded.data).includes('cutover'));
  // Updating preferences must not rewrite the core identity/protocol/boundaries/bond or other optional parts.
  const coreWithoutPreferences = (core: any) => { const { preferences, ...rest } = core ?? {}; return rest; };
  assert.deepEqual(coreWithoutPreferences(reloaded.data.core), coreWithoutPreferences(JSON.parse(coreBefore)), 'core persona parts must stay isolated from a preferences patch');
  assert.deepEqual(coreWithoutPreferences(reloaded.data.optional ?? null), coreWithoutPreferences(JSON.parse(optionalBefore ?? 'null')), 'optional parts (outfits, home, etc.) must stay isolated from a preferences patch');
  // Persona history is read from its own bounded part, not the worldline revision.
  const history = await s.call('persona_manage', { op: 'load', part: 'artifact', artifactId: 'artifact.missing', maxBytes: 4000 });
  assert.equal(history.ok, false);
  const artifacts = await s.call('persona_manage', { op: 'load', part: 'artifacts', limit: 5, maxBytes: 4000 });
  assert.equal(artifacts.ok, true, JSON.stringify(artifacts));
});

// ---------------------------------------------------------------------------
// 8. No V5.2 Undo/Redo or legacy fallback public surface
// ---------------------------------------------------------------------------
test('CUT-08 no Undo/Redo, legacy compat or fallback public API exists', async t => {
  const s = await setup();
  t.after(s.close);
  const listed = await s.rpc('tools/list', {}, null);
  const serialized = JSON.stringify(listed.result.tools);
  assert.equal(/"undo"|"redo"|undoAction|redoAction|undo_action|redo_action/i.test(serialized), false);
  for (const name of ['action_undo', 'action_redo', 'undo', 'redo', 'runtime_execute', 'state_commit', 'event_commit']) {
    const rejected = await s.call(name, { campaignId: CAMPAIGN, worldlineId: WL });
    assert.equal(rejected.ok, false, name);
    assert.equal(rejected.code, 'unknown_tool', name);
  }
  const ops = (listed.result.tools as any[]).flatMap(tool => tool.inputSchema?.properties?.op?.enum ?? []);
  assert.equal(ops.some((op: string) => /undo|redo|revert/i.test(op)), false, JSON.stringify(ops));
  // Legacy admin and route names remain retired.
  for (const pathname of ['/api/maintenance', '/api/repair-authority', '/api/diagnostics']) {
    assert.equal((await s.route(pathname)).json.code, 'route_retired');
  }
  // V5.1 frontend source never calls retired tools.
  const hostSource = readFileSync(join(SITES, 'src', 'a2ui-host.jsx'), 'utf8');
  for (const name of ['event_commit', 'state_commit', 'campaign_list', 'campaign_create', 'persona_load', 'persona_update', 'vault_stats', 'runtime_execute', 'session_recover', 'memory_traverse']) {
    assert.equal(hostSource.includes("'" + name + "'") || hostSource.includes('"' + name + '"'), false, 'frontend must not reference retired tool ' + name);
  }
  assert.match(hostSource, /a2ui_manage/);
  assert.match(hostSource, /data-noa-actions-disabled|disabledAttr/);
});

// ---------------------------------------------------------------------------
// 9. Goddess review: mixed Campaign fences every non-V5 / legacy HTML write path
// ---------------------------------------------------------------------------
test('CUT-09 mixed Campaign: non-V5 worldline and legacy HTML Asset write paths fail with zero state change', async t => {
  const s = await setup(true);
  t.after(s.close);
  const mixedScope = { campaignId: CAMPAIGN, worldlineId: 'wl-legacy' };
  const v5Scope = { campaignId: CAMPAIGN, worldlineId: WL };

  // The same Campaign really contains both a V5 worldline and a non-V5 worldline.
  assert.equal((await s.call('state_read', { ...mixedScope, section: 'manifest' })).ok, true);
  const legacyV5View = await s.call('state_read', { ...mixedScope, section: 'actors', view: 'list' });
  assert.equal(legacyV5View.ok, false);
  assert.equal(legacyV5View.code, 'invalid_arguments');

  // An adapted Headless Action is active for the whole Campaign.
  await saveTrainAction(s);
  const legacyRevision = (await s.row('SELECT revision FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?', OWNER, CAMPAIGN, 'wl-legacy')).revision;

  // Seed a historical read-only archive: a disabled Action with config.ui and an
  // old HTML Asset (the exact shape the retired registration path used to write).
  const legacyAsset = { schema: 'noa-v4-ui-asset/v1', assetId: 'legacy.asset', version: 1, surface: 'legacy.surface', format: 'html-fragment', html: '<section>旧资产</section>', bindings: [] };
  const legacyConfig = { schema: 'noa-v4-action-config/v1', actionId: 'legacy.html', version: 1, campaignId: CAMPAIGN, digest: 'old-digest',
    ui: { surface: 'legacy.surface', assetId: 'legacy.asset', assetVersion: 1, assetDigest: 'old-digest' },
    rule: { kind: 'noa-v4-action-program/v1', program: { programId: 'legacy.program', version: 1, digest: 'old-digest' }, params: {}, stateScope: { reads: [], writes: [] }, limits: { rngBudget: 0, maxEffects: 1 } } };
  const idx = (kind: string, key: string, value: any) => s.db.prepare('INSERT OR REPLACE INTO noa_v3_index VALUES (?,?,?,?)').bind(OWNER, kind, key, JSON.stringify(value)).run();
  await idx('v4.ui.asset', v4IndexKey(CAMPAIGN, 'legacy.asset', 1), legacyAsset);
  await idx('v4.action.config', v4IndexKey(CAMPAIGN, 'legacy.html', 1), legacyConfig);
  await idx('v4.action.active', v4IndexKey(CAMPAIGN, 'legacy.html'), { actionId: 'legacy.html', version: 1, digest: 'old-digest', surface: 'legacy.surface', enabled: false, definitionRevision: 1 });

  const snapshot = async () => JSON.stringify({
    revs: (await s.db.prepare('SELECT worldline_id,revision,memory_revision,rng_cursor,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? ORDER BY worldline_id').bind(OWNER, CAMPAIGN).all()).results,
    head: await s.db.prepare('SELECT version FROM noa_v3_head WHERE owner_id=?').bind(OWNER).first(),
    counts: await s.db.prepare(`SELECT
      (SELECT count(*) FROM noa_v3_index WHERE owner_id=?) AS idx,
      (SELECT count(*) FROM noa_v3_collection_item WHERE owner_id=?) AS items,
      (SELECT count(*) FROM noa_v3_doc WHERE owner_id=?) AS docs,
      (SELECT count(*) FROM noa_v3_event WHERE owner_id=?) AS events,
      (SELECT count(*) FROM noa_v3_tx WHERE owner_id=?) AS tx,
      (SELECT count(*) FROM noa_v3_adjacency WHERE owner_id=?) AS adj`).bind(OWNER, OWNER, OWNER, OWNER, OWNER, OWNER).first(),
    legacyActive: await s.db.prepare('SELECT value FROM noa_v3_index WHERE owner_id=? AND kind=? AND key=?').bind(OWNER, 'v4.action.active', v4IndexKey(CAMPAIGN, 'legacy.html')).first()
  });
  const before = await snapshot();

  // 1. Headless Action on the non-V5 worldline is fenced before any effects.
  const headless = await s.call('action_execute', { ...mixedScope, actionId: 'cutover.train', expectedRevision: legacyRevision, params: { amount: 1 }, idempotencyKey: 'CUT-LEGACY-HEADLESS' });
  assert.equal(headless.ok, false);
  assert.equal(headless.code, 'v5_required');

  // 2. memory_record on the non-V5 worldline cannot recreate entities, relations
  //    or the derived chat-group Extension (episodes are fenced too).
  for (const [kind, data] of [
    ['entity', { id: 'legacy.entity', name: '旧实体', knownBy: ['*'] }],
    ['relation', { subject: 'legacy.entity', predicate: 'knows', object: 'actor.a', knownBy: ['*'] }],
    ['episode', { id: 'legacy.episode', summary: '旧情景', knownBy: ['*'] }]
  ] as const) {
    const denied = await s.call('memory_record', { ...mixedScope, kind, data, idempotencyKey: 'CUT-LEGACY-MEM-' + kind });
    assert.equal(denied.ok, false, kind + ': ' + JSON.stringify(denied));
    assert.equal(denied.code, 'v5_required', kind);
  }
  // V5 worldlines keep their existing episode-only memory policy.
  const v5Entity = await s.call('memory_record', { ...v5Scope, kind: 'entity', data: { id: 'v5.entity', knownBy: ['*'] }, idempotencyKey: 'CUT-V5-ENTITY' });
  assert.equal(v5Entity.ok, false);
  assert.equal(v5Entity.code, 'v5_legacy_retired');

  // 3. action_manage: old asset registration parameter and config.ui are refused.
  const oldAssetParam = await s.call('action_manage', { campaignId: CAMPAIGN, op: 'saveAction', actionId: 'cutover.old-asset', expectedRevision: 0, config: makeConfig({ section: 'actors', id: 'actor.a', path: '/training' }), program: { language: 'javascript', source: 'globalThis.noaAction={run(ctx){return {outcome:"SETTLED"}}};' }, asset: legacyAsset });
  assert.equal(oldAssetParam.ok, false);
  assert.equal(oldAssetParam.code, 'invalid_arguments');
  assert.ok(oldAssetParam.details.some((line: string) => line.includes('$.asset')));
  const oldUiRef = await s.call('action_manage', { campaignId: CAMPAIGN, op: 'saveAction', actionId: 'cutover.old-ui', expectedRevision: 0, config: makeConfig({ section: 'actors', id: 'actor.a', path: '/training' }, { ui: legacyConfig.ui }), program: { language: 'javascript', source: 'globalThis.noaAction={run(ctx){return {outcome:"SETTLED"}}};' } });
  assert.equal(oldUiRef.ok, false);
  assert.equal(oldUiRef.code, 'v5_legacy_retired');

  // 4. Old HTML Asset registration / re-enable paths cannot revive the legacy runtime.
  const reenable = await s.call('action_manage', { campaignId: CAMPAIGN, op: 'enableAction', actionId: 'legacy.html', expectedRevision: 1 });
  assert.equal(reenable.ok, false);
  assert.equal(reenable.code, 'v5_legacy_retired');

  // 5. Historical assets remain readable as a read-only archive.
  const archive = await s.adminAs(OWNER, { action: 'export_actions' });
  assert.equal(archive.status, 200);
  assert.equal(archive.json.totalCounts.assets, 1, 'historical HTML asset stays in the read-only archive');
  const readHistorical = await s.call('action_manage', { campaignId: CAMPAIGN, op: 'readAction', actionId: 'legacy.html', version: 1 });
  assert.equal(readHistorical.ok, true);
  assert.equal(readHistorical.data.record.ui.surface, 'legacy.surface');
  assert.equal(readHistorical.data.active.enabled, false);

  // An already-enabled legacy Action is still fenced by execution/query config.ui checks.
  const enabledPointer = { actionId: 'legacy.html', version: 1, digest: 'old-digest', surface: 'legacy.surface', enabled: true, definitionRevision: 1 };
  await idx('v4.action.active', v4IndexKey(CAMPAIGN, 'legacy.html'), enabledPointer);
  const legacyExec = await s.call('action_execute', { ...v5Scope, actionId: 'legacy.html', expectedRevision: REVISION, params: {}, idempotencyKey: 'CUT-LEGACY-EXEC' });
  assert.equal(legacyExec.ok, false);
  assert.equal(legacyExec.code, 'v5_legacy_retired');
  const legacyQuery = await s.call('action_query', { ...v5Scope, actionId: 'legacy.html', params: {} });
  assert.equal(legacyQuery.ok, false);
  assert.equal(legacyQuery.code, 'v5_legacy_retired');
  const activateHtml = await s.call('a2ui_manage', { campaignId: CAMPAIGN, op: 'activateA2ui', surface: 'legacy.surface', assetId: 'legacy.asset', version: 1, expectedDigest: null });
  assert.equal(activateHtml.ok, false);
  assert.equal(activateHtml.code, 'ui_asset_format');
  await idx('v4.action.active', v4IndexKey(CAMPAIGN, 'legacy.html'), { ...enabledPointer, enabled: false });

  // Revision, memory, RNG, stateHash, head and transaction records are untouched.
  assert.equal(await snapshot(), before);
});
