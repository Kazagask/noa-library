import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { sha256, hashText } from '../packages/core/shared.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate, v4IndexKey } from '../apps/sites/src/storage-v3.js';
import { stateFromComponents } from '../apps/sites/src/state-core.js';
import { bundleDigest } from '../apps/sites/src/v5-migration.js';
import worker from '../apps/sites/src/worker.js';

const SITES = join(process.cwd(), 'apps', 'sites');
const OWNER = 'v5-migration-owner';
const CAMPAIGN = 'V5M';
const WL = 'wl-main';
const REVISION = 501;

async function environment(label: string) {
  const dir = mkdtempSync(join(tmpdir(), `noa-v5-migration-${label}-`));
  const db = new D1Sqlite(join(dir, 'state.sqlite'));
  applyMigrations(db, SITES);
  const document = initialVault();
  const base = structuredClone(document.campaigns.demo.lines[WL]);
  base.state = {
    ...base.state, docId: `state-${CAMPAIGN}-main`, worldId: CAMPAIGN, worldlineId: WL,
    revision: REVISION, updatedAt: '2026-12-22T00:00:00.000Z',
    rng: { algorithm: 'mulberry32', seed: 501, cursor: 5 },
    actors: { 'actor.a': { id: 'actor.a', name: '甲', skills: { observation: 40 }, unknownField: '不猜测' } },
    flags: { directorRules: { tone: '克制' } }
  };
  base.working = { ...base.working, campaignId: CAMPAIGN, worldlineId: WL, memoryRevision: 3 };
  base.manifest = { ...base.manifest, id: CAMPAIGN, title: 'V5 迁移验收', worldId: CAMPAIGN, worldlineId: WL };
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
  const manage = (op: string, args: Record<string, any> = {}) =>
    call('worldline_manage', { campaignId: CAMPAIGN, worldlineId: WL, op, ...args });
  return {
    dir, db, env, call, manage,
    close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); }
  };
}

async function publishSettingFixture(s: any) {
  const doc = {
    schema: 'noa-v4-library-document/v1', campaignId: CAMPAIGN, documentId: 'world-bible', kind: 'worldBible',
    version: 1, visibility: 'public', title: '世界书', content: { canon: '设定正文' }
  };
  const published = await s.manage('publishSettingDocument', { document: doc });
  assert.equal(published.ok, true, JSON.stringify(published));
  const template = {
    schema: 'noa-v4-worldline-template/v1', campaignId: CAMPAIGN, templateId: 'opening', version: 1,
    worldId: CAMPAIGN, title: '开局', approvedBy: 'author', approvedAt: '2026-12-22T00:00:00.000Z',
    settingRefs: {
      worldBible: { documentId: doc.documentId, version: 1, digest: published.data.digest },
      axioms: [], prehistory: [], archetypes: [], factions: [], secrets: []
    },
    requiredRefs: [],
    initial: {
      actors: {}, inventory: [], resources: {}, quests: [], flags: {}, extension: {},
      clock: { turn: 0, date: '', period: 'day' }, scene: '', pendingEvents: [],
      entities: [], relations: [], episodes: []
    }
  };
  const tmpl = await s.manage('publishTemplate', { template });
  assert.equal(tmpl.ok, true, JSON.stringify(tmpl));
  await s.db.prepare('INSERT INTO noa_v3_index VALUES (?,?,?,?)').bind(OWNER, 'v4.worldline.settingBinding',
    v4IndexKey(CAMPAIGN, WL),
    JSON.stringify({ campaignId: CAMPAIGN, worldlineId: WL, templateId: 'opening', version: 1, digest: tmpl.data.digest })
  ).run();
}

async function publishActionFixture(s: any) {
  const source = `globalThis.noaAction={run(ctx){ctx.emit({op:'set',path:'summary',value:'ok'});return {outcome:'OK'}}}`;
  const program = { schema: 'noa-v4-action-program/v1', programId: 'v5m.program', version: 1, language: 'javascript', source, digest: null };
  program.digest = sha256(source);
  const asset = {
    schema: 'noa-v4-ui-asset/v1', assetId: 'v5m.panel', version: 1, surface: 'v5m.surface',
    format: 'html-fragment', html: '<section data-noa-surface="v5m.surface">迁移</section>', bindings: []
  };
  const config = {
    schema: 'noa-v4-action-config/v1', actionId: 'v5m.action', version: 1, campaignId: CAMPAIGN,
    rule: {
      kind: 'noa-v4-action-program/v1',
      program: { programId: program.programId, version: 1, digest: program.digest },
      params: {}, stateScope: { reads: [], writes: ['summary'] }, limits: { maxEffects: 1 }
    },
    ui: { surface: asset.surface, assetId: asset.assetId, assetVersion: 1, assetDigest: sha256({ ...asset, digest: undefined }) }
  };
  for (const [op, args] of [
    ['publishProgram', { program }], ['activateProgram', { programId: program.programId, version: 1 }],
    ['publishAsset', { asset }], ['activateAsset', { assetId: asset.assetId, version: 1, surface: asset.surface }],
    ['publishConfig', { config }], ['activateConfig', { actionId: config.actionId, version: 1 }]
  ] as const) {
    const result = await s.call('action_manage', { campaignId: CAMPAIGN, op, ...args });
    assert.equal(result.ok, true, JSON.stringify(result));
  }
}

async function exportBundle(s: any) {
  const header = await s.manage('exportMigration');
  assert.equal(header.ok, true, JSON.stringify(header));
  const chunks: Buffer[] = [];
  for (let page = 0; page < header.data.pages; page++) {
    const part = await s.manage('exportMigration', { page });
    assert.equal(part.ok, true, JSON.stringify(part));
    chunks.push(Buffer.from(part.data.base64, 'base64'));
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

test('C2-01 dry-run is read-only and names every lossy omission', async t => {
  const s = await environment('dry');
  t.after(s.close);
  await publishSettingFixture(s);
  const before = await s.db.prepare('SELECT revision,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?').bind(OWNER, CAMPAIGN, WL).first();
  const dry = await s.manage('migrationDryRun');
  assert.equal(dry.ok, true, JSON.stringify(dry));
  assert.equal(dry.data.lossy, true);
  assert.equal(dry.data.counts.state.actors, 1);
  assert.equal(dry.data.omissions.some((item: any) => /schedules/.test(item.path)), true);
  assert.equal(dry.data.omissions.some((item: any) => /inventory/.test(item.path)), true);
  assert.equal(dry.data.omissions.every((item: any) => item.reason.length > 0), true);
  const after = await s.db.prepare('SELECT revision,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?').bind(OWNER, CAMPAIGN, WL).first();
  assert.deepEqual(after, before);
  const staged = await s.manage('migrationStatus');
  assert.equal(staged.data.staged.state, null);
});

test('C2-02 export covers all eight migration areas and staging is idempotent', async t => {
  const s = await environment('export');
  t.after(s.close);
  await publishSettingFixture(s);
  await publishActionFixture(s);
  const episode = {
    id: 'ep-migration', at: '2026-12-22T00:00:00.000Z', turn: REVISION + 1, title: '迁移章节',
    summary: '历史记忆', worldlineId: WL, entities: [], relationIds: [], knownBy: ['*'],
    sourceEventId: 'EV-MIGRATION', path: 'ep-migration.md', tags: [], confidence: 1
  };
  const recorded = await s.call('event_commit', {
    campaignId: CAMPAIGN, worldlineId: WL, eventId: 'EV-MIGRATION', expectedRevision: REVISION,
    idempotencyKey: 'MIG-EVENT-01', episodes: [episode]
  });
  assert.equal(recorded.ok, true, JSON.stringify(recorded));
  const bundle = await exportBundle(s);
  assert.equal(bundle.format, 'noa-v5-migration/v1');
  assert.equal(bundle.v5.actors['actor.a'].name, '甲');
  assert.equal(bundle.v5.noa.tone, '克制', '来自显式 flags.directorRules');
  assert.equal(bundle.action.actionProgram.length, 1);
  assert.equal(bundle.action.actionConfig.length, 1);
  assert.equal(bundle.action.uiAsset.length, 1);
  assert.equal(bundle.action.keys.actionActive.length, 1);
  assert.equal(bundle.setting.documents.length, 1);
  assert.equal(bundle.setting.templates.length, 1);
  assert.equal(bundle.setting.bindings.length, 1);
  assert.equal(bundle.memory.episodes.some((row: any) => row.id === episode.id), true);
  assert.equal(bundle.memory.events.length >= 1, true);
  assert.equal(bundle.memory.receipts.length >= 1, true);
  assert.equal(bundleDigest(bundle), bundle.digest);

  const staged = await s.manage('importMigration', { bundle, idempotencyKey: 'MIG-STAGE-01' });
  assert.equal(staged.ok, true, JSON.stringify(staged));
  const replay = await s.manage('importMigration', { bundle, idempotencyKey: 'MIG-STAGE-01' });
  assert.equal(replay.ok, true);
  assert.equal(replay.data.duplicate, true);
  const altered = structuredClone(bundle);
  altered.omissions.push({ path: 'test', reason: '测试不同摘要' });
  altered.digest = bundleDigest(altered);
  const conflict = await s.manage('importMigration', { bundle: altered, idempotencyKey: 'MIG-STAGE-02' });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.code, 'migration_conflict');
});

test('C2-03 isolated target restores bundle, activates V5 and rejects stale source authority', async t => {
  const source = await environment('source');
  const target = await environment('target');
  t.after(() => { source.close(); target.close(); });
  await publishSettingFixture(source);
  await publishActionFixture(source);
  const bundle = await exportBundle(source);

  const imported = await target.manage('importMigration', { bundle, idempotencyKey: 'MIG-TARGET-01' });
  assert.equal(imported.ok, true, JSON.stringify(imported));
  const activated = await target.manage('activateMigration', {
    idempotencyKey: 'MIG-TARGET-ACTIVATE', migrationId: 'mig-target-001'
  });
  assert.equal(activated.ok, true, JSON.stringify(activated));
  assert.equal(activated.data.receipt.op, 'v5_migration_activate');
  assert.equal(activated.data.revision, REVISION + 1);
  const revision = await target.db.prepare('SELECT revision,memory_revision,rng_cursor,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?').bind(OWNER,CAMPAIGN,WL).first();
  assert.equal(revision.revision,REVISION+1);
  assert.equal(revision.rng_cursor,5);
  assert.equal(revision.memory_revision,4);
  const current = await stateFromComponents(target.db,OWNER,{campaignId:CAMPAIGN,worldlineId:WL});
  assert.equal(revision.state_hash,hashText(JSON.stringify(current)));

  const status = await target.manage('migrationStatus');
  assert.equal(status.data.enabled, true);
  assert.equal(status.data.v5.migrationId, 'mig-target-001');

  const card = await target.call('state_read', { campaignId: CAMPAIGN, worldlineId: WL, section: 'actors', view: 'card', id: 'actor.a' });
  assert.equal(card.ok, true, JSON.stringify(card));
  assert.equal(card.data.card.skills.observation, 40);
  const catalog = await target.manage('listSettingDocuments', { viewer: 'gm' });
  assert.equal(catalog.ok, true, JSON.stringify(catalog));
  assert.equal(catalog.data.items[0].documentId, 'world-bible');
  const config = await target.call('action_manage', { campaignId: CAMPAIGN, op: 'readConfig', actionId: 'v5m.action' });
  assert.equal(config.ok, true, JSON.stringify(config));
  assert.equal(config.data.actionId, 'v5m.action');

  const replay = await target.manage('activateMigration', {
    idempotencyKey: 'MIG-TARGET-ACTIVATE', migrationId: 'mig-target-001'
  });
  assert.equal(replay.ok, true);
  assert.equal(replay.data.duplicate, true);

  const stagedSource = await source.manage('importMigration', { bundle, idempotencyKey: 'MIG-STALE-01' });
  assert.equal(stagedSource.ok, true, JSON.stringify(stagedSource));
  const bump = await source.call('runtime_execute', {
    campaignId: CAMPAIGN, worldlineId: WL, expectedRevision: REVISION,
    skill: 40, difficulty: 30, idempotencyKey: 'MIG-STALE-ROLL'
  });
  assert.equal(bump.ok, true, JSON.stringify(bump));
  const stale = await source.manage('activateMigration', {
    idempotencyKey: 'MIG-STALE-ACTIVATE', migrationId: 'mig-stale'
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'source_authority_stale');
});

test('FINAL migration scopes receipts before page limit and rejects foreign or unscoped imported receipts', async t => {
  const s = await environment('receipt-scope');
  t.after(s.close);
  const insert = async (campaign: string | null, i: number) => {
    const key = `scope-${campaign ?? 'unknown'}-${i}`;
    const body = { receipt: { id: key, eventId: key, worldlineId: WL, ...(campaign ? { campaignId: campaign } : {}) }, result: {} };
    await s.db.prepare('INSERT INTO noa_v3_tx VALUES (?,?,?,?,?,?,?,?)')
      .bind(OWNER, key, key, key, WL, i, '', JSON.stringify(body)).run();
    return body;
  };
  // Foreign receipts precede the valid receipt by more than the output limit.
  for (let i = 0; i < 251; i++) await insert('OTHER-CAMPAIGN', i);
  const unknown = await insert(null, 251);
  const own = await insert(CAMPAIGN, 252);
  const bundle = await exportBundle(s);
  assert.ok(bundle.memory.receipts.some((row: any) => row.receipt.id === own.receipt.id));
  assert.ok(bundle.memory.receipts.every((row: any) => row.receipt.campaignId === CAMPAIGN && row.receipt.worldlineId === WL));
  assert.ok(bundle.omissions.some((row: any) => row.path === 'memory/receipts'));
  for (const invalid of [unknown, { receipt: { ...own.receipt, campaignId: 'OTHER-CAMPAIGN' } }]) {
    const forged = structuredClone(bundle);
    forged.memory.receipts.push(invalid);
    forged.digest = bundleDigest(forged);
    const result = await s.manage('importMigration', { bundle: forged, idempotencyKey: 'SCOPE-INVALID' });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'migration_receipt_scope_mismatch');
  }
  const status = await s.manage('migrationStatus');
  assert.equal(status.data.staged.state, null);
});
