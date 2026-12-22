/**
 * NOA-V5-AKASHA-001 Slice B — V5 local operations.
 *
 * This module is deliberately storage-free: it validates and applies a bounded
 * operation list against an already detached V5 state map. The caller (the
 * existing commitEventV3 transaction) owns authority, CAS, idempotency, event
 * and receipt batching. No operation here writes to the database, consumes
 * RNG, or interprets business outcomes.
 */
import {
  V5_SECTIONS, V5_RICH_CARD_SECTIONS, V5_NOA_KEY, V5_DEFAULT_CLOCK_ID,
  MAX_ITEM_KEY_BYTES, validateItemKey
} from './state-core.js';

export const V5_MAX_OPERATIONS = 64;
export const V5_MAX_VALUE_BYTES = 64 * 1024;
export const V5_MAX_PATH_BYTES = 512;
export const V5_MAX_PATH_DEPTH = 8;
export const V5_SCHEDULE_STATUSES = Object.freeze(['scheduled', 'pending', 'resolved', 'cancelled']);

const RICH_CARD_SECTIONS = new Set(V5_RICH_CARD_SECTIONS);
const SECTIONS = new Set(V5_SECTIONS);
const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor', '$ref']);
const ROOT_PROTECTED = new Set(['id', 'worldlineId', 'campaignId', 'revision', 'updatedAt', 'rng', 'memoryRevision']);
const CLOCK_MACHINE_FIELDS = new Set(['id', 'now']);
const SCHEDULE_MACHINE_FIELDS = new Set(['id', 'clockId', 'ownerRef', 'dueAt', 'recurrence', 'status', 'lastHandledAt']);
const OWNER_SECTIONS = ['actors', 'factions', 'spaces'];
const utf8 = value => new TextEncoder().encode(value).length;
const jsonBytes = value => utf8(JSON.stringify(value));
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const safeInt = value => Number.isSafeInteger(value);
const nonEmptyString = value => typeof value === 'string' && value.trim().length > 0;

export class V5OperationError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'V5OperationError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}
const reject = (code, message, details) => { throw new V5OperationError(code, message, details); };
const asResult = error => error instanceof V5OperationError
  ? { ok: false, code: error.code, message: error.message, ...(error.details !== undefined ? { details: error.details } : {}) }
  : { ok: false, code: 'v5_operation_failed', message: String(error?.message ?? error) };

function assertSafeObject(value, label) {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) assertSafeObject(value[i], `${label}[${i}]`);
    return;
  }
  if (!isObject(value)) return;
  for (const [key, child] of Object.entries(value)) {
    if (UNSAFE_KEYS.has(key)) reject('unsafe_path', `${label} 含危险字段 ${key}`);
    assertSafeObject(child, `${label}.${key}`);
  }
}

function boundedValue(value, label) {
  if (value === undefined) reject('invalid_value', `${label} 缺少 value`);
  let text;
  try { text = JSON.stringify(value); }
  catch { reject('invalid_value', `${label} 的 value 不可 JSON 序列化`); }
  const bytes = utf8(text);
  if (bytes > V5_MAX_VALUE_BYTES) reject('value_too_large', `${label} 超过单值上限`, { bytes, maxBytes: V5_MAX_VALUE_BYTES });
  assertSafeObject(value, label);
  return structuredClone(value);
}

/** JSON Pointer, with ~0/~1 escaping; rejects prototype-polluting segments. */
export function decodeV5Pointer(path) {
  if (typeof path !== 'string' || !path.startsWith('/')) reject('invalid_path', 'path 必须是以 / 开头的 JSON Pointer');
  if (utf8(path) > V5_MAX_PATH_BYTES) reject('path_too_long', 'path 超过长度上限', { maxBytes: V5_MAX_PATH_BYTES });
  const segments = path.slice(1).split('/');
  if (segments.length > V5_MAX_PATH_DEPTH) reject('path_too_deep', 'path 超过深度上限', { maxDepth: V5_MAX_PATH_DEPTH });
  return segments.map(segment => {
    if (/~(?![01])/.test(segment)) reject('invalid_path', 'path 的 ~ 转义无效');
    const decoded = segment.replace(/~1/g, '/').replace(/~0/g, '~');
    if (UNSAFE_KEYS.has(decoded)) reject('unsafe_path', `path 含危险字段 ${decoded}`);
    return decoded;
  });
}

function assertProtected(section, segments) {
  const leaf = segments[segments.length - 1];
  if (segments.length === 1 && (ROOT_PROTECTED.has(leaf) || leaf.startsWith('_')))
    reject('protected_field', `${section} 的 ${leaf} 是受保护字段`);
  if (section === 'clocks' && leaf === 'now' && segments.length <= 2)
    reject('clock_state_field', 'clocks/*/now 只能由 advance 变更');
  if (section === 'schedules' && segments.length <= 2 && SCHEDULE_MACHINE_FIELDS.has(leaf))
    reject('schedule_state_field', `schedules/*/${leaf} 只能由 create/advance/resolve 变更`);
}

function parentAt(root, segments) {
  let current = root;
  for (let i = 0; i < segments.length - 1; i++) {
    const segment = segments[i];
    if (Array.isArray(current)) {
      if (!/^(0|[1-9][0-9]*)$/.test(segment)) reject('path_type_mismatch', `数组下标无效: ${segment}`);
      const index = Number(segment);
      if (index >= current.length) reject('path_not_found', `数组下标越界: ${segment}`);
      current = current[index];
    } else if (isObject(current)) {
      if (!Object.hasOwn(current, segment)) reject('path_not_found', `字段不存在: ${segment}`);
      current = current[segment];
    } else reject('path_type_mismatch', `字段 ${segment} 不是容器`);
  }
  return { parent: current, leaf: segments[segments.length - 1] };
}

function leafIndex(parent, leaf) {
  if (Array.isArray(parent)) {
    if (!/^(0|[1-9][0-9]*)$/.test(leaf)) reject('path_type_mismatch', `数组下标无效: ${leaf}`);
    const index = Number(leaf);
    if (index >= parent.length) reject('path_not_found', `数组下标越界: ${leaf}`);
    return index;
  }
  if (!isObject(parent)) reject('path_type_mismatch', '目标不是对象或数组');
  return leaf;
}

function recordOf(v5, section, id, op) {
  if (!SECTIONS.has(section)) reject('invalid_section', `未知 V5 分区: ${section}`);
  if (section === 'noa') {
    const key = id ?? V5_NOA_KEY;
    if (key !== V5_NOA_KEY) reject('invalid_id', 'noa 是单例，id 只能省略或为 noa');
    return { section, id: V5_NOA_KEY, record: v5.noa };
  }
  if (!nonEmptyString(id)) reject('invalid_id', `${section} 缺少合法 id`);
  const checked = validateItemKey(id);
  if (!checked.ok) reject('invalid_id', `${section} id 非法: ${checked.code}`, { bytes: checked.bytes, maxBytes: MAX_ITEM_KEY_BYTES });
  const record = v5[section][id];
  if (!isObject(record)) reject('record_not_found', `${section}/${id} 不存在`);
  return { section, id, record };
}

function normalizeCreate(section, id, rawValue) {
  const value = boundedValue(rawValue, `create ${section}`);
  if (!isObject(value)) reject('invalid_value', `${section} 记录必须是对象`);
  if (section === 'noa') {
    const key = id ?? V5_NOA_KEY;
    if (key !== V5_NOA_KEY) reject('invalid_id', 'noa 是单例，id 只能省略或为 noa');
    if (Object.hasOwn(value, 'id')) {
      if (value.id !== V5_NOA_KEY) reject('id_mismatch', 'noa 记录的 id 必须为 noa');
      delete value.id;
    }
    return { section, id: V5_NOA_KEY, value };
  }
  if (!nonEmptyString(id)) reject('invalid_id', `${section} 缺少合法 id`);
  const checked = validateItemKey(id);
  if (!checked.ok) reject('invalid_id', `${section} id 非法: ${checked.code}`, { bytes: checked.bytes, maxBytes: MAX_ITEM_KEY_BYTES });
  if (Object.hasOwn(value, 'id') && value.id !== id) reject('id_mismatch', '记录 id 与请求 id 不一致');
  value.id = id;
  if (RICH_CARD_SECTIONS.has(section) && !nonEmptyString(value.name))
    reject('invalid_record', `${section} 必须包含非空 name`);
  if (section === 'clocks') {
    if (!nonEmptyString(value.name)) reject('invalid_record', 'clocks 必须包含非空 name');
    if (!safeInt(value.now) || value.now < 0) reject('invalid_record', 'clocks.now 必须是非负安全整数');
    if (!nonEmptyString(value.unit)) reject('invalid_record', 'clocks.unit 必须是非空字符串');
  }
  if (section === 'schedules') {
    if (!nonEmptyString(value.clockId)) reject('invalid_record', 'schedules.clockId 必须是非空字符串');
    if (!safeInt(value.dueAt)) reject('invalid_record', 'schedules.dueAt 必须是安全整数');
    if (!V5_SCHEDULE_STATUSES.includes(value.status)) reject('invalid_record', 'schedules.status 无效');
    if (value.recurrence !== undefined && value.recurrence !== null
      && (!safeInt(value.recurrence) || value.recurrence <= 0)) reject('invalid_record', 'schedules.recurrence 必须是正整数');
    if (value.actionRef !== undefined && !nonEmptyString(value.actionRef)) reject('invalid_record', 'schedules.actionRef 必须是非空字符串');
    if (value.ownerRef === undefined) reject('invalid_record', 'schedules 必须包含 ownerRef');
  }
  return { section, id, value };
}

function resolveOwnerRef(v5, ref, deleted = new Set()) {
  const candidates = [];
  if (typeof ref === 'string') {
    for (const section of OWNER_SECTIONS) if (isObject(v5[section][ref])) candidates.push({ section, id: ref });
  } else if (isObject(ref) && nonEmptyString(ref.id) && (ref.section === undefined || OWNER_SECTIONS.includes(ref.section))) {
    for (const section of (ref.section ? [ref.section] : OWNER_SECTIONS))
      if (isObject(v5[section][ref.id])) candidates.push({ section, id: ref.id });
  } else reject('invalid_owner_ref', 'ownerRef 必须是记录 ID 或 {section,id}');
  if (!candidates.length) reject('reference_not_found', 'ownerRef 未解析到任何人物/势力/空间');
  if (candidates.length > 1) reject('reference_ambiguous', 'ownerRef 同时匹配多条记录', { candidates });
  if (deleted.has(`${candidates[0].section}:${candidates[0].id}`))
    reject('referenced_record', `ownerRef 引用同批删除的 ${candidates[0].section}/${candidates[0].id}`);
  return candidates[0];
}

function requireRecord(v5, section, id, label, deleted = new Set()) {
  if (typeof id === 'string' && deleted.has(`${section}:${id}`))
    reject('referenced_record', `${label} 引用同批删除的 ${section}/${id}`);
  if (typeof id !== 'string' || !isObject(v5[section]?.[id]))
    reject('reference_not_found', `${label} 引用不存在的 ${section}/${String(id)}`);
}

function assertNoCycles(map, parentOf, label) {
  for (const id of Object.keys(map)) {
    const seen = new Set([id]);
    let cursor = parentOf(map[id]);
    while (cursor !== undefined && cursor !== null) {
      if (typeof cursor !== 'string' || !isObject(map[cursor]))
        reject('reference_not_found', `${label} 引用不存在的记录: ${String(cursor)}`);
      if (seen.has(cursor)) reject('reference_cycle', `${label} 存在自引用或环`, { path: [...seen, cursor] });
      seen.add(cursor);
      cursor = parentOf(map[cursor]);
    }
  }
}

/** Validate only machine-processable core references on the final state. */
export function validateV5References(v5, deleted = new Set()) {
  assertSafeObject(v5,'v5');
  for (const section of V5_SECTIONS) {
    if (!isObject(v5[section])) reject('v5_state_missing', `V5 分区 ${section} 缺失或不是对象`);
  }
  const ref = (section, id, label) => requireRecord(v5, section, id, label, deleted);
  for (const [id, actor] of Object.entries(v5.actors)) {
    for (const field of ['fatherId', 'motherId']) {
      if (actor[field] !== undefined && actor[field] !== null) ref('actors', actor[field], `actors/${id}.${field}`);
    }
    if (isObject(actor.location) && actor.location.spaceId !== undefined && actor.location.spaceId !== null)
      ref('spaces', actor.location.spaceId, `actors/${id}.location.spaceId`);
    if (Array.isArray(actor.affiliations)) {
      for (const item of actor.affiliations) {
        if (isObject(item) && item.factionId !== undefined && item.factionId !== null)
          ref('factions', item.factionId, `actors/${id}.affiliations.factionId`);
      }
    }
  }
  for (const [id, faction] of Object.entries(v5.factions)) {
    if (faction.parentId !== undefined && faction.parentId !== null) ref('factions', faction.parentId, `factions/${id}.parentId`);
    for (const field of ['leaderIds', 'territoryIds']) {
      if (!Array.isArray(faction[field])) continue;
      const target = field === 'leaderIds' ? 'actors' : 'spaces';
      for (const value of faction[field]) ref(target, value, `factions/${id}.${field}`);
    }
    if (faction.headquartersId !== undefined && faction.headquartersId !== null)
      ref('spaces', faction.headquartersId, `factions/${id}.headquartersId`);
  }
  for (const [id, space] of Object.entries(v5.spaces)) {
    if (space.parentId !== undefined && space.parentId !== null) ref('spaces', space.parentId, `spaces/${id}.parentId`);
    if (space.clockId !== undefined && space.clockId !== null) ref('clocks', space.clockId, `spaces/${id}.clockId`);
  }
  for (const [id, schedule] of Object.entries(v5.schedules)) {
    if (!isObject(schedule)) reject('invalid_record', `schedules/${id} 不是对象`);
    if (schedule.clockId !== undefined && schedule.clockId !== null) ref('clocks', schedule.clockId, `schedules/${id}.clockId`);
    if (schedule.ownerRef !== undefined && schedule.ownerRef !== null) resolveOwnerRef(v5, schedule.ownerRef, deleted);
  }
  const visited = new Set(), active = new Set();
  // Both parent pointers are edges; use an explicit stack to avoid recursion limits.
  for (const id of Object.keys(v5.actors)) {
    const stack = [[id,false]];
    while (stack.length) {
      const [key,exit] = stack.pop();
      if (exit) { active.delete(key); visited.add(key); continue; }
      if (active.has(key)) reject('reference_cycle','actors 亲缘存在自引用或环',{ id:key });
      if (visited.has(key)) continue;
      active.add(key); stack.push([key,true]);
      const actor = v5.actors[key];
      for (const parent of [actor.fatherId,actor.motherId]) if (parent != null) stack.push([parent,false]);
    }
  }
  assertNoCycles(v5.factions, faction => faction.parentId ?? null, 'factions 从属');
  assertNoCycles(v5.spaces, space => space.parentId ?? null, 'spaces 层级');
}

function utf8Compare(a, b) {
  const left = Buffer.from(String(a), 'utf8');
  const right = Buffer.from(String(b), 'utf8');
  return Buffer.compare(left, right);
}
const scheduleOrder = (a, b) => (a.schedule.dueAt - b.schedule.dueAt) || utf8Compare(a.id, b.id);
const pendingView = schedule => ({
  id: schedule.id, status: schedule.status,
  dueAt: schedule.dueAt, clockId: schedule.clockId,
  ...(schedule.ownerRef !== undefined ? { ownerRef: schedule.ownerRef } : {}),
  ...(schedule.description !== undefined ? { description: String(schedule.description).slice(0, 120) } : {})
});

function advanceClock(v5, clockId, ticks) {
  if (!nonEmptyString(clockId)) reject('invalid_arguments', 'advance 缺少 clockId');
  if (!safeInt(ticks) || ticks <= 0) reject('invalid_arguments', 'advance.ticks 必须是正整数');
  const clock = v5.clocks[clockId];
  if (!isObject(clock)) reject('clock_not_found', `时钟 ${clockId} 不存在`);
  if (!safeInt(clock.now) || clock.now < 0) reject('invalid_record', `时钟 ${clockId} 的 now 非法`);
  const scope = Object.entries(v5.schedules)
    .filter(([, schedule]) => isObject(schedule) && schedule.clockId === clockId);
  const originalNow = clock.now;
  let reachedAt = originalNow;
  const pendingRows = scope.filter(([, schedule]) => schedule.status === 'pending')
    .map(([id, schedule]) => ({ id, schedule }));
  const overdueRows = scope.filter(([, schedule]) => schedule.status === 'scheduled'
    && safeInt(schedule.dueAt) && schedule.dueAt <= originalNow)
    .map(([id, schedule]) => ({ id, schedule }));
  if (pendingRows.length || overdueRows.length) {
    // Stop at the earliest dueAt. Only that same-tick group is promoted;
    // later due items stay scheduled and are never silently skipped.
    const earliest = [...pendingRows, ...overdueRows].sort(scheduleOrder)[0];
    const dueAt = earliest.schedule.dueAt;
    for (const { schedule } of overdueRows.filter(entry => entry.schedule.dueAt === dueAt)) {
      schedule.status = 'pending';
      schedule.lastHandledAt = dueAt;
    }
    const pending = scope.filter(([, schedule]) => schedule.status === 'pending')
      .map(([id, schedule]) => ({ id, schedule })).sort(scheduleOrder).map(entry => pendingView(entry.schedule));
    return {
      progress: {
        clockId, requestedTicks: ticks, reachedTicks: 0, remainingTicks: ticks,
        reachedAt, pending, reason: 'pending_or_overdue'
      },
      paths: ['/now']
    };
  }
  const target = originalNow + ticks;
  if (!safeInt(target)) reject('invalid_arguments', '时钟推进溢出安全整数范围');
  const due = scope.filter(([, schedule]) => schedule.status === 'scheduled' && safeInt(schedule.dueAt) && schedule.dueAt <= target)
    .map(([id, schedule]) => ({ id, schedule })).sort(scheduleOrder);
  if (due.length) {
    const dueAt = due[0].schedule.dueAt;
    const group = due.filter(entry => entry.schedule.dueAt === dueAt);
    const pending = [];
    for (const { schedule } of group) {
      schedule.status = 'pending';
      schedule.lastHandledAt = dueAt;
      pending.push(pendingView(schedule));
    }
    clock.now = dueAt;
    return {
      progress: {
        clockId, requestedTicks: ticks, reachedTicks: dueAt - originalNow,
        remainingTicks: target - dueAt, reachedAt: dueAt, pending
      },
      paths: ['/now']
    };
  }
  clock.now = target;
  return {
    progress: { clockId, requestedTicks: ticks, reachedTicks: ticks, remainingTicks: 0, reachedAt: target, pending: [] },
    paths: ['/now']
  };
}

function resolveSchedule(v5, id, outcome, nextDueAt) {
  if (!nonEmptyString(id)) reject('invalid_arguments', 'resolve 缺少 id');
  const schedule = v5.schedules[id];
  if (!isObject(schedule)) reject('record_not_found', `调度项 ${id} 不存在`);
  if (schedule.status !== 'pending') reject('schedule_not_pending', `调度项 ${id} 当前不是 pending`, { status: schedule.status });
  if (outcome !== 'resolved' && outcome !== 'cancelled')
    reject('invalid_arguments', 'resolve.outcome 必须是 resolved 或 cancelled');
  const paths = ['/status'];
  const dueAt = schedule.dueAt;
  if (outcome === 'cancelled') {
    schedule.status = 'cancelled';
    schedule.lastHandledAt = dueAt;
    paths.push('/lastHandledAt');
    return { change: { section: 'schedules', id, op: 'resolve', paths } };
  }
  if (schedule.recurrence === undefined || schedule.recurrence === null) {
    schedule.status = 'resolved';
    schedule.lastHandledAt = dueAt;
    paths.push('/lastHandledAt');
    return { change: { section: 'schedules', id, op: 'resolve', paths } };
  }
  if (!safeInt(schedule.recurrence) || schedule.recurrence <= 0) reject('invalid_record', 'recurrence 必须是正整数');
  const explicit = nextDueAt !== undefined;
  const computed = dueAt + schedule.recurrence;
  if (!explicit && !safeInt(computed)) reject('invalid_arguments', '下一期时间超出安全整数范围');
  if (!explicit && computed <= (v5.clocks[schedule.clockId]?.now ?? 0))
    reject('schedule_backlog_requires_explicit_next', '逾期周期必须显式提供 nextDueAt', { dueAt, computed });
  const next = explicit ? nextDueAt : computed;
  if (!safeInt(next) || next <= dueAt) reject('invalid_arguments', 'nextDueAt 必须是大于 dueAt 的安全整数');
  schedule.dueAt = next;
  schedule.status = 'scheduled';
  schedule.lastHandledAt = dueAt;
  paths.push('/dueAt', '/lastHandledAt');
  return { change: { section: 'schedules', id, op: 'resolve', paths } };
}

function applyOne(v5, operation) {
  const { op, section, id, path, value } = operation;
  if (op === 'advance') {
    const { progress, paths } = advanceClock(v5, operation.clockId, operation.ticks);
    return { change: { section: 'clocks', id: operation.clockId, op, paths }, progress };
  }
  if (op === 'resolve') return resolveSchedule(v5, id, operation.outcome, operation.nextDueAt);
  if (op === 'create') {
    const normalized = normalizeCreate(section, id, value);
    if (section === 'noa') {
      if (isObject(v5.noa) && Object.keys(v5.noa).length) reject('record_exists', 'noa 单例已存在');
      v5.noa = normalized.value;
    } else {
      if (isObject(v5[section][id])) reject('record_exists', `${section}/${id} 已存在`);
      v5[section][id] = normalized.value;
    }
    return { change: { section, id: normalized.id, op, paths: [] } };
  }
  const found = recordOf(v5, section, id, op);
  if (op === 'delete') {
    if (section === 'noa') reject('protected_record', 'noa 单例不可删除');
    delete v5[section][id];
    return { change: { section, id, op, paths: [] } };
  }
  if (op === 'set' || op === 'unset' || op === 'append') {
    const segments = decodeV5Pointer(path);
    assertProtected(section, segments);
    const { parent, leaf } = parentAt(found.record, segments);
    if (op === 'set') {
      const checked = boundedValue(value, `set ${section}/${id}${path}`);
      parent[leafIndex(parent, leaf)] = checked;
      return { change: { section, id, op, paths: [path] } };
    }
    if (op === 'unset') {
      if (Array.isArray(parent)) reject('path_type_mismatch', 'unset 不支持数组下标');
      if (!isObject(parent) || !Object.hasOwn(parent, leaf)) reject('path_not_found', `字段不存在: ${leaf}`);
      delete parent[leaf];
      return { change: { section, id, op, paths: [path] } };
    }
    const key = leafIndex(parent, leaf);
    const target = parent[key];
    if (typeof target === 'string') {
      if (typeof value !== 'string') reject('path_type_mismatch', 'append 字符串目标只接受字符串 value');
      const next = target + value;
      const bytes = utf8(JSON.stringify(next));
      if (bytes > V5_MAX_VALUE_BYTES) reject('value_too_large', 'append 后超过单值上限', { bytes, maxBytes: V5_MAX_VALUE_BYTES });
      parent[key] = next;
    } else if (Array.isArray(target)) {
      const checked = boundedValue(value, `append ${section}/${id}${path}`);
      const bytes = jsonBytes([...target, checked]);
      if (bytes > V5_MAX_VALUE_BYTES) reject('value_too_large', 'append 后超过单值上限', { bytes, maxBytes: V5_MAX_VALUE_BYTES });
      target.push(checked);
    } else reject('path_type_mismatch', 'append 目标必须是已有数组或字符串');
    return { change: { section, id, op, paths: [path] } };
  }
  reject('invalid_operation', `未知 op: ${op}`);
}

export function parseV5Operations(operations) {
  if (!Array.isArray(operations)) reject('invalid_arguments', 'operations 必须是数组');
  if (operations.length === 0) reject('invalid_arguments', 'operations 不能为空');
  if (operations.length > V5_MAX_OPERATIONS) reject('too_many_operations', '单次 operations 数量超限', { max: V5_MAX_OPERATIONS });
  const parsed = [];
  for (const raw of operations) {
    if (!isObject(raw)) reject('invalid_operation', 'operation 必须是对象');
    const op = raw.op;
    if (!['create', 'set', 'unset', 'append', 'delete', 'advance', 'resolve'].includes(op))
      reject('invalid_operation', `未知 op: ${op}`);
    const section = raw.section;
    if (op !== 'advance' && op !== 'resolve' && !SECTIONS.has(section))
      reject('invalid_section', `未知 V5 分区: ${section}`);
    if (op === 'create' || op === 'set' || op === 'unset' || op === 'append' || op === 'delete') {
      if (section !== 'noa' && !nonEmptyString(raw.id)) reject('invalid_id', `${op} 缺少 id`);
    }
    if (op === 'set' || op === 'unset' || op === 'append') {
      if (typeof raw.path !== 'string' || raw.path === '') reject('invalid_path', `${op} 缺少 path`);
    }
    parsed.push({ ...raw });
  }
  return parsed;
}

/**
 * Apply a validated operation list to the detached V5 state. Returns the same
 * state object on success; throws V5OperationError on any failure so callers
 * stage zero statements.
 */
export function applyV5Operations(state, operations) {
  if (!isObject(state?.v5)) reject('v5_state_missing', '世界线未启用 V5，无法应用 operations');
  const parsed = parseV5Operations(operations);
  const changed = [];
  const scheduleProgress = [];
  const deleted = new Set();
  for (const operation of parsed) {
    const applied = applyOne(state.v5, operation);
    changed.push(applied.change);
    if (applied.progress) scheduleProgress.push(applied.progress);
    if (operation.op === 'delete') deleted.add(`${operation.section}:${operation.id}`);
    if (operation.op === 'create') deleted.delete(`${operation.section}:${operation.id ?? V5_NOA_KEY}`);
  }
  validateV5References(state.v5, deleted);
  return { ok: true, state, changed, scheduleProgress };
}

/** Safe wrapper for storage adapters that prefer a result over an exception. */
export function tryApplyV5Operations(state, operations) {
  try { return applyV5Operations(state, operations); }
  catch (error) { return asResult(error); }
}

/**
 * Slice C3: translate an adapted Action Program's declared effects into V5
 * local operations. Every effect path must be explicitly mapped by the
 * activated config; unmapped effects are rejected instead of guessed.
 */
export function translateV5Effects(effects, mapping, maxEffects = 32) {
  if (!Array.isArray(effects) || effects.length > maxEffects)
    reject('invalid_arguments', 'Action Program Effects 数量超出预算');
  if (!isObject(mapping)) reject('state_scope_violation', 'V5 Action 未声明 effects 映射');
  const operations = [];
  for (const effect of effects) {
    if (!isObject(effect) || typeof effect.path !== 'string') reject('state_scope_violation', 'Action Effect 路径无效');
    const target = mapping[effect.path];
    if (!isObject(target) || !['actors', 'factions', 'spaces', 'noa', 'clocks', 'schedules'].includes(target.section))
      reject('state_scope_violation', `Action Effect 未映射到 V5 分区：${effect.path}`);
    const op = target.op ?? (effect.op === 'delete' ? 'unset' : 'set');
    if (op === 'set' || op === 'unset') {
      if (typeof target.path !== 'string') reject('state_scope_violation', 'V5 Action 映射缺少 path');
      operations.push({ op, section: target.section, id: target.id ?? V5_NOA_KEY, path: target.path,
        ...(op === 'set' ? { value: effect.value ?? null } : {}) });
    } else if (op === 'advance') {
      operations.push({ op: 'advance', clockId: target.clockId ?? target.id, ticks: effect.ticks ?? effect.value });
    } else if (op === 'resolve') {
      operations.push({ op: 'resolve', id: target.id, outcome: effect.outcome ?? effect.value,
        ...(effect.nextDueAt !== undefined ? { nextDueAt: effect.nextDueAt } : {}) });
    } else reject('state_scope_violation', `不支持的 V5 Action 操作：${op}`);
  }
  return operations;
}
