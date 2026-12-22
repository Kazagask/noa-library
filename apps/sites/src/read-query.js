import { fail, ok, hashText, isObject } from '../../../packages/core/shared.ts';
import { readComponent, worldlineV5Enabled, V5_SECTIONS } from './state-core.js';
import {
  readStateCollectionMeta,
  readStateCollectionSlice,
  readStateDocument,
  STATE_COLLECTIONS,
  LEGACY_STATE_COLLECTIONS
} from './state-access.js';

/**
 * NOA-V4.1-QUERY-001 — strictly read-only Action query engine.
 *
 * A read-query Action is a versioned Action Config (managed by action_manage)
 * whose rule.kind is `noa-v4-read-query/v1`. It is declarative: no QuickJS
 * Program, no RNG, no effects, no transaction, no revision bump. It resolves a
 * bounded source through state-access component/collection/document readers and
 * returns a structured projection plus the worldline revision and Config/Program
 * version it was computed from.
 *
 * Physical reads and returned rows are tracked separately so callers can tell
 * "we read 10 rows and returned 1" from "we only read 1 row".
 */

export const READ_QUERY_KIND = 'noa-v4-read-query/v1';
export const READ_QUERY_PROGRAM = Object.freeze({
  programId: 'noa-v4-read-query',
  version: 1,
  kind: 'builtin-read-query'
});

const DEFAULT_LIMITS = Object.freeze({ maxRows: 100, maxScan: 1000, maxOutputBytes: 32768 });
const MAX_QUERIES = 8;
const MAX_PATHS = 32;
const MAX_WHERE = 8;
const MAX_GROUPS = 4;
const MAX_AGGREGATES = 8;
const MAX_VALUE_BYTES = 4096;
const PATH_LIMIT = 8;
const UNSAFE = new Set(['__proto__', 'prototype', 'constructor']);
const ID_RE = /^[A-Za-z0-9_.:-]+$/;
const safeId = (value, max = 64) => typeof value === 'string' && value.length > 0 && value.length <= max
  && ID_RE.test(value) && !UNSAFE.has(value);
const parsePath = path => {
  if (typeof path !== 'string' || path.length > 512) return null;
  const segments = path.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  if (!segments.length || segments.length > PATH_LIMIT) return null;
  if (segments.some(segment => UNSAFE.has(segment))) return null;
  return segments;
};

const paramRef = value => (isObject(value) && Object.keys(value).length === 1 && typeof value.param === 'string' ? value.param : null);
const isParamRef = value => paramRef(value) !== null;
const checkParamRef = (value, paramsSchema, { type } = {}) => {
  const name = paramRef(value);
  if (!name) return null;
  if (!Object.hasOwn(paramsSchema, name)) return fail('invalid_arguments', `参数引用 ${name} 未在 params 中声明`);
  if (type && paramsSchema[name] !== type) return fail('invalid_arguments', `参数引用 ${name} 类型必须为 ${type}`);
  return null;
};
const checkIdValue = (value, paramsSchema, label, { optional = false } = {}) => {
  if (value === undefined) return optional ? null : fail('invalid_arguments', `${label} 缺失`);
  if (isParamRef(value)) return checkParamRef(value, paramsSchema, { type: 'string' });
  if (typeof value !== 'string' || !value.length || value.length > 256) return fail('invalid_arguments', `${label} 无效`);
  return null;
};
const checkPathValue = (value, label, { optional = false } = {}) => {
  if (value === undefined) return optional ? null : fail('invalid_arguments', `${label} 缺失`);
  return parsePath(value) ? null : fail('invalid_arguments', `${label} 无效`);
};
const checkSafeJson = (value, label) => {
  let text;
  try { text = JSON.stringify(value ?? null); } catch { return fail('invalid_arguments', `${label} 不可序列化`); }
  return text.length > MAX_VALUE_BYTES ? fail('invalid_arguments', `${label} 超出体积上限`) : null;
};

const SELECT_KEYS = ['kind', 'select', 'where', 'groupBy', 'aggregate', 'orderBy', 'page', 'source', 'id'];
const SOURCE_KEYS = {
  path: ['kind', 'path'],
  component: ['kind', 'entityId', 'componentType', 'key', 'path'],
  collection: ['kind', 'collection', 'itemKey', 'path'],
  doc: ['kind', 'family', 'id', 'path'],
  docs: ['kind', 'family']
};
const DOC_FAMILIES = ['entity', 'relation', 'episode', 'extension'];
const SINGLE_DOC_FAMILIES = ['entity', 'relation', 'episode', 'extension', 'manifest', 'working'];
export const WHERE_OPS = Object.freeze(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'contains', 'exists']);
const AGGREGATE_OPS = ['count', 'sum', 'min', 'max', 'avg'];

function validateParamsSchema(params) {
  if (params === undefined) return { params: {} };
  if (!isObject(params) || Object.keys(params).length > 32) return { failure: fail('invalid_arguments', 'params 声明必须是至多 32 个字段的对象') };
  const types = new Set(['string', 'number', 'boolean', 'integer']);
  for (const [key, type] of Object.entries(params)) {
    if (!safeId(key, 32) || !types.has(type)) return { failure: fail('invalid_arguments', `参数 ${key} 类型声明无效`) };
  }
  return { params };
}

function validateLimits(limits) {
  if (limits === undefined) return { limits: { ...DEFAULT_LIMITS } };
  if (!isObject(limits) || Object.keys(limits).some(key => !['maxRows', 'maxScan', 'maxOutputBytes'].includes(key)))
    return { failure: fail('invalid_arguments', 'read-query limits 仅支持 maxRows/maxScan/maxOutputBytes') };
  const out = { ...DEFAULT_LIMITS, ...limits };
  if (!Number.isSafeInteger(out.maxRows) || out.maxRows < 1 || out.maxRows > 200) return { failure: fail('invalid_arguments', 'limits.maxRows 必须在 1–200') };
  if (!Number.isSafeInteger(out.maxScan) || out.maxScan < 1 || out.maxScan > 2000) return { failure: fail('invalid_arguments', 'limits.maxScan 必须在 1–2000') };
  if (!Number.isSafeInteger(out.maxOutputBytes) || out.maxOutputBytes < 1024 || out.maxOutputBytes > 65536) return { failure: fail('invalid_arguments', 'limits.maxOutputBytes 超出范围') };
  return { limits: out };
}

function validateSource(source, paramsSchema) {
  if (!isObject(source) || !Object.hasOwn(SOURCE_KEYS, source.kind)) return fail('invalid_arguments', 'query.source 必须是受支持的只读源');
  const allowed = SOURCE_KEYS[source.kind];
  if (Object.keys(source).some(key => !allowed.includes(key))) return fail('invalid_arguments', 'query.source 含未知字段');
  if (source.kind === 'path') {
    const segments = parsePath(source.path);
    if (!segments) return fail('invalid_arguments', 'source.path 无效');
    if (segments[0] === '$key') return fail('invalid_arguments', 'source.path 不允许 $key');
    return null;
  }
  if (source.kind === 'component') {
    const keyFailure = checkIdValue(source.key, paramsSchema, 'source.key');
    if (keyFailure) return keyFailure;
    const entityFailure = checkIdValue(source.entityId, paramsSchema, 'source.entityId', { optional: true });
    if (entityFailure) return entityFailure;
    if (source.componentType !== undefined && !safeId(source.componentType, 64)) return fail('invalid_arguments', 'source.componentType 无效');
    return checkPathValue(source.path, 'source.path', { optional: true });
  }
  if (source.kind === 'collection') {
    if (!STATE_COLLECTIONS.includes(source.collection)) return fail('invalid_arguments', `source.collection 仅支持 ${STATE_COLLECTIONS.join('/')}`);
    const itemFailure = checkIdValue(source.itemKey, paramsSchema, 'source.itemKey', { optional: true });
    if (itemFailure) return itemFailure;
    return checkPathValue(source.path, 'source.path', { optional: true });
  }
  if (source.kind === 'doc') {
    if (!SINGLE_DOC_FAMILIES.includes(source.family)) return fail('invalid_arguments', 'source.family 无效');
    const optionalId = source.family === 'manifest' || source.family === 'working';
    const idFailure = checkIdValue(source.id, paramsSchema, 'source.id', { optional: optionalId });
    if (idFailure) return idFailure;
    if (!optionalId && source.id === undefined) return fail('invalid_arguments', 'source.id 缺失');
    return checkPathValue(source.path, 'source.path', { optional: true });
  }
  if (!DOC_FAMILIES.includes(source.family)) return fail('invalid_arguments', 'source.family 必须是 entity/relation/episode/extension');
  return null;
}

function validateSelect(select) {
  if (select === undefined) return null;
  if (Array.isArray(select)) {
    if (!select.length || select.length > MAX_PATHS) return fail('invalid_arguments', 'select 路径数量必须为 1–32');
    for (const path of select) {
      if (path === '$key') continue;
      if (!parsePath(path)) return fail('invalid_arguments', 'select 路径无效');
    }
    return null;
  }
  if (!isObject(select) || Object.keys(select).length > MAX_PATHS) return fail('invalid_arguments', 'select 必须是路径数组或别名映射');
  for (const [alias, path] of Object.entries(select)) {
    if (!safeId(alias, 64)) return fail('invalid_arguments', 'select 别名无效');
    if (path !== '$key' && !parsePath(path)) return fail('invalid_arguments', 'select 路径无效');
  }
  return null;
}

function validateWhere(where, paramsSchema) {
  if (where === undefined) return null;
  if (!Array.isArray(where) || where.length > MAX_WHERE) return fail('invalid_arguments', 'where 必须是至多 8 条条件的数组');
  for (const clause of where) {
    if (!isObject(clause)) return fail('invalid_arguments', 'where 条件必须是对象');
    if (Object.keys(clause).some(key => !['path', 'op', 'value'].includes(key))) return fail('invalid_arguments', 'where 条件含未知字段');
    if (clause.path !== '$key' && !parsePath(clause.path)) return fail('invalid_arguments', 'where.path 无效');
    if (!WHERE_OPS.includes(clause.op)) return fail('invalid_arguments', 'where.op 无效');
    if (clause.op === 'exists') {
      if (clause.value !== undefined) return fail('invalid_arguments', 'exists 不接受 value');
      continue;
    }
    if (clause.value === undefined) return fail('invalid_arguments', 'where.value 缺失');
    if (isParamRef(clause.value)) {
      if (clause.op === 'in') return fail('invalid_arguments', 'in 条件不接受参数引用，请使用字面量数组');
      const refFailure = checkParamRef(clause.value, paramsSchema, { type: 'string' });
      if (refFailure) return refFailure;
    }
    if (clause.op === 'in' && !isParamRef(clause.value)) {
      if (!Array.isArray(clause.value) || clause.value.length > 100) return fail('invalid_arguments', 'in 条件 value 必须是至多 100 项的数组');
    }
    if (clause.op === 'contains' && !['string', 'number', 'boolean'].includes(typeof clause.value) && !isParamRef(clause.value))
      return fail('invalid_arguments', 'contains 条件 value 必须是标量');
    const valueFailure = checkSafeJson(clause.value, 'where.value');
    if (valueFailure) return valueFailure;
  }
  return null;
}

function validateAggregate(aggregate, groupBy) {
  if (aggregate === undefined) {
    return groupBy === undefined ? null : fail('invalid_arguments', 'groupBy 需要同时声明 aggregate');
  }
  if (!Array.isArray(aggregate) || !aggregate.length || aggregate.length > MAX_AGGREGATES) return fail('invalid_arguments', 'aggregate 数量必须为 1–8');
  const names = new Set();
  for (const item of aggregate) {
    if (!isObject(item)) return fail('invalid_arguments', 'aggregate 条目必须是对象');
    if (Object.keys(item).some(key => !['as', 'op', 'path'].includes(key))) return fail('invalid_arguments', 'aggregate 条目含未知字段');
    if (!safeId(item.as, 32) || names.has(item.as)) return fail('invalid_arguments', 'aggregate.as 无效或重复');
    names.add(item.as);
    if (!AGGREGATE_OPS.includes(item.op)) return fail('invalid_arguments', 'aggregate.op 无效');
    if (item.op !== 'count' && (item.path === undefined || !parsePath(item.path))) return fail('invalid_arguments', 'aggregate.path 无效');
  }
  if (groupBy !== undefined) {
    const groups = Array.isArray(groupBy) ? groupBy : [groupBy];
    if (!groups.length || groups.length > MAX_GROUPS) return fail('invalid_arguments', 'groupBy 数量必须为 1–4');
    for (const path of groups) if (typeof path !== 'string' || !parsePath(path)) return fail('invalid_arguments', 'groupBy 路径无效');
  }
  return null;
}

function validateQuery(spec, paramsSchema, { requireId }) {
  if (!isObject(spec)) return fail('invalid_arguments', 'query 必须是对象');
  if (Object.keys(spec).some(key => !SELECT_KEYS.includes(key)) || !Object.hasOwn(spec, 'source'))
    return fail('invalid_arguments', 'query 含未知字段或缺少 source');
  if (requireId && !safeId(spec.id, 32)) return fail('invalid_arguments', 'query.id 无效');
  if (spec.id !== undefined && !safeId(spec.id, 32)) return fail('invalid_arguments', 'query.id 无效');
  const sourceFailure = validateSource(spec.source, paramsSchema);
  if (sourceFailure) return sourceFailure;
  const selectFailure = validateSelect(spec.select);
  if (selectFailure) return selectFailure;
  const whereFailure = validateWhere(spec.where, paramsSchema);
  if (whereFailure) return whereFailure;
  const aggregateFailure = validateAggregate(spec.aggregate, spec.groupBy);
  if (aggregateFailure) return aggregateFailure;
  if (spec.orderBy !== undefined) {
    if (!isObject(spec.orderBy) || Object.keys(spec.orderBy).some(key => !['path', 'direction'].includes(key)))
      return fail('invalid_arguments', 'orderBy 含未知字段');
    if (spec.orderBy.path !== '$key' && !parsePath(spec.orderBy.path)) return fail('invalid_arguments', 'orderBy.path 无效');
    if (spec.orderBy.direction !== undefined && !['asc', 'desc'].includes(spec.orderBy.direction))
      return fail('invalid_arguments', 'orderBy.direction 必须是 asc/desc');
  }
  if (spec.page !== undefined) {
    if (!isObject(spec.page) || Object.keys(spec.page).some(key => !['limit', 'cursorParam'].includes(key)))
      return fail('invalid_arguments', 'page 含未知字段');
    if (spec.page.limit !== undefined && (!Number.isSafeInteger(spec.page.limit) || spec.page.limit < 1 || spec.page.limit > 100))
      return fail('invalid_arguments', 'page.limit 必须在 1–100');
    if (spec.page.cursorParam !== undefined) {
      if (!safeId(spec.page.cursorParam, 32) || paramsSchema[spec.page.cursorParam] !== 'string')
        return fail('invalid_arguments', 'page.cursorParam 必须引用已声明的 string 参数');
    }
  }
  return null;
}

/** Validate a read-query rule at Config publish/activation time. */
export function validateReadQueryRule(rule) {
  if (!isObject(rule)) return fail('invalid_arguments', 'rule 必须是对象');
  if (Object.keys(rule).some(key => !['kind', 'params', 'query', 'queries', 'limits'].includes(key)))
    return fail('invalid_arguments', 'read-query rule 含未知字段（不允许 program/stateScope/writes/effects）');
  const paramsChecked = validateParamsSchema(rule.params);
  if (paramsChecked.failure) return paramsChecked.failure;
  const paramsSchema = paramsChecked.params;
  const limitsChecked = validateLimits(rule.limits);
  if (limitsChecked.failure) return limitsChecked.failure;
  const hasQuery = Object.hasOwn(rule, 'query');
  const hasQueries = Object.hasOwn(rule, 'queries');
  if (hasQuery === hasQueries) return fail('invalid_arguments', 'read-query rule 必须且只能声明 query 或 queries');
  const list = hasQueries ? rule.queries : [rule.query];
  if (!Array.isArray(list) || !list.length || list.length > MAX_QUERIES) return fail('invalid_arguments', `queries 数量必须为 1–${MAX_QUERIES}`);
  if (hasQueries) {
    const ids = new Set();
    for (const spec of list) {
      const failure = validateQuery(spec, paramsSchema, { requireId: true });
      if (failure) return failure;
      if (ids.has(spec.id)) return fail('invalid_arguments', 'queries.id 不得重复');
      ids.add(spec.id);
    }
  } else {
    const failure = validateQuery(rule.query, paramsSchema, { requireId: false });
    if (failure) return failure;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Runtime (read-only)
// ---------------------------------------------------------------------------

const bytesOf = value => new TextEncoder().encode(JSON.stringify(value ?? null)).length;
const wfamily = (base, c, w) => `${base}:${c}:${w}`;
const newStats = () => ({ componentReads: 0, collectionReads: 0, collectionRows: 0, docReads: 0, docRows: 0, bytesRead: 0 });
const delta = (after, before) => Object.fromEntries(Object.keys(after).map(key => [key, after[key] - before[key]]));

const resolveParam = (value, params, label) => {
  const name = paramRef(value);
  if (!name) return { value };
  if (!Object.hasOwn(params, name)) return { failure: fail('invalid_arguments', `${label} 引用的参数 ${name} 缺失`) };
  return { value: params[name] };
};

const readComponentCounted = async (ctx, entityId, componentType, key) => {
  const row = await readComponent(ctx.db, ctx.owner, ctx.scope, entityId, componentType, key);
  ctx.stats.componentReads++;
  if (row) ctx.stats.bytesRead += bytesOf(row.value);
  return row;
};
const readCollectionMetaCounted = async (ctx, collection) => {
  const meta = await readStateCollectionMeta(ctx.db, ctx.owner, ctx.scope, collection, { v5Enabled: ctx.v5Enabled === true });
  ctx.stats.componentReads++;
  ctx.stats.bytesRead += bytesOf(meta);
  return meta;
};
const readCollectionSliceCounted = async (ctx, collection, options) => {
  const rows = await readStateCollectionSlice(ctx.db, ctx.owner, ctx.scope, collection, { ...options, v5Enabled: ctx.v5Enabled === true });
  ctx.stats.collectionReads++;
  ctx.stats.collectionRows += rows.length;
  for (const row of rows) ctx.stats.bytesRead += bytesOf(row.value);
  return rows;
};
const readDocCounted = async (ctx, family, slot = '') => {
  const value = await readStateDocument(ctx.db, ctx.owner, ctx.scope, family, slot);
  ctx.stats.docReads++;
  if (value !== null && value !== undefined) { ctx.stats.docRows++; ctx.stats.bytesRead += bytesOf(value); }
  return value;
};

function readPath(row, segments) {
  let current = row;
  for (const segment of segments) {
    if (current && typeof current === 'object' && Object.hasOwn(current, segment)) current = current[segment];
    else return { found: false };
  }
  return { found: true, value: current };
}
function readRowPath(row, path) {
  if (path === '$key') return { found: true, value: row.key ?? null };
  const segments = parsePath(path);
  return segments ? readPath(row.value, segments) : { found: false };
}
const clone = value => (value === undefined ? null : structuredClone(value));

function sameValue(left, right) {
  if (left === right) return true;
  if (left && right && typeof left === 'object' && typeof right === 'object') return JSON.stringify(left) === JSON.stringify(right);
  return false;
}

/**
 * Reusable bounded where comparison for QUERY-001 and V5 read views. `found`
 * distinguishes a present undefined/absent path the same way the original
 * matcher did; `exists` requires a non-null present value.
 */
export function compareWhereValue(found, actual, op, expected) {
  if (op === 'exists') return found && actual !== undefined && actual !== null;
  const value = found ? actual : undefined;
  if (op === 'eq') return sameValue(value, expected);
  if (op === 'ne') return !sameValue(value, expected);
  if (op === 'in') {
    const list = Array.isArray(expected) ? expected : [];
    return list.some(item => sameValue(value, item));
  }
  if (op === 'contains') {
    if (Array.isArray(value)) return value.some(item => sameValue(item, expected));
    if (typeof value === 'string') return value.includes(String(expected));
    return false;
  }
  if (['gt', 'gte', 'lt', 'lte'].includes(op)) {
    if (typeof value !== 'number' || !Number.isFinite(value) || typeof expected !== 'number' || !Number.isFinite(expected)) return false;
    if (op === 'gt') return value > expected;
    if (op === 'gte') return value >= expected;
    if (op === 'lt') return value < expected;
    return value <= expected;
  }
  return false;
}

function matches(row, where, params) {
  if (!where) return true;
  for (const clause of where) {
    const read = readRowPath(row, clause.path);
    if (clause.op === 'exists') {
      if (!compareWhereValue(read.found, read.value, 'exists')) return false;
      continue;
    }
    const resolved = resolveParam(clause.value, params, 'where.value');
    if (resolved.failure) return false;
    if (!compareWhereValue(read.found, read.value, clause.op, resolved.value)) return false;
  }
  return true;
}

function projectRow(row, select) {
  if (select === undefined) return clone(row.value);
  const pick = path => {
    const read = readRowPath(row, path);
    return read.found ? clone(read.value) : null;
  };
  if (Array.isArray(select)) {
    const out = {};
    for (const path of select) out[path] = pick(path);
    return out;
  }
  const out = {};
  for (const [alias, path] of Object.entries(select)) out[alias] = pick(path);
  return out;
}

function sortRows(rows, orderBy) {
  if (!orderBy) return rows;
  const direction = orderBy.direction === 'desc' ? -1 : 1;
  const path = orderBy.path;
  return rows.slice().sort((left, right) => {
    const a = path === '$key' ? left.key : (readPath(left.value, parsePath(path))?.value);
    const b = path === '$key' ? right.key : (readPath(right.value, parsePath(path))?.value);
    if (a === b) return 0;
    if (a === undefined || a === null) return 1;
    if (b === undefined || b === null) return -1;
    if (typeof a === 'number' && typeof b === 'number') return (a - b) * direction;
    return String(a).localeCompare(String(b)) * direction;
  });
}

function aggregateRows(rows, spec) {
  const groupPaths = spec.groupBy === undefined ? [] : (Array.isArray(spec.groupBy) ? spec.groupBy : [spec.groupBy]);
  const groups = new Map();
  for (const row of rows) {
    const parts = groupPaths.map(path => {
      const read = readRowPath(row, path);
      return read.found && read.value !== undefined ? read.value : null;
    });
    const key = JSON.stringify(parts);
    if (!groups.has(key)) groups.set(key, { parts, rows: [] });
    groups.get(key).rows.push(row);
  }
  if (!groups.size && groupPaths.length === 0) groups.set('[]', { parts: [], rows: [] });
  const out = [];
  for (const group of groups.values()) {
    const value = {};
    for (let index = 0; index < groupPaths.length; index++) value[groupPaths[index]] = group.parts[index];
    for (const item of spec.aggregate) {
      if (item.op === 'count') { value[item.as] = group.rows.length; continue; }
      const numbers = [];
      for (const row of group.rows) {
        const read = readRowPath(row, item.path);
        if (read.found && typeof read.value === 'number' && Number.isFinite(read.value)) numbers.push(read.value);
      }
      if (item.op === 'sum') value[item.as] = numbers.reduce((sum, n) => sum + n, 0);
      else if (item.op === 'min') value[item.as] = numbers.length ? Math.min(...numbers) : null;
      else if (item.op === 'max') value[item.as] = numbers.length ? Math.max(...numbers) : null;
      else value[item.as] = numbers.length ? numbers.reduce((sum, n) => sum + n, 0) / numbers.length : null;
    }
    out.push({ key: group.parts.length ? JSON.stringify(group.parts) : null, value });
  }
  return out;
}

const toBase64 = text => btoa(String.fromCharCode(...new TextEncoder().encode(text)));
const fromBase64 = text => new TextDecoder().decode(Uint8Array.from(atob(text), ch => ch.charCodeAt(0)));
/** Opaque cursor bound to a source/binding hash; shared with V5 read views. */
export const encodeBoundCursor = (bindingHash, payload) => `v1:${toBase64(JSON.stringify({ v: 1, s: bindingHash, ...payload }))}`;
export function decodeBoundCursor(cursor, bindingHash) {
  if (cursor === undefined || cursor === null || cursor === '') return { cursor: null };
  if (typeof cursor !== 'string' || !cursor.startsWith('v1:')) return { failure: fail('invalid_cursor', 'cursor 无效') };
  try {
    const payload = JSON.parse(fromBase64(cursor.slice(3)));
    if (payload.v !== 1 || payload.s !== bindingHash) return { failure: fail('stale_cursor', 'cursor 与当前查询不匹配') };
    return { cursor: payload };
  } catch {
    return { failure: fail('invalid_cursor', 'cursor 无效') };
  }
}
const encodeCursor = (sourceHash, payload) => encodeBoundCursor(sourceHash, payload);
function decodeCursor(cursor, sourceHash) {
  const decoded = decodeBoundCursor(cursor, sourceHash);
  if (decoded.failure) return decoded;
  if (decoded.cursor) {
    if (decoded.cursor.k !== undefined && typeof decoded.cursor.k !== 'string') return { failure: fail('invalid_cursor', 'cursor 无效') };
    if (decoded.cursor.o !== undefined && (!Number.isSafeInteger(decoded.cursor.o) || decoded.cursor.o < 0)) return { failure: fail('invalid_cursor', 'cursor 无效') };
  }
  return decoded;
}

function materializedArray(values) {
  return { type: 'list', paged: false, complete: true, rows: values.map((value, index) => ({ key: String(index), value })) };
}

function sourceResult(value, { found = true, key = null } = {}) {
  if (!found) return { type: 'object', found: false, value: null };
  if (Array.isArray(value)) return materializedArray(value);
  return { type: 'object', found: true, value, key };
}

const nextCollectionKey = (key, numeric) => (numeric ? String(Number(key) + 1) : `${key}\u0000`);
const nextDocKey = key => key;

async function loadSource(ctx, source, params) {
  const sourceHash = hashText(JSON.stringify(source)).slice(0, 16);
  if (source.kind === 'path') {
    const segments = parsePath(source.path);
    const [first, ...rest] = segments;
    const allowedCollections = ctx.v5Enabled ? V5_SECTIONS : LEGACY_STATE_COLLECTIONS;
    if (STATE_COLLECTIONS.includes(first)) {
      if (!allowedCollections.includes(first)) {
        return fail('invalid_arguments', `当前世界线模式不支持集合 ${first}`, {
          collection: first, v5: Boolean(ctx.v5Enabled), allowed: [...allowedCollections]
        });
      }
      const meta = await readCollectionMetaCounted(ctx, first);
      if (rest.length) {
        const itemKey = String(rest[0]);
        const rows = await readCollectionSliceCounted(ctx, first, { numeric: meta.numeric, itemKey, limit: 1 });
        const found = rows.find(row => String(row.key) === itemKey);
        if (!found) return sourceResult(null, { found: false });
        if (rest.length === 1) return sourceResult(found.value, { key: String(found.key) });
        const read = readPath(found.value, rest.slice(1));
        return sourceResult(read.found ? read.value : null, { found: read.found, key: String(found.key) });
      }
      return {
        type: 'list', paged: true, sourceHash, numeric: meta.numeric,
        nextKey: key => nextCollectionKey(key, meta.numeric),
        readBatch: async (afterKey, limit) => {
          const rows = await readCollectionSliceCounted(ctx, first, {
            numeric: meta.numeric,
            cursor: afterKey === null ? (meta.numeric ? 0 : '') : afterKey,
            limit
          });
          return rows.map(row => ({ key: String(row.key), value: row.value }));
        }
      };
    }
    if (ctx.v5Enabled) return fail('unsupported_source', 'V5 世界线只读查询不支持 legacy 状态组件路径源', { path: source.path, v5: true });
    const row = await readComponentCounted(ctx, ctx.scope.worldlineId, 'state', first);
    if (!row) return sourceResult(null, { found: false });
    if (!rest.length) return sourceResult(row.value);
    const read = readPath(row.value, rest);
    return sourceResult(read.found ? read.value : null, { found: read.found });
  }
  if (source.kind === 'component') {
    if (ctx.v5Enabled) return fail('unsupported_source', 'V5 世界线只读查询不支持 legacy 状态组件源', { v5: true });
    const entity = await resolveParam(source.entityId, params, 'source.entityId');
    if (entity.failure) return entity;
    const key = await resolveParam(source.key, params, 'source.key');
    if (key.failure) return key;
    const entityId = entity.value ?? ctx.scope.worldlineId;
    const componentType = source.componentType ?? 'state';
    const row = await readComponentCounted(ctx, String(entityId), componentType, String(key.value));
    if (!row) return sourceResult(null, { found: false });
    if (source.path === undefined) return sourceResult(row.value);
    const read = readPath(row.value, parsePath(source.path));
    return sourceResult(read.found ? read.value : null, { found: read.found });
  }
  if (source.kind === 'collection') {
    const allowedCollections = ctx.v5Enabled ? V5_SECTIONS : LEGACY_STATE_COLLECTIONS;
    if (!allowedCollections.includes(source.collection)) {
      return fail('invalid_arguments', `当前世界线模式不支持集合 ${source.collection}`, {
        collection: source.collection, v5: Boolean(ctx.v5Enabled), allowed: [...allowedCollections]
      });
    }
    const meta = await readCollectionMetaCounted(ctx, source.collection);
    if (source.itemKey !== undefined) {
      const item = await resolveParam(source.itemKey, params, 'source.itemKey');
      if (item.failure) return item;
      const key = String(item.value);
      const rows = await readCollectionSliceCounted(ctx, source.collection, { numeric: meta.numeric, itemKey: key, limit: 1 });
      const found = rows.find(row => String(row.key) === key);
      if (!found) return sourceResult(null, { found: false });
      if (source.path === undefined) return sourceResult(found.value, { key });
      const read = readPath(found.value, parsePath(source.path));
      return sourceResult(read.found ? read.value : null, { found: read.found, key });
    }
    return {
      type: 'list', paged: true, sourceHash, numeric: meta.numeric,
      nextKey: key => nextCollectionKey(key, meta.numeric),
      readBatch: async (afterKey, limit) => {
        const rows = await readCollectionSliceCounted(ctx, source.collection, {
          numeric: meta.numeric,
          cursor: afterKey === null ? (meta.numeric ? 0 : '') : afterKey,
          limit
        });
        return rows.map(row => ({ key: String(row.key), value: row.value }));
      }
    };
  }
  if (source.kind === 'doc') {
    const id = await resolveParam(source.id, params, 'source.id');
    if (id.failure) return id;
    const value = await readDocCounted(ctx, source.family, id.value === undefined ? '' : String(id.value));
    if (value === null || value === undefined) return sourceResult(null, { found: false });
    if (source.path === undefined) return sourceResult(value);
    const read = readPath(value, parsePath(source.path));
    return sourceResult(read.found ? read.value : null, { found: read.found });
  }
  // docs list
  const family = source.family;
  return {
    type: 'list', paged: true, sourceHash,
    nextKey: nextDocKey,
    readBatch: async (afterSlot, limit) => {
      const sql = `SELECT slot,body,digest FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot>? ORDER BY slot LIMIT ?`;
      const rows = await ctx.db.prepare(sql).bind(ctx.owner, wfamily(family, ctx.scope.campaignId, ctx.scope.worldlineId), afterSlot ?? '', limit).all();
      const out = [];
      for (const row of rows.results) {
        let value;
        if (row.body) {
          if (hashText(row.body) !== row.digest) throw new Error('v3_shard_checksum');
          value = JSON.parse(row.body);
        } else {
          value = await readStateDocument(ctx.db, ctx.owner, ctx.scope, family, row.slot);
        }
        ctx.stats.docReads++;
        ctx.stats.docRows++;
        ctx.stats.bytesRead += bytesOf(value);
        out.push({ key: row.slot, value });
      }
      return out;
    }
  };
}

function queryResponse(meta, values, page) {
  return { ...values, ...(page ? { page } : {}), meta };
}

async function runQuery(ctx, spec, params, limits) {
  const beforeSnapshot = { ...ctx.stats };
  const source = await loadSource(ctx, spec.source, params);
  if (source?.ok === false) return source;
  if (source?.failure) return source.failure;
  if (!source?.type) return fail('invalid_arguments', 'query.source 无效');
  const select = spec.select;
  const where = spec.where;
  const pageSpec = spec.page ?? {};
  const pageLimit = Math.min(pageSpec.limit ?? 25, limits.maxRows);
  const maxScan = limits.maxScan;
  const cursorParam = pageSpec.cursorParam;
  const cursorInput = cursorParam ? params[cursorParam] : '';
  const wantsFullScan = Boolean(spec.aggregate || spec.orderBy);
  const decoded = source.type === 'list' && source.paged && !wantsFullScan
    ? decodeCursor(cursorInput, source.sourceHash)
    : decodeOffsetCursor(cursorInput);
  if (decoded.failure) return decoded;

  const physical = () => delta(ctx.stats, beforeSnapshot);
  const offsetCursor = decoded.cursor?.o ?? 0;

  if (source.type === 'object') {
    const rows = source.found ? [{ key: source.key ?? null, value: source.value }] : [];
    const filtered = rows.filter(row => matches(row, where, params));
    const meta = { source: spec.source, physical: physical(), scanned: rows.length, returned: filtered.length, trimmed: filtered.length < rows.length };
    if (spec.aggregate) {
      const grouped = sortRows(aggregateRows(filtered, spec), spec.orderBy);
      const groups = grouped.slice(offsetCursor, offsetCursor + pageLimit);
      const more = offsetCursor + groups.length < grouped.length;
      const nextCursor = more ? encodeOffsetCursor(offsetCursor + groups.length) : null;
      const page = { limit: pageLimit, returned: groups.length, scanned: rows.length, nextCursor, truncated: more, complete: !more };
      return ok(queryResponse({ ...meta, returned: groups.length, trimmed: more, complete: !more }, { kind: 'aggregate', rows: groups }, page));
    }
    const value = filtered.length ? projectRow(filtered[0], select) : null;
    return ok(queryResponse(meta, { kind: 'object', found: filtered.length > 0, data: value }));
  }

  // List sources -----------------------------------------------------------

  if (source.paged && !wantsFullScan) {
    // Early-stop keyset pagination: read only until enough matches exist.
    const cursor = decoded.cursor;
    let startKey = cursor?.k !== undefined ? source.nextKey(cursor.k) : null;
    let scanned = 0;
    let rows = [];
    let examinedLast = null;
    let exhausted = false;
    let hasMore = false;
    while (rows.length < pageLimit && scanned < maxScan) {
      const remaining = pageLimit - rows.length;
      // Without a filter, read one extra row as a lookahead so the last page
      // can report nextCursor:null without an empty trailing request.
      const batchSize = Math.min(where ? Math.min(64, Math.max(pageLimit * 4, 8)) : remaining + 1, maxScan - scanned);
      const batch = await source.readBatch(startKey, batchSize);
      if (!batch.length) { exhausted = true; break; }
      let consumed = 0;
      for (const row of batch) {
        consumed++;
        scanned++;
        examinedLast = row.key;
        if (!matches(row, where, params)) continue;
        rows.push({ key: row.key, value: projectRow(row, select) });
        if (rows.length >= pageLimit) break;
      }
      if (rows.length >= pageLimit) {
        // A short batch may still contain unread rows after the page filled;
        // only an exhausted, fully consumed batch ends the stream.
        const moreInBatch = consumed < batch.length;
        exhausted = !moreInBatch && batch.length < batchSize;
        hasMore = moreInBatch || batch.length === batchSize;
        break;
      }
      if (batch.length < batchSize) { exhausted = true; break; }
      startKey = source.nextKey(batch.at(-1).key);
    }
    // A filtered scan that hit maxScan without filling the page still needs a
    // continuation cursor. One lookahead row decides whether the source truly
    // ended; the probe is not scanned, filtered or returned.
    if (!exhausted && !hasMore && scanned >= maxScan && examinedLast !== null) {
      const ahead = await source.readBatch(source.nextKey(examinedLast), 1);
      if (ahead.length) hasMore = true;
      else exhausted = true;
    }
    const more = hasMore && !exhausted;
    const nextCursor = more && examinedLast !== null ? encodeCursor(source.sourceHash, { k: examinedLast }) : null;
    const truncated = more || (scanned >= maxScan && !exhausted);
    const page = { limit: pageLimit, returned: rows.length, scanned, nextCursor, truncated, complete: exhausted && !nextCursor };
    const meta = { source: spec.source, physical: physical(), scanned, returned: rows.length, filtered: scanned - rows.length, trimmed: scanned > rows.length || truncated };
    return ok(queryResponse(meta, { kind: 'list', rows }, page));
  }

  // Materialized path: arrays from components/docs, or paged sources that need
  // a full bounded scan for ordering/aggregation.
  let rawRows = [];
  let sourceComplete = true;
  let scanned = 0;
  if (source.paged) {
    let startKey = null;
    let exhausted = false;
    while (scanned < maxScan) {
      const batchSize = Math.min(200, maxScan - scanned);
      const batch = await source.readBatch(startKey, batchSize);
      if (!batch.length) { exhausted = true; break; }
      for (const row of batch) { rawRows.push(row); scanned++; }
      if (batch.length < batchSize) { exhausted = true; break; }
      startKey = source.nextKey(batch.at(-1).key);
    }
    // At the scan limit one lookahead read decides whether the source ended
    // exactly there (complete) or has more rows (truncated). The probe row is
    // physically read but never scanned, filtered or aggregated.
    if (!exhausted && scanned >= maxScan) {
      const probe = await source.readBatch(startKey, 1);
      exhausted = probe.length === 0;
    }
    sourceComplete = exhausted;
  } else {
    rawRows = source.rows.slice(0, maxScan);
    scanned = rawRows.length;
    sourceComplete = source.complete && source.rows.length <= maxScan;
  }
  const filtered = rawRows.filter(row => matches(row, where, params));

  if (spec.aggregate) {
    const grouped = sortRows(aggregateRows(filtered, spec), spec.orderBy);
    const groups = grouped.slice(offsetCursor, offsetCursor + pageLimit);
    const more = offsetCursor + groups.length < grouped.length;
    const nextCursor = more ? encodeOffsetCursor(offsetCursor + groups.length) : null;
    const complete = sourceComplete && !nextCursor;
    const page = { limit: pageLimit, returned: groups.length, scanned, nextCursor, truncated: !complete, complete };
    const meta = { source: spec.source, physical: physical(), scanned, returned: groups.length, filtered: scanned - filtered.length, trimmed: !complete, complete };
    return ok(queryResponse(meta, { kind: 'aggregate', rows: groups }, page));
  }

  const projected = filtered.map(row => ({ key: row.key, value: projectRow(row, select) }));
  const ordered = sortRows(projected, spec.orderBy);
  const pageRows = ordered.slice(offsetCursor, offsetCursor + pageLimit);
  const more = offsetCursor + pageRows.length < ordered.length;
  const nextCursor = more ? encodeOffsetCursor(offsetCursor + pageRows.length) : null;
  const truncated = !sourceComplete || more;
  const page = { limit: pageLimit, returned: pageRows.length, scanned, nextCursor, truncated, complete: sourceComplete && !nextCursor };
  const meta = { source: spec.source, physical: physical(), scanned, returned: pageRows.length, filtered: scanned - filtered.length, trimmed: scanned > pageRows.length || truncated, complete: sourceComplete };
  return ok(queryResponse(meta, { kind: 'list', rows: pageRows }, page));
}

function encodeOffsetCursor(offset) {
  return `v1:${toBase64(JSON.stringify({ v: 1, o: offset }))}`;
}
function decodeOffsetCursor(cursor) {
  if (cursor === undefined || cursor === null || cursor === '') return { cursor: null };
  if (typeof cursor !== 'string' || !cursor.startsWith('v1:')) return { failure: fail('invalid_cursor', 'cursor 无效') };
  try {
    const payload = JSON.parse(fromBase64(cursor.slice(3)));
    if (payload.v !== 1 || !Number.isSafeInteger(payload.o) || payload.o < 0) return { failure: fail('invalid_cursor', 'cursor 无效') };
    return { cursor: payload };
  } catch { return { failure: fail('invalid_cursor', 'cursor 无效') }; }
}

/** Canonical revision anchor for a read consistency proof. */
export const consistencyAnchor = revisionRow => ({
  revision: Number(revisionRow?.revision ?? 0),
  memoryRevision: Number(revisionRow?.memory_revision ?? 0),
  rngCursor: revisionRow?.rng_cursor ?? null
});

/**
 * Post-read consistency proof: one primary-key point read of the worldline
 * revision tuple. If revision, memory_revision or rng_cursor changed while the
 * read was in flight, fail closed instead of returning a mixed-revision view.
 */
export async function verifyReadConsistency(db, owner, scope, expected) {
  const latest = await db.prepare('SELECT revision,memory_revision,rng_cursor FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?')
    .bind(owner, scope.campaignId, scope.worldlineId).first();
  if (!latest) return fail('scope_not_found', '作用域 revision 在只读查询期间消失');
  const actual = {
    revision: Number(latest.revision ?? 0),
    memoryRevision: Number(latest.memory_revision ?? 0),
    rngCursor: latest.rng_cursor ?? null
  };
  if (actual.revision !== expected.revision || actual.memoryRevision !== expected.memoryRevision || actual.rngCursor !== expected.rngCursor) {
    return fail('revision_conflict', '只读查询期间世界线状态发生变化，拒绝返回可能混合 revision 的投影', { expected, actual });
  }
  return ok({ expected, actual });
}

/**
 * Execute one read-query config. Pure read: no db.batch, no revision change,
 * no RNG, no event/receipt, no memory write.
 */
export async function executeReadQuery({ db, owner, scope, config, params }) {
  const rule = config.rule;
  const limits = { ...DEFAULT_LIMITS, ...(rule.limits ?? {}) };
  const specs = Object.hasOwn(rule, 'queries')
    ? rule.queries
    : [{ ...rule.query, id: rule.query.id ?? 'result' }];
  // Captured once by resolveV3Scope before any query read; used for both the
  // reported revision and the post-read consistency proof.
  const captured = scope.revisionRow ?? null;
  if (!captured) return fail('scope_not_found', '作用域 revision 缺失，无法建立只读一致性边界');
  let v5Enabled = false;
  try { v5Enabled = await worldlineV5Enabled(db, owner, scope); }
  catch { return fail('state_corrupt', 'V5 manifest 校验失败'); }
  const ctx = { db, owner, scope, v5Enabled, stats: newStats() };
  const projection = {};
  let anyTrimmed = false;
  let totalReturned = 0;
  for (const spec of specs) {
    const result = await runQuery(ctx, spec, params, limits);
    if (!result.ok) return result;
    projection[spec.id] = result.data;
    if (result.data.meta?.trimmed || result.data.page?.truncated) anyTrimmed = true;
    if (Array.isArray(result.data.rows)) totalReturned += result.data.rows.length;
    else if (result.data.kind === 'object' && result.data.found) totalReturned += 1;
  }
  // Consistency proof for multi-component reads. No explicit read transaction is
  // held, so every read happens between the initial capture and this single PK
  // point-read of noa_v3_revision. If revision, memory_revision or rng_cursor
  // changed in that window, fail closed: never return a projection that could
  // mix revisions while still reporting the captured one.
  const expected = consistencyAnchor(captured);
  const consistency = await verifyReadConsistency(db, owner, scope, expected);
  if (!consistency.ok) return consistency;
  const payload = {
    mode: 'read',
    readOnly: true,
    committed: false,
    campaignId: scope.campaignId,
    worldlineId: scope.worldlineId,
    revision: expected.revision,
    memoryRevision: expected.memoryRevision,
    configVersion: config.version,
    configDigest: config.digest,
    program: { ...READ_QUERY_PROGRAM },
    runtime: { engine: 'declarative-read-query', quickjs: false, rng: false, transaction: false },
    projection,
    meta: {
      queries: specs.length,
      physical: { ...ctx.stats },
      returned: { queries: specs.length, rows: totalReturned, bytes: 0 },
      trimmed: anyTrimmed,
      complete: !anyTrimmed,
      consistency: {
        revisionChecked: true,
        columns: ['revision', 'memory_revision', 'rng_cursor'],
        ...expected
      }
    }
  };
  let bytes;
  try { bytes = bytesOf(payload); } catch { return fail('invalid_arguments', '查询结果不可序列化'); }
  if (bytes > limits.maxOutputBytes) return fail('response_too_large', '只读查询结果超出 maxOutputBytes', { bytes, maxOutputBytes: limits.maxOutputBytes });
  payload.meta.returned.bytes = bytes;
  return ok(payload);
}
