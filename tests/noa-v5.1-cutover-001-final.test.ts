import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { hashText, stableStringify } from '../packages/core/shared.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate, archiveImportV3 } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';
import { tools as TOOLS } from '../apps/sites/src/tools.js';
import { RETIRED_ROUTES } from '../apps/sites/src/authority-matrix.js';

const ROOT = join(process.cwd());
const SITES = join(ROOT, 'apps', 'sites');
const OWNER = 'v51-final-owner';
const CAMPAIGN = 'CUT1';
const OTHER = 'OTHER';
const WL = 'wl-main';
const REVISION = 300;
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const largeField = '归档完整性𠀋🌟\n'.repeat(6200); // > 90 KB UTF-8

function makeConfig(path: string) {
  return { rule: {
    kind: 'noa-v4-action-program/v1', params: { amount: 'integer' },
    stateScope: { reads: [], writes: ['x'] }, limits: { rngBudget: 1, maxEffects: 1 },
    v5: { adapter: 'noa-v5-operations/v1', effects: { x: { section: 'actors', id: 'actor.a', path } } }
  } };
}

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'noa-v51-final-'));
  const db = new D1Sqlite(join(dir, 'state.sqlite'));
  applyMigrations(db, SITES);
  const document = initialVault();
  const base = structuredClone(document.campaigns.demo.lines['wl-main']);
  base.state = {
    ...base.state, docId: `state-${CAMPAIGN}-main`, campaignId: CAMPAIGN, worldId: CAMPAIGN, worldlineId: WL,
    revision: REVISION, updatedAt: '2026-12-24T00:00:00.000Z',
    rng: { algorithm: 'mulberry32', seed: 9241, cursor: 2 },
    v5: {
      actors: { 'actor.a': { id: 'actor.a', name: '甲', training: 0 } },
      factions: {}, spaces: {}, noa: { rules: '导演规则' },
      clocks: { main: { id: 'main', name: '主时钟', now: 1, unit: 'day' } }, schedules: {}
    }
  };
  base.working = { ...base.working, campaignId: CAMPAIGN, worldlineId: WL, memoryRevision: 0 };
  base.manifest = { ...base.manifest, id: CAMPAIGN, title: 'V5.1 最终验收世界', worldId: CAMPAIGN, worldlineId: WL,
    v5: { enabled: true, migrationId: 'fixture-final-001', enabledAtRevision: REVISION } };
  const other = structuredClone(base);
  other.state = { ...base.state, docId: 'state-OTHER-main', campaignId: OTHER, worldId: OTHER, worldlineId: WL, revision: 10 };
  other.working = { ...base.working, campaignId: OTHER, worldlineId: WL, memoryRevision: 0 };
  other.manifest = { ...base.manifest, id: OTHER, title: '对照世界', worldId: OTHER, worldlineId: WL };
  const legacy = structuredClone(document.campaigns.demo.lines['wl-main']);
  legacy.manifest = { ...legacy.manifest, id: CAMPAIGN, title: '旧世界线', campaignId: CAMPAIGN, worldlineId: 'wl-legacy' };
  delete legacy.manifest.v5;
  legacy.working = { ...legacy.working, campaignId: CAMPAIGN, worldlineId: 'wl-legacy' };
  legacy.state = { ...legacy.state, campaignId: CAMPAIGN, worldlineId: 'wl-legacy' };
  document.campaigns = { demo: document.campaigns.demo, [CAMPAIGN]: { manifest: base.manifest, lines: { [WL]: base, 'wl-legacy': legacy } }, [OTHER]: { manifest: other.manifest, lines: { [WL]: other } } };
  const activated = await promoteV3AndActivate(db, OWNER, document, { frozen: false });
  assert.equal(activated.ok, true, JSON.stringify(activated));
  const objects = new Map<string, string>();
  const NOA_ASSETS = {
    put: async (key: string, value: string) => { objects.set(key, value); },
    get: async (key: string) => (objects.has(key) ? { text: async () => objects.get(key) } : null)
  };
  const env: any = { DB: db, NOA_REPAIR_OWNER: OWNER, NOA_ASSETS, NOA_ALLOW_LEGACY_GOVERNANCE: '0' };
  const post = async (pathname: string, body: any, caller: string | null = OWNER, headers: Record<string, string> = {}) => {
    const h: Record<string, string> = { 'content-type': 'application/json', ...headers };
    if (caller) h['oai-authenticated-user-id'] = caller;
    const res = await worker.fetch(new Request('https://sites.local' + pathname, { method: 'POST', headers: h, body: JSON.stringify(body) }), env, {});
    return { status: res.status, body: await res.json() as any, headers: res.headers };
  };
  const get = async (pathname: string, caller: string | null = OWNER, headers: Record<string, string> = {}) => {
    const h: Record<string, string> = { ...headers };
    if (caller) h['oai-authenticated-user-id'] = caller;
    const res = await worker.fetch(new Request('https://sites.local' + pathname, { method: 'GET', headers: h }), env, {});
    return { status: res.status, body: res.body, headers: res.headers, buffer: async () => Buffer.from(await res.arrayBuffer()) };
  };
  const call = async (name: string, args: Record<string, any> = {}) => {
    const r = await post('/api/tools', { name, arguments: args });
    return r.body;
  };
  const admin = async (input: any, caller: string | null = OWNER) => post('/api/admin', input, caller);
  const fingerprint = async () => {
    const rows = await db.prepare('SELECT campaign_id,worldline_id,revision,memory_revision,rng_cursor,state_hash FROM noa_v3_revision ORDER BY campaign_id,worldline_id').all();
    const head = await db.prepare('SELECT version FROM noa_v3_head WHERE owner_id=?').bind(OWNER).first();
    const tx = await db.prepare('SELECT count(*) n FROM noa_v3_tx').first();
    const ev = await db.prepare('SELECT count(*) n FROM noa_v3_event').first();
    return { rows: rows.results, head: head?.version, tx: tx?.n, events: ev?.n };
  };
  return { db, env, post, get, call, admin, fingerprint, objects, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

async function seedLargeDataset(s: Awaited<ReturnType<typeof setup>>) {
  const source = "globalThis.noaAction={run:function(ctx){var r=ctx.rng.draw();ctx.emit({op:'set',path:'x',value:r+ctx.params.amount});return {outcome:'SETTLED',projection:{draw:r}};}};";
  const saved = await s.call('action_manage', { campaignId: CAMPAIGN, op: 'saveAction', actionId: 'final.train', expectedRevision: 0,
    config: makeConfig('/training'), program: { language: 'javascript', source } });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  let rev = REVISION;
  for (let i = 0; i < 24; i++) {
    const r = await s.call('action_execute', { campaignId: CAMPAIGN, worldlineId: WL, actionId: 'final.train',
      expectedRevision: rev, idempotencyKey: `FINAL-EXEC-${i}`, params: { amount: 1 } });
    assert.equal(r.ok, true, `${i} ${JSON.stringify(r)}`);
    rev = r.data.revision;
  }
  const tpl = {
    assetId: 'final.card', surface: 'final-card', version: 1, label: '最终验收卡片', director: '验收',
    rule: { scenes: ['星港'], intents: ['查看'], keywords: ['验收'], roles: ['owner', 'gm'], priority: 50, budget: 2048 },
    mounts: ['inline', 'page', 'drawer', 'modal'], query: { section: 'actors', id: 'actor.a' },
    actionBindings: { train: 'final.train' }, draft: { amount: 1 },
    components: [
      { id: 'root', component: 'Column', children: ['label', 'btn'] },
      { id: 'label', component: 'Text', text: '最终卡片' },
      { id: 'btnLabel', component: 'Text', text: '训练' },
      { id: 'btn', component: 'Button', child: 'btnLabel', action: { event: { name: 'train', context: { amount: 1 } } } }
    ]
  };
  const pub = await s.call('a2ui_manage', { campaignId: CAMPAIGN, op: 'publishA2ui', template: tpl });
  assert.equal(pub.ok, true, JSON.stringify(pub));
  const act = await s.call('a2ui_manage', { campaignId: CAMPAIGN, op: 'activateA2ui', surface: tpl.surface, assetId: tpl.assetId, version: 1, expectedDigest: null });
  assert.equal(act.ok, true, JSON.stringify(act));
  const setting = await s.call('worldline_manage', { campaignId: CAMPAIGN, op: 'saveSettingDocument', documentId: 'setting.lore', expectedRevision: 0,
    document: { title: '世界设定', kind: 'worldBible', visibility: 'public', content: { overview: largeField } } });
  assert.equal(setting.ok, true, JSON.stringify(setting));
  const cpDelta = stableStringify({ note: '最终验收 checkpoint', revision: rev });
  await s.db.prepare('INSERT INTO noa_v3_checkpoint VALUES (?,?,?,?,?,?,?,?,?)').bind(
    OWNER, 'cp-final-001', null, 'state-hash-final', 'memory-hash-final', rev, cpDelta, hashText(cpDelta), new Date().toISOString()
  ).run();
  await s.db.prepare('INSERT INTO noa_v3_checkpoint_meta VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(
    OWNER, 'cp-final-001', CAMPAIGN, WL, '最终验收', new Date().toISOString(), 'synthetic', '5.1', 'noa-checkpoint-v1', rev, null
  ).run();
  const episodes = [
    { id: 'ep.large', title: '超长归档片段', summary: largeField, knownBy: ['*'] },
    ...Array.from({ length: 160 }, (_, i) => ({ id: `ep.bulk-${String(i).padStart(3, '0')}`, title: `片段 ${i}`, summary: `归档历史事件 ${i} · 星夜与晨曦`, knownBy: ['*'] }))
  ];
  for (const data of episodes) {
    const r = await s.call('memory_record', { campaignId: CAMPAIGN, worldlineId: WL, kind: 'episode', data, idempotencyKey: `FINAL-MEM-${data.id}` });
    assert.equal(r.ok, true, `${data.id} ${JSON.stringify(r)}`);
  }
  return { rev, digest: pub.data.digest };
}

async function collectArchive(s: Awaited<ReturnType<typeof setup>>, header: any, action: 'backup' | 'export', campaignId?: string, stopAt = -1) {
  const chunks: Buffer[] = [];
  const seenPages: number[] = [];
  let page = 0;
  for (let guard = 0; page !== null && guard < header.pages + 2; guard++) {
    if (stopAt >= 0 && page >= stopAt) break;
    const r = await s.admin({ action, archiveId: header.archiveId, page, materialize: false, ...(campaignId ? { campaignId } : {}) });
    assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 400));
    assert.equal(r.body.sha256, header.sha256);
    assert.equal(sha256(Buffer.from(r.body.base64, 'base64')), r.body.pageHash);
    seenPages.push(page);
    chunks.push(Buffer.from(r.body.base64, 'base64'));
    page = r.body.nextCursor;
  }
  return { pages: seenPages, nextPage: page, bytes: Buffer.concat(chunks) };
}

test('FINAL-01 large full archive: bounded paging, interrupted resume, SHA-256, full domain coverage and local restore', async t => {
  const s = await setup();
  t.after(s.close);
  const seed = await seedLargeDataset(s);
  const before = await s.fingerprint();
  const header = await s.admin({ action: 'backup', archiveId: 'ar-final-full', materialize: true });
  assert.equal(header.status, 200, JSON.stringify(header.body).slice(0, 600));
  const h = header.body;
  assert.equal(h.scope, 'full');
  assert.equal(h.integrity.valid, true);
  assert.ok(h.pages >= 5, JSON.stringify({ bytes: h.bytes, pages: h.pages }));
  for (const key of ['campaigns', 'worldlines', 'episodes', 'events', 'receipts', 'rng', 'checkpoints', 'persona', 'actions', 'a2ui', 'r2Assets'])
    assert.ok(h.integrity.counts[key] > 0, `${key} must be covered: ${JSON.stringify(h.integrity.counts)}`);
  assert.ok(h.integrity.counts.events >= 24);
  assert.ok(h.integrity.counts.receipts >= 24);
  assert.ok(h.integrity.counts.rng >= 24);
  assert.ok(h.integrity.counts.episodes >= 161);
  assert.ok(h.integrity.counts.actions >= 3);
  assert.ok(h.integrity.counts.a2ui >= 2);
  assert.ok(h.integrity.counts.r2Assets >= 1);

  // Simulate interrupted transfer then resume from the last returned cursor.
  const first = await collectArchive(s, h, 'backup', undefined, 2);
  assert.deepEqual(first.pages, [0, 1]);
  assert.equal(first.nextPage, 2);
  const resumed = await s.admin({ action: 'backup', archiveId: h.archiveId, page: first.nextPage, materialize: false });
  assert.equal(resumed.status, 200);
  // Resume from page 2 explicitly and verify the reconstructed byte stream.
  const all: Buffer[] = [first.bytes];
  let cursor = first.nextPage;
  while (cursor !== null) {
    const r = await s.admin({ action: 'backup', archiveId: h.archiveId, page: cursor, materialize: false });
    assert.equal(r.status, 200);
    all.push(Buffer.from(r.body.base64, 'base64'));
    cursor = r.body.nextCursor;
  }
  const bytes = Buffer.concat(all);
  assert.equal(bytes.length, h.bytes);
  assert.equal(sha256(bytes), h.sha256);
  assert.equal(hashText(stableStringify(JSON.parse(bytes.toString('utf8')))), h.sha256);

  const archive = JSON.parse(bytes.toString('utf8'));
  assert.equal(archive.format, 'noa-archive-v3');
  assert.equal(archive.revision, h.revision);
  assert.equal(archive.document.campaigns[CAMPAIGN].lines[WL].state.extension.exportLarge, undefined);
  assert.equal(archive.document.actions.length, h.integrity.counts.actions);
  assert.equal(archive.document.a2ui.assets.length, 1);
  assert.equal(archive.document.a2ui.assets[0].value.template.surface, 'final-card');
  assert.equal(archive.document.a2ui.active.length, 1);
  assert.equal(archive.document.rng.length, h.integrity.counts.rng);
  assert.ok(archive.document.events.length >= 24);
  assert.ok(Object.keys(archive.document.receipts).length >= 24);
  assert.ok(archive.document.persona);
  assert.ok(archive.document.checkpoints && Object.keys(archive.document.checkpoints).length >= 1);
  assert.equal(archive.document.campaigns[CAMPAIGN].lines[WL].state.revision, seed.rev);

  const verify = await s.admin({ action: 'archive_verify', archiveId: h.archiveId });
  assert.equal(verify.status, 200, JSON.stringify(verify.body));
  assert.equal(verify.body.valid, true);
  assert.equal(verify.body.sha256, h.sha256);

  // HTTP Range streaming download (resumable) with integrity headers.
  const range1 = await s.get('/api/admin/backup?archiveId=ar-final-full', OWNER, { range: 'bytes=0-999' });
  assert.equal(range1.status, 206);
  assert.equal(range1.headers.get('accept-ranges'), 'bytes');
  assert.equal(range1.headers.get('content-range'), `bytes 0-999/${h.bytes}`);
  assert.equal(range1.headers.get('x-noa-archive-sha256'), h.sha256);
  assert.equal(range1.headers.get('x-noa-archive-integrity'), 'true');
  const chunk1 = Buffer.from(await range1.buffer());
  assert.equal(chunk1.length, 1000);
  assert.deepEqual(chunk1, bytes.subarray(0, 1000));
  const range2 = await s.get('/api/admin/backup?archiveId=ar-final-full', OWNER, { range: 'bytes=1000-1999' });
  assert.equal(range2.status, 206);
  assert.deepEqual(Buffer.from(await range2.buffer()), bytes.subarray(1000, 2000));
  const fullStream = await s.get('/api/admin/backup?archiveId=ar-final-full');
  assert.equal(fullStream.status, 200);
  assert.equal(sha256(Buffer.from(await fullStream.buffer())), h.sha256);
  assert.equal((await s.get('/api/admin/backup?archiveId=ar-final-full', OWNER, { range: `bytes=${h.bytes}-` })).status, 416);

  // Local restore into a clean isolated D1 instance (no legacy protocol revival).
  const restoreDir = mkdtempSync(join(tmpdir(), 'noa-v51-restore-'));
  const restored = new D1Sqlite(join(restoreDir, 'restore.sqlite'));
  applyMigrations(restored, SITES);
  try {
    const imported = await archiveImportV3(restored, OWNER, { ...archive, sha256: h.sha256 });
    assert.equal(imported.ok, true, JSON.stringify(imported));
    const check = await restored.prepare('SELECT revision,rng_cursor FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?').bind(OWNER, CAMPAIGN, WL).first();
    assert.equal(check?.revision, seed.rev);
    const ev = await restored.prepare('SELECT count(*) n FROM noa_v3_event WHERE owner_id=?').bind(OWNER).first();
    assert.equal(ev?.n, h.integrity.counts.events);
    const rng = await restored.prepare('SELECT count(*) n FROM noa_v3_rng WHERE owner_id=?').bind(OWNER).first();
    assert.equal(rng?.n, h.integrity.counts.rng);
    const idx = await restored.prepare("SELECT count(*) n FROM noa_v3_index WHERE owner_id=? AND kind='v4.ui.asset'").bind(OWNER).first();
    assert.equal(idx?.n, 1);
  } finally { restored.close(); rmSync(restoreDir, { recursive: true, force: true }); }

  assert.deepEqual(await s.fingerprint(), before, 'archive export must not mutate authority');
});

test('FINAL-02 single Campaign archive covers history, receipts, RNG, Actions and R2 assets with campaign isolation', async t => {
  const s = await setup();
  t.after(s.close);
  await seedLargeDataset(s);
  const header = await s.admin({ action: 'export', campaignId: CAMPAIGN, archiveId: 'ar-final-c1', materialize: true });
  assert.equal(header.status, 200, JSON.stringify(header.body).slice(0, 600));
  const h = header.body;
  assert.equal(h.scope, 'campaign');
  assert.equal(h.campaignId, CAMPAIGN);
  assert.equal(h.integrity.valid, true);
  assert.ok(h.integrity.counts.events >= 24);
  assert.ok(h.integrity.counts.receipts >= 24);
  assert.ok(h.integrity.counts.rng >= 24);
  assert.ok(h.integrity.counts.episodes >= 161);
  assert.ok(h.integrity.counts.actions >= 3);
  assert.ok(h.integrity.counts.a2ui >= 2);
  assert.equal(h.integrity.counts.r2Assets, 1);
  const { bytes } = await collectArchive(s, h, 'export', CAMPAIGN);
  assert.equal(sha256(bytes), h.sha256);
  const archive = JSON.parse(bytes.toString('utf8'));
  assert.equal(archive.campaignId, CAMPAIGN);
  assert.deepEqual(Object.keys(archive.document.campaigns), [CAMPAIGN]);
  assert.ok(archive.document.events.length >= 24);
  assert.ok(Object.keys(archive.document.receipts).length >= 24);
  assert.equal(archive.document.rng.length, h.integrity.counts.rng);
  assert.ok(archive.document.persona);
  assert.ok(Object.keys(archive.document.checkpoints).length >= 1);
  assert.ok(archive.document.campaigns[CAMPAIGN].lines[WL].episodes.some((e: any) => e.id === 'ep.large'));
  assert.equal(archive.document.a2ui.assets[0].value.template.surface, 'final-card');
  assert.ok(archive.document.actions.some((x: any) => x.key.includes('final.train') || x.value?.actionId === 'final.train' || x.value?.rule?.program?.programId === 'final.train'));
  assert.equal((await s.admin({ action: 'archive_verify', archiveId: h.archiveId })).body.valid, true);
  assert.equal((await s.admin({ action: 'export', campaignId: 'MISSING', archiveId: 'ar-final-missing' })).body.code, 'campaign_not_found');
});

test('FINAL-03 authority change during archive materialization refuses mixed-revision archive', async t => {
  const s = await setup();
  t.after(s.close);
  await seedLargeDataset(s);
  // Mutate the authority head mid-scan to simulate a concurrent commit.
  const nativePrepare = s.db.prepare.bind(s.db);
  let injected = false;
  (s.db as any).prepare = (sql: string, ...args: any[]) => {
    const stmt = nativePrepare(sql, ...args);
    if (!injected && sql.includes('FROM noa_v3_event')) {
      const inject = async () => {
        if (!injected) { injected = true; await nativePrepare('UPDATE noa_v3_head SET version=version+1 WHERE owner_id=?').bind(OWNER).run(); }
      };
      return {
        bind: (...params: any[]) => {
          const bound = stmt.bind(...params);
          return { all: async (...a: any[]) => { await inject(); return bound.all(...a); } };
        },
        all: async (...a: any[]) => { await inject(); return stmt.all(...a); }
      };
    }
    return stmt;
  };
  try {
    const r = await s.admin({ action: 'backup', archiveId: 'ar-final-race', materialize: true });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.code, 'export_revision_conflict');
    const meta = await s.db.prepare('SELECT * FROM noa_v3_archive WHERE owner_id=? AND id=?').bind(OWNER, 'ar-final-race').first();
    assert.equal(meta, null, 'no half-published archive header may survive');
  } finally { (s.db as any).prepare = nativePrepare; }
});

test('FINAL-05 admin settings use bounded discovery and paged large-field reads without budget_too_small; templates use CAS', async t => {
  const s = await setup();
  t.after(s.close);
  await seedLargeDataset(s);
  const catalog = await s.call('worldline_manage', { campaignId: CAMPAIGN, op: 'listSettingDocuments', viewer: 'gm', limit: 5 });
  assert.equal(catalog.ok, true, JSON.stringify(catalog));
  assert.ok(catalog.data.items.some((d: any) => d.documentId === 'setting.lore'));
  const meta = await s.call('worldline_manage', { campaignId: CAMPAIGN, op: 'readSettingDocument', documentId: 'setting.lore', viewer: 'gm', view: 'meta' });
  assert.equal(meta.ok, true, JSON.stringify(meta));
  assert.equal(meta.data.contentLoaded, false);
  assert.ok(meta.data.fields.some((f: any) => f.path === '/overview' && f.type === 'string'));
  // Large string field is served as bounded pages, first page much smaller than the full field.
  let cursor: string | undefined;
  let text = '', pages = 0, maxBytes = 0;
  for (;;) {
    const r = await s.call('worldline_manage', { campaignId: CAMPAIGN, op: 'readSettingDocument', documentId: 'setting.lore', viewer: 'gm', view: 'value', path: '/overview',
      ...(cursor ? { cursor } : {}) });
    assert.equal(r.ok, true, JSON.stringify(r));
    const size = Buffer.byteLength(JSON.stringify(r));
    maxBytes = Math.max(maxBytes, size);
    text += r.data.value ?? '';
    pages++;
    cursor = r.data.slice?.nextCursor ?? null;
    if (!cursor) break;
    assert.ok(pages < 100);
  }
  assert.equal(text, largeField);
  assert.ok(pages > 1, 'large field must be paged');
  assert.ok(maxBytes < Buffer.byteLength(largeField), JSON.stringify({ pages, maxBytes }));

  // Template create/read/delete through the same CAS-managed admin surface.
  const created = await s.call('worldline_manage', { campaignId: CAMPAIGN, op: 'saveTemplate', templateId: 'tpl.final', expectedRevision: 0,
    template: { title: '最终模板', initial: { actors: {}, factions: {}, spaces: {}, noa: {}, clocks: {}, schedules: {} } } });
  assert.equal(created.ok, true, JSON.stringify(created));
  assert.equal(created.data.revision, 1);
  const readTpl = await s.call('worldline_manage', { campaignId: CAMPAIGN, op: 'readTemplate', templateId: 'tpl.final' });
  assert.equal(readTpl.ok, true);
  assert.equal(readTpl.data.title, '最终模板');
  const stale = await s.call('worldline_manage', { campaignId: CAMPAIGN, op: 'saveTemplate', templateId: 'tpl.final', expectedRevision: 0,
    template: { title: '冲突模板', initial: { actors: {}, factions: {}, spaces: {}, noa: {}, clocks: {}, schedules: {} } } });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'revision_conflict');
  const removed = await s.call('worldline_manage', { campaignId: CAMPAIGN, op: 'deleteTemplate', templateId: 'tpl.final', expectedRevision: 1 });
  assert.equal(removed.ok, true, JSON.stringify(removed));
});

test('FINAL-04 admin storage APIs are owner-only; P0 fences and 13-tool surface remain intact', async t => {
  const s = await setup();
  t.after(s.close);
  const seed = await seedLargeDataset(s);
  const before = await s.fingerprint();
  for (const input of [{ action: 'storage_status' }, { action: 'archive_verify', archiveId: 'ar-x' }, { action: 'backup', archiveId: 'ar-x' }, { action: 'export', campaignId: CAMPAIGN }]) {
    assert.equal((await s.admin(input, null)).status, 401);
    assert.equal((await s.admin(input, 'intruder')).status, 403);
  }
  const status = await s.admin({ action: 'storage_status' });
  assert.equal(status.status, 200);
  assert.equal(status.body.authority, 'v3');
  assert.equal(status.body.r2.configured, true);
  assert.equal(status.body.r2.verified, status.body.r2.assetCount);
  assert.equal(status.body.r2.missing, 0);
  assert.ok(status.body.counts.noa_v3_event >= 24);
  assert.ok(status.body.counts.noa_v3_rng >= 24);
  assert.equal((await s.get('/api/admin/backup?archiveId=ar-x', 'intruder')).status, 403);
  for (const path of RETIRED_ROUTES) {
    assert.equal((await s.post(path, {})).body.code, 'route_retired');
  }
  const tools = (await s.post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })).body.result.tools;
  assert.equal(tools.length, 13);
  assert.deepEqual(tools.map((x: any) => x.name), TOOLS.map((x: any) => x.name));

  // Three P0 regressions on the mixed Campaign fixture.
  const legacyScope = { campaignId: CAMPAIGN, worldlineId: 'wl-legacy' };
  const legacyExec = await s.call('action_execute', { ...legacyScope, actionId: 'final.train', expectedRevision: 0, idempotencyKey: 'FINAL-LEGACY-EXEC', params: { amount: 1 } });
  assert.equal(legacyExec.ok, false);
  assert.equal(legacyExec.code, 'v5_required');
  const legacyMem = await s.call('memory_record', { ...legacyScope, kind: 'entity', data: { id: 'final.legacy.entity', knownBy: ['*'] }, idempotencyKey: 'FINAL-LEGACY-MEM' });
  assert.equal(legacyMem.ok, false);
  assert.equal(legacyMem.code, 'v5_required');
  const legacyAsset = await s.call('action_manage', { campaignId: CAMPAIGN, op: 'saveAction', actionId: 'final.legacy-asset', expectedRevision: 0,
    config: makeConfig('/training'), program: { language: 'javascript', source: 'globalThis.noaAction={run:function(){}}' },
    asset: { schema: 'noa-v4-ui-asset/v1', assetId: 'final.legacy-asset', version: 1, surface: 'old', format: 'html-fragment', html: '<p>old</p>', bindings: [] } });
  assert.equal(legacyAsset.ok, false);
  assert.equal(legacyAsset.code, 'invalid_arguments');
  const legacyUiRef = await s.call('action_manage', { campaignId: CAMPAIGN, op: 'saveAction', actionId: 'final.legacy-ui', expectedRevision: 0,
    config: { ...makeConfig('/training'), ui: { surface: 'old', assetId: 'final.legacy-ui', assetVersion: 1, assetDigest: 'a'.repeat(64) } },
    program: { language: 'javascript', source: 'globalThis.noaAction={run:function(){}}' } });
  assert.equal(legacyUiRef.ok, false);
  assert.equal(legacyUiRef.code, 'v5_legacy_retired');
  assert.deepEqual(await s.fingerprint(), before, 'all rejected P0 paths must leave authority untouched');
  assert.equal(seed.rev, before.rows.find((r: any) => r.campaign_id === CAMPAIGN && r.worldline_id === WL)?.revision);
});
