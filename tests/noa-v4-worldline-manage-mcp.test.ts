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
const OWNER = 'epic-mcp-owner';
const CAMPAIGN = 'EPIC';
const SOURCE = 'wl-main';
const TARGET = 'wl-epic-2';
const WORLD_ID = 'EPIC-WORLD';

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'noa-v4-worldline-mcp-'));
  const db = new D1Sqlite(join(dir, 'state.sqlite'));
  applyMigrations(db, SITES);
  const document = initialVault();
  const base = structuredClone(document.campaigns.demo.lines['wl-main']);
  base.state = {
    ...base.state, docId: `state-${CAMPAIGN}-main`, campaignId: CAMPAIGN, worldlineId: SOURCE,
    revision: 9, worldId: WORLD_ID, updatedAt: '2026-12-09T00:00:00.000Z',
    rng: { algorithm: 'mulberry32', seed: 1234, cursor: 7 },
    flags: { worldBible: 'legacy', secretRevealed: true },
    extension: { v4: { revealedSecrets: ['SECRET-FATE'] } }
  };
  base.working = { ...base.working, campaignId: CAMPAIGN, worldlineId: SOURCE, memoryRevision: 4 };
  base.manifest = { ...base.manifest, id: CAMPAIGN, title: '史诗篇', worldId: WORLD_ID };
  document.campaigns[CAMPAIGN] = { manifest: base.manifest, lines: { [SOURCE]: base } };
  await promoteVault(db, OWNER, { dryRun: false }, null, document);
  await promoteV3AndActivate(db, OWNER, document, { frozen: false });
  const env = { DB: db, NOA_REPAIR_OWNER: OWNER, NOA_REPAIR_SECRET: 'worldline-mcp-secret' };
  let id = 0;
  const callAs = async (caller: string | null, name: string, args: Record<string, any> = {}, sessionId = () => ++id) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (caller) headers['oai-authenticated-user-id'] = caller;
    const request = new Request('https://sites.local/mcp', {
      method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: sessionId(), method: 'tools/call', params: { name, arguments: args } })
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
  const freshSession = () => {
    let sid = 0;
    return (name: string, args: Record<string, any> = {}) => callAs(OWNER, name, args, () => ++sid);
  };
  return {
    db, env, listTools, freshSession,
    call: (name: string, args: Record<string, any> = {}) => callAs(OWNER, name, args),
    callAs, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); }
  };
}

async function publishFixture(s: any) {
  const worldBible = {
    schema: 'noa-v4-library-document/v1', campaignId: CAMPAIGN, documentId: 'world-bible', kind: 'worldBible',
    version: 1, visibility: 'public', title: '世界书', content: { canon: '星门尚未开启' }
  };
  const secret = {
    schema: 'noa-v4-library-document/v1', campaignId: CAMPAIGN, documentId: 'secret-fate', kind: 'secrets',
    version: 1, visibility: 'gm', title: '命运秘密', content: { text: '星门由守夜人开启' }
  };
  const docs: Record<string, any> = {};
  for (const document of [worldBible, secret]) {
    const result = await s.call('worldline_manage', { campaignId: CAMPAIGN, op: 'publishSettingDocument', document });
    assert.equal(result.ok, true, JSON.stringify(result));
    docs[document.kind] = { documentId: document.documentId, version: 1, digest: result.data.digest };
  }
  const template = {
    schema: 'noa-v4-worldline-template/v1', campaignId: CAMPAIGN, templateId: 'epic-opening', version: 1,
    worldId: WORLD_ID, title: '史诗篇开局', approvedBy: 'epic-author', approvedAt: '2026-12-09T00:00:00.000Z',
    settingRefs: {
      worldBible: docs.worldBible, axioms: [], prehistory: [], archetypes: [], factions: [], secrets: [docs.secrets]
    },
    requiredRefs: [
      { kind: 'libraryDoc', key: v4IndexKey(CAMPAIGN, 'world-bible', 1), version: 1, digest: docs.worldBible.digest },
      { kind: 'libraryDoc', key: v4IndexKey(CAMPAIGN, 'secret-fate', 1), version: 1, digest: docs.secrets.digest }
    ],
    initial: {
      actors: { NOA: { name: '诺娅', tag: 'STAR', skills: { GODS: 50 } } },
      inventory: [], resources: { essence: 10 }, quests: [{ id: 'Q-OPEN', title: '开启星门之前' }],
      flags: { opening: true }, extension: { v4: { revealedSecrets: [] } },
      clock: { turn: 0, date: '', period: 'day' }, scene: '星门前夜', pendingEvents: [],
      entities: [], relations: [], episodes: []
    }
  };
  const published = await s.call('worldline_manage', { campaignId: CAMPAIGN, op: 'publishTemplate', template });
  assert.equal(published.ok, true, JSON.stringify(published));
  return published.data;
}

test('WM-01 worldline_manage is registered and owner-scoped', async t => {
  const s = await setup();
  t.after(s.close);
  const tools = await s.listTools();
  const tool: any = tools.find((entry: any) => entry.name === 'worldline_manage');
  assert.ok(tool, 'worldline_manage 必须出现在 tools/list');
  assert.deepEqual(tool.inputSchema.required, ['op']);
  assert.deepEqual(tool.inputSchema.properties.op.enum, [
    'publishSettingDocument', 'publishTemplate', 'saveSettingDocument', 'deleteSettingDocument', 'saveTemplate', 'deleteTemplate', 'readTemplate', 'listTemplates', 'restart', 'readSetting',
    'worldList', 'worldCard', 'listWorldlines', 'worldlineCard', 'listSettingDocuments', 'readSettingDocument',
    'migrationDryRun', 'exportMigration', 'importMigration', 'activateMigration', 'migrationStatus'
  ]);
  assert.equal(tool.annotations.readOnlyHint, false);
  const denied = await s.callAs('player', 'worldline_manage', { campaignId: CAMPAIGN, op: 'listTemplates' });
  assert.equal(denied.ok, false);
  assert.equal(denied.code, 'permission_denied');
});

test('WM-02 restart runs end-to-end through MCP with anti-spoiler, scope, idempotency and recovery', async t => {
  const s = await setup();
  t.after(s.close);
  const template = await publishFixture(s);
  const restartArgs = {
    campaignId: CAMPAIGN, worldlineId: TARGET, op: 'restart', templateId: template.templateId,
    templateVersion: template.version, templateDigest: template.digest,
    idempotencyKey: 'epic-restart-001', rngSeed: 42
  };
  const created = await s.call('worldline_manage', restartArgs);
  assert.equal(created.ok, true, JSON.stringify(created));
  assert.equal(created.data.receipt.op, 'worldline_restart');
  assert.equal(created.data.rngCursor, 0);

  const gm = await s.call('worldline_manage', { campaignId: CAMPAIGN, worldlineId: TARGET, op: 'readSetting', viewer: 'gm' });
  const player = await s.call('worldline_manage', { campaignId: CAMPAIGN, worldlineId: TARGET, op: 'readSetting', viewer: 'player' });
  assert.equal(gm.ok, true, JSON.stringify(gm));
  assert.equal(player.ok, true, JSON.stringify(player));
  assert.equal(gm.data.sections.worldBible[0].content.canon, '星门尚未开启');
  assert.equal(gm.data.sections.secrets.length, 1);
  assert.equal(player.data.sections.secrets.length, 0);

  const wrongScope = await s.call('worldline_manage', { campaignId: 'OTHER', worldlineId: TARGET, op: 'readSetting', viewer: 'gm' });
  assert.equal(wrongScope.ok, false);
  assert.equal(wrongScope.code, 'scope_not_found');

  const replay = await s.call('worldline_manage', restartArgs);
  assert.equal(replay.ok, true, JSON.stringify(replay));
  assert.equal(replay.data.duplicate, true);
  assert.equal(replay.data.receipt.id, created.data.receipt.id);

  const later = s.freshSession();
  const recovered = await later('session_recover', { campaignId: CAMPAIGN, worldlineId: TARGET, limit: 8 });
  assert.equal(recovered.ok, true, JSON.stringify(recovered));
  assert.equal(recovered.data.stateRevision, 1);
  assert.equal(recovered.data.campaignId, CAMPAIGN);
  assert.equal(recovered.data.worldlineId, TARGET);
  assert.equal(recovered.data.recentReceipts.some((receipt: any) => receipt.id === created.data.receipt.id), true);
});
