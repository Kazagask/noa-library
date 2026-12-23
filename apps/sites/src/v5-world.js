import { ok, fail, sha256, hashText, isObject } from '../../../packages/core/shared.ts';
import {
  V5_BUDGETS,
  mcpEnvelopeBytes,
  escapeJsonPointer,
  parseJsonPointer,
  readJsonPointer,
  describeType,
  codepointsFromByteOffset
} from './v5-read.js';
import { encodeBoundCursor, decodeBoundCursor } from './read-query.js';
import { v4IndexKey, v4IndexRange } from './storage-v3.js';

/**
 * NOA-V5-AKASHA-001 Slice C1 — progressive World big-card read surface.
 *
 * The World big card is a projection of four existing models:
 *   World Bible = current Campaign-shared definition
 *   Template    = current opening definition
 *   Worldline   = Instance (no live setting binding)
 *   World State = current authority (V5 six logical partitions)
 *
 * Every op here reads only the minimum metadata it needs. It never calls
 * stateFromComponents, never joins state.v5, never loads world-book content in
 * a directory view and never writes. Cursors are bound to the current definition revision/digest they were issued against.
 */

const INDEX = Object.freeze({
  settingMeta: 'v5.world.settingCurrentMeta',
  currentSetting: 'v5.world.settingCurrent'
});
const V5_SECTIONS = Object.freeze(['actors', 'factions', 'spaces', 'noa', 'clocks', 'schedules']);
const CAMPAIGN_RE = /^[A-Za-z0-9_-]{1,64}$/;
const WORLDLINE_RE = /^wl-[A-Za-z0-9_-]{1,64}$/;
const DOC_ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
const UNSAFE = new Set(['__proto__', 'prototype', 'constructor']);
const encoder = new TextEncoder();
const utf8Length = text => encoder.encode(text).length;
const digestOf = value => sha256(value);

const select = async (db, sql, ...params) => (await db.prepare(sql).bind(...params).all()).results;
const first = async (db, sql, ...params) => db.prepare(sql).bind(...params).first();
const parse = text => { try { return JSON.parse(text); } catch { return undefined; } };

function stats() {
  return { revisionReads: 0, docReads: 0, indexReads: 0, rows: 0, bytesRead: 0 };
}

function bindingHash(...parts) {
  return hashText(JSON.stringify(['noa-v5-world/v1', ...parts])).slice(0, 32);
}

function budgetFor(view, requested) {
  const ceiling = V5_BUDGETS[view] ?? V5_BUDGETS.card;
  const raw = Number(requested);
  const asked = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : null;
  return {
    cap: asked === null ? ceiling : Math.min(ceiling, asked),
    requestedMaxBytes: asked,
    capped: asked !== null && asked > ceiling
  };
}

function attach(payload, stat, budget) {
  const out = {
    ...payload,
    meta: {
      readOnly: true,
      physical: { ...stat },
      returned: { bytes: 0 },
      budget: { maxBytes: budget.cap, requestedMaxBytes: budget.requestedMaxBytes, capped: budget.capped }
    }
  };
  let stable = -1;
  for (let i = 0; i < 8; i++) {
    const actual = utf8Length(JSON.stringify(out));
    if (actual === stable) break;
    stable = actual;
    out.meta.returned.bytes = stable;
  }
  return out;
}

function fits(payload, budget) {
  return mcpEnvelopeBytes(payload) <= budget.cap;
}

function tooSmall(budget) {
  return fail('budget_too_small', '响应无法装入 maxBytes', {
    maxBytes: budget.cap,
    requestedMaxBytes: budget.requestedMaxBytes,
    minimumBytes: mcpEnvelopeBytes({ code: 'budget_too_small' })
  });
}

function nextQuery(op, args) {
  return { tool: 'worldline_manage', arguments: { op, ...args } };
}

function stateQuery(scope, section, view, extra = {}) {
  return {
    tool: 'state_read',
    arguments: { campaignId: scope.campaignId, worldlineId: scope.worldlineId, section, view, ...extra }
  };
}

function validateLimit(input, max = 200) {
  const limit = input.limit ?? 25;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > max) return fail('invalid_arguments', `limit 必须在 1–${max}`);
  return { limit };
}

async function readManifest(db, owner, campaignId, worldlineId, stat) {
  const row = await first(db, 'SELECT body,digest FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot=?',
    owner, `manifest:${campaignId}:${worldlineId}`, '');
  stat.docReads++;
  stat.rows++;
  if (!row) return null;
  if (hashText(row.body) !== row.digest) throw new Error('v3_shard_checksum');
  const value = parse(row.body);
  stat.bytesRead += utf8Length(row.body);
  return isObject(value) ? value : null;
}

async function readIndex(db, owner, kind, key, stat) {
  const row = await first(db, 'SELECT value FROM noa_v3_index WHERE owner_id=? AND kind=? AND key=?', owner, kind, key);
  stat.indexReads++;
  stat.rows++;
  if (!row) return null;
  stat.bytesRead += utf8Length(row.value);
  return parse(row.value);
}

/** World list: ID, name and necessary summary only; no world book or state. */
export async function v5WorldList(db, owner, input = {}) {
  const stat = stats();
  const budget = budgetFor('list', input.maxBytes);
  const checked = validateLimit(input);
  if (checked.failure) return checked.failure;
  const { limit } = checked;
  const binding = bindingHash('worldList', owner);
  const decoded = decodeBoundCursor(input.cursor, binding);
  if (decoded.failure) return decoded.failure;
  let after = '';
  if (decoded.cursor) {
    if (typeof decoded.cursor.k !== 'string' || decoded.cursor.k.length > 64) return fail('invalid_cursor', 'cursor 无效');
    after = decoded.cursor.k;
  }
  const rows = await select(db,
    'SELECT DISTINCT campaign_id FROM noa_v3_revision WHERE owner_id=? AND campaign_id>? ORDER BY campaign_id LIMIT ?',
    owner, after, limit + 1);
  stat.rows += rows.length;
  const more = rows.length > limit;
  const items = [];
  for (const row of rows.slice(0, limit)) {
    const campaignId = row.campaign_id;
    const firstLine = await first(db,
      'SELECT worldline_id FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? ORDER BY worldline_id LIMIT 1',
      owner, campaignId);
    stat.revisionReads++;
    stat.rows++;
    const manifest = firstLine ? await readManifest(db, owner, campaignId, firstLine.worldline_id, stat) : null;
    items.push({
      id: campaignId,
      title: manifest?.title ?? campaignId,
      worldId: manifest?.worldId ?? campaignId,
      status: manifest?.status ?? 'active',
      worldlines: firstLine ? 1 : 0,
      nextQuery: nextQuery('worldCard', { campaignId })
    });
  }
  // Bounded page: shrink the returned items until the real MCP envelope fits
  // maxBytes. The continuation cursor always points at the last returned item
  // so a large world list never becomes a non-continuable error page.
  const make = count => {
    const list = items.slice(0, count);
    const cursor = more || count < items.length
      ? encodeBoundCursor(binding, { k: list[list.length - 1].id })
      : null;
    return attach({
      readOnly: true, view: 'worldList', items: list, nextCursor: cursor,
      complete: cursor === null, truncated: cursor !== null,
      page: { limit, returned: list.length, nextCursor: cursor, complete: cursor === null }
    }, stat, budget);
  };
  let count = items.length;
  let out = make(count);
  while (count > 1 && !fits(out, budget)) out = make(--count);
  if (!fits(out, budget)) {
    return fail('budget_too_small', '单条列表记录无法装入 maxBytes，不返回不可继续的空页', {
      maxBytes: budget.cap, requestedMaxBytes: budget.requestedMaxBytes,
      minimumBytes: mcpEnvelopeBytes(out)
    });
  }
  return ok(out);
}

/** World big card: metadata, binding summary and expandable entries only. */
export async function v5WorldCard(db, owner, input = {}) {
  const stat = stats();
  const budget = budgetFor('card', input.maxBytes);
  const campaignId = input.campaignId;
  if (typeof campaignId !== 'string' || !CAMPAIGN_RE.test(campaignId))
    return fail('invalid_arguments', 'campaignId 格式不合法');
  const firstLine = await first(db,
    'SELECT worldline_id FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? ORDER BY worldline_id LIMIT 1',
    owner, campaignId);
  stat.revisionReads++;
  stat.rows++;
  if (!firstLine) return fail('scope_not_found', '世界不存在');
  const worldlineId = firstLine.worldline_id;
  const manifest = await readManifest(db, owner, campaignId, worldlineId, stat);
  if (!manifest) return fail('scope_not_found', '世界元数据缺失');
  const scope = { campaignId, worldlineId };
  const out = attach({
    readOnly: true,
    view: 'worldCard',
    id: campaignId,
    title: manifest.title ?? campaignId,
    worldId: manifest.worldId ?? campaignId,
    status: manifest.status ?? 'active',
    model: {
      worldBible: 'class-definition', template: 'constructor',
      worldline: 'instance', worldState: 'current-authority'
    },
    entries: [
      { id: 'setting', label: '设定目录', nextQuery: nextQuery('listSettingDocuments', { campaignId }) },
      { id: 'template', label: '模板目录', nextQuery: nextQuery('listTemplates', { campaignId }) },
      { id: 'action', label: 'Action 列表', nextQuery: { tool: 'action_manage', arguments: { campaignId, op: 'listConfigs' } } },
      { id: 'worldline', label: '世界线列表', nextQuery: nextQuery('listWorldlines', { campaignId }) },
      { id: 'state', label: '世界线详情', nextQuery: nextQuery('worldlineCard', scope) }
    ],
    note: '世界大卡只含元数据与入口；不读取设定正文、模板初始数据或 state.v5。'
  }, stat, budget);
  return fits(out, budget) ? ok(out) : tooSmall(budget);
}

/** Worldline list: bounded, metadata-only. */
export async function v5WorldlineList(db, owner, input = {}) {
  const stat = stats();
  const budget = budgetFor('list', input.maxBytes);
  const campaignId = input.campaignId;
  if (typeof campaignId !== 'string' || !CAMPAIGN_RE.test(campaignId))
    return fail('invalid_arguments', 'campaignId 格式不合法');
  const checked = validateLimit(input);
  if (checked.failure) return checked.failure;
  const { limit } = checked;
  const binding = bindingHash('worldlineList', owner, campaignId);
  const decoded = decodeBoundCursor(input.cursor, binding);
  if (decoded.failure) return decoded.failure;
  let after = '';
  if (decoded.cursor) {
    if (typeof decoded.cursor.k !== 'string' || !WORLDLINE_RE.test(decoded.cursor.k)) return fail('invalid_cursor', 'cursor 无效');
    after = decoded.cursor.k;
  }
  const rows = await select(db,
    'SELECT worldline_id,revision,memory_revision FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id>? ORDER BY worldline_id LIMIT ?',
    owner, campaignId, after, limit + 1);
  stat.revisionReads += rows.length;
  stat.rows += rows.length;
  const more = rows.length > limit;
  const items = [];
  for (const row of rows.slice(0, limit)) {
    const manifest = await readManifest(db, owner, campaignId, row.worldline_id, stat);
    items.push({
      worldlineId: row.worldline_id,
      revision: row.revision,
      v5Enabled: Boolean(manifest?.v5?.enabled),
      nextQuery: nextQuery('worldlineCard', { campaignId, worldlineId: row.worldline_id })
    });
  }
  const make = count => {
    const list = items.slice(0, count);
    const cursor = more || count < items.length
      ? encodeBoundCursor(binding, { k: list[list.length - 1].worldlineId })
      : null;
    return attach({
      readOnly: true, view: 'worldlineList', campaignId, items: list, nextCursor: cursor,
      complete: cursor === null, truncated: cursor !== null,
      page: { limit, returned: list.length, nextCursor: cursor, complete: cursor === null }
    }, stat, budget);
  };
  let count = items.length;
  let out = make(count);
  while (count > 1 && !fits(out, budget)) out = make(--count);
  if (!fits(out, budget)) {
    return fail('budget_too_small', '单条列表记录无法装入 maxBytes，不返回不可继续的空页', {
      maxBytes: budget.cap, requestedMaxBytes: budget.requestedMaxBytes,
      minimumBytes: mcpEnvelopeBytes(out)
    });
  }
  return ok(out);
}

/** Worldline detail: current summary + six V5 partition entries, no state assembly. */
export async function v5WorldlineCard(db, owner, input = {}) {
  const stat = stats();
  const budget = budgetFor('card', input.maxBytes);
  const { campaignId, worldlineId } = input;
  if (typeof campaignId !== 'string' || !CAMPAIGN_RE.test(campaignId)
      || typeof worldlineId !== 'string' || !WORLDLINE_RE.test(worldlineId))
    return fail('invalid_arguments', 'campaignId/worldlineId 格式不合法');
  const revision = await first(db,
    'SELECT revision,memory_revision FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?',
    owner, campaignId, worldlineId);
  stat.revisionReads++;
  stat.rows++;
  if (!revision) return fail('scope_not_found', '指定的 Campaign/世界线不存在');
  const manifest = await readManifest(db, owner, campaignId, worldlineId, stat);
  if (!manifest) return fail('scope_not_found', '世界线元数据缺失');
  const scope = { campaignId, worldlineId };
  const partitions = V5_SECTIONS.map(section => ({
    section,
    nextQuery: stateQuery(scope, section, 'list')
  }));
  const out = attach({
    readOnly: true,
    view: 'worldlineCard',
    campaignId, worldlineId,
    revision: revision.revision,
    memoryRevision: revision.memory_revision,
    v5Enabled: Boolean(manifest.v5?.enabled),
    entries: [
      { id: 'resume', label: '续局摘要', nextQuery: { tool: 'session_bootstrap', arguments: { ...scope, resume: true } } },
      ...partitions.map(entry => ({ id: entry.section, label: entry.section, nextQuery: entry.nextQuery }))
    ],
    note: '本页不读取 state.v5 或设定正文；六分区由 state_read 按 revision 逐页展开。'
  }, stat, budget);
  return fits(out, budget) ? ok(out) : tooSmall(budget);
}

/** Setting catalog: one row per version-bound document ref, no content. */
export async function v5SettingCatalog(db, owner, input = {}) {
  const stat = stats(), budget = budgetFor('list',input.maxBytes);
  const { campaignId } = input;
  if (typeof campaignId !== 'string' || !CAMPAIGN_RE.test(campaignId)) return fail('invalid_arguments','campaignId 无效');
  if (input.viewer !== undefined && !['gm','player'].includes(input.viewer)) return fail('invalid_arguments','viewer 无效');
  const checked = validateLimit(input); if (checked.failure) return checked.failure;
  const { limit } = checked;
  const exists = await first(db,'SELECT 1 AS ok FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? LIMIT 1',owner,campaignId);
  if (!exists) return fail('scope_not_found','世界不存在');
  const head = await first(db,'SELECT version FROM noa_v3_head WHERE owner_id=?',owner);
  const binding = bindingHash('settingCatalog',owner,campaignId,input.viewer ?? 'player',head.version);
  const decoded = decodeBoundCursor(input.cursor,binding); if (decoded.failure) return decoded.failure;
  const [from,to] = v4IndexRange(campaignId);
  const after = decoded.cursor?.k ?? from;
  if (typeof after !== 'string' || after < from || after >= to) return fail('invalid_cursor','cursor 无效');
  const rows = await select(db,`SELECT key,value FROM noa_v3_index WHERE owner_id=? AND kind=? AND key>? AND key<? AND
    (?='gm' OR json_extract(value,'$.visibility')='public') ORDER BY key LIMIT ?`,owner,INDEX.settingMeta,after,to,input.viewer ?? 'player',limit+1);
  stat.indexReads++; stat.rows+=rows.length; stat.bytesRead+=rows.reduce((n,r)=>n+utf8Length(r.value),0);
  const make = count => {
    const items = rows.slice(0,count).map(row=>{ const ref=parse(row.value); return {...ref,metaSource:'index',nextQuery:nextQuery('readSettingDocument',{campaignId, documentId:ref.documentId, viewer:input.viewer ?? 'player',view:'meta'})}; });
    const cursor=rows.length>count?encodeBoundCursor(binding,{k:rows[count-1].key}):null;
    return attach({readOnly:true,view:'settingCatalog',campaignId,items,nextCursor:cursor,complete:!cursor,truncated:!!cursor,
      page:{limit,returned:count,nextCursor:cursor,complete:!cursor}},stat,budget);
  };
  let count=Math.min(rows.length,limit), out=make(count);
  while(count>1 && !fits(out,budget)) out=make(--count);
  if(!fits(out,budget)) return tooSmall(budget);
  const end=await first(db,'SELECT version FROM noa_v3_head WHERE owner_id=?',owner);
  if(end.version!==head.version) return fail('revision_conflict','设定目录读取期间已变化');
  return ok(out);
}

function describeEntries(value, base) {
  const entries = [];
  if (Array.isArray(value)) {
    value.forEach((child, index) => entries.push({
      path: `${base}/${index}`, index, type: describeType(child), bytes: utf8Length(JSON.stringify(child ?? null))
    }));
  } else if (isObject(value)) {
    for (const key of Object.keys(value).sort()) {
      if (UNSAFE.has(key)) continue;
      const child = value[key];
      entries.push({
        path: `${base}/${escapeJsonPointer(key)}`, key, type: describeType(child),
        bytes: utf8Length(JSON.stringify(child ?? null)),
        children: isObject(child) || Array.isArray(child) ? (Array.isArray(child) ? child.length : Object.keys(child).length) : undefined
      });
    }
  }
  return entries.map(entry => Object.fromEntries(Object.entries(entry).filter(([, v]) => v !== undefined)));
}

function stringPage(text, path, pointerKey, cursorValue, budget, outBase, stat) {
  let offset = 0;
  if (cursorValue) {
    if (!Number.isSafeInteger(cursorValue.o) || cursorValue.o < 0) return { failure: fail('invalid_cursor', 'cursor 无效') };
    offset = cursorValue.o;
  }
  const info = codepointsFromByteOffset(text, offset);
  if (info.error) return { failure: fail('invalid_cursor', 'cursor 位于 UTF-8 字符中间或越界') };
  const all = info.points.map(point => point.char);
  const total = info.totalBytes;
  const make = count => {
    const chunk = all.slice(0, count).join('');
    const bytes = count ? all.slice(0, count).reduce((sum, ch, index) => sum + encoder.encode(ch).length, 0) : 0;
    const nextOffset = offset + bytes;
    const nextCursor = nextOffset < total ? encodeBoundCursor(pointerKey, { o: nextOffset }) : null;
    return attach({
      ...outBase, view: 'value', path, type: 'string', value: chunk,
      slice: { offset, bytes, totalBytes: total, nextCursor },
      nextCursor, complete: nextCursor === null, truncated: nextCursor !== null
    }, stat, budget);
  };
  const full = make(all.length);
  if (fits(full, budget)) return { payload: full };
  let lo = 1;
  let hi = all.length - 1;
  let best = null;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const candidate = make(mid);
    if (fits(candidate, budget)) { best = candidate; lo = mid + 1; }
    else hi = mid - 1;
  }
  if (!best) return { failure: fail('budget_too_small', '单个 UTF-8 字符无法装入 maxBytes') };
  return { payload: best };
}

/** Single setting document: meta/fields/value, all version-and-digest bound. */
export async function v5SettingDocument(db, owner, input = {}) {
  const stat = stats();
  const budget = budgetFor(input.view === 'value' ? 'value' : 'card', input.maxBytes);
  const { campaignId, documentId } = input;
  if (typeof campaignId !== 'string' || !CAMPAIGN_RE.test(campaignId) || typeof documentId !== 'string' || !DOC_ID_RE.test(documentId))
    return fail('invalid_arguments','设定文档读取参数无效');
  const view = input.view ?? 'meta';
  if (!['meta', 'fields', 'value'].includes(view)) return fail('invalid_arguments', 'view 仅支持 meta/fields/value');
  let path = '';
  let pointer = { segments: [] };
  if (view !== 'meta' && input.path !== undefined) {
    const parsed = parseJsonPointer(input.path);
    if (!parsed) return fail('invalid_arguments', 'path 必须是有效 JSON Pointer');
    pointer = parsed;
    path = input.path;
  }
  const document = await readIndex(db,owner,INDEX.currentSetting,v4IndexKey(campaignId,documentId),stat);
  if (!isObject(document) || (input.viewer === 'player' && document.visibility !== 'public')) return fail('setting_not_found','设定不存在');
  const documentDigest=document.digest;
  if (digestOf({...document,digest:undefined})!==documentDigest) return fail('setting_integrity','设定摘要不匹配');
  const base={readOnly:true,view,campaignId,documentId,revision:document.revision,digest:documentDigest,
    kind:document.kind,title:document.title,visibility:document.visibility};
  const pointerKey=bindingHash('settingDocument',owner,campaignId,documentId,document.revision,documentDigest,view,path);
  if (view === 'meta') {
    const fields = describeEntries(document.content ?? {}, '');
    const out = attach({
      ...base,
      fields: fields.slice(0, 100),
      fieldCount: fields.length,
      entries: [
        { id: 'fields', nextQuery: nextQuery('readSettingDocument', {
          campaignId, documentId, viewer: input.viewer, view: 'fields', path: ''
        }) }
      ],
      contentLoaded: false,
      note: '仅返回字段发现入口；正文按 path 按需分页读取。'
    }, stat, budget);
    return fits(out, budget) ? ok(out) : tooSmall(budget);
  }
  const decoded = decodeBoundCursor(input.cursor, pointerKey);
  if (decoded.failure) return decoded.failure;
  const read = readJsonPointer(document.content ?? {}, pointer.segments);
  if (!read.found) {
    const out = attach({ ...base, path, found: false, complete: true, truncated: false, nextCursor: null }, stat, budget);
    return fits(out, budget) ? ok(out) : tooSmall(budget);
  }
  const value = read.value;
  const type = describeType(value);
  if (view === 'value' && type === 'string') {
    const result = stringPage(value, path, pointerKey, decoded.cursor, budget, base, stat);
    if (result.failure) return result.failure;
    return ok(result.payload);
  }
  const limit = input.limit ?? 100;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) return fail('invalid_arguments', 'limit 必须在 1–200');
  let offset = 0;
  if (decoded.cursor) {
    if (!Number.isSafeInteger(decoded.cursor.o) || decoded.cursor.o < 0) return fail('invalid_cursor', 'cursor 无效');
    offset = decoded.cursor.o;
  }
  if (view === 'fields' || type === 'object' || type === 'array') {
    const entries = describeEntries(value, path);
    if (offset > entries.length) return fail('invalid_cursor', 'cursor 无效');
    let pageEntries = entries.slice(offset, offset + limit);
    const make = list => {
      const nextOffset = offset + list.length;
      const cursor = nextOffset < entries.length ? encodeBoundCursor(pointerKey, { o: nextOffset }) : null;
      return attach({
        ...base, path, found: true, view, type, target: { path, type, bytes: utf8Length(JSON.stringify(value ?? null)) },
        fields: list, entries: list, nextCursor: cursor, complete: cursor === null, truncated: cursor !== null,
        page: { offset, limit, returned: list.length, nextCursor: cursor, complete: cursor === null }
      }, stat, budget);
    };
    let out = make(pageEntries);
    while (!fits(out, budget) && pageEntries.length > 1) {
      pageEntries = pageEntries.slice(0, -1);
      out = make(pageEntries);
    }
    if (!fits(out, budget)) return tooSmall(budget);
    return ok(out);
  }
  if (offset) return fail('invalid_cursor', '标量值不接受分页游标');
  const out = attach({
    ...base, path, found: true, type, value, complete: true, truncated: false, nextCursor: null
  }, stat, budget);
  return fits(out, budget) ? ok(out) : tooSmall(budget);
}
