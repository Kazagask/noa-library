import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import '../apps/sites/src/shared-hash.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';

const SITES = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'sites');
const OWNER = 'v4-mcp-apps-owner';
const RESOURCE_URI = 'ui://noa/host/v1.html';
const MIME_TYPE = 'text/html;profile=mcp-app';

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'noa-v4-mcp-apps-'));
  const db = new D1Sqlite(join(dir, 'state.sqlite'));
  applyMigrations(db, SITES);
  const document = initialVault();
  await promoteVault(db, OWNER, { dryRun: false }, null, document);
  await promoteV3AndActivate(db, OWNER, document, { frozen: false });
  const env = { DB: db, NOA_REPAIR_OWNER: OWNER };
  let id = 0;
  const rpc = async (method: string, params: Record<string, any> = {}, caller: string | null = OWNER) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (caller) headers['oai-authenticated-user-id'] = caller;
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
  assert.equal(view._meta['ui/resourceUri'], RESOURCE_URI);
  assert.equal(view._meta['openai/outputTemplate'], RESOURCE_URI);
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
