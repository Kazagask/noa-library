import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate, v4IndexKey } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';

const SITES = join(process.cwd(), 'apps', 'sites');
const OWNER = 'v4-ui-owner';
const GODS = 'GODS';
const WL = 'wl-main';
const SURFACE = 'gods.match';
const ASSET_ID = 'gods.match.panel';

const ASSET_V1 = {
  schema: 'noa-v4-ui-asset/v1', assetId: ASSET_ID, version: 1, surface: SURFACE, format: 'html-fragment',
  html: '<section data-noa-surface="gods.match" data-asset-version="1"><span data-noa-bind="match.score.player">0</span></section>',
  bindings: [{ id: 'playerScore', path: 'match.score.player', label: '我方得分' }]
};
const ASSET_V2 = {
  ...ASSET_V1, version: 2,
  html: '<section data-noa-surface="gods.match" data-asset-version="2"><span data-noa-bind="match.score.player">0</span></section>'
};

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'noa-v4-ui-manage-'));
  const db = new D1Sqlite(join(dir, 'state.sqlite'));
  applyMigrations(db, SITES);
  const document = initialVault();
  const base = document.campaigns.demo.lines['wl-main'];
  const snapshot = structuredClone(base);
  snapshot.state = {
    ...snapshot.state, docId: `state-${GODS}-main`, campaignId: GODS, worldlineId: WL,
    revision: 1, updatedAt: '2026-12-09T00:00:00.000Z', extension: {}
  };
  snapshot.working = { ...snapshot.working, campaignId: GODS, worldlineId: WL, memoryRevision: 0 };
  snapshot.manifest = { ...snapshot.manifest, id: GODS, title: 'GODS', worldId: 'gods' };
  document.campaigns[GODS] = { manifest: snapshot.manifest, lines: { [WL]: snapshot } };
  await promoteVault(db, OWNER, { dryRun: false }, null, document);
  await promoteV3AndActivate(db, OWNER, document, { frozen: false });
  const env = { DB: db, NOA_REPAIR_OWNER: OWNER, NOA_REPAIR_SECRET: 'v4-ui-secret' };

  let id = 0;
  const invoke = async (caller: string | null, name: string, args: Record<string, any>) => {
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
      method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': OWNER },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/list', params: {} })
    });
    const json: any = await (await worker.fetch(request, env, {})).json();
    return json.result.tools;
  };
  // Fresh id sequence emulates a later GM session; all state comes from D1.
  const freshSession = () => {
    let sessionId = 0;
    return (name: string, args: Record<string, any> = {}) => {
      const request = new Request('https://sites.local/mcp', {
        method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': OWNER },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++sessionId, method: 'tools/call', params: { name, arguments: args } })
      });
      return worker.fetch(request, env, {}).then(res => res.json()).then((json: any) =>
        json.result?.content ? JSON.parse(json.result.content[0].text) : json);
    };
  };
  const count = async (sql: string, ...params: any[]) => (await db.prepare(sql).bind(...params).first()).n;
  return {
    db, env, listTools, freshSession, count,
    call: (name: string, args: Record<string, any> = {}) => invoke(OWNER, name, args),
    callAs: (caller: string | null, name: string, args: Record<string, any> = {}) => invoke(caller, name, args),
    close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); }
  };
}

const manage = (s: any, op: string, extra: Record<string, any> = {}) =>
  s.call('ui_manage', { campaignId: GODS, op, ...extra });

test('UIM-01 ui_manage is registered as an owner-scoped management entry', async t => {
  const s = await setup();
  t.after(s.close);
  const tools = await s.listTools();
  const tool: any = tools.find((entry: any) => entry.name === 'ui_manage');
  assert.ok(tool, 'ui_manage 必须出现在 tools/list');
  assert.deepEqual(tool.inputSchema.required, ['campaignId', 'op']);
  assert.deepEqual(tool.inputSchema.properties.op.enum, ['publishAsset', 'activateAsset', 'listAssets', 'readAsset']);
  assert.equal(tool.annotations.readOnlyHint, false);
  const denied = await s.callAs('player', 'ui_manage', { campaignId: GODS, op: 'listAssets' });
  assert.equal(denied.ok, false);
  assert.equal(denied.code, 'permission_denied');
});

test('UIM-02 GM publishes, activates, reads and reuses dynamic HTML UI across sessions', async t => {
  const s = await setup();
  t.after(s.close);
  const published = await manage(s, 'publishAsset', { asset: ASSET_V1 });
  assert.equal(published.ok, true, JSON.stringify(published));
  assert.equal(published.data.duplicate, false);

  const beforeActivation = await manage(s, 'readAsset', { surface: SURFACE, active: true });
  assert.equal(beforeActivation.ok, false);
  assert.equal(beforeActivation.code, 'ui_asset_not_active');

  const activated = await manage(s, 'activateAsset', { assetId: ASSET_ID, version: 1, surface: SURFACE });
  assert.equal(activated.ok, true, JSON.stringify(activated));

  const laterSession = s.freshSession();
  const active = await laterSession('ui_manage', { campaignId: GODS, op: 'readAsset', surface: SURFACE, active: true });
  assert.equal(active.ok, true, JSON.stringify(active));
  assert.equal(active.data.asset.assetId, ASSET_ID);
  assert.equal(active.data.asset.version, 1);
  assert.equal(active.data.asset.digest, published.data.digest);
  assert.match(active.data.asset.html, /data-asset-version="1"/);
  assert.deepEqual(active.data.active, { assetId: ASSET_ID, version: 1, surface: SURFACE, digest: published.data.digest, at: activated.data.at });
  assert.equal(active.data.activeKey, v4IndexKey(GODS, SURFACE));
  assert.equal(active.data.readOnly, true);

  const exact = await manage(s, 'readAsset', { assetId: ASSET_ID, version: 1, surface: SURFACE });
  assert.equal(exact.ok, true, JSON.stringify(exact));
  assert.equal(exact.data.asset.html, active.data.asset.html);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_index WHERE owner_id=? AND kind=? AND key=?', OWNER, 'v4.ui.asset', v4IndexKey(GODS, ASSET_ID, 1)), 1);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_index WHERE owner_id=? AND kind=? AND key=?', OWNER, 'v4.ui.active', v4IndexKey(GODS, SURFACE)), 1);
});

test('UIM-03 updates are immutable versions; invalid and cross-scope writes are rejected', async t => {
  const s = await setup();
  t.after(s.close);
  const v1 = await manage(s, 'publishAsset', { asset: ASSET_V1 });
  assert.equal(v1.ok, true, JSON.stringify(v1));
  const replay = await manage(s, 'publishAsset', { asset: ASSET_V1 });
  assert.equal(replay.ok, true);
  assert.equal(replay.data.duplicate, true);
  assert.equal(replay.data.digest, v1.data.digest);

  const immutable = await manage(s, 'publishAsset', { asset: { ...ASSET_V1, html: ASSET_V2.html } });
  assert.equal(immutable.ok, false);
  assert.equal(immutable.code, 'asset_version_conflict');

  const scripted = await manage(s, 'publishAsset', { asset: { ...ASSET_V2, html: '<script>alert(1)</script>' } });
  assert.equal(scripted.ok, false);
  assert.equal(scripted.code, 'invalid_arguments');

  const v2 = await manage(s, 'publishAsset', { asset: ASSET_V2 });
  assert.equal(v2.ok, true, JSON.stringify(v2));
  const activated = await manage(s, 'activateAsset', { assetId: ASSET_ID, version: 2, surface: SURFACE });
  assert.equal(activated.ok, true, JSON.stringify(activated));
  const current = await manage(s, 'readAsset', { surface: SURFACE, active: true });
  assert.equal(current.ok, true, JSON.stringify(current));
  assert.equal(current.data.asset.version, 2);
  assert.match(current.data.asset.html, /data-asset-version="2"/);

  const listed = await manage(s, 'listAssets');
  assert.equal(listed.ok, true, JSON.stringify(listed));
  assert.deepEqual(listed.data.items.map((item: any) => item.version).sort(), [1, 2]);

  const wrongSurface = await manage(s, 'activateAsset', { assetId: ASSET_ID, version: 2, surface: 'other.surface' });
  assert.equal(wrongSurface.ok, false);
  assert.equal(wrongSurface.code, 'scope_mismatch');
  const missing = await manage(s, 'readAsset', { assetId: ASSET_ID, version: 99, surface: SURFACE });
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 'ui_asset_not_found');
});

test('UIM-04 same version with a different assetId is a real activation switch', async t => {
  const s = await setup();
  t.after(s.close);
  const first = { ...ASSET_V1, assetId: 'panel.a' };
  const second = { ...ASSET_V1, assetId: 'panel.b' };
  const publishedA = await manage(s, 'publishAsset', { asset: first });
  const activatedA = await manage(s, 'activateAsset', { assetId: first.assetId, version: 1, surface: SURFACE });
  const publishedB = await manage(s, 'publishAsset', { asset: second });
  assert.equal(publishedA.ok, true, JSON.stringify(publishedA));
  assert.equal(activatedA.ok, true, JSON.stringify(activatedA));
  assert.equal(publishedB.ok, true, JSON.stringify(publishedB));
  assert.notEqual(publishedB.data.digest, publishedA.data.digest);

  const switched = await manage(s, 'activateAsset', { assetId: second.assetId, version: 1, surface: SURFACE });
  assert.equal(switched.ok, true, JSON.stringify(switched));
  assert.equal(switched.data.duplicate, false);
  const current = await manage(s, 'readAsset', { surface: SURFACE, active: true });
  assert.equal(current.ok, true, JSON.stringify(current));
  assert.equal(current.data.asset.assetId, second.assetId);
  assert.equal(current.data.asset.digest, publishedB.data.digest);

  const replay = await manage(s, 'activateAsset', { assetId: second.assetId, version: 1, surface: SURFACE });
  assert.equal(replay.ok, true);
  assert.equal(replay.data.duplicate, true);
});
