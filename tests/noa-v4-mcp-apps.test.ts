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
const STATIC_URI = 'ui://noa/experiment/static/v1.html';
const STATIC_DOMAIN_URI = 'ui://noa/experiment/static-domain/v1.html';
const CONTROL_URI = 'ui://noa/experiment/control/v1.html';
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
