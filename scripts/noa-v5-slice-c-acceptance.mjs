#!/usr/bin/env node
/**
 * NOA-V5-AKASHA-001 Slice C isolated acceptance.
 *
 * Real Worker MCP JSON-RPC over temporary SQLite databases. Never touches
 * SAVE-481, DEMO, formal campaign state, production or any hosted environment.
 * Hosted E2E is only attempted when an explicitly authorized isolated test
 * scope is supplied through environment variables; otherwise it is BLOCKED.
 */
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import '../apps/sites/src/shared-hash.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';

const ROOT = resolve(import.meta.dirname, '..');
const SITES = join(ROOT, 'apps', 'sites');
const OUT = join(ROOT, 'reports', 'noa-v5-slice-c-acceptance.json');
const OWNER = 'v5-slice-c-acceptance';
const CAMPAIGN = 'V5C';
const MAIN = 'wl-main';
const ALT = 'wl-alt';
const REVISION = 711;
const LONG_TEXT = '世界书超长文档·' + '星门、异火与命运交错，设定持续展开。'.repeat(1800);
const SOURCE_COMMIT = process.env.NOA_V5_SOURCE_COMMIT ?? null;
const checks = [];
const record = (name, pass, details = {}) => checks.push({ name, pass: Boolean(pass), ...details });

function v5Fixture() {
  return {
    actors: {
      'actor.a': { id: 'actor.a', name: '甲', status: 'active', location: { spaceId: 'space.s' }, goals: ['初始目标'] },
      'actor.b': { id: 'actor.b', name: '乙', status: 'active' }
    },
    factions: { 'faction.f': { id: 'faction.f', name: '势力', treasury: 100, headquartersId: 'space.s' } },
    spaces: { 'space.s': { id: 'space.s', name: '空间', status: 'active' } },
    noa: { rules: '导演规则' },
    clocks: { main: { id: 'main', name: '主时钟', now: 10, unit: 'day' } },
    schedules: { 'sched.heal': { id: 'sched.heal', clockId: 'main', ownerRef: 'actor.a', dueAt: 12, status: 'scheduled', description: '治疗检查' } }
  };
}

async function environment(label, v5Enabled = true) {
  const dir = mkdtempSync(join(tmpdir(), `noa-v5-slice-c-${label}-`));
  const db = new D1Sqlite(join(dir, 'state.sqlite'));
  applyMigrations(db, SITES);
  const document = initialVault();
  const lines = {};
  for (const worldlineId of [MAIN, ALT]) {
    const base = structuredClone(document.campaigns.demo.lines['wl-main']);
    base.state = {
      ...base.state, docId: `state-${CAMPAIGN}-${worldlineId}`, worldId: CAMPAIGN, worldlineId,
      revision: REVISION, updatedAt: '2026-12-22T00:00:00.000Z',
      rng: { algorithm: 'mulberry32', seed: 711, cursor: 11 },
      ...(v5Enabled ? { v5: v5Fixture() } : {})
    };
    base.working = { ...base.working, campaignId: CAMPAIGN, worldlineId, memoryRevision: 6 };
    base.manifest = {
      ...base.manifest, id: CAMPAIGN, title: 'V5 Slice C 验收', worldId: CAMPAIGN, worldlineId,
      ...(v5Enabled ? { v5: { enabled: true, migrationId: 'fixture-slice-c', enabledAtRevision: REVISION } } : {})
    };
    lines[worldlineId] = base;
  }
  document.campaigns = { [CAMPAIGN]: { manifest: lines[MAIN].manifest, lines } };
  document.active = { campaignId: CAMPAIGN, worldlineId: MAIN };
  await promoteVault(db, OWNER, { dryRun: false }, null, document);
  await promoteV3AndActivate(db, OWNER, document, { frozen: false });
  const env = { DB: db, NOA_REPAIR_OWNER: OWNER, NOA_ALLOW_LEGACY_GOVERNANCE: '0' };
  let id = 0;
  const callRaw = async (name, args = {}) => {
    const request = new Request('https://sites.local/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': OWNER },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })
    });
    const text = await (await worker.fetch(request, env, {})).text();
    const json = JSON.parse(text);
    return { rawBytes: text.length, payload: json.result?.content ? JSON.parse(json.result.content[0].text) : json };
  };
  const call = async (name, args = {}) => (await callRaw(name, args)).payload;
  const manage = (op, args = {}) => call('worldline_manage', {
    campaignId: CAMPAIGN, worldlineId: args.worldlineId ?? MAIN, op, ...args
  });
  const read = (worldlineId, args = {}) => call('state_read', { campaignId: CAMPAIGN, worldlineId, ...args });
  const row = (sql, ...params) => db.prepare(sql).bind(...params).first();
  const all = async (sql, ...params) => (await db.prepare(sql).bind(...params).all()).results;
  return {
    dir, db, env, call, callRaw, manage, read, row, all,
    close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); }
  };
}

const sha = value => createHash('sha256').update(`${typeof value}:${String(value)}`).digest('hex');
async function publishSetting(s, worldlineIds) {
  const doc = {
    schema: 'noa-v4-library-document/v1', campaignId: CAMPAIGN, documentId: 'long-bible', kind: 'worldBible',
    version: 1, visibility: 'public', title: '超长世界书', content: { chapter: LONG_TEXT }
  };
  const published = await s.manage('publishSettingDocument', { document: doc });
  if (!published.ok) throw new Error(JSON.stringify(published));
  const template = {
    schema: 'noa-v4-worldline-template/v1', campaignId: CAMPAIGN, templateId: 'shared-opening', version: 1,
    worldId: CAMPAIGN, title: '共享开局模板', approvedBy: 'author', approvedAt: '2026-12-22T00:00:00.000Z',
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
  if (!tmpl.ok) throw new Error(JSON.stringify(tmpl));
  for (const worldlineId of worldlineIds) {
    await s.db.prepare('INSERT INTO noa_v3_index VALUES (?,?,?,?)').bind(OWNER, 'v4.worldline.settingBinding',
      `${sha(CAMPAIGN)}:${sha(worldlineId)}`,
      JSON.stringify({ campaignId: CAMPAIGN, worldlineId, templateId: 'shared-opening', version: 1, digest: tmpl.data.digest })
    ).run();
  }
  return { documentId: doc.documentId, digest: published.data.digest, templateDigest: tmpl.data.digest };
}

async function exportBundle(s) {
  const header = await s.manage('exportMigration');
  if (!header.ok) throw new Error(JSON.stringify(header));
  const chunks = [];
  for (let page = 0; page < header.data.pages; page++) {
    const part = await s.manage('exportMigration', { page });
    if (!part.ok) throw new Error(JSON.stringify(part));
    chunks.push(Buffer.from(part.data.base64, 'base64'));
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

let source, target;
try {
  source = await environment('source');
  target = await environment('target', false);
  const setting = await publishSetting(source, [MAIN, ALT]);

  // C1: progressive world card without full assembly.
  const worlds = await source.manage('worldList', { limit: 10 });
  const seen = [];
  const originalPrepare = source.db.prepare.bind(source.db);
  source.db.prepare = sql => { seen.push(String(sql)); return originalPrepare(sql); };
  const card = await source.manage('worldCard');
  source.db.prepare = originalPrepare;
  record('C1_world_card_no_full_assembly', worlds.ok && card.ok
    && card.data.entries.length === 4
    && !seen.some(sql => sql.includes('noa_v3_collection_item'))
    && !seen.some(sql => sql.includes('v4.worldline.library')),
  { entries: card.data?.entries?.map(entry => entry.id), statements: seen.length });

  // PERF-01: record A/B payload sizes honestly; no preset benefit is assumed.
  const cardRaw = await source.callRaw('worldline_manage', { campaignId: CAMPAIGN, worldlineId: MAIN, op: 'worldCard' });
  const fullRaw = await source.callRaw('worldline_manage', { campaignId: CAMPAIGN, worldlineId: MAIN, op: 'readSetting', viewer: 'gm' });
  record('PERF-01_world_card_ab', cardRaw.payload.ok && fullRaw.payload.ok, {
    worldCardBytes: cardRaw.rawBytes,
    fullSettingBytes: fullRaw.rawBytes,
    ratio: cardRaw.rawBytes ? Number((fullRaw.rawBytes / cardRaw.rawBytes).toFixed(2)) : null,
    note: 'A=worldCard 元数据入口；B=readSetting 全量设定正文；仅记录实测，不预设收益。'
  });

  const catalog = await source.manage('listSettingDocuments', { worldlineId: MAIN, viewer: 'gm' });
  const chunks = [];
  let cursor = null;
  let maxBytes = 0;
  for (let page = 0; page < 200; page++) {
    const out = await source.manage('readSettingDocument', {
      worldlineId: MAIN, documentId: setting.documentId, documentVersion: 1,
      documentDigest: setting.digest, view: 'value', path: '/chapter', maxBytes: 8000,
      ...(cursor ? { cursor } : {})
    });
    if (!out.ok) { record('C1_long_setting_document_paging', false, { code: out.code, message: out.message }); break; }
    chunks.push(out.data.value);
    maxBytes = Math.max(maxBytes, out.data.slice.bytes);
    cursor = out.data.nextCursor;
    if (!cursor) break;
  }
  record('C1_long_setting_document_paging', catalog.ok && cursor === null && chunks.join('') === LONG_TEXT && maxBytes < 8000,
    { pages: chunks.length, maxBytes, totalBytes: Buffer.byteLength(LONG_TEXT, 'utf8') });

  // C4: two worldlines share one setting version and evolve independently.
  const beforeAlt = await source.read(ALT, { section: 'actors', view: 'card', id: 'actor.a' });
  const mutate = await source.call('state_commit', {
    campaignId: CAMPAIGN, worldlineId: MAIN, expectedRevision: REVISION, idempotencyKey: 'V5C-INDEPENDENT-01',
    operations: [
      { op: 'set', section: 'actors', id: 'actor.a', path: '/name', value: '甲·改' },
      { op: 'set', section: 'factions', id: 'faction.f', path: '/treasury', value: 77 },
      { op: 'set', section: 'spaces', id: 'space.s', path: '/status', value: 'active-locked' }
    ]
  });
  const afterMain = await source.read(MAIN, { section: 'actors', view: 'card', id: 'actor.a' });
  const afterAlt = await source.read(ALT, { section: 'actors', view: 'card', id: 'actor.a' });
  const expectedKey = `${sha(CAMPAIGN)}:${sha(setting.documentId)}:${sha(1)}`;
  const settingDoc = await source.row('SELECT value FROM noa_v3_index WHERE owner_id=? AND kind=? AND key=?',
    OWNER, 'v4.worldline.library', expectedKey);
  const resume = await source.call('session_bootstrap', { campaignId: CAMPAIGN, worldlineId: MAIN, viewer: 'gm', resume: true });
  record('C4_independent_evolution_and_resume', mutate.ok && afterMain.data.card.name === '甲·改'
    && afterAlt.data.card.name === beforeAlt.data.card.name
    && JSON.parse(settingDoc.value).content.chapter === LONG_TEXT
    && resume.ok && resume.data.state.revision === REVISION + 1,
  { main: afterMain.data?.card?.name, alt: afterAlt.data?.card?.name, resumeRevision: resume.data?.state?.revision });

  // C2: export, stage and restore into an isolated target environment.
  const bundle = await exportBundle(source);
  const importResult = await target.manage('importMigration', { bundle, idempotencyKey: 'V5C-IMPORT-01' });
  const activate = await target.manage('activateMigration', { idempotencyKey: 'V5C-ACTIVATE-01', migrationId: 'v5c-target', enforceSourceRevision: false });
  const targetActor = await target.read(MAIN, { section: 'actors', view: 'card', id: 'actor.a' });
  const targetSetting = await target.manage('listSettingDocuments', { worldlineId: MAIN, viewer: 'gm' });
  record('C2_target_restore_and_activation', importResult.ok && activate.ok
    && targetActor.ok && targetActor.data.card.name === '甲·改'
    && targetSetting.ok && targetSetting.data.items[0].documentId === setting.documentId,
  { digest: bundle.digest, omitted: bundle.omissions.length, targetRevision: activate.data?.revision, crossEnvironment: true, sourceRevisionEnforced: false, importCode: importResult.code, activateCode: activate.code, actor: targetActor.data?.card?.name, actorCode: targetActor.code, settingCode: targetSetting.code });

  // Zero side effects and no legacy graph authority in V5 business reads.
  const fingerprint = async s => ({
    rev: await s.row('SELECT revision,memory_revision,rng_cursor,state_hash FROM noa_v3_revision WHERE owner_id=? ORDER BY campaign_id,worldline_id', OWNER),
    items: JSON.stringify(await s.all('SELECT collection_id,item_key,digest,revision FROM noa_v3_collection_item WHERE owner_id=? ORDER BY 1,2,3', OWNER)),
    docs: await s.row('SELECT count(*) AS n FROM noa_v3_doc WHERE owner_id=?', OWNER)
  });
  const before = await fingerprint(source);
  await source.read(MAIN, { section: 'actors', view: 'list' });
  await source.manage('worldlineCard', { worldlineId: MAIN });
  await source.manage('readSettingDocument', {
    worldlineId: MAIN, documentId: setting.documentId, documentVersion: 1, documentDigest: setting.digest, view: 'meta'
  });
  const after = await fingerprint(source);
  const legacyWrite = await source.call('event_commit', {
    campaignId: CAMPAIGN, worldlineId: MAIN, eventId: 'V5C-LEGACY', expectedRevision: REVISION + 1,
    idempotencyKey: 'V5C-LEGACY-01', statePatch: { actors: { 'actor.a': { name: '注入' } } }
  });
  record('C4_read_zero_side_effects_and_no_legacy_authority',
    JSON.stringify(before) === JSON.stringify(after) && !legacyWrite.ok
    && ['legacy_write_rejected', 'unsupported_state_field', 'invalid_patch', 'v5_legacy_write_rejected', 'v5_operations_required'].includes(legacyWrite.code),
  { legacyCode: legacyWrite.code });

  // C3 tool surface and hosted E2E status.
  const listRequest = new Request('https://sites.local/mcp', {
    method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': OWNER },
    body: JSON.stringify({ jsonrpc: '2.0', id: 999, method: 'tools/list', params: {} })
  });
  const tools = (await (await worker.fetch(listRequest, source.env, {})).json()).result.tools;
  record('C3_tool_surface_unchanged', tools.length === 38, { tools: tools.length });

  const hosted = {
    status: 'BLOCKED',
    reason: '没有经授权的隔离测试世界线托管 MCP 端点、owner 身份与会话凭据；未接触正式环境。',
    requiredEnv: ['NOA_V5_HOSTED_MCP_URL', 'NOA_V5_HOSTED_OWNER', 'NOA_V5_HOSTED_CAMPAIGN',
      'NOA_V5_HOSTED_WORLDLINE', 'NOA_V5_HOSTED_ISOLATION_TOKEN'],
    attempted: false
  };
  const hasHosted = hosted.requiredEnv.every(name => process.env[name]);
  if (hasHosted) {
    const endpoint = process.env.NOA_V5_HOSTED_MCP_URL;
    const headers = { 'content-type': 'application/json', 'authorization': `Bearer ${process.env.NOA_V5_HOSTED_ISOLATION_TOKEN}` };
    const callHosted = async (name, args) => {
      const response = await fetch(endpoint, { method: 'POST', headers,
        body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }) });
      const json = await response.json();
      return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
    };
    let id = 0;
    try {
      const scope = { campaignId: process.env.NOA_V5_HOSTED_CAMPAIGN, worldlineId: process.env.NOA_V5_HOSTED_WORLDLINE };
      const beforeHosted = await callHosted('state_read', { ...scope, section: 'actors', view: 'list' });
      const worldCard = await callHosted('worldline_manage', { ...scope, op: 'worldlineCard' });
      const bootstrap = await callHosted('session_bootstrap', { ...scope, viewer: 'gm', resume: true });
      const passed = beforeHosted.ok && worldCard.ok && bootstrap.ok
        && scope.campaignId.startsWith('QA-') && scope.worldlineId === 'wl-qa';
      hosted.status = passed ? 'PASS' : 'FAIL';
      hosted.attempted = true;
      hosted.details = { revision: bootstrap.data?.state?.revision, scope };
    } catch (error) {
      hosted.status = 'FAIL';
      hosted.attempted = true;
      hosted.details = { error: String(error?.message ?? error) };
    }
  }

  const passed = checks.filter(check => check.pass).length;
  const report = {
    slice: 'NOA-V5-AKASHA-001 Slice C',
    generatedAt: new Date().toISOString(),
    sourceCommit: SOURCE_COMMIT,
    environment: { kind: 'isolated-worker-sqlite', hosted: false, campaigns: [CAMPAIGN], worldlines: [MAIN, ALT] },
    passed, total: checks.length, failed: checks.length - passed,
    checks, hosted
  };
  writeFileSync(OUT, JSON.stringify(report, null, 2) + '\n');
  process.stdout.write(`${passed}/${checks.length} isolated checks passed; hosted E2E ${hosted.status}.\n`);
  process.exitCode = passed === checks.length && hosted.status !== 'FAIL' ? 0 : 1;
} finally {
  source?.close();
  target?.close();
}
