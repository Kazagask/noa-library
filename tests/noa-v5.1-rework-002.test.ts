import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import '../apps/sites/src/shared-hash.ts';
import { hashText } from '../packages/core/shared.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';
import { mcpEnvelopeBytes } from '../apps/sites/src/v5-read.js';

const SITES = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'apps', 'sites');
const OWNER = 'v51-rw2-owner';
const CAMPAIGN = 'V51R2';
const WL = 'wl-main';
const REVISION = 120;
const A2UI_URI = 'ui://noa/a2ui/v1.html';
const LEGACY_URIS = ['ui://noa/host/v1.html', 'ui://noa/host/v2.html', 'ui://noa/host/v3.html'];
const MIME = 'text/html;profile=mcp-app';

async function setup(extraEnv: Record<string, any> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'noa-v51-rw2-'));
  const db = new D1Sqlite(join(dir, 'state.sqlite'));
  applyMigrations(db, SITES);
  const document = initialVault();
  const base = structuredClone(document.campaigns.demo.lines['wl-main']);
  base.state = {
    ...base.state, docId: `state-${CAMPAIGN}-main`, campaignId: CAMPAIGN, worldId: CAMPAIGN, worldlineId: WL,
    revision: REVISION, updatedAt: '2026-12-23T00:00:00.000Z',
    rng: { algorithm: 'mulberry32', seed: 4120, cursor: 3 },
    v5: {
      actors: { 'actor.a': { id: 'actor.a', name: '甲' }, 'actor.b': { id: 'actor.b', name: '乙' } },
      factions: {}, spaces: {}, noa: { rules: '导演规则' },
      clocks: { main: { id: 'main', name: '主时钟', now: 1, unit: 'day' } }, schedules: {}
    }
  };
  base.working = { ...base.working, campaignId: CAMPAIGN, worldlineId: WL, memoryRevision: 2 };
  base.manifest = {
    ...base.manifest, id: CAMPAIGN, title: 'V5.1 返修验收世界', worldId: CAMPAIGN, worldlineId: WL,
    v5: { enabled: true, migrationId: 'fixture-v51-rw2', enabledAtRevision: REVISION }
  };
  document.campaigns = { [CAMPAIGN]: { manifest: base.manifest, lines: { [WL]: base } } };
  document.active = { campaignId: CAMPAIGN, worldlineId: WL };
  await promoteVault(db, OWNER, { dryRun: false }, null, document);
  await promoteV3AndActivate(db, OWNER, document, { frozen: false });
  const objects = new Map<string, string>();
  const NOA_ASSETS = {
    put: async (key: string, value: string) => { objects.set(key, value); },
    get: async (key: string) => (objects.has(key) ? { text: async () => objects.get(key) } : null)
  };
  const env: any = { DB: db, NOA_REPAIR_OWNER: OWNER, NOA_ASSETS, NOA_ALLOW_LEGACY_GOVERNANCE: '0', ...extraEnv };
  let id = 0;
  const rpcWith = async (target: any, method: string, params: Record<string, any> = {}, caller: string | null = OWNER, modern = false) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (caller) headers['oai-authenticated-user-id'] = caller;
    if (modern) {
      headers['mcp-protocol-version'] = '2026-07-28';
      headers['mcp-method'] = method;
      if (method === 'resources/read') headers['mcp-name'] = params.uri;
      if (method === 'tools/call') headers['mcp-name'] = params.name;
      params = { ...params, _meta: {
        'io.modelcontextprotocol/protocolVersion': '2026-07-28',
        'io.modelcontextprotocol/clientInfo': { name: 'noa-rw2-test', version: '1' },
        'io.modelcontextprotocol/clientCapabilities': {}
      } };
    }
    const request = new Request('https://sites.local/mcp', {
      method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params })
    });
    return (await (await target.fetch(request, env, {})).json()) as any;
  };
  const rpc = (method: string, params: Record<string, any> = {}, caller: string | null = OWNER, modern = false) => rpcWith(worker, method, params, caller, modern);
  const callAs = async (caller: string | null, name: string, args: Record<string, any> = {}) => {
    const json = await rpc('tools/call', { name, arguments: args }, caller);
    if (json.error) return { ok: false, code: 'rpc_error', message: json.error.message };
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  const call = (name: string, args: Record<string, any> = {}) => callAs(OWNER, name, args);
  const manage = (op: string, args: Record<string, any> = {}) => call('action_manage', { campaignId: CAMPAIGN, op, ...args });
  const manageA2ui = (op: string, args: Record<string, any> = {}) => call('a2ui_manage', { campaignId: CAMPAIGN, op, ...args });
  return { dir, db, env, objects, rpc, rpcWith, call, callAs, manage, manageA2ui, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

function cardTemplate(over: Record<string, any> = {}) {
  return {
    assetId: 'inspect', surface: 'inspect', version: 1, label: '人物检视', director: '查看人物时使用',
    rule: { scenes: ['星港'], intents: ['查看人物'], keywords: ['人物'], roles: ['owner', 'gm'], priority: 60, budget: 1200 },
    mounts: ['inline', 'page', 'drawer', 'modal'],
    query: { section: 'actors', idParameter: 'actorId' },
    actionBindings: { train: 'smoke.train' },
    draft: { note: '' },
    components: [
      { id: 'root', component: 'Column', children: ['title', 'name', 'note', 'train'] },
      { id: 'title', component: 'Text', text: '合成人物卡' },
      { id: 'name', component: 'Text', text: { '@path': '/card/name' } },
      { id: 'note', component: 'TextField', label: '本地备注', value: { '@path': '/draft/note' }, variant: 'shortText' },
      { id: 'trainLabel', component: 'Text', text: '确认训练' },
      { id: 'train', component: 'Button', child: 'trainLabel', action: { event: { name: 'train', context: { amount: 7 } } } }
    ],
    ...over
  };
}

async function registerSmokeAction(s: any, actionId = 'smoke.train') {
  const config = {
    rule: {
      kind: 'noa-v4-action-program/v1', params: { amount: 'integer' },
      stateScope: { reads: [], writes: ['x'] }, limits: { rngBudget: 0, maxEffects: 1 },
      v5: { adapter: 'noa-v5-operations/v1', effects: { x: { section: 'actors', id: 'actor.a', path: '/training' } } }
    }
  };
  const source = "globalThis.noaAction={run(ctx){ctx.emit({op:'set',path:'x',value:7});return {outcome:'SETTLED',projection:{value:7}}}};";
  const saved = await s.manage('saveAction', { actionId, expectedRevision: 0, config, program: { language: 'javascript', source } });
  assert.equal(saved.ok, true, JSON.stringify(saved));
}

async function publishActive(s: any, template: any) {
  const published = await s.manageA2ui('publishA2ui', { template });
  assert.equal(published.ok, true, JSON.stringify(published));
  const activated = await s.manageA2ui('activateA2ui', { surface: template.surface, assetId: template.assetId, version: template.version, expectedDigest: null });
  assert.equal(activated.ok, true, JSON.stringify(activated));
  return { digest: published.data.digest, published: published.data };
}

async function fingerprint(s: any) {
  const row = (sql: string, ...p: any[]) => s.db.prepare(sql).bind(...p).first();
  const rev = await row('SELECT revision,memory_revision,rng_cursor,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?', OWNER, CAMPAIGN, WL);
  const counts = await row(`SELECT
    (SELECT count(*) FROM noa_v3_index WHERE owner_id=?) AS idx,
    (SELECT count(*) FROM noa_v3_collection_item WHERE owner_id=?) AS items,
    (SELECT count(*) FROM noa_v3_doc WHERE owner_id=?) AS docs`, OWNER, OWNER, OWNER);
  return JSON.stringify({ rev, counts });
}

// ---------------------------------------------------------------------------
// HOST-01 independent A2UI MCP App Resource
// ---------------------------------------------------------------------------
test('HOST-01 independent A2UI MCP App resource is registered, readable, cached and build-verifiable', async t => {
  const s = await setup();
  t.after(s.close);

  const init = await s.rpc('initialize', {}, null);
  assert.equal(init.result.capabilities.resources !== undefined, true);
  const listed = await s.rpc('resources/list', {}, null);
  const uris: string[] = listed.result.resources.map((r: any) => r.uri);
  // CUTOVER-001: A2UI is the only UI resource; the legacy hosts are retired.
  for (const legacy of LEGACY_URIS) assert.equal(uris.includes(legacy), false, 'legacy resource must be retired: ' + legacy);
  assert.deepEqual(uris, [A2UI_URI]);
  const a2ui = listed.result.resources.find((r: any) => r.uri === A2UI_URI);
  assert.ok(a2ui, 'independent A2UI MCP App resource must be listed');
  assert.equal(a2ui.mimeType, MIME);
  assert.equal(a2ui.name, 'noa-v5-a2ui-host');
  assert.equal(a2ui._meta.ui.resourceUri, undefined);
  assert.equal(a2ui._meta.ui.csp.resourceDomains.includes('https://esm.sh'), true);

  const read = await s.rpc('resources/read', { uri: A2UI_URI }, null);
  const content = read.result.contents[0];
  assert.equal(content.uri, A2UI_URI);
  assert.equal(content.mimeType, MIME);
  const html: string = content.text;
  // Real init markers: visible boot line, error fallbacks, shared renderer, pinned App SDK.
  assert.match(html, /id="noa-mcp-root"/);
  assert.match(html, /正在加载 NOA A2UI…/);
  assert.match(html, /window\.__noaMcpFail/);
  assert.match(html, /unhandledrejection/);
  assert.match(html, /noa-a2ui-mcp-host/);
  assert.match(html, /bootMcpApp\(app,root\)/);
  assert.match(html, /NoaA2uiHost/);
  // The host document declares which resource it serves (standalone UI resource identity).
  assert.match(html, /<meta name="noa-mcp-resource" content="ui:\/\/noa\/a2ui\/v1\.html">/);
  assert.match(html, /data-noa-resource-uri="ui:\/\/noa\/a2ui\/v1\.html"/);
  // Source Worker without the bundled A2UI chunk must still boot into an explicit failure, never blank.
  assert.match(html, /A2UI bundle missing/);
  // It is a host adapter only: no legacy probe, no arbitrary asset/HTML execution bridge.
  assert.doesNotMatch(html, /受信任资产专用探针/);
  assert.doesNotMatch(html, /renderFragment\(/);
  assert.doesNotMatch(html, /html-interactive\/v1/);

  const again = await s.rpc('resources/read', { uri: A2UI_URI }, null);
  assert.equal(again.result.contents[0].text, html, 'cached host bytes must be identical');
  const modern = await s.rpc('resources/read', { uri: A2UI_URI }, null, true);
  assert.equal(modern.result.contents[0].text, html, 'modern protocol path returns the same resource');

  const unknown = await s.rpc('resources/read', { uri: 'ui://noa/a2ui/v0.html' }, null);
  assert.equal(unknown.error.code, -32602);
  for (const legacy of LEGACY_URIS) {
    const retired = await s.rpc('resources/read', { uri: legacy }, null);
    assert.equal(retired.error?.code, -32602, 'retired legacy resource must not be readable: ' + legacy);
    assert.equal(retired.result, undefined);
  }
});

test('HOST-01b the A2UI host is the single binding; retired env selection no longer changes it', async t => {
  const defaultSetup = await setup();
  t.after(defaultSetup.close);
  const defTools = await defaultSetup.rpc('tools/list', {}, null);
  const defView = defTools.result.tools.find((tool: any) => tool.name === 'ui_view');
  assert.equal(defView._meta.ui.resourceUri, A2UI_URI, 'A2UI host is the default and only binding');
  assert.deepEqual({ ...defView._meta.ui }, { resourceUri: A2UI_URI, visibility: ['model', 'app'] });
  assert.equal(defTools.result.tools.length, 13);

  const opted = await setup({ NOA_MCP_APP_RESOURCE_URI: A2UI_URI, NOA_UI_TIMING: '1' });
  t.after(opted.close);
  const tools = await opted.rpc('tools/list', {}, null);
  const view = tools.result.tools.find((tool: any) => tool.name === 'ui_view');
  assert.equal(view._meta.ui.resourceUri, A2UI_URI);
  assert.deepEqual({ ...view._meta.ui }, { resourceUri: A2UI_URI, visibility: ['model', 'app'] });
  const exec = tools.result.tools.find((tool: any) => tool.name === 'action_execute');
  assert.equal(exec._meta.ui.resourceUri, undefined, 'execution tool must not be bound to a UI resource');
  assert.equal(tools.result.tools.length, 13);
  const timed1 = (await opted.rpc('resources/read', { uri: A2UI_URI }, null)).result.contents[0].text;
  const timed2 = (await opted.rpc('resources/read', { uri: A2UI_URI }, null)).result.contents[0].text;
  assert.equal(timed1, timed2, 'timing flag must not change cached host bytes');

  const unsupported = await setup({ NOA_MCP_APP_RESOURCE_URI: 'ui://noa/a2ui/evil.html' });
  t.after(unsupported.close);
  const fallback = await unsupported.rpc('tools/list', {}, null);
  assert.equal(fallback.result.tools.find((tool: any) => tool.name === 'ui_view')._meta.ui.resourceUri, A2UI_URI);
  const evil = await unsupported.rpc('resources/read', { uri: 'ui://noa/a2ui/evil.html' }, null);
  assert.equal(evil.error?.code, -32602, 'env override cannot register an arbitrary resource');
});

test('HOST-09 old MCP App resources are retired; A2UI ui_view returns structured messages, never HTML', async t => {
  const s = await setup();
  t.after(s.close);
  for (const legacy of LEGACY_URIS) {
    const gone = await s.rpc('resources/read', { uri: legacy }, null);
    assert.equal(gone.error?.code, -32602, legacy);
    assert.equal(gone.result, undefined);
  }
  const listed = await s.rpc('resources/list', {}, null);
  assert.equal(listed.result.resources.some((r: any) => r.uri === 'ui://noa/host/v3.html'), false);
  // V5 A2UI ui_view never returns exec-able HTML to the A2UI host.
  const objects = s.objects;
  await registerSmokeAction(s);
  const template = cardTemplate();
  const { digest } = await publishActive(s, template);
  const view = await s.call('ui_view', { campaignId: CAMPAIGN, worldlineId: WL, surface: 'inspect', params: { actorId: 'actor.a' }, expectedRevision: REVISION });
  assert.equal(view.ok, true, JSON.stringify(view));
  assert.equal(view.data.builtin, 'a2ui');
  assert.equal(view.data.asset.digest, digest);
  assert.equal(view.data.asset.html, undefined, 'A2UI view must not carry legacy HTML');
  assert.equal(view.data.asset.format, 'a2ui/v1');
  assert.equal(objects.size >= 1, true);
});

// ---------------------------------------------------------------------------
// ADMIN-01 bounded world list + ADMIN-02 pagination/error contract (server)
// ---------------------------------------------------------------------------
test('ADMIN-01 worldList/worldlineList shrink to fit maxBytes and expose a resumable cursor instead of failing the admin home', async t => {
  const s = await setup();
  t.after(s.close);
  const world = (op: string, args: Record<string, any> = {}) => s.call('worldline_manage', { campaignId: CAMPAIGN, worldlineId: WL, op, ...args });
  // worldList enumerates campaigns: create a dozen synthetic campaigns.
  for (let i = 0; i < 11; i++) {
    const created = await s.call('worldline_manage', {
      op: 'createCampaign',
      campaignId: `RW2-CAMPAIGN-${String(i).padStart(2, '0')}`, worldlineId: WL,
      title: `合成世界 ${String(i).padStart(2, '0')}`, worldId: `rw2-world-${i}`, idempotencyKey: `rw2-campaign-${i}`
    });
    assert.equal(created.ok, true, JSON.stringify(created));
  }
  const all = await world('worldList', { limit: 25 });
  assert.equal(all.ok, true, JSON.stringify(all));
  assert.ok(all.data.items.length >= 12, 'fixture must contain enough campaigns: ' + all.data.items.length);
  assert.equal(all.data.complete, true);

  // The same call under a tighter budget must shrink instead of returning
  // the former non-continuable 响应无法装入 maxBytes error.
  const TIGHT = 4000;
  const tight = await world('worldList', { limit: 25, maxBytes: TIGHT });
  assert.equal(tight.ok, true, 'bounded list must shrink instead of returning 响应无法装入 maxBytes: ' + JSON.stringify(tight));
  assert.ok(tight.data.items.length >= 1 && tight.data.items.length < all.data.items.length, JSON.stringify(tight.data.page));
  assert.ok(tight.data.nextCursor, 'truncated page must expose a continuation cursor');
  assert.equal(tight.data.complete, false);
  assert.equal(tight.data.truncated, true);
  assert.ok(mcpEnvelopeBytes({ ok: true, data: tight.data }) <= TIGHT, 'budget must be respected');

  const seen = new Set<string>(tight.data.items.map((w: any) => w.id));
  let cursor = tight.data.nextCursor;
  let pages = 1;
  while (cursor) {
    const next = await world('worldList', { limit: 25, maxBytes: TIGHT, cursor });
    assert.equal(next.ok, true, JSON.stringify(next));
    assert.ok(next.data.items.length >= 1);
    assert.ok(mcpEnvelopeBytes({ ok: true, data: next.data }) <= TIGHT);
    for (const w of next.data.items) { assert.equal(seen.has(w.id), false, 'cursor pages must not repeat items'); seen.add(w.id); }
    cursor = next.data.nextCursor;
    pages++;
    assert.ok(pages < 30, 'pagination must terminate');
  }
  assert.deepEqual([...seen].sort(), all.data.items.map((w: any) => w.id).sort(), 'cursor pagination must cover every campaign');

  // A budget that fits exactly one record still returns a continuable page.
  const one = await world('worldList', { limit: 25, maxBytes: 2500 });
  assert.equal(one.ok, true, JSON.stringify(one));
  assert.equal(one.data.items.length, 1);
  assert.ok(one.data.nextCursor);
  // Below the single-record envelope the failure is explicit and diagnosable
  // (never a silent empty page).
  const tooTiny = await world('worldList', { limit: 25, maxBytes: 2000 });
  assert.equal(tooTiny.ok, false);
  assert.equal(tooTiny.code, 'budget_too_small');
  assert.ok(tooTiny.details.minimumBytes > 2000, JSON.stringify(tooTiny.details));

  // worldlineList shrinks inside one campaign as well.
  const initial = { actors: {}, factions: {}, spaces: {}, noa: {}, clocks: {}, schedules: {} };
  const saved = await s.call('worldline_manage', { campaignId: CAMPAIGN, op: 'saveTemplate', expectedRevision: 0, template: { templateId: 'multi', title: '多世界线', initial } });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  for (let i = 0; i < 9; i++) {
    const started = await s.call('worldline_manage', { campaignId: CAMPAIGN, worldlineId: `wl-extra-${String(i).padStart(2, '0')}`, op: 'restart', templateId: 'multi', expectedRevision: saved.data.revision, idempotencyKey: `rw2-multi-${i}`, rngSeed: 100 + i });
    assert.equal(started.ok, true, JSON.stringify(started));
  }
  const lineAll = await world('listWorldlines', { limit: 25 });
  assert.equal(lineAll.ok, true, JSON.stringify(lineAll));
  assert.ok(lineAll.data.items.length >= 10, JSON.stringify(lineAll.data.items.length));
  const lines = await world('listWorldlines', { limit: 25, maxBytes: 3000 });
  assert.equal(lines.ok, true, JSON.stringify(lines));
  assert.ok(lines.data.items.length >= 1 && lines.data.items.length < lineAll.data.items.length);
  assert.ok(lines.data.nextCursor);
  assert.ok(mcpEnvelopeBytes({ ok: true, data: lines.data }) <= 3000);
  // Resuming with the cursor covers the remaining worldlines exactly once.
  const lineSeen = new Set<string>(lines.data.items.map((w: any) => w.worldlineId));
  let lineCursor = lines.data.nextCursor;
  let linePages = 1;
  while (lineCursor) {
    const next = await world('listWorldlines', { limit: 25, maxBytes: 3000, cursor: lineCursor });
    assert.equal(next.ok, true, JSON.stringify(next));
    for (const w of next.data.items) { assert.equal(lineSeen.has(w.worldlineId), false); lineSeen.add(w.worldlineId); }
    lineCursor = next.data.nextCursor;
    assert.ok(++linePages < 30);
  }
  assert.deepEqual([...lineSeen].sort(), lineAll.data.items.map((w: any) => w.worldlineId).sort());
});

test('ADMIN-01b worldCard/worldlineCard stay metadata-only and listCampaigns exposes per-worldline V5 flags without writes', async t => {
  const s = await setup();
  t.after(s.close);
  const before = await fingerprint(s);
  const list = await s.call('worldline_manage', { op: 'listCampaigns' });
  assert.equal(list.ok, true, JSON.stringify(list));
  const c = list.data.campaigns.find((x: any) => x.id === CAMPAIGN);
  assert.ok(c, JSON.stringify(list.data));
  assert.equal(c.v5ByWorldline[WL], true, 'listCampaigns must expose per-worldline V5 marker for explicit compat hints');
  assert.deepEqual(c.worldlines, [WL]);

  const ran = new Set<string>();
  const originalPrepare = s.db.prepare.bind(s.db);
  s.db.prepare = (sql: string) => { ran.add(String(sql)); return originalPrepare(sql); };
  const card = await s.call('worldline_manage', { campaignId: CAMPAIGN, op: 'worldCard' });
  const line = await s.call('worldline_manage', { campaignId: CAMPAIGN, worldlineId: WL, op: 'worldlineCard' });
  s.db.prepare = originalPrepare;
  assert.equal(card.ok, true, JSON.stringify(card));
  assert.equal(line.ok, true, JSON.stringify(line));
  assert.equal(line.data.v5Enabled, true);
  assert.equal([...ran].some(sql => sql.includes('noa_v3_collection_item')), false, 'world metadata must not read V5 state shards');
  assert.equal(await fingerprint(s), before, 'read-only admin metadata must not change authority state');
});

// ---------------------------------------------------------------------------
// PERSONA-01 persona/outfit/pendant/model slice isolation (protocol level)
// ---------------------------------------------------------------------------
test('PERSONA-01 personality, outfit, pendant and model preferences persist in isolated slices without touching world authority', async t => {
  const s = await setup();
  t.after(s.close);
  const worldBefore = await fingerprint(s);
  const load = async () => {
    const r = await s.call('persona_manage', { op: 'load' });
    assert.equal(r.ok, true, JSON.stringify(r));
    return r.data;
  };
  let p = await load();
  const personaId = p.personaId;
  const stamp = `rw2-${Date.now()}`;
  const patchHome = async (changes: Record<string, any>, key: string) => {
    const cur = (await load()).core.preferences ?? {};
    const home = cur.noaHome ?? {};
    const r = await s.call('persona_manage', {
      op: 'update',
      personaId, expectedRevision: (await load()).revision,
      patch: { parts: { preferences: { ...cur, noaHome: { ...home, ...changes } } } },
      idempotencyKey: `rw2-persona-${stamp}-${key}`
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    return r.data;
  };
  // 1. personality change keeps outfit/pendant/model
  await patchHome({ personality: { name: '返修合成人格', model: 'test-model' } }, 'personality');
  p = await load();
  let home = p.core.preferences.noaHome;
  assert.equal(home.personality.name, '返修合成人格');
  assert.equal(home.skin, undefined, 'personality update must not invent an outfit');
  assert.equal(home.pendant, undefined, 'personality update must not invent a pendant');
  assert.equal(home.model, undefined, 'personality update must not touch the model slice');
  // 2. outfit change keeps personality & model
  await patchHome({ skin: 'starlight' }, 'skin');
  p = await load();
  home = p.core.preferences.noaHome;
  assert.equal(home.skin, 'starlight');
  assert.equal(home.personality.name, '返修合成人格');
  assert.equal(home.pendant, undefined);
  // 3. pendant change keeps personality & outfit
  await patchHome({ pendant: 'halo' }, 'pendant');
  p = await load();
  home = p.core.preferences.noaHome;
  assert.equal(home.pendant, 'halo');
  assert.equal(home.skin, 'starlight');
  assert.equal(home.personality.name, '返修合成人格');
  // 4. model change keeps personality/outfit/pendant
  await patchHome({ model: { id: 'test-model', reasoning: 'high' } }, 'model');
  p = await load();
  home = p.core.preferences.noaHome;
  assert.deepEqual(home.model, { id: 'test-model', reasoning: 'high' });
  assert.equal(home.personality.name, '返修合成人格');
  assert.equal(home.skin, 'starlight');
  assert.equal(home.pendant, 'halo');
  // 5. persistence after a fresh Worker call (simulated refresh)
  const reread = (await s.rpc('tools/call', { name: 'persona_manage', arguments: { op: 'load' } })).result;
  const rereadData = JSON.parse(reread.content[0].text).data;
  assert.equal(rereadData.core.preferences.noaHome.skin, 'starlight');
  assert.equal(rereadData.core.preferences.noaHome.persona, undefined);
  // 6. stale revision is still rejected (CAS intact)
  const stale = await s.call('persona_manage', {
    op: 'update',
    personaId, expectedRevision: 1,
    patch: { parts: { preferences: { noaHome: { skin: 'stale' } } } }, idempotencyKey: `rw2-persona-${stamp}-stale`
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'revision_conflict');
  // 8. Persona writes never advance world time, RNG or state revision
  assert.equal(await fingerprint(s), worldBefore, 'persona preference edits must not advance world authority or RNG');
});

// ---------------------------------------------------------------------------
// CF-04 local contract: bearer auth adapter & synthetic bootstrap (personal CF)
// ---------------------------------------------------------------------------
const TOKEN = 'rw2-bearer-token-9f3a7c1e5b2d4f60';

/** Real HTTP-shaped request against the source Worker (no Sites gateway). */
async function http(s: any, path: string, opts: { method?: string; token?: string | null; headers?: Record<string, string>; body?: any } = {}) {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.token) headers.authorization = 'Bearer ' + opts.token;
  let body: string | undefined;
  if (opts.body !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(opts.body); }
  const response = await worker.fetch(new Request('https://sites.local' + path, { method: opts.method ?? (body ? 'POST' : 'GET'), headers, body }), s.env, {});
  const text = await response.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* html */ }
  return { status: response.status, headers: response.headers, text, json };
}

test('CF-04 bearer mode rejects unauthenticated and spoofed-identity requests; valid token maps to the configured owner', async t => {
  const s = await setup({ NOA_AUTH_MODE: 'bearer', NOA_AUTH_TOKEN: TOKEN, NOA_AUTH_OWNER: OWNER });
  t.after(s.close);
  const before = await fingerprint(s);

  // Browser navigation without a token gets the data-free gate page.
  for (const path of ['/world', '/noa', '/library', '/admin']) {
    const gate = await http(s, path);
    assert.equal(gate.status, 200, path);
    assert.match(gate.text, /NOA · 访问验证/);
    assert.doesNotMatch(gate.text, /V5\.1 返修验收世界/, 'gate page must not contain any business data');
    assert.match(gate.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
  }
  // The Sites identity header is NOT trusted in bearer mode.
  const spoofedPage = await http(s, '/world', { headers: { 'oai-authenticated-user-id': OWNER } });
  assert.match(spoofedPage.text, /NOA · 访问验证/);
  const spoofedMcp = await http(s, '/mcp', { headers: { 'oai-authenticated-user-id': OWNER }, body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} } });
  assert.equal(spoofedMcp.status, 401);
  assert.match(spoofedMcp.headers.get('www-authenticate') ?? '', /^Bearer/);
  const spoofedTools = await http(s, '/api/tools', { headers: { 'oai-authenticated-user-id': OWNER }, body: { name: 'worldline_manage', arguments: { op: 'listCampaigns' } } });
  assert.equal(spoofedTools.status, 401);
  // Wrong and missing tokens fail closed everywhere.
  const wrong = await http(s, '/mcp', { token: 'not-the-token', body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} } });
  assert.equal(wrong.status, 401);
  for (const path of ['/api/tools', '/api/health', '/api/admin', '/api/auth', '/api/init-synthetic']) {
    const r = await http(s, path, { method: path === '/api/health' ? 'GET' : 'POST', body: path === '/api/health' ? undefined : {} });
    assert.equal(r.status, 401, path + ' must reject unauthenticated access');
  }
  // A wrong token never reaches a tool.
  const wrongTools = await http(s, '/api/tools', { token: 'not-the-token', body: { name: 'worldline_manage', arguments: { op: 'listCampaigns' } } });
  assert.equal(wrongTools.status, 401);
  assert.equal(wrongTools.json?.ok, undefined);

  // Valid token: auth check, health, MCP initialize/tools/call, and /api/tools.
  const authOk = await http(s, '/api/auth', { method: 'POST', token: TOKEN, body: {} });
  assert.equal(authOk.status, 200);
  assert.equal(authOk.json.authMode, 'bearer');
  assert.equal(JSON.stringify(authOk.json).includes(OWNER), false, 'auth check must not leak the owner id');
  const health = await http(s, '/api/health', { token: TOKEN });
  assert.equal(health.status, 200);
  assert.equal(health.json.worker, 'ready');
  assert.equal(health.json.database, 'ready');
  assert.equal(health.json.mcpProtocol, '2026-07-28');
  const init = await http(s, '/mcp', { token: TOKEN, body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'rw2', version: '1' } } } });
  assert.equal(init.status, 200);
  assert.equal(init.json.result.serverInfo.name, 'noa-library');
  // A legacy client offering a supported protocol version gets the same version echoed back.
  assert.equal(init.json.result.protocolVersion, '2025-06-18');
  const initLatest = await http(s, '/mcp', { token: TOKEN, body: { jsonrpc: '2.0', id: 11, method: 'initialize', params: { protocolVersion: '2026-07-28', capabilities: {}, clientInfo: { name: 'rw2', version: '1' } } } });
  assert.equal(initLatest.json.result.protocolVersion, '2026-07-28');
  const initUnknown = await http(s, '/mcp', { token: TOKEN, body: { jsonrpc: '2.0', id: 12, method: 'initialize', params: { protocolVersion: '1999-01-01', capabilities: {}, clientInfo: { name: 'rw2', version: '1' } } } });
  assert.equal(initUnknown.json.result.protocolVersion, '2026-07-28');
  const list = await http(s, '/mcp', { token: TOKEN, body: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'worldline_manage', arguments: { op: 'listCampaigns' } } } });
  assert.equal(list.status, 200);
  const parsed = JSON.parse(list.json.result.content[0].text);
  assert.equal(parsed.ok, true);
  assert.ok(parsed.data.campaigns.some((c: any) => c.id === CAMPAIGN));
  // A spoofed identity header alongside a valid token is ignored, not honoured.
  const withSpoof = await http(s, '/api/tools', { token: TOKEN, headers: { 'oai-authenticated-user-id': 'attacker-id' }, body: { name: 'worldline_manage', arguments: { op: 'listCampaigns' } } });
  assert.equal(withSpoof.status, 200);
  assert.equal(withSpoof.json.ok, true);
  // The real page is served to the holder of the token.
  const page = await http(s, '/world', { token: TOKEN });
  assert.equal(page.status, 200);
  assert.match(page.text, /<div id="noa-root"><\/div>/);
  assert.doesNotMatch(page.text, /NOA · 访问验证/);
  assert.equal(await fingerprint(s), before, 'auth checks are read-only');
});

test('CF-04b bearer mode fails closed when the deployment secret is missing and keeps Sites mode unchanged', async t => {
  const noSecret = await setup({ NOA_AUTH_MODE: 'bearer', NOA_AUTH_OWNER: OWNER });
  t.after(noSecret.close);
  const r = await http(noSecret, '/mcp', { token: TOKEN, body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} } });
  assert.equal(r.status, 401, 'missing configured secret must never authenticate');

  const sites = await setup();
  t.after(sites.close);
  const viaSites = await http(sites, '/api/tools', { headers: { 'oai-authenticated-user-id': OWNER }, body: { name: 'worldline_manage', arguments: { op: 'listCampaigns' } } });
  assert.equal(viaSites.status, 200);
  assert.equal(viaSites.json.ok, true);
  const noIdentity = await http(sites, '/api/tools', { body: { name: 'worldline_manage', arguments: { op: 'listCampaigns' } } });
  assert.equal(noIdentity.status, 401);
  assert.equal(noIdentity.json.error, '需要 Sites 登录');
});

test('CF-02b synthetic bootstrap initializes an empty D1 once, with recorded initial authority values and no copied persona data', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-v51-rw2-fresh-'));
  const db = new D1Sqlite(join(dir, 'fresh.sqlite'));
  // Fresh D1: only the base Drizzle migrations exist (no V3 tables, no vault row).
  for (const file of ['0000_vault.sql', '0001_shards.sql', '0002_v3_maintenance.sql']) {
    const sql = readFileSync(join(SITES, 'drizzle', file), 'utf8');
    for (const statement of sql.split('--> statement-breakpoint')) if (statement.trim()) db.db.exec(statement);
  }
  const env: any = { DB: db, NOA_AUTH_MODE: 'bearer', NOA_AUTH_TOKEN: TOKEN, NOA_AUTH_OWNER: OWNER, NOA_REPAIR_OWNER: OWNER, NOA_ALLOW_SYNTHETIC_INIT: '1', NOA_ASSETS: { put: async () => {}, get: async () => null } };
  const fresh = { env };
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

  // A read on an empty deployment fails closed with the V5-only authority
  // gate and never creates the synthetic fixture or a legacy vault.
  const before = await http(fresh, '/api/tools', { token: TOKEN, body: { name: 'worldline_manage', arguments: { op: 'listCampaigns' } } });
  assert.equal(before.json.ok, false);
  assert.equal(before.json.code, 'v3_governance_not_adapted');
  assert.equal(JSON.stringify(before.json).includes('NOA-CF-V51-UAT-001'), false);

  // Invalid fixture ids are rejected before any write.
  const bad = await http(fresh, '/api/init-synthetic', { token: TOKEN, body: { campaignId: 'REAL-USER-SAVE' } });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.code, 'invalid_arguments');
  const badLine = await http(fresh, '/api/init-synthetic', { token: TOKEN, body: { campaignId: 'NOA-CF-V51-UAT-001', worldlineId: 'wl-other' } });
  assert.equal(badLine.status, 400);

  // Opt-in flag required.
  const disabledEnv = { ...env, NOA_ALLOW_SYNTHETIC_INIT: '0' };
  const disabled = await http({ env: disabledEnv }, '/api/init-synthetic', { token: TOKEN, body: {} });
  assert.equal(disabled.status, 403);
  assert.equal(disabled.json.code, 'synthetic_init_disabled');

  const init = await http(fresh, '/api/init-synthetic', { token: TOKEN, body: {} });
  assert.equal(init.status, 200, JSON.stringify(init.json));
  assert.equal(init.json.ok, true);
  const initial = init.json.data.initial;
  assert.equal(init.json.data.campaignId, 'NOA-CF-V51-UAT-001');
  assert.equal(init.json.data.worldlineId, 'wl-main');
  assert.equal(init.json.data.v5Enabled, true);
  assert.equal(initial.rngCursor, 0);
  assert.equal(initial.memoryRevision, 0);
  assert.equal(initial.day, '2026-12-23');
  assert.ok(Number.isSafeInteger(initial.revision) && initial.revision > 0, JSON.stringify(initial));

  // Re-running the bootstrap is rejected and does not touch the data.
  const again = await http(fresh, '/api/init-synthetic', { token: TOKEN, body: {} });
  assert.equal(again.status, 409);
  assert.equal(again.json.code, 'already_initialized');
  const rev = await db.prepare('SELECT revision FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?').bind(OWNER, 'NOA-CF-V51-UAT-001', 'wl-main').first();
  assert.equal(rev.revision, initial.revision, 'second bootstrap must be a no-op');

  // The synthetic vault is a real V3/V5 authority: campaign_list, state_read, persona_load.
  const list = await http(fresh, '/api/tools', { token: TOKEN, body: { name: 'worldline_manage', arguments: { op: 'listCampaigns' } } });
  assert.equal(list.json.ok, true, JSON.stringify(list.json));
  const campaign = list.json.data.campaigns.find((c: any) => c.id === 'NOA-CF-V51-UAT-001');
  assert.ok(campaign, JSON.stringify(list.json.data));
  assert.equal(campaign.v5ByWorldline['wl-main'], true);
  assert.deepEqual(list.json.data.campaigns.map((c: any) => c.id), ['NOA-CF-V51-UAT-001'], 'only the synthetic campaign exists');

  const read = await http(fresh, '/api/tools', { token: TOKEN, body: { name: 'state_read', arguments: { campaignId: 'NOA-CF-V51-UAT-001', worldlineId: 'wl-main', section: 'actors', id: 'actor.a', view: 'card' } } });
  assert.equal(read.json.ok, true, JSON.stringify(read.json));
  assert.equal(read.json.data.revision, initial.revision);
  assert.equal(read.json.data.card.name, '甲');

  const persona = await http(fresh, '/api/tools', { token: TOKEN, body: { name: 'persona_manage', arguments: { op: 'load' } } });
  assert.equal(persona.json.ok, true, JSON.stringify(persona.json));
  const core = persona.json.data.core;
  assert.equal(core.identity.name, '合成验收诺娅');
  assert.deepEqual(core.preferences.noaHome, { personality: { name: '神女' }, skin: 'default', pendant: 'none', model: { id: 'uat-model', reasoning: 'low' } });
  assert.equal(core.preferences.confirmed.length, 0, 'no formal persona preferences are copied');
  const synthetic = JSON.stringify(persona.json.data);
  assert.equal(/林砚|米拉|苍岚书院|noa\/persona-relationship/.test(synthetic), false, 'no seed storyline or formal persona namespace leaks into the synthetic vault');

  // Synthetic init is never reachable in Sites mode.
  const sitesEnv = { ...env, NOA_AUTH_MODE: undefined };
  const sitesInit = await http({ env: sitesEnv }, '/api/init-synthetic', { headers: { 'oai-authenticated-user-id': OWNER }, body: {} });
  assert.equal(sitesInit.status, 403);
});

// ---------------------------------------------------------------------------
// Browser-hosted tests against the real bundled Worker + real resource HTML
// ---------------------------------------------------------------------------
const HAS_BROWSER = !!process.env.PLAYWRIGHT_PATH;

async function launchBrowser() {
  const { chromium } = await import(process.env.PLAYWRIGHT_PATH!);
  const browser = await chromium.launch({ ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}), args: ['--no-sandbox'] });
  return { browser, chromium };
}

function hostHarnessHtml() {
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0}</style></head><body>
<iframe id="app" style="display:block;width:390px;border:0;height:700px"></iframe>
<script>
window.__hostState={messages:[],sizes:[],initialized:false,hostCalls:[]};
window.addEventListener('message',async function(ev){
  var msg=ev.data;if(!msg||msg.jsonrpc!=='2.0')return;
  var frame=document.getElementById('app');
  window.__hostState.messages.push(msg);
  if(msg.method==='ui/initialize'){
    if(window.__rejectHandshake){frame.contentWindow.postMessage({jsonrpc:'2.0',id:msg.id,error:{code:-32000,message:'宿主拒绝握手'}},'*');return;}
    frame.contentWindow.postMessage({jsonrpc:'2.0',id:msg.id,result:{protocolVersion:'2026-01-26',hostInfo:{name:'rw2-test-host',version:'1'},hostCapabilities:{serverTools:{}},hostContext:window.__hostContext||{theme:'dark',displayMode:'inline',platform:'web'}}},'*');
  }else if(msg.method==='ui/notifications/size-changed'){
    window.__hostState.sizes.push(msg.params);
  }else if(msg.method==='ui/notifications/initialized'){
    window.__hostState.initialized=true;
  }else if(msg.method==='tools/call'){
    window.__hostState.hostCalls.push({name:msg.params.name,arguments:msg.params.arguments});
    try{var result=await window.__rpcBridge(msg.params.name,msg.params.arguments||{});frame.contentWindow.postMessage({jsonrpc:'2.0',id:msg.id,result:result},'*');}
    catch(e){frame.contentWindow.postMessage({jsonrpc:'2.0',id:msg.id,error:{code:-32000,message:String(e&&e.message||e)}},'*');}
  }
});
window.__loadResource=function(html){document.getElementById('app').srcdoc=html;};
window.__pushResult=function(result){document.getElementById('app').contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:result},'*');};
window.__pushHostContext=function(ctx){window.__hostContext=ctx;document.getElementById('app').contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/host-context-changed',params:ctx},'*');};
</script></body></html>`;
}

async function openHost(browser: any, bridge: (name: string, args: any) => Promise<any>, bridgeWrap?: (fn: any) => any) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on('pageerror', (e: any) => errors.push(e.message));
  page.on('dialog', (d: any) => d.accept());
  const calls: any[] = [];
  const wrapped = async (name: string, args: any) => {
    calls.push({ name, arguments: args });
    if (bridgeWrap) return bridgeWrap((n: string, a: any) => bridge(n, a))(name, args);
    return bridge(name, args);
  };
  await page.exposeFunction('__rpcBridge', wrapped);
  await page.route('https://host.test/**', (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: hostHarnessHtml() }));
  await page.goto('https://host.test/');
  return { page, errors, calls };
}

const frameOf = (page: any) => page.frameLocator('#app');

async function readA2uiResource(s: any, bundled: any) {
  const read = await s.rpcWith(bundled, 'resources/read', { uri: A2UI_URI }, null);
  assert.ok(read.result?.contents?.[0]?.text, JSON.stringify(read));
  return read.result.contents[0].text as string;
}

async function openRealHost(s: any, extra: Record<string, any> = {}) {
  const bundled = (await import('../apps/sites/dist/server/index.node.js')).default;
  const { browser } = await launchBrowser();
  const bridge = async (name: string, args: any) => {
    const json = await s.rpcWith(bundled, 'tools/call', { name, arguments: args ?? {} }, OWNER);
    if (json.error) throw new Error(json.error.message ?? 'rpc error');
    return json.result;
  };
  const host = await openHost(browser, bridge, extra.bridgeWrap);
  const html = await readA2uiResource(s, bundled);
  return { bundled, browser, host, bridge, html, close: async () => { await browser.close(); } };
}

test('HOST-02/03 real resource HTML boots the shared A2UI renderer via the official App SDK bridge', { skip: !HAS_BROWSER }, async t => {
  const s = await setup();
  t.after(s.close);
  await registerSmokeAction(s);
  const template = cardTemplate();
  const { digest } = await publishActive(s, template);
  const h = await openRealHost(s);
  t.after(h.close);
  const { page, errors } = h.host;

  const boot = await page.evaluate((html: string) => { window.__loadResource(html); return document.getElementById('app').getAttribute('srcdoc').length; }, h.html);
  assert.ok(boot > 100000, 'resource HTML must be the built self-contained bundle');
  // Boot line is visible immediately (not a blank frame) while the handshake runs.
  const bootText = await frameOf(page).locator('#noa-mcp-root').innerText();
  assert.match(bootText, /正在加载 NOA A2UI…|正在接收 A2UI 视图…/);
  await page.waitForFunction(() => window.__hostState.initialized === true);
  const frame = page.frames().find((f: any) => f !== page.mainFrame());
  assert.ok(frame, 'app iframe must exist');
  // Shared renderer bundle is the same one used by Web.
  const bundleApi = await frame.evaluate(() => ({ boot: typeof window.NoaA2uiHost?.bootMcpApp, web: typeof window.NoaA2uiHost?.renderWebShell, mount: typeof window.NoaA2uiHost?.mount }));
  assert.deepEqual(bundleApi, { boot: 'function', web: 'function', mount: 'function' });
  // Waiting state is visible and sized to content.
  await frameOf(page).locator('.noa-mcp-body[data-noa-mcp-phase="booting"]').waitFor();

  const view = await s.call('ui_view', { campaignId: CAMPAIGN, worldlineId: WL, surface: 'inspect', params: { actorId: 'actor.a' }, expectedRevision: REVISION, mount: 'inline' });
  assert.equal(view.ok, true, JSON.stringify(view));
  await page.evaluate((result: any) => window.__pushResult(result), { content: [{ type: 'text', text: JSON.stringify({ ok: true, data: view.data }) }], structuredContent: view.data, isError: false });
  await frameOf(page).locator('[data-noa-mcp-instance]').waitFor();
  await frameOf(page).locator('.noa-surface-instance').waitFor();
  assert.equal(await frameOf(page).locator('.noa-surface-instance').getAttribute('data-noa-revision'), String(REVISION));
  assert.equal(await frameOf(page).locator('.noa-surface-instance').getAttribute('data-noa-surface'), 'inspect');
  assert.match(await frameOf(page).locator('[data-noa-mcp-instance]').innerText(), /合成人物卡/);
  assert.match(await frameOf(page).locator('[data-noa-mcp-instance]').innerText(), /甲/);
  // Host context adaptation: display mode class and theme.
  await page.evaluate(() => window.__pushHostContext({ theme: 'light', displayMode: 'fullscreen', platform: 'mobile' }));
  await page.waitForFunction(() => document.getElementById('app').contentDocument?.querySelector('.noa-mcp-host')?.classList.contains('a2ui-display-fullscreen'));
  assert.equal(await frameOf(page).locator('.noa-mcp-host').getAttribute('data-theme'), 'light');
  // Real SDK bridge reported a content-sized height (no full-viewport card).
  await page.waitForFunction(() => window.__hostState.sizes.length > 0);
  const sizes = await page.evaluate(() => window.__hostState.sizes);
  assert.ok(sizes.every((z: any) => z.height > 0 && z.height < 700), JSON.stringify(sizes));
  assert.deepEqual(errors, []);
});

test('HOST-02b resource HTML surfaces handshake and script-load failures in-page (never white screen)', { skip: !HAS_BROWSER }, async t => {
  const s = await setup();
  t.after(s.close);
  const h = await openRealHost(s);
  t.after(h.close);
  const { page } = h.host;

  // 1. Handshake rejection → visible fallback message.
  await page.evaluate(() => { window.__rejectHandshake = true; });
  await page.evaluate((html: string) => window.__loadResource(html), h.html);
  await frameOf(page).locator('.noa-mcp-fallback').waitFor();
  const fallback = await frameOf(page).locator('.noa-mcp-fallback').innerText();
  assert.match(fallback, /A2UI 宿主加载失败/);
  assert.equal(await page.evaluate(() => document.getElementById('app').contentDocument.getElementById('noa-mcp-root').getAttribute('data-noa-mcp-phase')), 'fallback');

  // 2. Module/chunk load failure before boot → global handler shows fallback.
  await page.evaluate(() => { window.__rejectHandshake = false; });
  const broken = h.html.replace(/<script type="module">[\s\S]*?<\/script>/, '<script type="module">throw new Error("simulated chunk load failure");</script>');
  await page.evaluate((html: string) => window.__loadResource(html), broken);
  await frameOf(page).locator('.noa-mcp-fallback').waitFor();
  assert.match(await frameOf(page).locator('.noa-mcp-fallback').innerText(), /simulated chunk load failure/);
  // The fallback is compact and visible.
  const box = await frameOf(page).locator('.noa-mcp-fallback').boundingBox();
  assert.ok(box && box.height > 10 && box.height < 200, JSON.stringify(box));
});

test('HOST-04/07 legal and illegal tool results render safely with compact error/empty heights', { skip: !HAS_BROWSER }, async t => {
  const s = await setup();
  t.after(s.close);
  const h = await openRealHost(s);
  t.after(h.close);
  const { page } = h.host;
  await page.evaluate((html: string) => window.__loadResource(html), h.html);
  await page.waitForFunction(() => window.__hostState.initialized === true);

  const errorResult = (code: string, message: string) => ({
    content: [{ type: 'text', text: JSON.stringify({ ok: false, code, message }) }],
    structuredContent: { ok: false, code, message }, isError: true
  });
  const expectations: Array<[string, string, string, RegExp]> = [
    ['revision_conflict', 'revision_conflict', 'conflict', /版本冲突/],
    ['record_not_found', 'record_not_found', 'missing', /记录不存在/],
    ['invalid_arguments', 'invalid_arguments', 'invalid', /参数不合法/],
    ['ui_binding_not_found', 'ui_binding_not_found', 'inactive', /模板未激活或已停用/],
    ['asset_unavailable', 'asset_unavailable', 'asset', /模板资产不可用/]
  ];
  for (const [, code, kind, text] of expectations) {
    await page.evaluate((r: any) => window.__pushResult(r), errorResult(code, '合成错误：' + code + ' 的权威校验未通过'));
    await frameOf(page).locator(`[data-noa-error="${kind}"]`).waitFor();
    assert.match(await frameOf(page).locator(`[data-noa-error="${kind}"]`).innerText(), text);
    const m = await frameOf(page).locator('.noa-mcp-body').boundingBox();
    assert.ok(m && m.height > 20 && m.height < 220, `error state ${kind} must size to content, got ${JSON.stringify(m)}`);
    // No fabricated retry button appears when the host cannot re-issue the tool call itself.
    assert.equal(await frameOf(page).locator('.noa-mcp-body [data-noa-error] button').count(), 0);
  }
  // Network / host-comm failure (transport error) is reported as host communication failure.
  await page.evaluate((r: any) => window.__pushResult(r), { content: [{ type: 'text', text: 'Failed to fetch' }], isError: true });
  await frameOf(page).locator('[data-noa-error="comm"]').waitFor();
  assert.match(await frameOf(page).locator('[data-noa-error="comm"]').innerText(), /宿主通信失败/);

  // Illegal result without a UI payload → explicit empty state, still compact.
  await page.evaluate((r: any) => window.__pushResult(r), { content: [{ type: 'text', text: JSON.stringify({ ok: true, data: { unrelated: true } }) }], structuredContent: { unrelated: true }, isError: false });
  await frameOf(page).locator('.noa-mcp-body[data-noa-mcp-phase="empty"]').waitFor();
  const empty = await frameOf(page).locator('.noa-mcp-body').boundingBox();
  assert.ok(empty && empty.height < 160, JSON.stringify(empty));
  // A malformed A2UI result is caught by the Error Boundary, not a blank frame.
  await page.evaluate((r: any) => window.__pushResult(r), { content: [{ type: 'text', text: JSON.stringify({ ok: true, data: { builtin: 'a2ui', campaignId: CAMPAIGN, worldlineId: WL, surface: 'broken', revision: 1, mount: 'inline', asset: { surface: 'broken', digest: 'd' }, params: {}, actionBindings: {}, messages: 'not-an-array' } }) }], structuredContent: { builtin: 'a2ui', campaignId: CAMPAIGN, worldlineId: WL, surface: 'broken', revision: 1, mount: 'inline', asset: { surface: 'broken', digest: 'd' }, params: {}, actionBindings: {}, messages: 'not-an-array' }, isError: false });
  await frameOf(page).locator('[role="alert"]').first().waitFor();
  assert.match(await frameOf(page).locator('.noa-mcp-body').innerText(), /A2UI 渲染失败|读取失败|版本冲突/);
});

test('HOST-05/06/08 real A2UI host: action receipt, authoritative refresh, idempotent replay and history/legacy view', { skip: !HAS_BROWSER }, async t => {
  const s = await setup();
  t.after(s.close);
  await registerSmokeAction(s);
  const template = cardTemplate();
  const { digest } = await publishActive(s, template);
  const h = await openRealHost(s);
  t.after(h.close);
  const { page, calls } = h.host;
  await page.evaluate((html: string) => window.__loadResource(html), h.html);
  await page.waitForFunction(() => window.__hostState.initialized === true);
  const frame = page.frames().find((f: any) => f !== page.mainFrame());

  const viewA = await s.call('ui_view', { campaignId: CAMPAIGN, worldlineId: WL, surface: 'inspect', params: { actorId: 'actor.a' }, expectedRevision: REVISION, mount: 'inline' });
  assert.equal(viewA.ok, true, JSON.stringify(viewA));
  await page.evaluate((r: any) => window.__pushResult(r), { content: [{ type: 'text', text: JSON.stringify({ ok: true, data: viewA.data }) }], structuredContent: viewA.data, isError: false });
  await frameOf(page).locator('[data-noa-mcp-instance]').waitFor();
  // Local draft isolation: typing does not submit any business transaction.
  const before = await fingerprint(s);
  await frameOf(page).getByLabel('本地备注').fill('仅本地草稿');
  assert.equal(await fingerprint(s), before);
  // Click the registered A2UI Button.
  await frameOf(page).getByRole('button', { name: /确认训练/ }).click();
  await frameOf(page).locator('[data-noa-receipt]').waitFor();
  const receiptText = await frameOf(page).locator('[data-noa-receipt]').innerText();
  assert.match(receiptText, /已提交回执/);
  const executed = calls.filter(c => c.name === 'action_execute');
  assert.equal(executed.length, 1);
  const execArgs = executed[0].arguments;
  assert.equal(execArgs.campaignId, CAMPAIGN);
  assert.equal(execArgs.worldlineId, WL);
  assert.equal(execArgs.actionId, 'smoke.train');
  assert.equal(execArgs.expectedRevision, REVISION);
  assert.match(execArgs.idempotencyKey, /^ui-action-/);
  assert.deepEqual(execArgs.params, { amount: 7 });
  assert.deepEqual(execArgs.uiBinding, { surface: 'inspect', digest, sourceComponentId: 'train', event: 'train' });
  // Authoritative readback through the real Worker/D1 path.
  const actorA = await s.call('state_read', { campaignId: CAMPAIGN, worldlineId: WL, section: 'actors', id: 'actor.a', view: 'card' });
  assert.equal(actorA.data.card.training, 7);
  assert.equal(actorA.data.revision, REVISION + 1);
  const rngCursor = async () => (await s.db.prepare('SELECT rng_cursor FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?').bind(OWNER, CAMPAIGN, WL).first()).rng_cursor;
  assert.equal(await rngCursor(), 3, 'Action must not advance RNG cursor');
  // Post-commit refresh used ui_view with expectedRevision = appliedRevision (not a bare re-read).
  const refresh = calls.filter(c => c.name === 'ui_view' && c.arguments.expectedRevision === REVISION + 1);
  assert.equal(refresh.length, 1, JSON.stringify(calls.map(c => [c.name, c.arguments])));
  assert.equal(refresh[0].arguments.surface, 'inspect');
  assert.deepEqual(refresh[0].arguments.params, { actorId: 'actor.a' });
  assert.equal(execArgs.expectedRevision, REVISION, 'refresh must not mutate the original CAS revision');
  assert.equal(await frameOf(page).locator('.noa-surface-instance').getAttribute('data-noa-revision'), String(REVISION + 1));
  // Replay the same action call with the same idempotency key: one receipt, no duplicate write.
  const replay = await s.call('action_execute', execArgs);
  assert.equal(replay.ok, true, JSON.stringify(replay));
  assert.equal(replay.data.duplicate, true);
  const replay2 = await s.call('action_execute', execArgs);
  assert.equal(replay2.data.receipt.id, replay.data.receipt.id, 'idempotent replay must return the same receipt');
  const actorAfter = await s.call('state_read', { campaignId: CAMPAIGN, worldlineId: WL, section: 'actors', id: 'actor.a', view: 'card' });
  assert.equal(actorAfter.data.revision, REVISION + 1, 'idempotent replay must not advance revision');
  const receipts = await s.call('action_query', { campaignId: CAMPAIGN, worldlineId: WL, actionId: 'smoke.train', op: 'history', limit: 10 }).catch(() => null);
  if (receipts?.ok && Array.isArray(receipts.data?.items)) {
    assert.equal(receipts.data.items.filter((x: any) => x.id === replay.data.receipt.id).length, 1, 'one transaction per idempotency key');
  }

  // HOST-06: history receipt view shows the immutable snapshot, not current data.
  const historyView = await s.call('ui_view', { campaignId: CAMPAIGN, worldlineId: WL, surface: 'inspect', receiptId: replay.data.receipt.id, params: { actorId: 'actor.a' } }).catch(() => null);
  if (historyView?.ok) {
    await page.evaluate((r: any) => window.__pushResult(r), { content: [{ type: 'text', text: JSON.stringify({ ok: true, data: historyView.data }) }], structuredContent: historyView.data, isError: false });
    await frameOf(page).locator('[data-noa-history]').waitFor();
    assert.match(await frameOf(page).locator('[data-noa-history]').innerText(), /历史回执 · 只读快照/);
    assert.equal(await frameOf(page).locator('[data-noa-history]').getAttribute('data-noa-revision'), String(REVISION + 1));
  }
  // Legacy HTML assets are never executed by the A2UI host; they render a read-only notice.
  const legacyBundle = { asset: { assetId: 'legacy.panel', version: 2, surface: 'legacy', format: 'html-fragment', html: '<div id="x">legacy</div>', digest: 'ld' }, bindings: [], projection: { surface: 'legacy' }, viewData: { receipt: { id: 'r-legacy', actionId: 'legacy.act', appliedRevision: 9, status: 'applied' }, data: { count: 1 } }, receiptId: 'r-legacy', revision: 9 };
  await page.evaluate((r: any) => window.__pushResult(r), { content: [{ type: 'text', text: JSON.stringify({ ok: true, data: legacyBundle }) }], structuredContent: legacyBundle, isError: false });
  await frameOf(page).locator('[data-noa-history][data-noa-revision="9"]').waitFor();
  const legacyText = await frameOf(page).locator('[data-noa-history]').innerText();
  // CUTOVER-001: legacy HTML assets are retired; the host shows a read-only retirement notice.
  assert.match(legacyText, /旧版 HTML 资产已退役/);
  assert.match(legacyText, /html-fragment/);
  assert.match(legacyText, /A2UI 是唯一业务组件协议/);
  assert.equal(await frameOf(page).locator('[data-noa-history] [id="x"]').count(), 0, 'legacy HTML must not be mounted in the A2UI host');
  assert.equal(await frame.evaluate(() => window.NoaA2uiHost?.renderV5Builtin !== undefined), true);
  // A2UI history bundles render their stored snapshot only.
  const a2uiHistory = { asset: { assetId: 'inspect', version: 1, surface: 'inspect', format: 'a2ui/v1', digest: 'd-h', actions: [] }, bindings: [], projection: { surface: 'inspect' }, viewData: { receipt: { id: 'r-a2ui', actionId: 'smoke.train', appliedRevision: 11, status: 'applied' }, data: { note: 'snapshot-only-value' } }, receiptId: 'r-a2ui', revision: 11 };
  await page.evaluate((r: any) => window.__pushResult(r), { content: [{ type: 'text', text: JSON.stringify({ ok: true, data: a2uiHistory }) }], structuredContent: a2uiHistory, isError: false });
  await frameOf(page).locator('[data-noa-history][data-noa-revision="11"]').waitFor();
  const a2uiText = await frameOf(page).locator('[data-noa-history]').innerText();
  assert.match(a2uiText, /历史回执 · 只读快照/);
  assert.match(a2uiText, /snapshot-only-value/);
});

// ---------------------------------------------------------------------------
// Hosted Web shell (real bundled Worker over HTTP + real D1 adapter + SQLite)
// ---------------------------------------------------------------------------
async function startWebHost(t: any, s: any) {
  const { createServer } = await import('node:http');
  const { mkdir, writeFile, readFile } = await import('node:fs/promises');
  const { dirname } = await import('node:path');
  const bundled = (await import('../apps/sites/dist/server/index.node.js')).default;
  const { chromium } = await import(process.env.PLAYWRIGHT_PATH!);
  const objectRoot = join(s.dir, 'web-objects');
  const objectPath = (key: string) => { assert.match(key, /^a2ui\/[a-f0-9]+\/[a-f0-9]+\/[a-f0-9]+\.json$/); return join(objectRoot, key); };
  Object.assign(s.env, {
    NOA_ASSETS: {
      put: async (key: string, v: string) => { const p = objectPath(key); await mkdir(dirname(p), { recursive: true }); await writeFile(p, v); },
      get: async (key: string) => { try { const text = await readFile(objectPath(key), 'utf8'); return { text: async () => text }; } catch (e: any) { if (e.code === 'ENOENT') return null; throw e; } }
    }
  });
  const server = createServer(async (req, res) => {
    try {
      const chunks: any[] = []; for await (const c of req) chunks.push(c);
      const headers = new Headers(); for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      headers.delete('oai-authenticated-user-id');
      headers.set('oai-authenticated-user-id', OWNER);
      const r = await bundled.fetch(new Request('http://' + req.headers.host + (req.url ?? '/'), { method: req.method, headers, ...(req.method === 'POST' ? { body: Buffer.concat(chunks) } : {}) }), s.env, {});
      res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
    } catch (e) { console.error(e); res.writeHead(500); res.end('test adapter failed'); }
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise<void>(r => server.close(() => r())));
  const url = 'http://127.0.0.1:' + (server.address() as any).port;
  const browser = await chromium.launch({ ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}), args: ['--no-sandbox'] });
  t.after(() => browser.close());
  return { url, browser, bundled };
}

async function createLegacyCampaign(s: any, campaignId = 'RW2-LEGACY-01') {
  const c = await s.call('worldline_manage', { op: 'createCampaign', campaignId, worldlineId: WL, title: '旧模式世界（合成）', worldId: 'rw2-legacy-world', idempotencyKey: 'rw2-web-legacy' });
  assert.equal(c.ok, true, JSON.stringify(c));
  // Simulate a pre-V5 save: the worldline manifest exists but V5 is not enabled.
  const family = `manifest:${campaignId}:${WL}`;
  const row = await s.db.prepare('SELECT body FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot=?').bind(OWNER, family, '').first();
  const body = JSON.parse(row.body);
  body.v5 = { enabled: false };
  const next = JSON.stringify(body);
  await s.db.prepare('UPDATE noa_v3_doc SET body=?, digest=? WHERE owner_id=? AND family=? AND slot=?').bind(next, hashText(next), OWNER, family, '').run();
}

test('ADMIN-02/Web shell: admin loads bounded world pages without maxBytes errors, paginates and keeps four tabs', { skip: !HAS_BROWSER }, async t => {
  const s = await setup();
  t.after(s.close);
  for (let i = 0; i < 11; i++) {
    const r = await s.call('worldline_manage', { op: 'createCampaign', campaignId: `RW2-CAMPAIGN-${String(i).padStart(2, '0')}`, worldlineId: WL, title: `合成世界 ${String(i).padStart(2, '0')} · 长标题验收`, worldId: `rw2-world-${i}`, idempotencyKey: `rw2-web-camp-${i}` });
    assert.equal(r.ok, true, JSON.stringify(r));
  }
  const setting = await s.call('worldline_manage', { campaignId: CAMPAIGN, op: 'saveSettingDocument', documentId: 'setting.admin', expectedRevision: 0,
    document: { title: '管理设定验收', kind: 'worldBible', visibility: 'public', content: { overview: '分段读取内容', nested: { note: 'n1' } } } });
  assert.equal(setting.ok, true, JSON.stringify(setting));
  const tpl = await s.call('worldline_manage', { campaignId: CAMPAIGN, op: 'saveTemplate', templateId: 'tpl.admin', expectedRevision: 0,
    template: { title: '管理模板验收', initial: { actors: {}, factions: {}, spaces: {}, noa: {}, clocks: {}, schedules: {} } } });
  assert.equal(tpl.ok, true, JSON.stringify(tpl));
  const adminBaseline = await fingerprint(s);
  const { url, browser } = await startWebHost(t, s);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on('pageerror', (e: any) => errors.push(e.message));
  const toolCalls: Array<{ name: string; args: any }> = [];
  const toolFailures: any[] = [];
  page.on('request', (req: any) => { if (req.url().endsWith('/api/tools') && req.method() === 'POST') { try { const j = JSON.parse(req.postData() ?? '{}'); toolCalls.push({ name: j.name, args: j.arguments ?? {} }); } catch { /* ignore */ } } });
  page.on('response', async (res: any) => {
    if (!res.url().endsWith('/api/tools')) return;
    try { const j = await res.json(); if (j && j.ok === false) toolFailures.push({ code: j.code, message: j.message }); } catch { /* ignore */ }
  });

  await page.goto(url + '/admin');
  const admin = page.locator('section[aria-label="管理"]');
  await admin.getByText('当前世界卡', { exact: false }).waitFor();
  const initialText = await admin.innerText();
  assert.doesNotMatch(initialText, /响应无法装入 maxBytes/);
  assert.match(initialText, /V5\.1 返修验收世界/);
  assert.match(initialText, /已加载世界/);
  // 13 campaigns exist; the first bounded page (limit 8) must expose a load-more entry.
  const more = admin.getByRole('button', { name: '加载更多世界', exact: true });
  await more.waitFor();
  let clicks = 0;
  while (await more.count() > 0) {
    const lastCount = await page.evaluate(() => (document.body.innerText.match(/合成世界 \d\d · 长标题验收/g) ?? []).length);
    await more.click();
    await page.waitForFunction((prev: number) => (document.body.innerText.match(/合成世界 \d\d · 长标题验收/g) ?? []).length > prev, lastCount);
    clicks++;
    assert.ok(clicks < 6, 'pagination must terminate');
  }
  const fullText = await admin.innerText();
  assert.match(fullText, /合成世界 10 · 长标题验收/);
  assert.match(fullText, /合成世界 00 · 长标题验收/);
  assert.equal(await more.count(), 0);
  // Every worldList page request was bounded and cursor-driven after the first.
  const listCalls = toolCalls.filter(c => c.name === 'worldline_manage' && c.args.op === 'worldList');
  assert.ok(listCalls.length >= 2, JSON.stringify(listCalls));
  assert.equal(listCalls[0].args.limit, 8);
  assert.equal(listCalls[0].args.cursor, undefined);
  assert.ok(listCalls.slice(1).every(c => typeof c.args.cursor === 'string' && c.args.limit === 8));
  // Admin settings module: bounded catalog + discovery + segment edit + template edit.
  await admin.getByRole('button', { name: '设定管理', exact: true }).click();
  await admin.getByText('分段编辑（JSON Pointer）', { exact: false }).waitFor();
  const settingsText = await admin.innerText();
  assert.match(settingsText, /管理设定验收/);
  assert.match(settingsText, /管理模板验收/);
  assert.match(settingsText, /保存分段修改/);
  await page.getByRole('button', { name: '字段发现（meta）', exact: true }).first().click();
  await admin.getByText('设定分段读取', { exact: false }).waitFor();
  // Admin storage module: D1/R2 status, protected archive export and integrity controls.
  await admin.getByRole('button', { name: '存储管理', exact: true }).click();
  await admin.getByText('受保护归档导出', { exact: false }).waitFor();
  const storageText = await admin.innerText();
  assert.match(storageText, /D1文档/);
  assert.match(storageText, /R2配置/);
  assert.match(storageText, /物化归档/);
  // No bounded-read failure ever occurred (in particular no budget_too_small).
  assert.deepEqual(toolFailures, []);
  assert.equal(toolCalls.some(c => c.args.maxBytes !== undefined), false, 'admin must not raise budgets client-side');
  // Four tabs remain (跑团 reserved/disabled).
  assert.equal(await page.locator('nav button').count(), 4);
  const navText = await page.locator('nav').innerText();
  for (const label of ['世界', '诺娅', '图书馆', '管理']) assert.match(navText, new RegExp(label));
  // Admin reads never write authority state.
  assert.equal(await fingerprint(s), adminBaseline);
  assert.deepEqual(errors, []);
});

test('Web shell scope policy: explicit choice restored, legacy save shows compat hint without implicit init, stale scope falls back with notice, four tabs render', { skip: !HAS_BROWSER }, async t => {
  const s = await setup();
  t.after(s.close);
  await createLegacyCampaign(s, 'RW2-LEGACY-01');
  const before = await fingerprint(s);
  const { url, browser } = await startWebHost(t, s);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on('pageerror', (e: any) => errors.push(e.message));

  // 1. Default selection is the active V5 world; the V5 panel renders.
  await page.goto(url + '/world');
  const world = page.locator('section[aria-label="世界"]');
  await world.getByText(`R${REVISION} · ${CAMPAIGN} / ${WL}`, { exact: true }).waitFor();
  assert.equal(await page.locator('.noa-scope').getAttribute('data-noa-v5'), 'enabled');
  assert.equal(await page.locator('[data-noa-compat]').count(), 0);
  assert.equal(await page.locator('nav button').count(), 4);

  // 2. Explicitly choose the legacy (non-V5) world: compat hint, no implicit init/migration.
  await page.locator('.noa-scope select').first().selectOption('RW2-LEGACY-01');
  const compat = page.locator('[data-noa-compat="v5_required"]');
  await compat.waitFor();
  assert.match(await compat.innerText(), /当前世界线尚未启用 V5 \/ A2UI/);
  assert.match(await compat.innerText(), /不会自动初始化或切换存档/);
  assert.equal(await page.locator('.noa-scope').getAttribute('data-noa-v5'), 'disabled');
  assert.equal(await world.count(), 0, 'V5 world panel must not render for a legacy worldline');
  assert.equal(await page.locator('[role="alert"]').count(), 0, 'compat is a status, not an error');
  const stored = await page.evaluate(() => localStorage.getItem('noa.scope'));
  assert.deepEqual(JSON.parse(stored as string), { campaignId: 'RW2-LEGACY-01', worldlineId: WL });
  assert.equal(await fingerprint(s), before, 'switching selection or showing compat must not write authority');

  // 3. Reload restores the explicitly chosen legacy world, keeping the compat hint.
  await page.reload();
  await page.locator('[data-noa-compat="v5_required"]').waitFor();
  assert.equal(await page.locator('.noa-scope select').first().inputValue(), 'RW2-LEGACY-01');
  assert.equal(await page.locator('[data-noa-scope-notice]').count(), 0);

  // 4. Library tab keeps the same explicit scope and shows compat instead of a broken panel.
  await page.locator('nav').getByText('图书馆', { exact: false }).click();
  await page.locator('[data-noa-compat="v5_required"]').waitFor();
  assert.match(await page.locator('[data-noa-compat="v5_required"]').innerText(), /RW2-LEGACY-01/);

  // 5. Choose the V5 world again: restored to the V5 panel, compat disappears.
  await page.locator('.noa-scope select').first().selectOption(CAMPAIGN);
  const library = page.locator('section[aria-label="图书馆"]');
  await library.waitFor();
  await library.getByText('档案阅览室').waitFor();
  assert.equal(await page.locator('[data-noa-v5]').first().getAttribute('data-noa-v5'), 'enabled');
  assert.equal(await page.locator('[data-noa-compat]').count(), 0);
  await page.locator('nav').getByText('世界', { exact: false }).click();
  await page.locator('section[aria-label="世界"]').getByText(`R${REVISION} · ${CAMPAIGN} / ${WL}`, { exact: true }).waitFor();
  assert.deepEqual(JSON.parse((await page.evaluate(() => localStorage.getItem('noa.scope'))) as string), { campaignId: CAMPAIGN, worldlineId: WL });

  // 6. A stored scope that no longer exists falls back with an explicit notice, no silent switch of data.
  await page.evaluate(() => localStorage.setItem('noa.scope', JSON.stringify({ campaignId: 'GHOST-CAMPAIGN', worldlineId: 'wl-main' })));
  await page.reload();
  const notice = page.locator('[data-noa-scope-notice="true"]');
  await notice.waitFor();
  assert.match(await notice.innerText(), /上次明确选择的世界（GHOST-CAMPAIGN \/ wl-main）在当前存档列表中不可用/);
  assert.match(await notice.innerText(), /不会自动初始化、迁移或改写任何存档/);
  await page.locator('section[aria-label="世界"]').getByText(`R${REVISION} · ${CAMPAIGN} / ${WL}`, { exact: true }).waitFor();
  assert.equal(await page.locator('.noa-scope select').first().inputValue(), CAMPAIGN);
  // Nothing was created or migrated by the fallback.
  const after = await s.call('worldline_manage', { op: 'listCampaigns' });
  assert.equal(after.data.campaigns.some((c: any) => c.id === 'GHOST-CAMPAIGN'), false);
  assert.equal(await fingerprint(s), before);
  assert.deepEqual(errors, []);
});

test('PERSONA-01b Web shell NOA page: preview is local-only, each saved slice stays isolated, SVG portrait follows outfit, world authority untouched', { skip: !HAS_BROWSER }, async t => {
  const s = await setup();
  t.after(s.close);
  const worldBefore = await fingerprint(s);
  const { url, browser } = await startWebHost(t, s);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on('pageerror', (e: any) => errors.push(e.message));
  const profile = async () => {
    const r = await s.call('persona_manage', { op: 'load' });
    assert.equal(r.ok, true, JSON.stringify(r));
    return r.data;
  };
  const home = async () => ((await profile()).core.preferences ?? {}).noaHome ?? {};
  const portrait = async () => {
    // Compare the portrait artwork itself. Status/notice alerts and UI Kit
    // Lucide icons also render <svg> nodes inside the section; they depend on
    // transient notices and must not participate in the art comparison.
    const svgs = await page.locator('section[aria-label="诺娅"] svg[role="img"][aria-label="诺娅立绘"]').evaluateAll((els: any[]) => els.map(e => e.outerHTML).join('\n'));
    assert.ok(svgs.length > 200, 'portrait SVG must be rendered');
    // React useId values differ between renders; normalise them so the art can be compared.
    return svgs.replace(/_r_[0-9a-z]+__/g, '_r_ID__');
  };

  await page.goto(url + '/noa');
  const noa = page.locator('section[aria-label="诺娅"]');
  await noa.getByText('人格标识 noa', { exact: true }).waitFor();
  const initialProfile = await profile();
  const initialRevision = initialProfile.revision;
  const svgDefault = await portrait();
  const pendingBefore = await s.call('action_query', { campaignId: CAMPAIGN, worldlineId: WL, op: 'pending' }).catch(() => null);

  // 1. Preview an outfit: portrait changes immediately, nothing is persisted.
  await noa.getByRole('radio', { name: '鹈鹕羽衣' }).click();
  await noa.getByRole('button', { name: '预览衣装', exact: true }).click();
  await noa.getByText('已预览衣装「鹈鹕羽衣」，尚未保存。', { exact: true }).waitFor();
  const svgPreview = await portrait();
  assert.notEqual(svgPreview, svgDefault, 'portrait SVG must change with the previewed outfit');
  assert.match(svgPreview, /#e8ebf7/, 'pelican outfit palette must be present in the portrait');
  assert.equal((await profile()).revision, initialRevision, 'preview must not write the persona');
  assert.equal((await home()).skin, undefined, 'preview must not persist the outfit slice');
  assert.equal(await fingerprint(s), worldBefore, 'preview must not touch world authority');

  // 2. Save outfit: only the skin slice is written; personality/pendant/model keep their absence.
  await noa.getByRole('button', { name: '保存衣装配置', exact: true }).click();
  await noa.getByText('衣装配置已提交并独立回读。模型执行仍待接入。', { exact: true }).waitFor();
  let h = await home();
  assert.equal(h.skin, 'pelican');
  assert.equal(h.personality, undefined, 'saving outfit must not write personality');
  assert.equal(h.pendant, undefined, 'saving outfit must not write pendant');
  assert.equal(h.model, undefined, 'saving outfit must not write model');
  const svgSaved = await portrait();
  assert.equal(svgSaved, svgPreview, 'saved outfit keeps the same portrait');

  // 3. Save personality: outfit, pendant and model are unchanged.
  await noa.getByRole('radio', { name: '夜巡者' }).click();
  await noa.getByRole('button', { name: '保存人格预设', exact: true }).click();
  await noa.getByText('人格预设已提交并独立回读。模型执行仍待接入。', { exact: true }).waitFor();
  h = await home();
  assert.equal(h.personality.name, '夜巡者');
  assert.equal(h.skin, 'pelican', 'personality change must not reset the outfit');
  assert.equal(h.pendant, undefined);
  assert.equal(h.model, undefined);
  assert.equal(await portrait(), svgSaved, 'personality change must not alter the portrait art');

  // 4. Save pendant: personality/outfit/model unchanged, portrait gains the pendant art.
  await noa.getByLabel('头像挂件').selectOption('halo');
  await noa.getByRole('button', { name: '保存头像挂件', exact: true }).click();
  await noa.getByText('头像挂件已提交并独立回读。模型执行仍待接入。', { exact: true }).waitFor();
  h = await home();
  assert.equal(h.pendant, 'halo');
  assert.equal(h.personality.name, '夜巡者');
  assert.equal(h.skin, 'pelican');
  assert.equal(h.model, undefined);
  const svgPendant = await portrait();
  assert.notEqual(svgPendant, svgSaved, 'pendant must change the portrait art');
  assert.match(svgPendant, /<ellipse cx="150" cy="78"/, 'halo pendant art must be present');

  // 5. Save model preference: personality/outfit/pendant unchanged, portrait unchanged.
  await noa.getByLabel('模型标识', { exact: true }).fill('astral-7b');
  await noa.getByLabel('思考强度', { exact: true }).fill('high');
  await noa.getByRole('button', { name: '保存模型配置', exact: true }).click();
  await noa.getByText('模型配置已提交并独立回读。模型执行仍待接入。', { exact: true }).waitFor();
  h = await home();
  assert.deepEqual(h.model, { id: 'astral-7b', reasoning: 'high' });
  assert.equal(h.personality.name, '夜巡者');
  assert.equal(h.skin, 'pelican');
  assert.equal(h.pendant, 'halo');
  assert.equal(await portrait(), svgPendant, 'model preference must not alter the appearance');

  // 6. Refresh: persisted slices are all restored and remain consistent.
  await page.reload();
  await page.locator('section[aria-label="诺娅"]').getByText('人格标识 noa', { exact: true }).waitFor();
  const noa2 = page.locator('section[aria-label="诺娅"]');
  assert.equal(await noa2.getByRole('radio', { name: '夜巡者' }).isChecked(), true);
  assert.equal(await noa2.getByRole('radio', { name: '鹈鹕羽衣' }).isChecked(), true);
  assert.equal(await noa2.getByLabel('头像挂件').inputValue(), 'halo');
  assert.equal(await noa2.getByLabel('模型标识', { exact: true }).inputValue(), 'astral-7b');
  assert.equal(await noa2.getByLabel('思考强度', { exact: true }).inputValue(), 'high');
  assert.equal(await portrait(), svgPendant, 'refreshed portrait matches the persisted outfit and pendant');
  h = await home();
  assert.equal(h.personality.name, '夜巡者');
  assert.equal(h.skin, 'pelican');
  assert.equal(h.pendant, 'halo');
  assert.deepEqual(h.model, { id: 'astral-7b', reasoning: 'high' });

  // 7. All NOA preference writes left world time, revision, memory revision and RNG untouched.
  assert.equal(await fingerprint(s), worldBefore, 'NOA preference saves must not advance world authority, memory or RNG');
  const pendingAfter = await s.call('action_query', { campaignId: CAMPAIGN, worldlineId: WL, op: 'pending' }).catch(() => null);
  assert.deepEqual(pendingAfter, pendingBefore);
  // 8. Execution/chat channels remain honestly marked as not connected.
  assert.match(await noa2.innerText(), /模型会话与聊天通道尚未连接/);
  assert.match(await noa2.innerText(), /Skill 能力目录尚未接入/);
  assert.deepEqual(errors, []);
});
