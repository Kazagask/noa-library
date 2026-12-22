import { fail, ok, hashText, isObject } from '../../../packages/core/shared.ts';
import {
  V5_SECTIONS,
  v5CollectionId,
  readCollectionItem,
  readStateCollectionPage
} from './state-core.js';
import {
  WHERE_OPS,
  compareWhereValue,
  encodeBoundCursor,
  decodeBoundCursor,
  consistencyAnchor,
  verifyReadConsistency
} from './read-query.js';
import { byteLengthOf, BUDGET_ENVELOPE_RESERVE } from './response-budget.js';

/**
 * NOA-V5-AKASHA-001 Slice A — strictly read-only V5 state views.
 *
 * Logical partitions (`actors|factions|spaces|noa|clocks|schedules`) are read
 * directly from existing `noa_v3_collection_item` rows under fixed `v5:*`
 * collection ids. No `stateFromComponents`, no QuickJS, no RNG, no revision
 * bump, no event/receipt and no write are involved. Every view returns the
 * worldline revision anchor plus a post-read consistency proof.
 */

export const V5_VIEWS = Object.freeze(['list', 'card', 'fields', 'value']);
export const V5_BUDGETS = Object.freeze({
  list: 8192,
  card: 16384,
  fields: 32768,
  value: 32768,
  hard: 65536
});
export const V5_LIMIT_MAX = 200;
export const V5_SCAN_MAX = 1000;
const V5_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const PATH_MAX = 512;
const PATH_DEPTH_MAX = 8;
const WHERE_MAX = 8;
const WHERE_IN_MAX = 100;
const WHERE_VALUE_MAX_BYTES = 4096;
const UNSAFE = new Set(['__proto__', 'prototype', 'constructor']);
const encoder = new TextEncoder();

const safeId = value => typeof value === 'string' && V5_ID_RE.test(value) && !UNSAFE.has(value);
const jsonBytes = value => encoder.encode(JSON.stringify(value ?? null)).length;
const utf8Length = text => encoder.encode(text).length;
export const describeType = value => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value);

function compareUtf8(left, right) {
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

export function escapeJsonPointer(segment) {
  return String(segment).replace(/~/g, '~0').replace(/\//g, '~1');
}

/** Strict JSON Pointer parser: `/` root, `~0`/`~1` escapes, max depth 8. */
export function parseJsonPointer(path) {
  if (typeof path !== 'string' || path.length > PATH_MAX) return null;
  if (path === '') return { segments: [] };
  if (!path.startsWith('/')) return null;
  const tokens = path.slice(1).split('/');
  if (tokens.length > PATH_DEPTH_MAX) return null;
  const segments = [];
  for (const token of tokens) {
    if (/~(?![01])/.test(token)) return null;
    const segment = token.replace(/~1/g, '/').replace(/~0/g, '~');
    if (UNSAFE.has(segment)) return null;
    segments.push(segment);
  }
  return { segments };
}

export function readJsonPointer(root, segments) {
  let current = root;
  for (const segment of segments) {
    if (Array.isArray(current)) {
      if (!/^(0|[1-9]\d*)$/.test(segment)) return { found: false };
      const index = Number(segment);
      if (!Number.isSafeInteger(index) || index < 0 || index >= current.length || !(index in current)) return { found: false };
      current = current[index];
    } else if (current !== null && typeof current === 'object' && Object.hasOwn(current, segment)) {
      current = current[segment];
    } else {
      return { found: false };
    }
  }
  return { found: true, value: current };
}

function newStats() {
  return { componentReads: 0, collectionReads: 0, collectionRows: 0, docReads: 0, docRows: 0, bytesRead: 0 };
}

/**
 * Measure the complete MCP tools/call JSON response for a V5 payload, not just
 * the inner data JSON. The Worker returns both `content[0].text` (the
 * stringified result) and `structuredContent`; both are counted so maxBytes
 * caps the envelope the client actually receives. A 9-digit request id and
 * the release field are included as a small conservative wrapper reserve.
 */
const MCP_RELEASE = '2.2.4-storage-reliability';
export function mcpEnvelopeBytes(payload) {
  const result = { ok: true, data: { release: MCP_RELEASE, ...payload } };
  const text = JSON.stringify(result);
  const envelope = JSON.stringify({
    jsonrpc: '2.0', id: 999999999,
    result: { content: [{ type: 'text', text }], structuredContent: result.data, isError: false }
  });
  return byteLengthOf(envelope);
}
const exceedsBudget = (payload, budget) => mcpEnvelopeBytes(payload) > budget.cap;

function reserveBudget(view, requested) {
  const viewCap = V5_BUDGETS[view] ?? V5_BUDGETS.card;
  const raw = Number(requested);
  const hasRequest = Number.isFinite(raw) && raw > 0;
  const requestedMaxBytes = hasRequest ? Math.floor(raw) : null;
  const ceiling = Math.min(viewCap, V5_BUDGETS.hard);
  const cap = hasRequest ? Math.min(ceiling, requestedMaxBytes) : ceiling;
  return {
    cap,
    requestedMaxBytes,
    capped: hasRequest && requestedMaxBytes > ceiling
  };
}

const budgetDiag = budget => ({
  maxBytes: budget.cap,
  requestedMaxBytes: budget.requestedMaxBytes,
  capped: budget.capped
});

function attachMeta(payload, stats, expected, budget, trimmed, includeBudget) {
  const meta = {
    physical: { ...stats },
    returned: { bytes: 0 },
    trimmed: Boolean(trimmed),
    consistency: {
      revisionChecked: true,
      columns: ['revision', 'memory_revision', 'rng_cursor'],
      ...expected
    }
  };
  if (includeBudget || budget.requestedMaxBytes !== null || trimmed) {
    meta.budget = { maxBytes: budget.cap, requestedMaxBytes: budget.requestedMaxBytes, capped: budget.capped };
  }
  const out = { ...payload, meta };
  let stable = -1;
  for (let i = 0; i < 8; i++) {
    const actual = byteLengthOf(out);
    if (actual === stable) break;
    stable = actual;
    out.meta.returned.bytes = stable;
  }
  return out;
}

async function finalizeView(ctx, out, expected) {
  if (!out.meta.consistency?.revisionChecked) return fail('invalid_state', 'missing consistency proof');
  const consistency = await verifyReadConsistency(ctx.db, ctx.owner, ctx.scope, expected);
  if (!consistency.ok) return consistency;
  return ok(out);
}

async function readItem(ctx, section, itemKey) {
  const row = await readCollectionItem(ctx.db, ctx.owner, ctx.scope, v5CollectionId(section), itemKey);
  ctx.stats.collectionReads++;
  if (row) {
    ctx.stats.collectionRows++;
    ctx.stats.bytesRead += jsonBytes(row.value);
  }
  return row;
}

function summarize(key, value) {
  const item = { id: key };
  if (isObject(value)) {
    for (const field of ['name', 'type', 'status', 'summary']) {
      if (Object.hasOwn(value, field) && value[field] !== undefined) item[field] = value[field];
    }
  }
  return item;
}

function compareWhereClauses(clauses, value) {
  if (!clauses) return true;
  for (const clause of clauses) {
    const read = readJsonPointer(value, clause.segments);
    if (!compareWhereValue(read.found, read.value, clause.op, clause.value)) return false;
  }
  return true;
}

function validateWhere(where) {
  if (where === undefined) return { clauses: null };
  if (!Array.isArray(where) || where.length > WHERE_MAX) {
    return { failure: fail('invalid_arguments', 'where 必须是至多 8 条条件的数组') };
  }
  const clauses = [];
  for (const clause of where) {
    if (!isObject(clause) || Object.keys(clause).some(key => !['path', 'op', 'value'].includes(key))) {
      return { failure: fail('invalid_arguments', 'where 条件必须是含 path/op/value 的对象') };
    }
    const pointer = parseJsonPointer(clause.path);
    if (!pointer) return { failure: fail('invalid_arguments', 'where.path 必须是有效 JSON Pointer') };
    if (!WHERE_OPS.includes(clause.op)) return { failure: fail('invalid_arguments', 'where.op 无效') };
    if (clause.op === 'exists') {
      if (clause.value !== undefined) return { failure: fail('invalid_arguments', 'exists 不接受 value') };
      clauses.push({ segments: pointer.segments, op: 'exists' });
      continue;
    }
    if (clause.value === undefined) return { failure: fail('invalid_arguments', 'where.value 缺失') };
    if (clause.op === 'in' && (!Array.isArray(clause.value) || clause.value.length > WHERE_IN_MAX)) {
      return { failure: fail('invalid_arguments', 'in 条件 value 必须是至多 100 项的数组') };
    }
    if (clause.op === 'contains' && !['string', 'number', 'boolean'].includes(typeof clause.value)) {
      return { failure: fail('invalid_arguments', 'contains 条件 value 必须是标量') };
    }
    let size;
    try { size = utf8Length(JSON.stringify(clause.value ?? null)); } catch { return { failure: fail('invalid_arguments', 'where.value 不可序列化') }; }
    if (size > WHERE_VALUE_MAX_BYTES) return { failure: fail('invalid_arguments', 'where.value 超出体积上限') };
    clauses.push({ segments: pointer.segments, op: clause.op, value: clause.value });
  }
  return { clauses };
}

function bindingHashFor(owner, scope, expected, { section, view, id, path, where }) {
  return hashText(JSON.stringify({
    v: 'noa-v5-read/v1',
    owner,
    campaignId: scope.campaignId,
    worldlineId: scope.worldlineId,
    section,
    view,
    id: id ?? null,
    path: path ?? '',
    revision: expected.revision,
    where: where ?? null
  })).slice(0, 32);
}

function orderCardKeys(keys) {
  const head = ['id', 'name'].filter(key => keys.includes(key));
  const tail = keys.filter(key => !head.includes(key)).sort(compareUtf8);
  return [...head, ...tail];
}

function describeEntries(value, basePointer, baseSegments) {
  const entries = [];
  if (Array.isArray(value)) {
    const pointer = basePointer;
    for (let index = 0; index < value.length; index++) {
      const childPointer = `${pointer}/${index}`;
      const child = value[index];
      entries.push({ path: childPointer, index, type: describeType(child), bytes: jsonBytes(child) });
    }
    return entries;
  }
  if (isObject(value)) {
    const pointer = basePointer;
    for (const key of Object.keys(value).sort(compareUtf8)) {
      if (UNSAFE.has(key)) continue;
      const childPointer = `${pointer}/${escapeJsonPointer(key)}`;
      const child = value[key];
      entries.push({ path: childPointer, key, type: describeType(child), bytes: jsonBytes(child) });
    }
  }
  return entries;
}

function withChildren(entry, value) {
  if (entry.type === 'object' && isObject(value)) return { ...entry, children: Object.keys(value).length };
  if (entry.type === 'array' && Array.isArray(value)) return { ...entry, children: value.length };
  return entry;
}

async function listView(ctx, section, args, expected, budget, base) {
  const whereChecked = validateWhere(args.where);
  if (whereChecked.failure) return whereChecked.failure;
  const clauses = whereChecked.clauses;
  const limit = args.limit ?? 25;
  const binding = bindingHashFor(ctx.owner, ctx.scope, expected, {
    section, view: 'list', id: null, path: '', where: args.where ?? null
  });
  const decoded = decodeBoundCursor(args.cursor, binding);
  if (decoded.failure) return decoded.failure;
  let startKey = null;
  if (decoded.cursor) {
    if (typeof decoded.cursor.k !== 'string' || !decoded.cursor.k.length || utf8Length(decoded.cursor.k) > 256) {
      return fail('invalid_cursor', 'cursor 无效');
    }
    startKey = decoded.cursor.k;
  }
  const collection = v5CollectionId(section);
  const fetchPage = async (afterKey, batchSize) => {
    const rows = await readStateCollectionPage(ctx.db, ctx.owner, ctx.scope, collection, batchSize, afterKey);
    ctx.stats.collectionReads++;
    ctx.stats.collectionRows += rows.length;
    for (const row of rows) ctx.stats.bytesRead += jsonBytes(row.value);
    return rows;
  };
  let scanned = 0;
  let examinedLast = null;
  let exhausted = false;
  let hasMore = false;
  const matched = [];
  while (matched.length < limit && scanned < V5_SCAN_MAX) {
    const remaining = limit - matched.length;
    const batchSize = Math.min(
      clauses ? Math.min(64, Math.max(limit * 4, 8)) : remaining + 1,
      V5_SCAN_MAX - scanned
    );
    const batch = await fetchPage(startKey, batchSize);
    if (!batch.length) { exhausted = true; break; }
    let consumed = 0;
    for (const row of batch) {
      consumed++;
      scanned++;
      examinedLast = row.key;
      if (!compareWhereClauses(clauses, row.value)) continue;
      matched.push({ rowKey: row.key, item: summarize(row.key, row.value) });
      if (matched.length >= limit) break;
    }
    if (matched.length >= limit) {
      // Mirror QUERY-001: a short batch is exhausted only when fully consumed;
      // unread rows after the page-filled match keep a continuation cursor.
      const moreInBatch = consumed < batch.length;
      exhausted = !moreInBatch && batch.length < batchSize;
      hasMore = moreInBatch || batch.length === batchSize;
      break;
    }
    if (batch.length < batchSize) { exhausted = true; break; }
    startKey = batch[batch.length - 1].key;
  }
  if (!exhausted && !hasMore && scanned >= V5_SCAN_MAX && examinedLast !== null) {
    const ahead = await fetchPage(examinedLast, 1);
    if (ahead.length) hasMore = true;
    else exhausted = true;
  }
  const more = hasMore && !exhausted;
  const originalCursor = more && examinedLast !== null ? encodeBoundCursor(binding, { k: examinedLast }) : null;
  const items = matched.map(entry => entry.item);
  const keys = matched.map(entry => entry.rowKey);
  const build = (count, cursor, truncated) => {
    const trimmed = truncated || scanned > count;
    const payload = {
      ...base,
      items: items.slice(0, count),
      nextCursor: cursor,
      truncated: Boolean(truncated),
      complete: !cursor,
      page: { limit, returned: count, scanned, nextCursor: cursor, truncated: Boolean(truncated), complete: !cursor }
    };
    return attachMeta(payload, ctx.stats, expected, budget, trimmed, args.maxBytes !== undefined || truncated);
  };
  let count = items.length;
  let cursor = originalCursor;
  let truncated = Boolean(originalCursor) || (scanned >= V5_SCAN_MAX && !exhausted);
  let out = build(count, cursor, truncated);
  while (exceedsBudget(out, budget) && count > 1) {
    count--;
    cursor = encodeBoundCursor(binding, { k: keys[count - 1] });
    truncated = true;
    out = build(count, cursor, true);
  }
  if (exceedsBudget(out, budget)) {
    return fail('budget_too_small', '单条列表记录无法装入 maxBytes，不返回不可继续的空页', {
      ...budgetDiag(budget), minimumBytes: byteLengthOf(out)
    });
  }
  return finalizeView(ctx, out, expected);
}

function unloadedNextQuery(scope, section, itemId, path, revision) {
  const args = {
    campaignId: scope.campaignId,
    worldlineId: scope.worldlineId,
    section,
    view: 'value',
    path,
    expectedRevision: revision
  };
  if (section !== 'noa') args.id = itemId;
  return { tool: 'state_read', arguments: args };
}

// A read-only dictionary of existing first-level machine references. The keys
// and values of the persistent business record remain unchanged.
function referenceKeys(section, card) {
  const refs = new Map();
  const add = (id, targets) => {
    if (safeId(id) && !refs.has(id)) refs.set(id, Array.isArray(targets) ? targets : [targets]);
  };
  if (section === 'actors') {
    add(card.fatherId, 'actors'); add(card.motherId, 'actors');
    add(card.location?.spaceId, 'spaces');
    for (const row of Array.isArray(card.affiliations) ? card.affiliations : []) add(row?.factionId, 'factions');
  } else if (section === 'factions') {
    add(card.parentId, 'factions'); add(card.headquartersId, 'spaces');
    for (const id of Array.isArray(card.leaderIds) ? card.leaderIds : []) add(id, 'actors');
    for (const id of Array.isArray(card.territoryIds) ? card.territoryIds : []) add(id, 'spaces');
  } else if (section === 'spaces') {
    add(card.parentId, 'spaces'); add(card.clockId, 'clocks');
  } else if (section === 'schedules') {
    add(card.clockId, 'clocks');
    const owner = card.ownerRef;
    const targets = ['actors', 'factions', 'spaces'];
    if (typeof owner === 'string') add(owner, targets);
    else if (owner && (!owner.section || targets.includes(owner.section))) add(owner.id, owner.section ?? targets);
  }
  return [...refs.entries()].sort(([a], [b]) => compareUtf8(a,b));
}
async function referenceSummary(ctx, [id, targets]) {
  for (const section of targets) {
    const row = await readItem(ctx, section, id);
    if (!row || !isObject(row.value)) continue;
    const summary = {};
    const slots = section === 'clocks' ? ['name','now','unit']
      : section === 'schedules' ? ['name','status','dueAt'] : ['name','type','status'];
    for (const key of slots) {
      const value = row.value[key];
      if ((typeof value === 'string' && utf8Length(value) <= 256) || typeof value === 'number' || typeof value === 'boolean') summary[key] = value;
    }
    return summary;
  }
  return { missing: true };
}
const REF_PAGE_MAX = 24;

async function referenceView(ctx, section, itemId, args, expected, budget, base, path, pointer) {
  const row = await readItem(ctx, section, itemId);
  const refs = row && isObject(row.value) ? referenceKeys(section, row.value) : [];
  const binding = bindingHashFor(ctx.owner, ctx.scope, expected, { section, view: args.view, id: itemId, path, where: null });
  const decoded = decodeBoundCursor(args.cursor, binding);
  if (decoded.failure) return decoded.failure;
  const offset = decoded.cursor?.o ?? 0;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > refs.length) return fail('invalid_cursor', 'cursor 无效');
  const build = (value, nextOffset, found = true) => {
    const nextCursor = nextOffset < refs.length && pointer.segments.length === 1 ? encodeBoundCursor(binding, { o: nextOffset }) : null;
    const result = { ...base, id: itemId, path, found, ...(found ? { value, type: describeType(value) } : {}),
      nextCursor, complete: nextCursor === null, truncated: nextCursor !== null };
    return attachMeta(result, ctx.stats, expected, budget, nextCursor !== null, true);
  };
  if (pointer.segments.length > 1) {
    if (decoded.cursor) return fail('invalid_cursor', 'cursor 无效');
    const ref = refs.find(([id]) => id === pointer.segments[1]);
    const got = ref ? readJsonPointer(await referenceSummary(ctx, ref), pointer.segments.slice(2)) : { found: false };
    const out = build(got.value, refs.length, got.found);
    if (exceedsBudget(out,budget)) return fail('budget_too_small','引用摘要超出预算');
    return finalizeView(ctx,out,expected);
  }
  if (!row) return finalizeView(ctx,build(undefined,refs.length,false),expected);
  const value = Object.create(null);
  let index = offset;
  let out = build(value,index);
  for (const ref of refs.slice(offset,offset + Math.min(args.limit ?? REF_PAGE_MAX,REF_PAGE_MAX))) {
    value[ref[0]] = await referenceSummary(ctx,ref);
    const candidate = build(value,index + 1);
    if (exceedsBudget(candidate,budget)) { delete value[ref[0]]; break; }
    index++;
    out = candidate;
  }
  if (index === offset && index < refs.length || exceedsBudget(out,budget)) return fail('budget_too_small','引用摘要无法装入预算');
  return finalizeView(ctx,build(value,index),expected);
}

async function cardView(ctx, section, itemId, args, expected, budget, base) {
  const row = await readItem(ctx, section, itemId);
  if (!row) {
    const out = attachMeta({
      ...base, id: itemId, found: false, card: null, unloaded: [],
      complete: true, truncated: false, nextCursor: null
    }, ctx.stats, expected, budget, false, args.maxBytes !== undefined);
    if (exceedsBudget(out, budget)) return fail('budget_too_small', 'V5 卡片响应无法装入 maxBytes', { ...budgetDiag(budget), minimumBytes: byteLengthOf(out) });
    return finalizeView(ctx, out, expected);
  }
  const value = row.value;
  if (!isObject(value)) return fail('state_corrupt', 'V5 卡片记录不是对象', { section, id: itemId });
  const keys = Object.keys(value).filter(key => !UNSAFE.has(key) && key !== '$ref');
  const refs = referenceKeys(section, value);
  const ordered = orderCardKeys(keys);
  const loaded = new Set(['id', 'name'].filter(key => keys.includes(key)));
  const unloadedDescriptor = key => {
    const path = `/${escapeJsonPointer(key)}`;
    return {
      path,
      type: describeType(value[key]),
      bytes: jsonBytes(value[key]),
      nextQuery: unloadedNextQuery(ctx.scope, section, itemId, path, expected.revision)
    };
  };
  const makePayload = () => {
    const card = {};
    for (const key of ordered) if (loaded.has(key)) card[key] = value[key];
    const remaining = ordered.filter(key => !loaded.has(key));
    let unloaded = remaining.map(unloadedDescriptor);
    const total = unloaded.length;
    const make = (list, truncatedList) => {
      const payload = {
        ...base, id: itemId, found: true, card, unloaded: list,
        complete: list.length === 0 && !truncatedList && refs.length === 0,
        truncated: list.length > 0 || truncatedList || refs.length > 0,
        ...(refs.length ? { refComplete: false, refNextQuery: unloadedNextQuery(ctx.scope, section, itemId, '/$ref', expected.revision) } : {}),
        nextCursor: null
      };
      if (truncatedList) {
        payload.unloadedTruncated = true;
        payload.unloadedTotal = total;
      }
      const trimmed = payload.truncated;
      return attachMeta(payload, ctx.stats, expected, budget, trimmed, args.maxBytes !== undefined || trimmed);
    };
    let truncatedList = false;
    let out = make(unloaded, false);
    while (exceedsBudget(out, budget) && unloaded.length > 0) {
      unloaded = unloaded.slice(0, -1);
      truncatedList = true;
      out = make(unloaded, true);
    }
    return out;
  };
  let out = makePayload();
  if (exceedsBudget(out, budget)) {
    return fail('budget_too_small', 'V5 卡片最小字段无法装入 maxBytes', { ...budgetDiag(budget), minimumBytes: byteLengthOf(out) });
  }
  for (const key of ordered) {
    if (loaded.has(key)) continue;
    loaded.add(key);
    const candidate = makePayload();
    if (!exceedsBudget(candidate, budget)) out = candidate;
    else loaded.delete(key);
  }
  if (refs.length) {
    const dictionary = Object.create(null);
    const original = out;
    let count = 0;
    for (const ref of refs.slice(0, REF_PAGE_MAX)) {
      dictionary[ref[0]] = await referenceSummary(ctx,ref);
      const complete = count + 1 === refs.length;
      const { meta, refNextQuery, ...rest } = original;
      const payload = { ...rest, card: { ...original.card, $ref: dictionary },
        refComplete: complete, ...(complete ? {} : { refNextQuery }),
        complete: complete && !original.unloaded.length && !original.unloadedTruncated,
        truncated: !complete || original.unloaded.length > 0 || Boolean(original.unloadedTruncated) };
      const candidate = attachMeta(payload,ctx.stats,expected,budget,payload.truncated,true);
      if (exceedsBudget(candidate,budget)) { delete dictionary[ref[0]]; break; }
      count++;
      out = candidate;
    }
    const { meta, ...payload } = out;
    out = attachMeta(payload,ctx.stats,expected,budget,payload.truncated,true);
    if (exceedsBudget(out,budget)) return fail('budget_too_small','引用摘要响应超出预算');
  }
  return finalizeView(ctx, out, expected);
}

async function fieldsView(ctx, section, itemId, args, expected, budget, base, path, pointer) {
  const limit = args.limit ?? 100;
  const row = await readItem(ctx, section, itemId);
  const binding = bindingHashFor(ctx.owner, ctx.scope, expected, { section, view: 'fields', id: itemId, path, where: null });
  const decoded = decodeBoundCursor(args.cursor, binding);
  if (decoded.failure) return decoded.failure;
  let offset = 0;
  if (decoded.cursor) {
    if (!Number.isSafeInteger(decoded.cursor.o) || decoded.cursor.o < 0) return fail('invalid_cursor', 'cursor 无效');
    offset = decoded.cursor.o;
  }
  if (!row) {
    const out = attachMeta({
      ...base, id: itemId, found: false, path, target: { path, type: 'missing', bytes: 0 }, fields: [],
      nextCursor: null, complete: true, truncated: false
    }, ctx.stats, expected, budget, false, args.maxBytes !== undefined);
    if (exceedsBudget(out, budget)) return fail('budget_too_small', 'V5 字段发现响应无法装入 maxBytes', { ...budgetDiag(budget), minimumBytes: byteLengthOf(out) });
    return finalizeView(ctx, out, expected);
  }
  const read = readJsonPointer(row.value, pointer.segments);
  if (!read.found) {
    const out = attachMeta({
      ...base, id: itemId, found: false, path, target: { path, type: 'missing', bytes: 0 }, fields: [],
      nextCursor: null, complete: true, truncated: false
    }, ctx.stats, expected, budget, false, args.maxBytes !== undefined);
    if (exceedsBudget(out, budget)) return fail('budget_too_small', 'V5 字段发现响应无法装入 maxBytes', { ...budgetDiag(budget), minimumBytes: byteLengthOf(out) });
    return finalizeView(ctx, out, expected);
  }
  const target = read.value;
  const allEntries = describeEntries(target, path, pointer.segments).map(entry => {
    const child = Array.isArray(target) ? target[entry.index] : target[entry.key];
    return withChildren(entry, child);
  });
  if (offset > allEntries.length) return fail('invalid_cursor', 'cursor 无效');
  let pageEntries = allEntries.slice(offset, offset + limit);
  const targetMeta = { path, type: describeType(target), bytes: jsonBytes(target) };
  const build = (entries, nextOffset) => {
    const nextCursor = nextOffset < allEntries.length ? encodeBoundCursor(binding, { o: nextOffset }) : null;
    const payload = {
      ...base, id: itemId, found: true, path, target: targetMeta, fields: entries,
      nextCursor, complete: nextCursor === null, truncated: nextCursor !== null,
      page: { offset, limit, returned: entries.length, nextCursor, complete: nextCursor === null, truncated: nextCursor !== null }
    };
    return attachMeta(payload, ctx.stats, expected, budget, nextCursor !== null, args.maxBytes !== undefined || nextCursor !== null);
  };
  let nextOffset = offset + pageEntries.length;
  let out = build(pageEntries, nextOffset);
  while (exceedsBudget(out, budget) && pageEntries.length > 1) {
    pageEntries = pageEntries.slice(0, -1);
    nextOffset = offset + pageEntries.length;
    out = build(pageEntries, nextOffset);
  }
  if (exceedsBudget(out, budget)) {
    return fail('budget_too_small', 'V5 字段条目无法装入 maxBytes', { ...budgetDiag(budget), minimumBytes: byteLengthOf(out) });
  }
  return finalizeView(ctx, out, expected);
}

export function codepointsFromByteOffset(text, offset) {
  const points = [];
  let pos = 0;
  for (const char of text) {
    const size = encoder.encode(char).length;
    if (pos + size <= offset) {
      pos += size;
      continue;
    }
    if (pos < offset) return { error: 'invalid_cursor' };
    points.push({ char, bytes: size });
    pos += size;
  }
  if (offset > pos) return { error: 'invalid_cursor' };
  return { points, totalBytes: pos };
}

async function valueView(ctx, section, itemId, args, expected, budget, base, path, pointer) {
  const limit = args.limit ?? 100;
  const row = await readItem(ctx, section, itemId);
  const binding = bindingHashFor(ctx.owner, ctx.scope, expected, { section, view: 'value', id: itemId, path, where: null });
  const decoded = decodeBoundCursor(args.cursor, binding);
  if (decoded.failure) return decoded.failure;
  const missing = () => attachMeta({
    ...base, id: itemId, found: false, path, complete: true, truncated: false, nextCursor: null
  }, ctx.stats, expected, budget, false, args.maxBytes !== undefined);
  if (!row) {
    const out = missing();
    if (exceedsBudget(out, budget)) return fail('budget_too_small', 'V5 读取响应无法装入 maxBytes', { ...budgetDiag(budget), minimumBytes: byteLengthOf(out) });
    return finalizeView(ctx, out, expected);
  }
  const read = readJsonPointer(row.value, pointer.segments);
  if (!read.found) {
    const out = missing();
    if (exceedsBudget(out, budget)) return fail('budget_too_small', 'V5 读取响应无法装入 maxBytes', { ...budgetDiag(budget), minimumBytes: byteLengthOf(out) });
    return finalizeView(ctx, out, expected);
  }
  const value = read.value;
  const type = describeType(value);
  const cursor = decoded.cursor;

  if (type === 'string') {
    let offset = 0;
    if (cursor) {
      if (!Number.isSafeInteger(cursor.o) || cursor.o < 0) return fail('invalid_cursor', 'cursor 无效');
      offset = cursor.o;
    }
    if (offset > utf8Length(value)) return fail('invalid_cursor', 'cursor 无效');
    const info = codepointsFromByteOffset(value, offset);
    if (info.error) return fail('invalid_cursor', 'cursor 位于 UTF-8 字符中间');
    const totalBytes = info.totalBytes;
    const build = (chunkText, chunkBytes, nextOffset) => {
      const nextCursor = nextOffset < totalBytes ? encodeBoundCursor(binding, { o: nextOffset }) : null;
      const slice = { offset, bytes: chunkBytes, totalBytes, nextCursor };
      const payload = {
        ...base, id: itemId, found: true, path, type, value: chunkText, slice,
        nextCursor, complete: nextCursor === null, truncated: nextCursor !== null
      };
      return attachMeta(payload, ctx.stats, expected, budget, nextCursor !== null, args.maxBytes !== undefined || nextCursor !== null);
    };
    const fullText = info.points.map(point => point.char).join('');
    const fullBytes = totalBytes - offset;
    const fullOut = build(fullText, fullBytes, totalBytes);
    if (!exceedsBudget(fullOut, budget)) return finalizeView(ctx, fullOut, expected);
    const points = info.points;
    if (!points.length) {
      return fail('budget_too_small', 'V5 字符串响应无法装入 maxBytes', { ...budgetDiag(budget), minimumBytes: byteLengthOf(fullOut) });
    }
    const prefix = [];
    let accumulated = 0;
    for (const point of points) { accumulated += point.bytes; prefix.push(accumulated); }
    const makeFor = count => {
      const chunkText = points.slice(0, count).map(point => point.char).join('');
      const chunkBytes = count === 0 ? 0 : prefix[count - 1];
      return build(chunkText, chunkBytes, offset + chunkBytes);
    };
    let best = null;
    let lo = 1;
    let hi = points.length - 1;
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      const candidate = makeFor(mid);
      if (!exceedsBudget(candidate, budget)) { best = candidate; lo = mid + 1; }
      else hi = mid - 1;
    }
    if (!best) {
      const minimum = makeFor(1);
      return fail('budget_too_small', '单个 UTF-8 字符无法装入 maxBytes，不返回零进度游标', {
        ...budgetDiag(budget), minimumBytes: byteLengthOf(minimum)
      });
    }
    return finalizeView(ctx, best, expected);
  }

  if (type !== 'object' && type !== 'array') {
    if (cursor) return fail('invalid_cursor', 'cursor 无效');
    const out = attachMeta({
      ...base, id: itemId, found: true, path, type, value,
      complete: true, truncated: false, nextCursor: null
    }, ctx.stats, expected, budget, false, args.maxBytes !== undefined);
    if (exceedsBudget(out, budget)) return fail('budget_too_small', 'V5 标量响应无法装入 maxBytes', { ...budgetDiag(budget), minimumBytes: byteLengthOf(out) });
    return finalizeView(ctx, out, expected);
  }

  if (!cursor) {
    const full = attachMeta({
      ...base, id: itemId, found: true, path, type, value,
      complete: true, truncated: false, nextCursor: null
    }, ctx.stats, expected, budget, false, args.maxBytes !== undefined);
    if (!exceedsBudget(full, budget)) return finalizeView(ctx, full, expected);
  }

  let offset = 0;
  if (cursor) {
    if (!Number.isSafeInteger(cursor.o) || cursor.o < 0) return fail('invalid_cursor', 'cursor 无效');
    offset = cursor.o;
  }
  const entries = describeEntries(value, path, pointer.segments);
  if (offset > entries.length) return fail('invalid_cursor', 'cursor 无效');
  let pageEntries = entries.slice(offset, offset + limit);
  const build = (list, nextOffset) => {
    const nextCursor = nextOffset < entries.length ? encodeBoundCursor(binding, { o: nextOffset }) : null;
    const payload = {
      ...base, id: itemId, found: true, path, type, entries: list,
      nextCursor, complete: nextCursor === null, truncated: nextCursor !== null,
      page: { offset, limit, returned: list.length, nextCursor, complete: nextCursor === null, truncated: nextCursor !== null }
    };
    return attachMeta(payload, ctx.stats, expected, budget, nextCursor !== null, args.maxBytes !== undefined || nextCursor !== null);
  };
  let nextOffset = offset + pageEntries.length;
  let out = build(pageEntries, nextOffset);
  while (exceedsBudget(out, budget) && pageEntries.length > 1) {
    pageEntries = pageEntries.slice(0, -1);
    nextOffset = offset + pageEntries.length;
    out = build(pageEntries, nextOffset);
  }
  if (exceedsBudget(out, budget)) {
    const minimum = entries.length ? build([entries[offset]], offset + 1) : out;
    return fail('budget_too_small', 'V5 容器条目无法装入 maxBytes', { ...budgetDiag(budget), minimumBytes: byteLengthOf(minimum) });
  }
  return finalizeView(ctx, out, expected);
}

/**
 * Entry point used by storage-v3 `state_read` for a V5-enabled worldline.
 * The caller already resolved the explicit scope and captured the revision
 * row; this function validates V5-only options and performs all reads.
 */
export async function readV5StateView({ db, owner, scope, args, revisionRow }) {
  if (!V5_SECTIONS.includes(args.section)) {
    return fail('unsupported_section', '不是 V5 状态分区', { section: args.section, supported: [...V5_SECTIONS] });
  }
  if (!revisionRow) return fail('scope_not_found', '作用域 revision 缺失');
  const expected = consistencyAnchor(revisionRow);
  if (args.expectedRevision !== undefined) {
    if (!Number.isSafeInteger(args.expectedRevision) || args.expectedRevision < 0) {
      return fail('invalid_arguments', 'expectedRevision 必须是非负整数');
    }
    if (args.expectedRevision !== expected.revision) {
      return fail('revision_conflict', `revision 不匹配，当前 ${expected.revision}`, {
        expectedRevision: args.expectedRevision, actualRevision: expected.revision, actual: expected.revision
      });
    }
  }
  if (args.paths !== undefined || args.fields !== undefined || args.itemKey !== undefined
      || args.entityId !== undefined || args.actorId !== undefined) {
    return fail('invalid_arguments', 'V5 section 读取请使用 view/id/path/where，不再支持 paths/fields/itemKey/entityId');
  }
  const view = args.view ?? ((args.id !== undefined || args.path !== undefined) ? 'card' : 'list');
  if (!V5_VIEWS.includes(view)) {
    return fail('invalid_arguments', 'view 必须是 list/card/fields/value', { view: args.view });
  }
  if (args.limit !== undefined && (!Number.isSafeInteger(args.limit) || args.limit < 1 || args.limit > V5_LIMIT_MAX)) {
    return fail('invalid_arguments', `limit 必须在 1–${V5_LIMIT_MAX}`);
  }
  if (view === 'list') {
    if (args.path !== undefined) return fail('invalid_arguments', 'list 视图不接受 path');
    if (args.id !== undefined) return fail('invalid_arguments', 'list 视图不接受 id');
  } else {
    if (view === 'card' && (args.limit !== undefined || args.cursor !== undefined)) {
      return fail('invalid_arguments', 'card 视图不接受 limit 或 cursor');
    }
    if (view === 'card' && args.path !== undefined) return fail('invalid_arguments', 'card 视图不接受 path');
    if ((view === 'fields' || view === 'value') && args.where !== undefined) {
      return fail('invalid_arguments', `${view} 视图不接受 where`);
    }
    if (args.section === 'noa') {
      if (args.id !== undefined && args.id !== 'noa') return fail('invalid_arguments', 'noa 单例 id 只能省略或为 noa');
    } else if (args.id === undefined) {
      return fail('invalid_arguments', `${args.section} 的 ${view} 视图必须提供 id`);
    } else if (!safeId(args.id)) {
      return fail('invalid_arguments', 'id 必须匹配 [A-Za-z0-9_.:-]{1,128}');
    }
  }
  if (view === 'list' && args.where !== undefined) {
    // validated inside listView
  } else if (view !== 'list' && args.where !== undefined) {
    return fail('invalid_arguments', `${view} 视图不接受 where`);
  }
  let pointer = { segments: [] };
  let path = '';
  if (view === 'fields' || view === 'value') {
    if (args.path !== undefined) {
      const parsed = parseJsonPointer(args.path);
      if (!parsed) return fail('invalid_arguments', 'path 必须是有效 JSON Pointer（支持中文/转义 key，深度至多 8）');
      pointer = parsed;
      path = args.path;
    }
  }
  if (view === 'list') {
    if (args.cursor !== undefined && args.cursor !== '' && typeof args.cursor !== 'string') {
      return fail('invalid_cursor', 'cursor 无效');
    }
  }
  const budget = reserveBudget(view, args.maxBytes);
  if (budget.cap <= BUDGET_ENVELOPE_RESERVE) {
    return fail('budget_too_small', 'maxBytes 小于最小响应信封预算', {
      ...budgetDiag(budget), minimumBytes: BUDGET_ENVELOPE_RESERVE + 1
    });
  }
  const base = {
    mode: 'read',
    readOnly: true,
    committed: false,
    campaignId: scope.campaignId,
    worldlineId: scope.worldlineId,
    section: args.section,
    view,
    revision: expected.revision,
    memoryRevision: expected.memoryRevision
  };
  const ctx = { db, owner, scope, stats: newStats() };
  const itemId = args.section === 'noa' ? 'noa' : args.id;
  if (view === 'list') return listView(ctx, args.section, args, expected, budget, base);
  if (view === 'card') return cardView(ctx, args.section, itemId, args, expected, budget, base);
  if (pointer.segments[0] === '$ref') {
    if (view !== 'value') return fail('invalid_arguments','引用摘要使用 view:value 与 path:/$ref');
    return referenceView(ctx,args.section,itemId,args,expected,budget,base,path,pointer);
  }
  if (view === 'fields') return fieldsView(ctx, args.section, itemId, args, expected, budget, base, path, pointer);
  return valueView(ctx, args.section, itemId, args, expected, budget, base, path, pointer);
}
