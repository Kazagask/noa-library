import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import '../apps/sites/src/shared-hash.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';
import { MCP_APP_INTERACTIVE_URI } from '../apps/sites/src/mcp-apps.js';
import { probeBundle, CAMPAIGN as PROBE_CAMPAIGN, WORLDLINE as PROBE_WL,
  ACTION_ID as PROBE_ACTION, SURFACE as PROBE_SURFACE } from '../apps/sites/probe/probe-bundle.mjs';

const SITES = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'sites');
const OWNER = 'v4-mcp-apps-owner';
const RESOURCE_URI = 'ui://noa/host/v1.html';
const DYNAMIC_URI = 'ui://noa/host/v2.html';
const STATIC_URI = 'ui://noa/experiment/static/v2.html';
const STATIC_DOMAIN_URI = 'ui://noa/experiment/static-domain/v2.html';
const CONTROL_URI = 'ui://noa/experiment/control/v2.html';
const MIME_TYPE = 'text/html;profile=mcp-app';
const TEST_APP_DOMAIN = 'https://noa-app.example.test';

async function setup(envExtras: Record<string, string> = {}, prepare: ((document: any) => void) | null = null) {
  const dir = mkdtempSync(join(tmpdir(), 'noa-v4-mcp-apps-'));
  const db = new D1Sqlite(join(dir, 'state.sqlite'));
  applyMigrations(db, SITES);
  const document = initialVault();
  prepare?.(document);
  await promoteVault(db, OWNER, { dryRun: false }, null, document);
  await promoteV3AndActivate(db, OWNER, document, { frozen: false });
  const env = { DB: db, NOA_REPAIR_OWNER: OWNER, ...envExtras };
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
        'io.modelcontextprotocol/clientInfo': { name: 'noa-test', version: '1' },
        'io.modelcontextprotocol/clientCapabilities': {},
      } };
    }
    const request = new Request('https://sites.local/mcp', {
      method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params })
    });
    return (await (await worker.fetch(request, env, {})).json()) as any;
  };
  return {
    rpc,
    close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); }
  };
}

function prepareProbeCampaign(document: any) {
  const base = document.campaigns.demo.lines['wl-main'];
  const snapshot = structuredClone(base);
  snapshot.state = {
    ...snapshot.state,
    docId: `state-${PROBE_CAMPAIGN}-main`, worldlineId: PROBE_WL, campaignId: PROBE_CAMPAIGN,
    revision: 10, worldId: 'gods', updatedAt: '2026-12-12T00:00:00.000Z',
    rng: { algorithm: 'mulberry32', seed: 10101, cursor: 0 },
    actors: {}, extension: {}
  };
  snapshot.working = { ...snapshot.working, campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL, memoryRevision: 0 };
  snapshot.manifest = { ...snapshot.manifest, id: PROBE_CAMPAIGN, title: 'REVIEW-009A probe', worldId: 'gods' };
  document.campaigns[PROBE_CAMPAIGN] = { manifest: snapshot.manifest, lines: { [PROBE_WL]: snapshot } };
}

test('MAPP-01 official MCP Apps resource contract is advertised', async t => {
  const s = await setup();
  t.after(s.close);

  const init = await s.rpc('initialize', {}, null);
  assert.equal(init.result.capabilities.tools !== undefined, true);
  assert.equal(init.result.capabilities.resources !== undefined, true);

  const listed = await s.rpc('resources/list', {}, null);
  const resource = listed.result.resources.find((entry: any) => entry.uri === RESOURCE_URI);
  assert.ok(resource, '必须注册通用版本化 MCP App UI 资源');
  assert.equal(resource.mimeType, MIME_TYPE);
  assert.equal(resource._meta.ui.resourceUri, undefined);
  assert.equal(resource._meta.ui.csp.resourceDomains.includes('https://esm.sh'), true);

  const read = await s.rpc('resources/read', { uri: RESOURCE_URI }, null);
  const content = read.result.contents[0];
  assert.equal(content.uri, RESOURCE_URI);
  assert.equal(content.mimeType, MIME_TYPE);
  assert.match(content.text, /@modelcontextprotocol\/ext-apps@2\.0\.4/);
  assert.match(content.text, /callServerTool\(\{ name: 'ui_view'/);

  const unknown = await s.rpc('resources/read', { uri: 'ui://noa/host/v0.html' }, null);
  assert.equal(unknown.error.code, -32602);
});

test('MAPP-06 SDK v2 preserves resource bytes, tool contracts and owner checks', async t => {
  const s = await setup({ NOA_MCP_APP_RESOURCE_URI: STATIC_URI });
  t.after(s.close);

  const discovery = await s.rpc('server/discover', {}, null, true);
  assert.ok(discovery.result.supportedVersions.includes('2026-07-28'));
  const modern = await s.rpc('tools/list', {}, null, true);
  const legacy = await s.rpc('tools/list', {}, null);
  assert.deepEqual(modern.result.tools, legacy.result.tools);
  const read = await s.rpc('resources/read', { uri: STATIC_URI }, null, true);
  const baseline = await s.rpc('resources/read', { uri: STATIC_URI }, null);
  assert.deepEqual(read.result.contents, baseline.result.contents);
  assert.ok(read.result.resultType);
  assert.ok(read.result._meta);
  const call = { name: 'campaign_list', arguments: {} };
  const denied = await s.rpc('tools/call', call, null, true);
  assert.equal(denied.error.code, -32001);
  const allowed = await s.rpc('tools/call', call, OWNER, true);
  assert.equal(allowed.result.isError, false);
  assert.ok(allowed.result.structuredContent.active);
});

test('MAPP-02 ui bridge metadata and structured tool results are exposed', async t => {
  const s = await setup();
  t.after(s.close);

  const listed = await s.rpc('tools/list');
  const tools = listed.result.tools;
  assert.equal(tools.length, 38, '37 个既有工具 + V4.1 只读 Action 入口 action_query');
  const byName = new Map(tools.map((tool: any) => [tool.name, tool]));
  const view: any = byName.get('ui_view');
  const execute: any = byName.get('action_execute');
  assert.equal(view._meta.ui.resourceUri, RESOURCE_URI);
  assert.equal(view._meta['ui/resourceUri'], undefined);
  assert.equal(view._meta['openai/outputTemplate'], undefined);
  assert.equal(view._meta['openai/widgetAccessible'], true);
  assert.deepEqual(view._meta.ui.visibility, ['model', 'app']);
  assert.equal(execute._meta['openai/widgetAccessible'], true);
  assert.equal(execute._meta.ui.resourceUri, undefined, '执行工具不得绑 UI 资源，避免每次调用重挂载');
  assert.equal(byName.has('campaign_import'), false);

  const called = await s.rpc('tools/call', { name: 'campaign_list', arguments: {} });
  assert.equal(called.result.isError, false, JSON.stringify(called.result));
  assert.ok(called.result.structuredContent.active, JSON.stringify(called.result));
  assert.equal(JSON.parse(called.result.content[0].text).ok, true);
});

test('MAPP-03 static resource and app-domain controls use independent URIs', async t => {
  const s = await setup({ NOA_MCP_APP_DOMAIN: TEST_APP_DOMAIN });
  t.after(s.close);

  const listed = await s.rpc('resources/list', {}, null);
  const byUri = new Map(listed.result.resources.map((entry: any) => [entry.uri, entry]));
  for (const uri of [RESOURCE_URI, STATIC_URI, STATIC_DOMAIN_URI, CONTROL_URI]) {
    assert.ok(byUri.get(uri), `缺少对照资源 ${uri}`);
    assert.equal(byUri.get(uri).mimeType, MIME_TYPE);
  }

  const original = byUri.get(RESOURCE_URI);
  const staticResource = byUri.get(STATIC_URI);
  const domainResource = byUri.get(STATIC_DOMAIN_URI);
  const control = byUri.get(CONTROL_URI);
  assert.deepEqual(staticResource._meta, original._meta, 'A 必须保持原有元数据不变');
  assert.deepEqual(control._meta, original._meta, 'C 必须保持原有元数据不变');
  assert.deepEqual(domainResource._meta, {
    ...original._meta,
    ui: { ...original._meta.ui, domain: TEST_APP_DOMAIN }
  }, 'B 只能增加 ui.domain 变量');
  assert.deepEqual(domainResource._meta.ui.csp, original._meta.ui.csp);

  const originalRead = await s.rpc('resources/read', { uri: RESOURCE_URI }, null);
  const staticRead = await s.rpc('resources/read', { uri: STATIC_URI }, null);
  const domainRead = await s.rpc('resources/read', { uri: STATIC_DOMAIN_URI }, null);
  const controlRead = await s.rpc('resources/read', { uri: CONTROL_URI }, null);
  const staticText = staticRead.result.contents[0].text;
  assert.match(staticText, /Hello NOA/);
  assert.match(staticText, /noa-static-control[^\n]+\.connect\(\)/);
  assert.doesNotMatch(staticText, /callServerTool|ontoolresult/, 'A/B 仅握手，不接收或调用业务工具');
  assert.equal(domainRead.result.contents[0].text, staticText, 'A 与 B 必须只有元数据不同');
  assert.equal(controlRead.result.contents[0].text, originalRead.result.contents[0].text, 'C 必须复用原 HTML');
  assert.deepEqual(staticRead.result.contents[0]._meta, originalRead.result.contents[0]._meta);
  assert.deepEqual(domainRead.result.contents[0]._meta, {
    ...originalRead.result.contents[0]._meta,
    ui: { ...originalRead.result.contents[0]._meta.ui, domain: TEST_APP_DOMAIN }
  });
  assert.deepEqual(controlRead.result.contents[0]._meta, originalRead.result.contents[0]._meta);

  const noDomain = await setup();
  t.after(noDomain.close);
  const noDomainList = await noDomain.rpc('resources/list', {}, null);
  assert.equal(noDomainList.result.resources.some((entry: any) => entry.uri === STATIC_DOMAIN_URI), false, '未配置真实 app domain 时不得暴露 B');
  const noDomainRead = await noDomain.rpc('resources/read', { uri: STATIC_DOMAIN_URI }, null);
  assert.equal(noDomainRead.error.code, -32602);

  const sandbox = await setup({ NOA_MCP_APP_DOMAIN: 'https://abc.web-sandbox.oaiusercontent.com' });
  t.after(sandbox.close);
  const sandboxList = await sandbox.rpc('resources/list', {}, null);
  assert.equal(sandboxList.result.resources.some((entry: any) => entry.uri === STATIC_DOMAIN_URI), false, '不得使用生成的 widget sandbox origin');
});

test('MAPP-04 ui_view advertises the selected experiment resource URI', async t => {
  const selected = await setup({ NOA_MCP_APP_RESOURCE_URI: STATIC_URI });
  t.after(selected.close);
  const selectedList = await selected.rpc('tools/list');
  const selectedView: any = selectedList.result.tools.find((tool: any) => tool.name === 'ui_view');
  assert.equal(selectedView._meta.ui.resourceUri, STATIC_URI);
  const selectedRead = await selected.rpc('resources/read', { uri: selectedView._meta.ui.resourceUri });
  assert.equal(selectedRead.result.contents[0].uri, STATIC_URI);
  assert.equal(selectedRead.result.contents[0].mimeType, MIME_TYPE);

  const domainSelected = await setup({
    NOA_MCP_APP_DOMAIN: TEST_APP_DOMAIN,
    NOA_MCP_APP_RESOURCE_URI: STATIC_DOMAIN_URI
  });
  t.after(domainSelected.close);
  const domainList = await domainSelected.rpc('tools/list');
  const domainView: any = domainList.result.tools.find((tool: any) => tool.name === 'ui_view');
  assert.equal(domainView._meta.ui.resourceUri, STATIC_DOMAIN_URI);

  const fallback = await setup({ NOA_MCP_APP_RESOURCE_URI: 'ui://noa/experiment/not-registered/v1.html' });
  t.after(fallback.close);
  const fallbackList = await fallback.rpc('tools/list');
  const fallbackView: any = fallbackList.result.tools.find((tool: any) => tool.name === 'ui_view');
  assert.equal(fallbackView._meta.ui.resourceUri, RESOURCE_URI, '未登记 URI 必须回落原资源');

  const domainWithoutDomainEnv = await setup({ NOA_MCP_APP_RESOURCE_URI: STATIC_DOMAIN_URI });
  t.after(domainWithoutDomainEnv.close);
  const noDomainList = await domainWithoutDomainEnv.rpc('tools/list');
  const noDomainView: any = noDomainList.result.tools.find((tool: any) => tool.name === 'ui_view');
  assert.equal(noDomainView._meta.ui.resourceUri, RESOURCE_URI, 'B 未注册时不得被 ui_view 绑定');
});

test('MAPP-05 refresh recovers scope when the host sends only the tool result', async t => {
  const s = await setup();
  t.after(s.close);
  const read = await s.rpc('resources/read', { uri: RESOURCE_URI });
  const script = read.result.contents[0].text.match(/<script type="module">\n([\s\S]+?)<\/script>/)?.[1];
  assert.ok(script);
  const scope = { campaignId: 'test-campaign', worldlineId: 'wl-main', surface: 'test.surface' };
  const result = { structuredContent: {
    asset: { surface: scope.surface },
    viewData: { receipt: { campaignId: scope.campaignId, worldlineId: scope.worldlineId } },
    receiptId: 'test-receipt', revision: 1
  } };
  const calls: unknown[] = [];
  class App {
    ontoolresult?: (value: typeof result) => void;
    async connect() { this.ontoolresult?.(result); }
    async callServerTool(call: unknown) { calls.push(call); return result; }
  }
  let click: (() => Promise<void>) | undefined;
  const refresh = { disabled: true, addEventListener(_event: string, callback: () => Promise<void>) { click = callback; } };
  const elements = { out: {}, status: { dataset: {} }, refresh };
  const document = { getElementById: (id: keyof typeof elements) => elements[id] };
  const body = script.replace(/^import .+;\n/m, '');
  await runInNewContext(`(async () => {${body}})()`, { App, document });
  assert.equal(refresh.disabled, false);
  assert.ok(click);
  await click();
  assert.equal(JSON.stringify(calls), JSON.stringify([{ name: 'ui_view', arguments: scope }]));
});

test('MAPP-07 dynamic host binds authoritative state, filters legal intents and shows business errors', async t => {
  const s = await setup();
  t.after(s.close);

  const listed = await s.rpc('resources/list', {}, null);
  assert.ok(listed.result.resources.some((entry: any) => entry.uri === DYNAMIC_URI));
  const read = await s.rpc('resources/read', { uri: DYNAMIC_URI }, null);
  const script = read.result.contents[0].text.match(/<script type="module">\n([\s\S]+?)<\/script>/)?.[1];
  assert.ok(script);
  assert.match(script, /availableActions/);
  assert.match(script, /data-noa-bind/);

  const scope = { campaignId: 'bp-campaign', worldlineId: 'wl-main', surface: 'gods.bp' };
  const viewResult = { structuredContent: {
    asset: {
      surface: scope.surface, format: 'html-fragment',
      html: '<section data-noa-bind="data.phase"></section>',
      actions: [
        { id: 'ban.legal', actionId: 'gods.bp.choose', label: '禁用可禁英雄', params: { heroId: 'legal-hero', side: 'blue' } },
        { id: 'ban.illegal', actionId: 'gods.bp.choose', label: '禁用已禁英雄', params: { heroId: 'banned-hero', side: 'blue' } }
      ]
    },
    bindings: [{ id: 'phase', path: 'data.phase', label: '阶段', found: true, value: 'BAN' }],
    viewData: {
      receipt: { campaignId: scope.campaignId, worldlineId: scope.worldlineId, appliedRevision: 7 },
      data: { phase: 'BAN', availableActions: ['ban.legal'] }
    },
    receiptId: 'receipt-1', revision: 7
  } };
  const body = script.replace(/^import .+;\n/m, '');
  const makeView = (availableActions?: string[], actions = viewResult.structuredContent.asset.actions) => {
    const view = JSON.parse(JSON.stringify(viewResult));
    view.structuredContent.asset.actions = JSON.parse(JSON.stringify(actions));
    if (availableActions === undefined) delete view.structuredContent.viewData.data.availableActions;
    else view.structuredContent.viewData.data.availableActions = availableActions;
    return view;
  };
  const makeElement = (tag: string): any => ({
    tagName: tag.toUpperCase(), localName: tag, textContent: '', children: [], childNodes: [],
    style: { getPropertyValue: () => '', setProperty: () => {} },
    content: { childNodes: [] }, attrs: {}, type: '', disabled: false,
    setAttribute(key: string, value: string) { this.attrs[key] = value; },
    getAttribute(key: string) { return this.attrs[key] ?? null; },
    append(...nodes: any[]) { this.children.push(...nodes); this.childNodes.push(...nodes); },
    replaceChildren(...nodes: any[]) { this.children = [...nodes]; this.childNodes = [...nodes]; },
    addEventListener(event: string, callback: () => Promise<void>) { this.handlers ??= {}; this.handlers[event] = callback; },
    querySelectorAll(selector: string) {
      return selector === 'button' ? this.children.filter((child: any) => child.tagName === 'BUTTON') : [];
    }
  });

  async function mount(view: any, handlers: { action?: (call: any) => any; read?: (call: any) => any } = {}) {
    const calls: any[] = [];
    let appInstance: any;
    class App {
      ontoolinput?: (value: any) => void;
      ontoolresult?: (value: any) => void;
      constructor() { appInstance = this; }
      async connect() {
        this.ontoolinput?.({ arguments: scope });
        this.ontoolresult?.(view);
      }
      async callServerTool(call: any) {
        calls.push(call);
        if (call.name === 'ui_view') return handlers.read ? handlers.read(call) : view;
        if (call.name === 'action_execute') return handlers.action
          ? handlers.action(call)
          : { structuredContent: { receipt: { id: 'receipt-2', appliedRevision: 8 } } };
        return view;
      }
    }
    const elements: Record<string, any> = {
      panel: makeElement('div'), actions: makeElement('div'),
      refresh: makeElement('button'), status: makeElement('p')
    };
    const document = {
      getElementById: (id: string) => elements[id],
      createElement: makeElement,
      createDocumentFragment: () => makeElement('fragment')
    };
    await runInNewContext(`(async () => {${body}})()`, {
      App, document, crypto: { randomUUID: () => 'ui-test-key' },
      Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 }
    });
    return {
      calls, elements,
      pushResult: (next: any) => appInstance.ontoolresult(next),
      buttons: () => elements.actions.querySelectorAll('button'),
      refresh: () => elements.refresh.handlers.click()
    };
  }

  // availableActions only names asset.actions[].id. A shared actionId must not
  // authorize a second intent with different params; final legality stays with
  // the Program via action_execute.
  const ids = await mount(makeView(['ban.legal']));
  assert.deepEqual(ids.buttons().map((button: any) => button.textContent), ['禁用可禁英雄'], '只展示权威投影允许的 asset action id');
  const sharedId = await mount(makeView(['gods.bp.choose'])); // projection names the tool id, never an asset id
  assert.equal(sharedId.buttons().length, 0, '共享 actionId 不得放行任何不同参数的 intent');
  const compat = await mount(makeView(undefined));
  assert.deepEqual(compat.buttons().map((button: any) => button.textContent),
    ['禁用可禁英雄', '禁用已禁英雄'], '未提供列表时保持兼容，展示全部声明的操作');
  const empty = await mount(makeView([]));
  assert.equal(empty.buttons().length, 0, '空数组表示没有任何可执行操作');
  assert.equal(empty.elements.actions.children[0]?.textContent, '当前没有可执行操作');

  // Case 1: explicit business rejection — no submission was confirmed.
  const rejected = await mount(makeView(['ban.legal']), {
    action: () => ({ structuredContent: { ok: false, code: 'invalid_arguments', message: '目标英雄已不在候选池' } })
  });
  await rejected.buttons()[0].handlers.click();
  const execute = rejected.calls.find((call: any) => call.name === 'action_execute');
  assert.ok(execute, '必须经官方 Bridge 调用 action_execute');
  assert.equal(execute.arguments.actionId, 'gods.bp.choose');
  assert.deepEqual(execute.arguments.params, { heroId: 'legal-hero', side: 'blue' });
  assert.equal(execute.arguments.expectedRevision, 7);
  assert.equal(execute.arguments.idempotencyKey, 'mcp-ui-ui-test-key');
  assert.match(rejected.elements.status.textContent, /操作被拒绝.*目标英雄已不在候选池/, '业务拒绝必须以可读文本展示');
  assert.equal(rejected.calls.filter((call: any) => call.name === 'ui_view').length, 0, '失败后不得伪造成功刷新');
  assert.equal(rejected.buttons()[0].disabled, true, 'revision 未确认时禁止继续执行业务操作');
  assert.equal(rejected.elements.refresh.disabled, false, '业务失败后仍允许只读刷新');
  await rejected.refresh();
  assert.equal(rejected.calls.filter((call: any) => call.name === 'action_execute').length, 1, '只读刷新不得重复执行 Action');
  assert.equal(rejected.calls.filter((call: any) => call.name === 'ui_view').length, 1, '刷新入口重新读取权威状态');
  assert.equal(rejected.buttons()[0].disabled, false, '权威状态恢复后可再次执行');

  // Case 2: submission result unknown — never auto-repeat a possible commit.
  const unknown = await mount(makeView(['ban.legal']), {
    action: () => { throw new Error('提交结果未知'); }
  });
  await unknown.buttons()[0].handlers.click();
  assert.match(unknown.elements.status.textContent, /操作未确认.*提交结果未知/);
  assert.equal(unknown.buttons()[0].disabled, true);
  assert.equal(unknown.elements.refresh.disabled, false);
  await unknown.refresh();
  assert.equal(unknown.calls.filter((call: any) => call.name === 'action_execute').length, 1, '结果未知时禁止重复提交');
  assert.equal(unknown.calls.filter((call: any) => call.name === 'ui_view').length, 1, '结果未知时允许恢复性只读刷新');

  // Case 3: committed but post-submit refresh failed — receipt exists, but a
  // retry could duplicate the business effect; only a read may recover.
  let readFails = true;
  const committed = await mount(makeView(['ban.legal']), {
    read: () => { if (readFails) throw new Error('权威视图读取失败'); return makeView(['ban.legal']); }
  });
  await committed.buttons()[0].handlers.click();
  assert.match(committed.elements.status.textContent, /已提交 R8，刷新失败.*权威视图读取失败/);
  assert.equal(committed.buttons()[0].disabled, true, '已提交但刷新失败时禁止重复执行');
  assert.equal(committed.elements.refresh.disabled, false);
  readFails = false;
  await committed.refresh();
  assert.equal(committed.calls.filter((call: any) => call.name === 'action_execute').length, 1, '已提交的 Action 不得自动重复');
  assert.equal(committed.calls.filter((call: any) => call.name === 'ui_view').length, 2, '刷新失败后可再次只读恢复');
  assert.equal(committed.buttons()[0].disabled, false);

  // Success path still adjudicates through the Program/tool, not the host.
  const success = await mount(makeView(['ban.legal']), {
    read: () => { const view = makeView(['ban.legal']); view.structuredContent.revision = 8; return view; }
  });
  await success.buttons()[0].handlers.click();
  const refreshCall = success.calls.find((call: any) => call.name === 'ui_view');
  assert.equal(refreshCall.arguments.receiptId, 'receipt-2', '成功后必须按回执刷新权威视图');
  assert.match(success.elements.status.textContent, /权威版本 R8/);
});

test('MAPP-08 interactive probe host is registered and keeps the opt-in resourceUri binding', async t => {
  const s = await setup();
  t.after(s.close);
  const listed = await s.rpc('resources/list', {}, null);
  const resource = listed.result.resources.find((entry: any) => entry.uri === MCP_APP_INTERACTIVE_URI);
  assert.ok(resource, '必须注册 REVIEW-009A 交互式探针宿主资源');
  assert.equal(resource.mimeType, MIME_TYPE);
  assert.deepEqual(resource._meta.ui.csp.connectDomains, [], '探针宿主不得声明网络权限');
  assert.deepEqual(resource._meta.ui.csp.resourceDomains, ['https://esm.sh']);

  const read = await s.rpc('resources/read', { uri: MCP_APP_INTERACTIVE_URI }, null);
  const text = read.result.contents[0].text;
  assert.match(text, /html-interactive\/v1/);
  assert.match(text, /createProbeBridge\(app, applyData/);
  assert.match(text, /name: 'ui_view'/);
  assert.match(text, /name: 'action_execute'/);
  assert.match(text, /'callServerTool', 'fetch', 'XMLHttpRequest'/, '资产作用域必须遮蔽通用工具与网络原语');
  assert.match(text, /safeDocument/, '资产不得通过 document.defaultView 取得宿主 Bridge');
  assert.doesNotMatch(text, /noa\.callServerTool/, '不得向资产暴露通用工具调用');

  const optIn = await setup({ NOA_MCP_APP_RESOURCE_URI: MCP_APP_INTERACTIVE_URI });
  t.after(optIn.close);
  const tools = await optIn.rpc('tools/list', {}, null);
  const uiView = tools.result.tools.find((tool: any) => tool.name === 'ui_view');
  assert.equal(uiView._meta.ui.resourceUri, MCP_APP_INTERACTIVE_URI, '生产默认不变，仅显式 env 选择探针宿主');

  const bound = await s.rpc('tools/list', {}, null);
  const defaultView = bound.result.tools.find((tool: any) => tool.name === 'ui_view');
  assert.equal(defaultView._meta.ui.resourceUri, RESOURCE_URI, '默认资源仍是 v30 基线宿主');
});

test('MAPP-09 interactive asset hot update V1→V2 keeps real receipts, RNG and scope isolated', async t => {
  const s = await setup({}, prepareProbeCampaign);
  t.after(s.close);
  const callTool = async (name: string, args: Record<string, any>) => {
    const json = await s.rpc('tools/call', { name, arguments: args });
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  const bundle = probeBundle();
  const publish = async (config: any, asset: any, program: any) => {
    for (const result of [
      await callTool('action_manage', { op: 'publishProgram', campaignId: PROBE_CAMPAIGN, program }),
      await callTool('action_manage', { op: 'activateProgram', campaignId: PROBE_CAMPAIGN, programId: program.programId, version: program.version }),
      await callTool('action_manage', { op: 'publishAsset', campaignId: PROBE_CAMPAIGN, asset }),
      await callTool('action_manage', { op: 'activateAsset', campaignId: PROBE_CAMPAIGN, assetId: asset.assetId, version: asset.version, surface: asset.surface }),
      await callTool('action_manage', { op: 'publishConfig', campaignId: PROBE_CAMPAIGN, config }),
      await callTool('action_manage', { op: 'activateConfig', campaignId: PROBE_CAMPAIGN, actionId: config.actionId, version: config.version })
    ]) assert.equal(result.ok, true, JSON.stringify(result));
  };
  const revisionOf = async () => (await callTool('state_read', { campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL })).data.revision;
  const execute = async (revision: number, note: string, tag: string, budget: number, key: string) =>
    callTool('action_execute', { campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL, actionId: PROBE_ACTION,
      expectedRevision: revision, idempotencyKey: key, params: { note, tag, budget } });
  const view = (receiptId?: string) => callTool('ui_view', { campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL,
    surface: PROBE_SURFACE, ...(receiptId ? { receiptId } : {}) });

  await publish(bundle.configV1, bundle.assetV1, bundle.program);
  const first = await execute(await revisionOf(), '不知火舞', 'MID', 40, 'probe-v1');
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.deepEqual(first.data.projection.data.availableActionIds, ['probe.note']);
  assert.equal(first.data.projection.data.marker, 'v1-interaction');
  const viewV1 = await view(first.data.receipt.id);
  assert.equal(viewV1.ok, true, JSON.stringify(viewV1));
  assert.equal(viewV1.data.asset.format, 'html-interactive/v1');
  assert.equal(viewV1.data.asset.version, 1);
  assert.match(viewV1.data.asset.html, /交互式 UI 探针 · V1/);
  assert.equal(viewV1.data.revision, first.data.receipt.appliedRevision);
  const rngBefore = (await callTool('state_read', { campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL })).data.state.rng;

  // V2 is a pure business-asset update: no Worker source change, no new tool,
  // no new MCP resource, no RNG draw.
  await publish(bundle.configV2, bundle.assetV2, bundle.program);
  const second = await execute(await revisionOf(), 'V2·花木兰', 'TOP', 35, 'probe-v2');
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(second.data.projection.data.marker, 'v2-interaction', 'V2 的动态交互参数必须进入真实 Program');
  const viewV2 = await view(second.data.receipt.id);
  assert.equal(viewV2.data.asset.version, 2);
  assert.match(viewV2.data.asset.html, /V2 · 网格候选/, '新交互逻辑通过 ui_view 生效');
  assert.notEqual(viewV2.data.asset.digest, viewV1.data.asset.digest);
  const historical = await view(first.data.receipt.id);
  assert.equal(historical.data.asset.version, 1, '历史回执继续绑定 V1 资产版本');
  assert.match(historical.data.asset.html, /交互式 UI 探针 · V1/);

  const after = await callTool('state_read', { campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL });
  assert.equal(after.data.revision, 12);
  assert.deepEqual(after.data.state.rng, rngBefore, '探针不得推进 RNG cursor');
  assert.equal(after.data.state.extension.probe.count, 2);
  const campaigns = await callTool('campaign_list', {});
  assert.deepEqual(campaigns.data.campaigns.map((entry: any) => entry.id).sort(), ['PROBE009A', 'demo'],
    '探针 Campaign 独立，未触碰 GODS-UAT-001');
});

test('MAPP-10 unsafe interactive assets are rejected before publication', async t => {
  const s = await setup({}, prepareProbeCampaign);
  t.after(s.close);
  const callTool = async (name: string, args: Record<string, any>) => {
    const json = await s.rpc('tools/call', { name, arguments: args });
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  const { assetV1 } = probeBundle();
  const cases = [
    ['external script', assetV1.html.replace('<script>', '<script src="https://example.test/a.js">')],
    ['nested frame', assetV1.html.replace('<div class="panel">', '<iframe src="about:blank"></iframe><div class="panel">')],
    ['inline handler', assetV1.html.replace('<button id="submit" type="button">', '<button id="submit" onclick="x()" type="button">')],
    ['network call', assetV1.html.replace(/\}\)\(\);/, 'fetch("https://example.test");\n})();')]
  ];
  for (const [label, html] of cases) {
    const result = await callTool('action_manage', { op: 'publishAsset', campaignId: PROBE_CAMPAIGN,
      asset: { ...assetV1, version: 7, html } });
    assert.equal(result.ok, false, label + ' 必须被拒绝');
  }
  const safe = await callTool('action_manage', { op: 'publishAsset', campaignId: PROBE_CAMPAIGN, asset: assetV1 });
  assert.equal(safe.ok, true, '自包含行内资产必须可以发布');
});

test('MAPP-11 probe bridge locks scope, allowlist and recovery semantics', async t => {
  const s = await setup();
  t.after(s.close);
  const resourceRead = await s.rpc('resources/read', { uri: MCP_APP_INTERACTIVE_URI }, null);
  const html = resourceRead.result.contents[0].text;
  const region = html.match(/\/\* bridge:start \*\/([\s\S]*?)\/\* bridge:end \*\//)?.[1];
  assert.ok(region, '必须能提取受限 Bridge 进行定向验证');
  const createBridge = runInNewContext('(function () {\n' + region
    + '\nreturn { createProbeBridge, createAssetBridge };\n})()',
    { crypto: { randomUUID: () => 'unit-key' } });
  const calls: any[] = [];
  let nextRevision = 7;
  let executeError = false;
  const view = (revision: number) => ({ structuredContent: {
    asset: { assetId: 'probe.interactive.panel', version: 1, digest: 'probe-digest',
      surface: PROBE_SURFACE, format: 'html-interactive/v1' },
    viewData: { receipt: { campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL, appliedRevision: revision },
      data: { availableActionIds: ['probe.note'], count: revision } },
    receiptId: 'receipt-' + revision, revision
  } });
  const app = { async callServerTool(call: any) {
    calls.push(call);
    if (call.name === 'ui_view') return view(call.arguments.receiptId ? 8 : nextRevision);
    if (call.name === 'action_execute') {
      if (executeError) throw new Error('提交结果未知');
      nextRevision = 8;
      return { structuredContent: { receipt: { id: 'receipt-v2', appliedRevision: 8 } } };
    }
    throw new Error('unexpected tool ' + call.name);
  } };
  const controller = createBridge.createProbeBridge(app, null, null);
  const bridge = createBridge.createAssetBridge(controller);
  controller.setScope({ campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL, surface: PROBE_SURFACE });
  controller.applyView(view(7).structuredContent);

  await bridge.read();
  const readCall = calls.find(call => call.name === 'ui_view');
  assert.deepEqual(Object.keys(readCall.arguments).sort(), ['campaignId', 'surface', 'worldlineId'],
    '只读刷新只能使用锁定的权威作用域，忽略资产传入参数');

  await assert.rejects(() => bridge.submit('other.tool', {}), /未授权的 Action/);
  await assert.rejects(() => bridge.submit(PROBE_ACTION, { campaignId: 'GODS', note: 'x' }), /不得覆盖权威作用域/);
  assert.equal(calls.filter(call => call.name === 'action_execute').length, 0, '越权提交不得触达服务端');

  const receipt = await bridge.submit(PROBE_ACTION, { note: '不知火舞', tag: 'MID', budget: 40 });
  assert.equal(receipt.id, 'receipt-v2');
  const execute = calls.find(call => call.name === 'action_execute');
  assert.equal(execute.arguments.actionId, PROBE_ACTION);
  assert.equal(execute.arguments.worldlineId, PROBE_WL);
  assert.equal(execute.arguments.campaignId, PROBE_CAMPAIGN);
  assert.equal(execute.arguments.expectedRevision, 7);
  assert.equal(execute.arguments.idempotencyKey, 'mcp-ui-unit-key');
  assert.deepEqual({ ...execute.arguments.params }, { note: '不知火舞', tag: 'MID', budget: 40 });
  assert.equal(bridge.revision(), 8, '成功后按真实回执刷新权威版本');
  assert.equal(calls.at(-1).name, 'ui_view');
  assert.equal(calls.at(-1).arguments.receiptId, 'receipt-v2');

  executeError = true;
  nextRevision = 8;
  await assert.rejects(() => bridge.submit(PROBE_ACTION, { note: '再次提交' }), /提交结果未知/);
  assert.equal(bridge.revision(), undefined, '结果未知时清空 revision，禁止自动重放');
  executeError = false;
  await assert.rejects(() => bridge.submit(PROBE_ACTION, { note: '自动重放' }), /权威版本未确认/);
  await bridge.read();
  assert.equal(bridge.revision(), 8, '只读刷新恢复后可以继续操作');

  controller.setScope({ campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL, surface: PROBE_SURFACE, receiptId: 'receipt-1' });
  await assert.rejects(() => bridge.submit(PROBE_ACTION, { note: '历史写入' }), /历史回执只读/);
});

test('MAPP-12 asset bridge is a frozen facade separated from host controls', async t => {
  const s = await setup();
  t.after(s.close);
  const resourceRead = await s.rpc('resources/read', { uri: MCP_APP_INTERACTIVE_URI }, null);
  const html = resourceRead.result.contents[0].text;
  const region = html.match(/\/\* bridge:start \*\/([\s\S]*?)\/\* bridge:end \*\//)?.[1];
  assert.ok(region, '必须能提取受限 Bridge 进行定向验证');
  const createBridge = runInNewContext('(function () {\n' + region
    + '\nreturn { createProbeBridge, createAssetBridge };\n})()',
    { crypto: { randomUUID: () => 'unit-key' } });
  const view = () => ({ structuredContent: {
    asset: { assetId: 'probe.interactive.panel', version: 1, digest: 'probe-digest',
      surface: PROBE_SURFACE, format: 'html-interactive/v1' },
    viewData: { receipt: { campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL, appliedRevision: 7 },
      data: { availableActionIds: ['probe.note'], count: 7 } },
    receiptId: 'receipt-7', revision: 7
  } });
  const app = { async callServerTool() { return view(); } };
  const controller = createBridge.createProbeBridge(app, null, null);
  const bridge = createBridge.createAssetBridge(controller);
  controller.setScope({ campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL, surface: PROBE_SURFACE });
  controller.applyView(view().structuredContent);

  assert.equal(Object.isFrozen(bridge), true, '资产 Bridge 必须冻结，资产不可新增或改写方法');
  for (const key of ['setScope', 'applyView', 'clearUpdateListeners', 'latest']) {
    assert.equal(bridge[key], undefined, '资产不得接触宿主内部控制：' + key);
  }
  assert.deepEqual(Object.keys(bridge).sort(),
    ['allowedActions', 'data', 'historical', 'onUpdate', 'read', 'revision', 'scope', 'submit'],
    '资产可见方法只能是固定白名单');

  const data = bridge.data();
  assert.notEqual(data, controller.latest(), 'data() 必须返回快照，不得把宿主状态对象交给资产');
  data.viewData.data.availableActionIds.push('injected.tool');
  data.viewData.receipt.campaignId = 'OTHER';
  assert.deepEqual([...controller.allowedActions()], ['probe.note'], '资产修改快照不得改变宿主授权');
  assert.equal(controller.scope().campaignId, PROBE_CAMPAIGN, '资产修改快照不得改变宿主作用域');
  assert.equal(controller.revision(), 7, '资产修改快照不得改变宿主权威版本');
});

test('MAPP-13 same-version projection notification and historical receipt isolation', async t => {
  const s = await setup();
  t.after(s.close);
  const resourceRead = await s.rpc('resources/read', { uri: MCP_APP_INTERACTIVE_URI }, null);
  const html = resourceRead.result.contents[0].text;
  const region = html.match(/\/\* bridge:start \*\/([\s\S]*?)\/\* bridge:end \*\//)?.[1];
  assert.ok(region, '必须能提取受限 Bridge 进行定向验证');
  const createBridge = runInNewContext('(function () {\n' + region
    + '\nreturn { createProbeBridge, createAssetBridge };\n})()',
    { crypto: { randomUUID: () => 'unit-key' } });
  const calls: any[] = [];
  const view = (revision: number, receiptId = 'receipt-' + revision) => ({ structuredContent: {
    asset: { assetId: 'probe.interactive.panel', version: 1, digest: 'probe-digest',
      surface: PROBE_SURFACE, format: 'html-interactive/v1' },
    viewData: { receipt: { campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL, appliedRevision: revision },
      data: { availableActionIds: ['probe.note'], count: revision, marker: 'v1-interaction' } },
    receiptId, revision
  } });
  const app = { async callServerTool(call: any) {
    calls.push(call);
    if (call.name === 'ui_view') {
      const id = call.arguments.receiptId;
      if (id === 'historical-receipt') return view(11, 'historical-receipt');
      return view(call.arguments.receiptId ? 12 : 7);
    }
    return { structuredContent: { receipt: { id: 'next-receipt', appliedRevision: 12 } } };
  } };
  const controller = createBridge.createProbeBridge(app, null, null);
  const bridge = createBridge.createAssetBridge(controller);
  controller.setScope({ campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL, surface: PROBE_SURFACE });

  const updates: number[] = [];
  bridge.onUpdate((data: any) => updates.push(data.revision));
  controller.applyView(view(7).structuredContent);
  assert.deepEqual(updates, [7], '初始权威投影必须通知资产');
  // Same asset version + real submit: notify without remount/version change.
  bridge.onUpdate((data: any) => updates.push(data.revision));
  const receipt = await bridge.submit(PROBE_ACTION, { note: '不知火舞', tag: 'MID', budget: 40 });
  assert.equal(receipt.appliedRevision, 12);
  assert.deepEqual(updates, [7, 12, 12], '同版本 Action 成功后必须再次通知资产刷新自身 UI');
  assert.equal(bridge.data().asset.version, 1, '资产版本未变化');

  // Historical view: read must re-read its own receipt and reject any attempt
  // to mix a different authoritative snapshot into the page.
  controller.setScope({ campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL, surface: PROBE_SURFACE,
    receiptId: 'historical-receipt' });
  controller.applyView(view(11, 'historical-receipt').structuredContent);
  assert.equal(bridge.revision(), 11);
  const before = calls.length;
  const historical = await bridge.read();
  assert.equal(historical.receiptId, 'historical-receipt', '历史只读刷新仍绑定原回执');
  assert.equal(calls[before].arguments.receiptId, 'historical-receipt', '历史刷新不得改读当前权威投影');
  assert.throws(() => controller.applyView(view(12, 'other-receipt').structuredContent),
    /不得混入其他回执/, '历史页面必须拒绝其他回执的投影');
  await assert.rejects(() => bridge.submit(PROBE_ACTION, { note: 'history' }), /历史回执只读/);
});

test('MAPP-14 interactive host keeps html-fragment compatibility and states trust boundary', async t => {
  const s = await setup();
  t.after(s.close);
  const listed = await s.rpc('resources/list', {}, null);
  assert.ok(listed.result.resources.some((entry: any) => entry.uri === 'ui://noa/host/v2.html'),
    '原动态宿主必须继续注册，GODS-UAT-001 静态资产保持可用');
  const read = await s.rpc('resources/read', { uri: MCP_APP_INTERACTIVE_URI }, null);
  const text = read.result.contents[0].text;
  assert.match(text, /受信任资产专用探针/, '宿主必须声明只运行受信任锁定资产');
  assert.match(text, /不是安全沙箱/, '宿主必须明确 JS 遮蔽/Proxy/正则过滤不是安全沙箱');
  assert.match(text, /html-fragment/, '交互式宿主必须兼容既有 html-fragment 资产');
  assert.match(text, /renderFragment\(data\)/, '静态面板必须走原有白名单渲染路径');
  assert.match(text, /availableActions/, '静态面板操作仍按权威允许列表过滤');
  assert.match(text, /onUpdate/, '必须提供同版本权威投影通知机制');
});

test('MAPP-15 html-fragment assets still publish, bind and read under interactive deployment', async t => {
  const s = await setup({ NOA_MCP_APP_RESOURCE_URI: MCP_APP_INTERACTIVE_URI }, prepareProbeCampaign);
  t.after(s.close);
  const callTool = async (name: string, args: Record<string, any>) => {
    const json = await s.rpc('tools/call', { name, arguments: args });
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  const legacyAsset = {
    schema: 'noa-v4-ui-asset/v1', assetId: 'probe.legacy.panel', version: 1,
    surface: 'probe.legacy', format: 'html-fragment',
    html: '<section data-noa-bind="count">旧面板</section>',
    bindings: [{ id: 'count', path: 'data.count', label: '计数' }]
  };
  const published = await callTool('action_manage', { op: 'publishAsset', campaignId: PROBE_CAMPAIGN, asset: legacyAsset });
  assert.equal(published.ok, true, JSON.stringify(published));
  const tools = await s.rpc('tools/list', {}, null);
  const uiView = tools.result.tools.find((tool: any) => tool.name === 'ui_view');
  assert.equal(uiView._meta.ui.resourceUri, MCP_APP_INTERACTIVE_URI,
    '启用交互式宿主时，静态资产的 tool 元数据仍指向同一宿主');
  const denied = await callTool('ui_view', { campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL, surface: 'probe.legacy' });
  assert.equal(denied.ok, false, '未绑定 Action 的 surface 仍按既有契约拒绝');
});

test('MAPP-16 interactive bridge requests pass real MCP tool argument validation', async t => {
  const s = await setup({}, prepareProbeCampaign);
  t.after(s.close);
  const callTool = async (name: string, args: Record<string, any>) => {
    const json = await s.rpc('tools/call', { name, arguments: args });
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  const publish = async (config: any, asset: any, program: any) => {
    for (const result of [
      await callTool('action_manage', { op: 'publishProgram', campaignId: PROBE_CAMPAIGN, program }),
      await callTool('action_manage', { op: 'activateProgram', campaignId: PROBE_CAMPAIGN, programId: program.programId, version: program.version }),
      await callTool('action_manage', { op: 'publishAsset', campaignId: PROBE_CAMPAIGN, asset }),
      await callTool('action_manage', { op: 'activateAsset', campaignId: PROBE_CAMPAIGN, assetId: asset.assetId, version: asset.version, surface: asset.surface }),
      await callTool('action_manage', { op: 'publishConfig', campaignId: PROBE_CAMPAIGN, config }),
      await callTool('action_manage', { op: 'activateConfig', campaignId: PROBE_CAMPAIGN, actionId: config.actionId, version: config.version })
    ]) assert.equal(result.ok, true, JSON.stringify(result));
  };
  const bundle = probeBundle();
  // Keep both historical asset versions present in the isolated probe data.
  await publish(bundle.configV1, bundle.assetV1, bundle.program);
  const publishV2 = await callTool('action_manage', {
    op: 'publishAsset', campaignId: PROBE_CAMPAIGN, asset: bundle.assetV2
  });
  assert.equal(publishV2.ok, true, JSON.stringify(publishV2));
  // ui_view only binds after a committed Action. Seed one through the real
  // tool so the Bridge starts from the same projection the host would receive.
  const seedRevision = (await callTool('state_read', { campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL })).data.revision;
  const seed = await callTool('action_execute', {
    campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL, actionId: PROBE_ACTION,
    params: { note: '真人验收基线', tag: 'MID', budget: 40 },
    expectedRevision: seedRevision, idempotencyKey: 'mcp-ui-seed'
  });
  assert.equal(seed.ok, true, JSON.stringify(seed));
  const revision = seed.data.receipt.appliedRevision;

  const resourceRead = await s.rpc('resources/read', { uri: MCP_APP_INTERACTIVE_URI }, null);
  const html = resourceRead.result.contents[0].text;
  const region = html.match(/\/\* bridge:start \*\/([\s\S]*?)\/\* bridge:end \*\//)?.[1];
  assert.ok(region, '必须能提取真实宿主 Bridge 进行端到端契约验证');
  const createBridge = runInNewContext('(function () {\n' + region
    + '\nreturn { createProbeBridge, createAssetBridge };\n})()',
    { crypto: { randomUUID: () => 'unit-key' } });

  // The Bridge must not be tested only against a permissive mock: every call
  // goes through the real MCP tools/call handler and its registry validator.
  const calls: any[] = [];
  const realApp = { async callServerTool(call: any) {
    calls.push(call);
    const response = await s.rpc('tools/call', { name: call.name, arguments: call.arguments });
    if (response.error) throw new Error(JSON.stringify(response.error));
    return response.result;
  } };
  const controller = createBridge.createProbeBridge(realApp, null, null);
  const bridge = createBridge.createAssetBridge(controller);
  controller.setScope({ campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL, surface: PROBE_SURFACE });

  const initial = await bridge.read();
  assert.equal(initial.asset.version, 1, '真实 ui_view 必须保留历史 V1 资产投影');

  // Negative control: the exact regression reported by INFRA-001 v31 must be
  // rejected by the unchanged server validator, not silently accepted.
  const rejected = await s.rpc('tools/call', { name: 'action_execute', arguments: {
    campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL, actionId: PROBE_ACTION,
    params: { note: '回归探针', tag: 'MID', budget: 40 }, expectedRevision: revision,
    idempotencyKey: 'mcp-ui-negative-surface', surface: PROBE_SURFACE
  } });
  assert.equal(rejected.result.isError, true);
  assert.equal(rejected.result.structuredContent.code, 'invalid_arguments');
  const rejectedPayload = JSON.parse(rejected.result.content[0].text);
  assert.match(rejectedPayload.details.join(' '), /\$\.surface: 不允许的字段/);
  assert.equal((await callTool('state_read', { campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL })).data.revision, revision,
    '被拒绝的参数不得产生业务提交');

  const receipt = await bridge.submit(PROBE_ACTION, { note: '真人验收恢复', tag: 'MID', budget: 40 });
  const execute = calls.find(call => call.name === 'action_execute');
  assert.deepEqual(Object.keys(execute.arguments).sort(),
    ['actionId', 'campaignId', 'expectedRevision', 'idempotencyKey', 'params', 'worldlineId'],
    'action_execute 只能使用工具 schema 允许的字段');
  assert.equal(execute.arguments.surface, undefined);
  const views = calls.filter(call => call.name === 'ui_view');
  assert.deepEqual({ ...views[0].arguments },
    { campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL, surface: PROBE_SURFACE },
    'surface 仍属于 ui_view 的权威作用域');
  assert.equal(views.filter(call => call.arguments.receiptId).length, 0,
    '已提交 Action 自带权威投影时不得再发起 ui_view 往返');

  const state = await callTool('state_read', { campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL });
  assert.equal(state.data.revision, revision + 1);
  assert.equal(state.data.state.rng.cursor, 0, '热修不得推进 RNG cursor');
  const historical = await callTool('ui_view', { campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL,
    surface: PROBE_SURFACE, receiptId: receipt.id });
  assert.equal(historical.data.asset.version, 1, '历史资产绑定保持可读');
});

test('MAPP-18 committed action carries a receipt-bound authoritative UI bundle', async t => {
  const s = await setup({}, prepareProbeCampaign);
  t.after(s.close);
  const callTool = async (name: string, args: Record<string, any>) => {
    const json = await s.rpc('tools/call', { name, arguments: args });
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  const bundle = probeBundle();
  for (const result of [
    await callTool('action_manage', { op: 'publishProgram', campaignId: PROBE_CAMPAIGN, program: bundle.program }),
    await callTool('action_manage', { op: 'activateProgram', campaignId: PROBE_CAMPAIGN, programId: bundle.program.programId, version: bundle.program.version }),
    await callTool('action_manage', { op: 'publishAsset', campaignId: PROBE_CAMPAIGN, asset: bundle.assetV1 }),
    await callTool('action_manage', { op: 'activateAsset', campaignId: PROBE_CAMPAIGN, assetId: bundle.assetV1.assetId, version: bundle.assetV1.version, surface: bundle.assetV1.surface }),
    await callTool('action_manage', { op: 'publishConfig', campaignId: PROBE_CAMPAIGN, config: bundle.configV1 }),
    await callTool('action_manage', { op: 'activateConfig', campaignId: PROBE_CAMPAIGN, actionId: bundle.configV1.actionId, version: bundle.configV1.version })
  ]) assert.equal(result.ok, true, JSON.stringify(result));

  const before = (await callTool('state_read', { campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL })).data;
  const args = { campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL, actionId: PROBE_ACTION,
    params: { note: '010C embedded projection', tag: 'MID', budget: 40 },
    expectedRevision: before.revision, idempotencyKey: 'mcp-ui-010c-embedded' };
  const executed = await callTool('action_execute', args);
  assert.equal(executed.ok, true, JSON.stringify(executed));
  const receipt = executed.data.receipt;
  const embedded = executed.data.uiView;
  assert.ok(embedded, 'action_execute 必须返回已提交权威 UI 投影');
  assert.equal(embedded.receiptId, receipt.id);
  assert.equal(embedded.revision, receipt.appliedRevision);
  assert.equal(embedded.asset.digest, receipt.uiAssetDigest);
  assert.equal(embedded.projection.configDigest, receipt.configDigest);
  assert.equal(embedded.viewData.receipt.id, receipt.id);
  assert.equal(typeof embedded.asset.html, 'string');

  const reread = await callTool('ui_view', { campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL,
    surface: PROBE_SURFACE, receiptId: receipt.id });
  assert.equal(reread.ok, true, JSON.stringify(reread));
  const { release: _release, ...rereadData } = reread.data;
  assert.deepEqual({ ...embedded }, { ...rereadData },
    '内嵌投影必须与按回执回读的权威投影完全一致（release 为 Worker 包装字段）');

  const replay = await callTool('action_execute', args);
  assert.equal(replay.ok, true, JSON.stringify(replay));
  assert.equal(replay.data.duplicate, true);
  assert.deepEqual({ ...replay.data.uiView }, { ...embedded }, '幂等重放必须返回同一权威投影');
  const after = (await callTool('state_read', { campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL })).data;
  assert.equal(after.revision, before.revision + 1);
  assert.equal(after.state.rng.cursor, before.state.rng.cursor, 'RNG cursor 不因投影优化改变');
});

test('MAPP-19 cached host resources and metadata stay byte-identical and env-isolated', async t => {
  const timed = await setup({ NOA_UI_TIMING: '1', NOA_MCP_APP_RESOURCE_URI: DYNAMIC_URI });
  t.after(timed.close);
  const first = await timed.rpc('resources/read', { uri: DYNAMIC_URI });
  const second = await timed.rpc('resources/read', { uri: DYNAMIC_URI });
  assert.equal(first.result.contents[0].text, second.result.contents[0].text,
    '重复 resources/read 必须返回同一份宿主字节');
  const timedList = await timed.rpc('tools/list');
  const timedView: any = timedList.result.tools.find((tool: any) => tool.name === 'ui_view');
  assert.equal(timedView._meta.ui.resourceUri, DYNAMIC_URI);
  assert.deepEqual({ ...timedView._meta.ui }, { resourceUri: DYNAMIC_URI, visibility: ['model', 'app'] });

  const plain = await setup();
  t.after(plain.close);
  const plainList = await plain.rpc('tools/list');
  const plainView: any = plainList.result.tools.find((tool: any) => tool.name === 'ui_view');
  assert.equal(plainView._meta.ui.resourceUri, RESOURCE_URI, '缓存不得跨部署 env 泄漏');
  const plainRead = await plain.rpc('resources/read', { uri: DYNAMIC_URI });
  assert.match(plainRead.result.contents[0].text, /const __noaTiming = false;/);
  assert.notEqual(plainRead.result.contents[0].text, first.result.contents[0].text);
});

test('MAPP-17 opt-in timing is observable without changing authority or tool contracts', async t => {
  const s = await setup({ NOA_UI_TIMING: '1', NOA_ACTION_PROFILE_RESPONSE: '1' }, prepareProbeCampaign);
  t.after(s.close);
  const callTool = async (name: string, args: Record<string, any>) => {
    const json = await s.rpc('tools/call', { name, arguments: args });
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  const bundle = probeBundle();
  for (const result of [
    await callTool('action_manage', { op: 'publishProgram', campaignId: PROBE_CAMPAIGN, program: bundle.program }),
    await callTool('action_manage', { op: 'activateProgram', campaignId: PROBE_CAMPAIGN, programId: bundle.program.programId, version: bundle.program.version }),
    await callTool('action_manage', { op: 'publishAsset', campaignId: PROBE_CAMPAIGN, asset: bundle.assetV1 }),
    await callTool('action_manage', { op: 'activateAsset', campaignId: PROBE_CAMPAIGN, assetId: bundle.assetV1.assetId, version: bundle.assetV1.version, surface: bundle.assetV1.surface }),
    await callTool('action_manage', { op: 'publishConfig', campaignId: PROBE_CAMPAIGN, config: bundle.configV1 }),
    await callTool('action_manage', { op: 'activateConfig', campaignId: PROBE_CAMPAIGN, actionId: bundle.configV1.actionId, version: bundle.configV1.version })
  ]) assert.equal(result.ok, true, JSON.stringify(result));

  const before = (await callTool('state_read', { campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL })).data.revision;
  const executed = await callTool('action_execute', {
    campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL, actionId: PROBE_ACTION,
    params: { note: '010B timing', tag: 'MID', budget: 40 },
    expectedRevision: before, idempotencyKey: 'mcp-ui-010b-timing'
  });
  assert.equal(executed.ok, true, JSON.stringify(executed));
  assert.equal(executed.data.receipt.appliedRevision, before + 1);
  assert.equal((await callTool('state_read', { campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL })).data.revision, before + 1);
  assert.equal((await callTool('state_read', { campaignId: PROBE_CAMPAIGN, worldlineId: PROBE_WL })).data.state.rng.cursor, 0);
  assert.ok(executed.data.profile, 'opt-in profile must be returned for isolated timing');
  assert.equal(Number.isFinite(executed.data.profile.workerTotal), true);
  for (const label of ['validation', 'authorityCheck', 'idempotencyCheck', 'configLoad', 'dependentReads',
    'stateComponentsMs', 'stateCollectionsMs', 'programTotal', 'effectsApply',
    'projectionAndResponseBuild', 'stateDiffStage', 'd1Commit', 'responseFinalize']) {
    assert.equal(typeof executed.data.profile[label], 'number', `${label} must be measured`);
  }

  const html = (await s.rpc('resources/read', { uri: DYNAMIC_URI }, null)).result.contents[0].text;
  assert.match(html, /const __noaTiming = true;/);
  assert.match(html, /NOA_TIMING/);
  assert.match(html, /ui\.click/);
  assert.match(html, /ui\.actionable/);
  assert.match(html, /outcome: 'rejected'/, 'guard-rejected clicks still emit the terminal marker');
  const interactiveHtml = (await s.rpc('resources/read', { uri: MCP_APP_INTERACTIVE_URI }, null)).result.contents[0].text;
  assert.match(interactiveHtml, /const __noaTiming = true;/);
  assert.match(interactiveHtml, /ui\.click/);
  assert.match(interactiveHtml, /ui\.actionable/);
  assert.match(interactiveHtml, /outcome: 'rejected'/, 'guard-rejected clicks still emit the terminal marker');

  const plain = await setup();
  t.after(plain.close);
  const plainHtml = (await plain.rpc('resources/read', { uri: DYNAMIC_URI }, null)).result.contents[0].text;
  assert.match(plainHtml, /const __noaTiming = false;/);
});
