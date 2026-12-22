#!/usr/bin/env node
/**
 * NOA-V5-AKASHA-001 Slice A isolated acceptance.
 *
 * Runs the real Worker MCP handler over an isolated temp SQLite D1-compatible
 * database (created from the repository schema and fixtures only). It never
 * touches SAVE-481, DEMO, formal data, production or any hosted environment.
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
const OUT = join(ROOT, 'reports', 'noa-v5-slice-a-acceptance.json');
const OWNER = 'v5-slice-a-acceptance';
const CAMPAIGN = 'V5A';
const WL = 'wl-main';
const REVISION = 293;
const MEMORY_REVISION = 13;
const RNG_CURSOR = 17;
const PIECE = '山海😀"引号"\\反斜杠/斜杠~\n第二行';
const enc = new TextEncoder();
function makeLongText(bytes = 92 * 1024) {
  let text = '';
  while (enc.encode(text + PIECE).length <= bytes) text += PIECE;
  return text;
}
const LONG_TEXT = makeLongText();
const WEIRD_KEY = '奇怪/key~名';
const WEIRD = { flag: false, zero: 0, empty: '', nil: null, nested: ['首项', { deep: '嵌套值' }] };
const esc = seg => seg.replace(/~/g, '~0').replace(/\//g, '~1');

function buildDocument() {
  const document = initialVault();
  const snapshot = structuredClone(document.campaigns.demo.lines[WL]);
  snapshot.state = {
    ...snapshot.state,
    docId: `state-${CAMPAIGN}-main`, worldId: 'noa', worldlineId: WL, campaignId: CAMPAIGN,
    revision: REVISION, updatedAt: '2026-12-22T00:00:00.000Z',
    rng: { algorithm: 'mulberry32', seed: 20261222, cursor: RNG_CURSOR },
    clock: { turn: 4, date: 'V5-01', period: 'day' },
    v5: {
      actors: {
        'actor.subaru': { id: 'actor.subaru', name: '菜月昴', status: 'active', equipment: { weapon: '村好剑' }, conditions: [{ name: '左手受伤', note: '等待治疗排期', relatedScheduleId: 'sched.heal' }] },
        'actor.rem': { id: 'actor.rem', name: '蕾姆', status: 'active', [WEIRD_KEY]: WEIRD, conditions: '持续守护状态' },
        'actor.emilia': { id: 'actor.emilia', name: '艾米莉亚', status: 'active', extensions: { 未知领域: { meta: { flag: true }, note: LONG_TEXT } } },
        'actor.puck': { id: 'actor.puck', name: '帕克', type: 'spirit', status: 'active' },
        'actor.beatrice': { id: 'actor.beatrice', name: '贝阿朵莉切', type: 'spirit', status: 'archived' }
      },
      factions: {
        'faction.crown': { id: 'faction.crown', name: '铁冠王国势力', type: 'state', status: 'active', conditions: [{ name: '国库紧张' }] }
      },
      spaces: {
        'space.capital': { id: 'space.capital', name: '王都', type: 'city', status: 'active', clockId: 'main', conditions: '高度警戒' },
        'space.forest': { id: 'space.forest', name: '迷雾森林', type: 'wild', status: 'active' }
      },
      noa: { persona: 'noa', director: '保持权威、公正与节奏。', workflow: '读权威 → 裁决 → 提交 → 回执 → 叙述。' },
      clocks: {
        main: { id: 'main', name: '世界时间', now: REVISION, unit: 'day' },
        alt: { id: 'alt', name: '里世界', now: 7, unit: 'hour' }
      },
      schedules: {
        'sched.heal': { id: 'sched.heal', clockId: 'main', ownerRef: 'actor.subaru', dueAt: 300, status: 'scheduled', description: '伤势恢复检查' },
        'sched.tax': { id: 'sched.tax', clockId: 'main', ownerRef: 'faction.crown', dueAt: 310, recurrence: 30, status: 'scheduled', description: '月度结算' },
        'sched.done': { id: 'sched.done', clockId: 'alt', status: 'resolved', description: '已结算' }
      }
    }
  };
  snapshot.working = { ...snapshot.working, campaignId: CAMPAIGN, worldlineId: WL, memoryRevision: MEMORY_REVISION, scene: '王都议事厅' };
  snapshot.manifest = { ...snapshot.manifest, id: CAMPAIGN, title: 'V5-SLICE-A-ACCEPTANCE', worldId: 'noa', worldlineId: WL, v5: { enabled: true, migrationId: 'fixture-v5-slice-a', enabledAtRevision: REVISION } };
  document.campaigns = { [CAMPAIGN]: { manifest: snapshot.manifest, lines: { [WL]: snapshot } } };
  document.active = { campaignId: CAMPAIGN, worldlineId: WL };
  return document;
}

const checks = [];
const record = (name, pass, details = {}) => {
  checks.push({ name, pass: Boolean(pass), ...details });
};

const dir = mkdtempSync(join(tmpdir(), 'noa-v5-acceptance-'));
const db = new D1Sqlite(join(dir, 'acceptance.sqlite'));
let exitCode = 0;
try {
  applyMigrations(db, SITES);
  const document = buildDocument();
  await promoteVault(db, OWNER, { dryRun: false }, null, document);
  const activated = await promoteV3AndActivate(db, OWNER, document, { frozen: false });
  record('isolated_promote', activated.ok === true, { revision: REVISION, campaign: CAMPAIGN, worldline: WL });
  const env = { DB: db, NOA_REPAIR_OWNER: OWNER, NOA_ALLOW_LEGACY_GOVERNANCE: '0' };
  let rid = 0;
  const callRaw = async (name, args = {}) => {
    const request = new Request('https://sites.local/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': OWNER },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method: 'tools/call', params: { name, arguments: args } })
    });
    const text = await (await worker.fetch(request, env, {})).text();
    const json = JSON.parse(text);
    return {
      rawBytes: enc.encode(text).length,
      payload: json.result?.content ? JSON.parse(json.result.content[0].text) : json
    };
  };
  const read = async (args = {}) => (await callRaw('state_read', { campaignId: CAMPAIGN, worldlineId: WL, ...args })).payload;
  const all = async (sql, ...params) => (await db.prepare(sql).bind(...params).all()).results;
  const row = async (sql, ...params) => db.prepare(sql).bind(...params).first();
  const snapshot = async () => {
    const revision = await row('SELECT revision,memory_revision,rng_cursor,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?', OWNER, CAMPAIGN, WL);
    const head = await row('SELECT version FROM noa_v3_head WHERE owner_id=?', OWNER);
    const counts = await row(`SELECT
      (SELECT count(*) FROM noa_v3_collection_item WHERE owner_id=?) AS collections,
      (SELECT count(*) FROM noa_v3_component WHERE owner_id=?) AS components,
      (SELECT count(*) FROM noa_v3_doc WHERE owner_id=?) AS docs,
      (SELECT count(*) FROM noa_v3_tx WHERE owner_id=?) AS tx,
      (SELECT count(*) FROM noa_v3_event WHERE owner_id=?) AS events,
      (SELECT count(*) FROM noa_v3_rng WHERE owner_id=?) AS rng`,
      OWNER, OWNER, OWNER, OWNER, OWNER, OWNER);
    const hashes = {};
    for (const table of ['noa_v3_collection_item', 'noa_v3_component', 'noa_v3_doc', 'noa_v3_doc_chunk', 'noa_v3_component_index', 'noa_v3_index', 'noa_v3_event', 'noa_v3_tx', 'noa_v3_rng', 'noa_v3_todo']) {
      const rows = await all(`SELECT * FROM ${table} WHERE owner_id=?`, OWNER);
      hashes[table] = createHash('sha256').update(rows.map(entry => JSON.stringify(entry)).sort().join('\n')).digest('hex');
    }
    return { revision, head, counts, hashes };
  };

  const before = await snapshot();

  // READ-01
  const cardRaw = await callRaw('state_read', { campaignId: CAMPAIGN, worldlineId: WL, section: 'actors', view: 'card', id: 'actor.subaru', maxBytes: 16384 });
  const card = cardRaw.payload;
  record('READ-01_actor_card', card.ok && card.data.found && card.data.complete
    && card.data.card?.equipment?.weapon === '村好剑'
    && Array.isArray(card.data.card?.conditions)
    && card.data.revision === REVISION
    && card.data.memoryRevision === MEMORY_REVISION
    && card.data.meta?.consistency?.rngCursor === RNG_CURSOR
    && cardRaw.rawBytes <= 16384,
  { revision: card.data?.revision, fullMcpBytes: cardRaw.rawBytes, maxBytes: 16384 });

  // READ-02
  const fields = [];
  let cursor;
  let fieldPages = 0;
  for (;;) {
    const page = await read({ section: 'actors', view: 'fields', id: 'actor.emilia', path: '/extensions/未知领域', limit: 1, ...(cursor ? { cursor } : {}) });
    if (!page.ok) break;
    fields.push(...page.data.fields);
    fieldPages++;
    if (!page.data.nextCursor) break;
    cursor = page.data.nextCursor;
  }
  const chunks = [];
  let offset = 0;
  let valuePages = 0;
  let maxRawBytes = 0;
  cursor = undefined;
  let valueFailure = null;
  for (;;) {
    const raw = await callRaw('state_read', { campaignId: CAMPAIGN, worldlineId: WL, section: 'actors', view: 'value', id: 'actor.emilia', path: '/extensions/未知领域/note', maxBytes: 16384, ...(cursor ? { cursor } : {}) });
    const page = raw.payload;
    maxRawBytes = Math.max(maxRawBytes, raw.rawBytes);
    if (!page.ok) { valueFailure = page; break; }
    if (page.data.slice.offset !== offset) { valueFailure = { code: 'offset_mismatch', actual: page.data.slice.offset, expected: offset }; break; }
    chunks.push(page.data.value);
    offset = page.data.slice.offset + page.data.slice.bytes;
    valuePages++;
    if (!page.data.nextCursor) break;
    cursor = page.data.nextCursor;
    if (valuePages > 40) { valueFailure = { code: 'too_many_pages' }; break; }
  }
  const rebuilt = chunks.join('');
  record('READ-02_unknown_92kb_field', !valueFailure
    && fields.some(item => item.key === 'note' && item.path === '/extensions/未知领域/note')
    && rebuilt === LONG_TEXT
    && Buffer.from(enc.encode(rebuilt)).equals(Buffer.from(enc.encode(LONG_TEXT)))
    && maxRawBytes <= 16384,
  { fieldPages, valuePages, longBytes: enc.encode(LONG_TEXT).length, rebuiltBytes: enc.encode(rebuilt).length, fullMcpBytesMax: maxRawBytes, maxBytes: 16384, failure: valueFailure });

  // READ-04 weird keys / false-zero-empty-null / missing vs empty
  const weirdBase = `/${esc(WEIRD_KEY)}`;
  const weirdValues = {};
  for (const key of ['flag', 'zero', 'empty', 'nil']) {
    const result = await read({ section: 'actors', view: 'value', id: 'actor.rem', path: `${weirdBase}/${key}` });
    weirdValues[key] = result.ok ? { found: result.data.found, type: result.data.type, value: result.data.value } : { error: result };
  }
  const missing = await read({ section: 'actors', view: 'value', id: 'actor.rem', path: `${weirdBase}/missing` });
  const nested = await read({ section: 'actors', view: 'value', id: 'actor.rem', path: `${weirdBase}/nested/1/deep` });
  const tiny = await read({ section: 'actors', view: 'value', id: 'actor.emilia', path: '/extensions/未知领域/note', maxBytes: 100 });
  record('READ-04_pointer_and_empty_values',
    weirdValues.flag.found === true && weirdValues.flag.value === false
    && weirdValues.zero.found === true && weirdValues.zero.value === 0
    && weirdValues.empty.found === true && weirdValues.empty.value === ''
    && weirdValues.nil.found === true && weirdValues.nil.value === null
    && missing.ok === true && missing.data.found === false && !('value' in missing.data)
    && nested.ok === true && nested.data.value === '嵌套值'
    && tiny.ok === false && tiny.code === 'budget_too_small',
  { weirdValues, missing: missing.data, nested: nested.data?.value, tinyCode: tiny.code });

  // List filtering and bounded pagination
  const active = [];
  cursor = undefined;
  let listPages = 0;
  for (;;) {
    const page = await read({ section: 'actors', view: 'list', limit: 1, where: [{ path: '/status', op: 'eq', value: 'active' }], ...(cursor ? { cursor } : {}) });
    if (!page.ok) { active.push({ error: page }); break; }
    active.push(...page.data.items);
    listPages++;
    if (!page.data.nextCursor) break;
    cursor = page.data.nextCursor;
  }
  const activeIds = active.filter(item => item && item.id).map(item => item.id).sort();
  record('list_filtered_pagination', listPages === 4 && JSON.stringify(activeIds) === JSON.stringify(['actor.emilia', 'actor.puck', 'actor.rem', 'actor.subaru']), { pages: listPages, ids: activeIds });

  // Unique authority surfaces
  const legacy = {};
  for (const section of ['inventory', 'quests', 'resources', 'flags', 'extension', 'clock', 'party']) {
    const result = await read({ section });
    legacy[section] = { ok: result.ok, code: result.code ?? null, v5: result.details?.v5 ?? null };
  }
  const full = await read();
  record('unique_authority_read_surface',
    Object.values(legacy).every(item => item.ok === false && item.code === 'unsupported_section' && item.v5 === true)
    && full.ok === false && full.code === 'unsupported_section',
  { legacy, full: { ok: full.ok, code: full.code } });

  // Bootstrap V5 summary
  const bootRaw = await callRaw('session_bootstrap', { campaignId: CAMPAIGN, worldlineId: WL, resume: true });
  const boot = bootRaw.payload;
  record('bootstrap_v5_summary',
    boot.ok && boot.data.revision === REVISION && boot.data.memoryRevision === MEMORY_REVISION
    && boot.data.rngCursor === RNG_CURSOR
    && boot.data.state?.clock?.id === 'main' && boot.data.state?.clock?.now === REVISION
    && boot.data.state?.noa?.present === true
    && boot.data.state?.noa?.readRef?.tool === 'state_read'
    && boot.data.scene === '王都议事厅'
    && boot.data.pendingSchedules?.length === 2
    && boot.data.resume?.scope?.revision === REVISION
    && boot.data.resume?.available?.readRefs?.state?.args?.section === 'actors'
    && boot.data.resume?.available?.readRefs?.state?.args?.view === 'list'
    && !JSON.stringify(boot.data).includes('山海😀'),
  { revision: boot.data?.revision, clock: boot.data?.state?.clock?.id, pendingSchedules: boot.data?.pendingSchedules?.map(item => item.id), fullMcpBytes: bootRaw.rawBytes });

  // Zero side effects across all reads above
  const after = await snapshot();
  record('zero_side_effects', JSON.stringify(before) === JSON.stringify(after), {
    unchanged: JSON.stringify(before) === JSON.stringify(after),
    revision: after.revision, counts: after.counts
  });

  // READ-03 dry conflicts using an isolated revision increment after the audit
  const firstFields = await read({ section: 'actors', view: 'fields', id: 'actor.subaru', limit: 2 });
  const staleCursor = firstFields.data?.nextCursor;
  const mismatch = await read({ section: 'actors', view: 'card', id: 'actor.subaru', expectedRevision: REVISION - 1 });
  await db.prepare('UPDATE noa_v3_revision SET revision=revision+1 WHERE owner_id=? AND campaign_id=? AND worldline_id=?').bind(OWNER, CAMPAIGN, WL).run();
  const stale = await read({ section: 'actors', view: 'fields', id: 'actor.subaru', limit: 2, cursor: staleCursor });
  record('READ-03_revision_and_cursor', mismatch.ok === false && mismatch.code === 'revision_conflict'
    && stale.ok === false && stale.code === 'stale_cursor',
  { expectedRevisionConflict: mismatch.code, staleCursor: stale.code, simulatedRevision: REVISION + 1 });

  const ok = checks.every(check => check.pass === true);
  writeFileSync(OUT, JSON.stringify({
    task: 'NOA-V5-AKASHA-001',
    slice: 'A',
    generatedAt: new Date().toISOString(),
    sourceCommit: process.env.NOA_V5_SOURCE_COMMIT ?? null,
    isolated: true,
    note: 'Real Worker.fetch MCP JSON-RPC over a temp SQLite database; no hosted/formal data access.',
    baselineMain: '0991b4c0eb5a2b915331f3ba86c7027debcb7f4a',
    checks,
    pass: checks.filter(check => check.pass).length,
    fail: checks.filter(check => !check.pass).length,
    ok
  }, null, 2) + '\n');
  console.log(JSON.stringify({ ok, pass: checks.filter(c => c.pass).length, fail: checks.filter(c => !c.pass).length, out: OUT }));
  exitCode = ok ? 0 : 1;
} catch (error) {
  writeFileSync(OUT, JSON.stringify({ task: 'NOA-V5-AKASHA-001', slice: 'A', ok: false, error: String(error?.stack ?? error), checks }, null, 2) + '\n');
  console.error(error);
  exitCode = 1;
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
process.exit(exitCode);
