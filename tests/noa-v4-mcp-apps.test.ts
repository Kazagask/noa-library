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

const SITES = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'sites');
const OWNER = 'v4-mcp-apps-owner';
const RESOURCE_URI = 'ui://noa/host/v1.html';
const DYNAMIC_URI = 'ui://noa/host/v2.html';
const STATIC_URI = 'ui://noa/experiment/static/v2.html';
const STATIC_DOMAIN_URI = 'ui://noa/experiment/static-domain/v2.html';
const CONTROL_URI = 'ui://noa/experiment/control/v2.html';
const MIME_TYPE = 'text/html;profile=mcp-app';
const TEST_APP_DOMAIN = 'https://noa-app.example.test';

async function setup(envExtras: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'noa-v4-mcp-apps-'));
  const db = new D1Sqlite(join(dir, 'state.sqlite'));
  applyMigrations(db, SITES);
  const document = initialVault();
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
  assert.equal(tools.length, 37, 'MCP Apps 接入不得新增业务工具');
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
