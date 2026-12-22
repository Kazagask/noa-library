import { hashText, ok, fail } from '../../../packages/core/shared.ts';

/**
 * NOA-V5-AKASHA-001 logical partitions. These are the only business
 * partitions for a V5-enabled worldline; they live in the existing
 * `noa_v3_collection_item` table under fixed collection ids. Legacy business
 * collections keep their own ids and are retired as a read/write surface once
 * the worldline manifest enables V5.
 */
export const V5_SECTIONS = Object.freeze(['actors', 'factions', 'spaces', 'noa', 'clocks', 'schedules']);
export const V5_RICH_CARD_SECTIONS = Object.freeze(['actors', 'factions', 'spaces']);
export const V5_SECTION_PREFIX = 'v5:';
export const v5CollectionId = section => `${V5_SECTION_PREFIX}${section}`;
export const V5_NOA_KEY = 'noa';
export const V5_DEFAULT_CLOCK_ID = 'main';

/**
 * Minimal rich-card model reference (NOA-V5-AKASHA-001). Only `id` and `name`
 * are required; `conditions` is an optional free-form field on all three rich
 * cards for natural-language persistent states and their schedule association.
 * There is deliberately no status-effect engine behind it. Unknown fields stay
 * valid and readable/discoverable; this table documents standard slots only.
 */
export const V5_CARD_CONDITIONS_FIELD = 'conditions';
export const V5_RICH_CARD_FIELDS = Object.freeze({
  actors: Object.freeze(['id', 'name', 'aliases', 'race', 'gender', 'status', 'profile', 'fatherId', 'motherId', 'birth', 'location', 'affiliations', 'attributes', 'skills', 'equipment', 'inventory', 'resources', 'relations', 'knowledge', 'goals', 'rules', 'conditions', 'extensions']),
  factions: Object.freeze(['id', 'name', 'aliases', 'type', 'status', 'profile', 'parentId', 'leaderIds', 'headquartersId', 'territoryIds', 'foundedAt', 'attributes', 'organization', 'capabilities', 'inventory', 'resources', 'relations', 'knowledge', 'goals', 'rules', 'conditions', 'extensions']),
  spaces: Object.freeze(['id', 'name', 'aliases', 'type', 'status', 'profile', 'parentId', 'coordinates', 'coordinateSystem', 'clockId', 'attributes', 'map', 'environment', 'resources', 'connections', 'rules', 'conditions', 'extensions'])
});

/**
 * PROJECT AKASHA 通用状态内核。
 * Entity/Component/Collection/Schema/Index 均为通用原语，不包含任何世界业务类型。
 */
export const COMPONENT_SCHEMA_SQL = [
  `CREATE TABLE IF NOT EXISTS noa_v3_schema (
    owner_id TEXT NOT NULL, component_type TEXT NOT NULL, version INTEGER NOT NULL,
    schema_json TEXT NOT NULL, digest TEXT NOT NULL, registered_at TEXT NOT NULL,
    PRIMARY KEY(owner_id,component_type,version)) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS noa_v3_entity (
    owner_id TEXT NOT NULL, campaign_id TEXT NOT NULL, worldline_id TEXT NOT NULL,
    entity_id TEXT NOT NULL, entity_type TEXT NOT NULL, meta TEXT NOT NULL, digest TEXT NOT NULL,
    revision INTEGER NOT NULL, updated_at TEXT NOT NULL,
    PRIMARY KEY(owner_id,campaign_id,worldline_id,entity_id)) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS noa_v3_component (
    owner_id TEXT NOT NULL, campaign_id TEXT NOT NULL, worldline_id TEXT NOT NULL,
    entity_id TEXT NOT NULL, component_type TEXT NOT NULL, component_key TEXT NOT NULL,
    body TEXT NOT NULL, digest TEXT NOT NULL, revision INTEGER NOT NULL, updated_at TEXT NOT NULL,
    PRIMARY KEY(owner_id,campaign_id,worldline_id,entity_id,component_type,component_key)) WITHOUT ROWID`,
  'CREATE INDEX IF NOT EXISTS noa_v3_component_type ON noa_v3_component(owner_id,campaign_id,worldline_id,component_type)',
  'CREATE INDEX IF NOT EXISTS noa_v3_component_digest ON noa_v3_component(owner_id,digest)',
  `CREATE TABLE IF NOT EXISTS noa_v3_collection_item (
    owner_id TEXT NOT NULL, campaign_id TEXT NOT NULL, worldline_id TEXT NOT NULL,
    collection_id TEXT NOT NULL, item_key TEXT NOT NULL, body TEXT NOT NULL, digest TEXT NOT NULL,
    revision INTEGER NOT NULL, updated_at TEXT NOT NULL,
    PRIMARY KEY(owner_id,campaign_id,worldline_id,collection_id,item_key)) WITHOUT ROWID`,
  'CREATE INDEX IF NOT EXISTS noa_v3_collection_id ON noa_v3_collection_item(owner_id,campaign_id,worldline_id,collection_id)',
  `CREATE TABLE IF NOT EXISTS noa_v3_component_index (
    owner_id TEXT NOT NULL, campaign_id TEXT NOT NULL, worldline_id TEXT NOT NULL,
    index_name TEXT NOT NULL, index_key TEXT NOT NULL, entity_id TEXT NOT NULL,
    component_type TEXT NOT NULL, component_key TEXT NOT NULL,
    PRIMARY KEY(owner_id,campaign_id,worldline_id,index_name,index_key)) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS noa_v3_component_checkpoint (
    owner_id TEXT NOT NULL, id TEXT NOT NULL, parent_id TEXT, delta TEXT NOT NULL,
    digest TEXT NOT NULL, created_at TEXT NOT NULL,
    PRIMARY KEY(owner_id,id)) WITHOUT ROWID`
];

const q = (db, sql, ...params) => db.prepare(sql).bind(...params);
const encode = value => JSON.stringify(value);
const decode = text => JSON.parse(text);
const now = () => new Date().toISOString();

/**
 * Component keys and collection item keys are identifiers, not payloads. They
 * share one 256 UTF-8 byte boundary: it is well above every V3 key shape
 * (`rng`, `<field>@shape`, entity ids, map keys) while keeping persisted
 * keyset cursors code-level bounded. Legacy rows are never truncated: readers
 * fail closed on an oversized key.
 */
export const MAX_COMPONENT_KEY_BYTES = 256;
export const MAX_ITEM_KEY_BYTES = MAX_COMPONENT_KEY_BYTES;
const keyBytes = key => (typeof key === 'string' ? new TextEncoder().encode(key).length : -1);
export function validateComponentKey(key) {
  const bytes = keyBytes(key);
  if (bytes < 0) return { ok: false, code: 'component_key_invalid', bytes };
  if (bytes > MAX_COMPONENT_KEY_BYTES) return { ok: false, code: 'component_key_too_long', bytes };
  return { ok: true, bytes };
}
export function validateItemKey(key) {
  const bytes = keyBytes(key);
  if (bytes < 0) return { ok: false, code: 'item_key_invalid', bytes };
  if (bytes > MAX_ITEM_KEY_BYTES) return { ok: false, code: 'item_key_too_long', bytes };
  return { ok: true, bytes };
}
function assertComponentKey(key) {
  const checked = validateComponentKey(key);
  if (!checked.ok) throw new Error(checked.code);
}
function assertItemKey(key) {
  const checked = validateItemKey(key);
  if (!checked.ok) throw new Error(checked.code);
}

const putComponent = (db, o, c, w, e, t, k, value, revision, at = now()) => {
  assertComponentKey(k);
  return q(db,
  `INSERT INTO noa_v3_component VALUES (?,?,?,?,?,?,?,?,?,?)
   ON CONFLICT(owner_id,campaign_id,worldline_id,entity_id,component_type,component_key)
   DO UPDATE SET body=excluded.body,digest=excluded.digest,revision=excluded.revision,updated_at=excluded.updated_at`,
  o, c, w, e, t, k, encode(value), hashText(encode(value)), revision, at);
};
const putItem = (db, o, c, w, id, key, value, revision, at = now()) => {
  assertItemKey(key);
  return q(db,
    `INSERT INTO noa_v3_collection_item VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(owner_id,campaign_id,worldline_id,collection_id,item_key)
     DO UPDATE SET body=excluded.body,digest=excluded.digest,revision=excluded.revision,updated_at=excluded.updated_at`,
    o, c, w, id, key, encode(value), hashText(encode(value)), revision, at);
};

export async function registerSchema(db, owner, input) {
  if (!input.componentType || !Number.isInteger(input.version) || !input.schema) return fail('invalid_schema', '缺少组件类型、版本或 Schema');
  const body = encode(input.schema);
  await q(db, `INSERT INTO noa_v3_schema VALUES (?,?,?,?,?,?)
    ON CONFLICT(owner_id,component_type,version) DO NOTHING`,
    owner, input.componentType, input.version, body, hashText(body), input.at ?? now()).run();
  return ok({ componentType: input.componentType, version: input.version, digest: hashText(body) });
}

export async function readComponent(db, owner, scope, entityId, componentType, key = '') {
  const row = await q(db, `SELECT body,digest,revision,updated_at FROM noa_v3_component
    WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND entity_id=? AND component_type=? AND component_key=?`,
    owner, scope.campaignId, scope.worldlineId, entityId, componentType, key).first();
  if (!row) return null;
  if (hashText(row.body) !== row.digest) throw new Error('component_checksum');
  return { value: decode(row.body), digest: row.digest, revision: row.revision, updatedAt: row.updated_at };
}

export async function readComponents(db, owner, scope, selector = {}) {
  const where = ['owner_id=?', 'campaign_id=?', 'worldline_id=?'];
  const params = [owner, scope.campaignId, scope.worldlineId];
  for (const [column, value] of [['entity_id', selector.entityId], ['component_type', selector.componentType], ['component_key', selector.key]]) {
    if (value !== undefined) { where.push(`${column}=?`); params.push(value); }
  }
  const rows = await q(db, `SELECT entity_id,component_type,component_key,body,digest,revision FROM noa_v3_component WHERE ${where.join(' AND ')} LIMIT ?`, ...params, selector.limit ?? 500).all();
  return rows.results.map(row => ({ entityId: row.entity_id, componentType: row.component_type, key: row.component_key, value: decode(row.body), digest: row.digest, revision: row.revision }));
}

/** 通用组件/集合原子事务：调用方提供 Effect 列表，统一 CAS 提交。 */
export async function applyEffects(db, owner, input) {
  const { scope, expectedVersion, effects = [], idempotencyKey } = input;
  if (!scope?.campaignId || !scope?.worldlineId || !idempotencyKey) return fail('invalid_effect_input', '缺少 scope 或幂等键');
  const head = await q(db, 'SELECT version FROM noa_v3_head WHERE owner_id=?', owner).first();
  if (!head) return fail('v3_not_initialized', 'V3 内核未初始化');
  if (head.version !== expectedVersion) return fail('revision_conflict', '组件事务版本冲突', { actual: head.version });
  const at = input.at ?? now();
  const next = head.version + 1;
  // Validate every identifier key before any statement is staged, so an
  // oversized key cannot leave a partially staged effect list behind.
  for (const effect of effects) {
    if (['upsertComponent', 'deleteComponent', 'index'].includes(effect.op)) {
      const checked = validateComponentKey(effect.key ?? '');
      if (!checked.ok) return fail(checked.code, `component_key 非法: ${checked.code}`, {
        bytes: checked.bytes, maxBytes: MAX_COMPONENT_KEY_BYTES
      });
    }
    if (['upsertCollectionItem', 'deleteCollectionItem'].includes(effect.op)) {
      const checked = validateItemKey(effect.itemKey);
      if (!checked.ok) return fail(checked.code, `item_key 非法: ${checked.code}`, {
        bytes: checked.bytes, maxBytes: MAX_ITEM_KEY_BYTES
      });
    }
  }
  const statements = [
    q(db, 'INSERT INTO noa_v3_cas_guard SELECT EXISTS(SELECT 1 FROM noa_v3_head WHERE owner_id=? AND version=?)', owner, head.version),
    q(db, 'UPDATE noa_v3_head SET version=? WHERE owner_id=? AND version=?', next, owner, head.version),
    q(db, 'DELETE FROM noa_v3_cas_guard')
  ];
  for (const effect of effects) {
    if (effect.op === 'upsertComponent') {
      statements.push(putComponent(db, owner, scope.campaignId, scope.worldlineId, effect.entityId, effect.componentType, effect.key ?? '', effect.value, next, at));
      statements.push(q(db, `INSERT INTO noa_v3_entity VALUES (?,?,?,?,?,?,?,?,?)
        ON CONFLICT(owner_id,campaign_id,worldline_id,entity_id) DO UPDATE SET revision=excluded.revision,updated_at=excluded.updated_at`,
        owner, scope.campaignId, scope.worldlineId, effect.entityId, effect.entityType ?? 'generic', encode(effect.meta ?? {}), hashText(encode(effect.meta ?? {})), next, at));
    } else if (effect.op === 'deleteComponent') {
      statements.push(q(db, `DELETE FROM noa_v3_component WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND entity_id=? AND component_type=? AND component_key=?`,
        owner, scope.campaignId, scope.worldlineId, effect.entityId, effect.componentType, effect.key ?? ''));
    } else if (effect.op === 'upsertCollectionItem') {
      statements.push(putItem(db, owner, scope.campaignId, scope.worldlineId, effect.collectionId, effect.itemKey, effect.value, next, at));
    } else if (effect.op === 'deleteCollectionItem') {
      statements.push(q(db, `DELETE FROM noa_v3_collection_item WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND collection_id=? AND item_key=?`,
        owner, scope.campaignId, scope.worldlineId, effect.collectionId, effect.itemKey));
    } else if (effect.op === 'index') {
      statements.push(q(db, `INSERT INTO noa_v3_component_index VALUES (?,?,?,?,?,?,?,?)
        ON CONFLICT(owner_id,campaign_id,worldline_id,index_name,index_key) DO UPDATE SET entity_id=excluded.entity_id,component_type=excluded.component_type,component_key=excluded.component_key`,
        owner, scope.campaignId, scope.worldlineId, effect.indexName, effect.indexKey, effect.entityId, effect.componentType ?? '', effect.key ?? ''));
    } else return fail('invalid_effect', `未知 Effect: ${effect.op}`);
  }
  try { await db.batch(statements); }
  catch (error) {
    if (String(error?.message ?? '').includes('CHECK constraint failed: success=1')) return fail('concurrent_write', '组件事务并发冲突');
    return fail('component_commit_failed', String(error?.message ?? error));
  }
  return ok({ version: next, effects: effects.length, idempotencyKey });
}

export async function readCollection(db, owner, scope, collectionId, limit = 1000, cursor = 0, numeric = false) {
  const order = numeric ? 'CAST(item_key AS INTEGER)' : 'item_key';
  const where = numeric ? 'CAST(item_key AS INTEGER)>=?' : 'item_key>=?';
  const start = numeric ? Number(cursor) : String(cursor);
  const rows = await q(db, `SELECT item_key,body,digest,revision FROM noa_v3_collection_item
    WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND collection_id=? AND ${where}
    ORDER BY ${order} LIMIT ?`, owner, scope.campaignId, scope.worldlineId, collectionId, start, limit).all();
  return rows.results.map(row => ({ key: row.item_key, value: decode(row.body), digest: row.digest, revision: row.revision }));
}

/** Single primary-key read of one collection item. Bounded: no range or scan. */
export async function readCollectionItem(db, owner, scope, collectionId, itemKey) {
  const checked = validateItemKey(itemKey);
  if (!checked.ok) throw new Error(checked.code);
  const row = await q(db, `SELECT item_key,body,digest,revision FROM noa_v3_collection_item
    WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND collection_id=? AND item_key=?`,
    owner, scope.campaignId, scope.worldlineId, collectionId, itemKey).first();
  if (!row) return null;
  if (hashText(row.body) !== row.digest) throw new Error('collection_checksum');
  return { key: row.item_key, value: decode(row.body), digest: row.digest, revision: row.revision };
}

/**
 * Read a worldline manifest document with checksum verification. The manifest
 * is small and stored inline; chunks are accepted for completeness. Returns
 * null when no manifest row exists (legacy path keeps its own error handling).
 */
export async function readWorldlineManifest(db, owner, scope) {
  const family = `manifest:${scope.campaignId}:${scope.worldlineId}`;
  const row = await q(db, 'SELECT body,digest FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot=?', owner, family, '').first();
  if (!row) return null;
  let text = row.body;
  if (!text) {
    const chunks = await q(db, 'SELECT body FROM noa_v3_doc_chunk WHERE owner_id=? AND family=? AND slot=? ORDER BY ordinal', owner, family, '').all();
    if (!chunks.results.length) throw new Error('v5_manifest_checksum');
    const bytes = new Uint8Array(chunks.results.reduce((n, chunk) => n + atob(chunk.body).length, 0));
    let offset = 0;
    for (const chunk of chunks.results) {
      const part = atob(chunk.body);
      for (let i = 0; i < part.length; i++) bytes[offset++] = part.charCodeAt(i);
    }
    text = new TextDecoder().decode(bytes);
  }
  if (hashText(text) !== row.digest) throw new Error('v5_manifest_checksum');
  return decode(text);
}

/** A worldline enables V5 only through the optional manifest.v5.enabled marker. */
export async function worldlineV5Enabled(db, owner, scope) {
  const manifest = await readWorldlineManifest(db, owner, scope);
  return manifest?.v5?.enabled === true;
}

const COLLECTION_FIELDS = new Set(['actors', 'inventory', 'quests', 'flags', 'resources']);
const collectionId = (worldline, field) => `${worldline}:state:${field}`;
export const STATE_COLLECTION_FIELDS = Object.freeze([...COLLECTION_FIELDS]);
export const stateCollectionId = (worldline, field) => collectionId(worldline, field);
// Bounded page size shared by full rebuilds and verification streaming. No
// caller may materialize an unbounded component/collection scan any more.
export const STATE_PAGE_SIZE = 256;

/** Keyset paged state components; `afterKey` is the last component_key seen. */
export async function readStateComponentPage(db, owner, scope, limit = STATE_PAGE_SIZE, afterKey = '') {
  assertComponentKey(afterKey);
  const rows = await q(db, `SELECT component_key,body,digest FROM noa_v3_component
    WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND entity_id=? AND component_type='state' AND component_key>?
    ORDER BY component_key LIMIT ?`,
  owner, scope.campaignId, scope.worldlineId, scope.worldlineId, String(afterKey), Math.max(1, limit)).all();
  return rows.results.map(row => {
    assertComponentKey(row.component_key);
    if (hashText(row.body) !== row.digest) throw new Error('component_checksum');
    return { key: row.component_key, value: decode(row.body) };
  });
}

export async function readStateComponent(db, owner, scope, key) {
  assertComponentKey(key);
  const row = await q(db, `SELECT body,digest FROM noa_v3_component
    WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND entity_id=? AND component_type='state' AND component_key=?`,
  owner, scope.campaignId, scope.worldlineId, scope.worldlineId, key).first();
  if (!row) return null;
  if (hashText(row.body) !== row.digest) throw new Error('component_checksum');
  return decode(row.body);
}

/** Keyset paged collection items, with `afterKey=null` starting from the first row. */
export async function readStateCollectionPage(db, owner, scope, collection, limit = STATE_PAGE_SIZE, afterKey = null, numeric = false) {
  const order = numeric ? 'CAST(item_key AS INTEGER)' : 'item_key';
  const params = [owner, scope.campaignId, scope.worldlineId, collection];
  let cursor = '';
  if (afterKey !== null && afterKey !== undefined) {
    const checked = validateItemKey(String(afterKey));
    if (!checked.ok) throw new Error(checked.code);
    cursor = ` AND ${order}>?`;
    params.push(numeric ? Number(afterKey) : String(afterKey));
  }
  const rows = await q(db, `SELECT item_key,body,digest FROM noa_v3_collection_item
    WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND collection_id=?${cursor}
    ORDER BY ${order} LIMIT ?`, ...params, Math.max(1, limit)).all();
  return rows.results.map(row => {
    assertItemKey(row.item_key);
    if (hashText(row.body) !== row.digest) throw new Error('collection_checksum');
    return { key: row.item_key, value: decode(row.body) };
  });
}

/** 从组件与集合重建权威 state；逐页读取，不设 100000 行一次性读取。 */
export async function stateFromComponents(db, owner, scope, options = {}) {
  const pageSize = Math.max(1, Math.min(Number(options.pageSize ?? STATE_PAGE_SIZE) || STATE_PAGE_SIZE, STATE_PAGE_SIZE));
  const profile = options.profile ?? null;
  const clock = () => globalThis.performance?.now?.() ?? Date.now();
  const state = {};
  let started = clock();
  let afterKey = '';
  for (;;) {
    const rows = await readStateComponentPage(db, owner, scope, pageSize, afterKey);
    for (const row of rows) state[row.key] = row.value;
    if (rows.length < pageSize) break;
    afterKey = rows[rows.length - 1].key;
  }
  if (profile) profile.stateComponentsMs = (profile.stateComponentsMs ?? 0) + clock() - started;
  started = clock();
  // Collection fields are independent keyset streams. Reading them in one
  // ordered batch preserves the exact assembled state while removing four
  // sequential D1 waits from every full authoritative rebuild.
  const loaded = await Promise.all(STATE_COLLECTION_FIELDS.map(async field => {
    const shape = state[`${field}@shape`];
    delete state[`${field}@shape`];
    const isArray = shape === 'array';
    const collection = collectionId(scope.worldlineId, field);
    const items = [];
    let cursor = null;
    for (;;) {
      const page = await readStateCollectionPage(db, owner, scope, collection, pageSize, cursor, isArray);
      items.push(...page);
      if (page.length < pageSize) break;
      cursor = page[page.length - 1].key;
    }
    if (!items.length) return [field, isArray ? [] : {}];
    if (isArray) return [field, items.map(i => i.value)];
    const map = {};
    for (const item of items) map[item.key] = item.value;
    return [field, map];
  }));
  for (const [field, value] of loaded) state[field] = value;
  if (profile) profile.stateCollectionsMs = (profile.stateCollectionsMs ?? 0) + clock() - started;
  // V5 partitions are assembled only when the worldline manifest enables V5.
  // A legacy worldline never gains a `v5` key, so its state hash stays
  // byte-identical. Once enabled, the six logical sections are always present
  // as objects (missing records converge to empty maps / empty director rule).
  if (await worldlineV5Enabled(db, owner, scope)) {
    started = clock();
    const v5Loaded = await Promise.all(V5_SECTIONS.map(async section => {
      const collection = v5CollectionId(section);
      const items = [];
      let cursor = null;
      for (;;) {
        const page = await readStateCollectionPage(db, owner, scope, collection, pageSize, cursor);
        items.push(...page);
        if (page.length < pageSize) break;
        cursor = page[page.length - 1].key;
      }
      if (section === 'noa') return [section, items.find(item => item.key === V5_NOA_KEY)?.value ?? {}];
      const map = {};
      for (const item of items) {
        if (item.key === '__proto__' || item.key === 'prototype' || item.key === 'constructor') {
          throw new Error('v5_item_key_unsafe');
        }
        map[item.key] = item.value;
      }
      return [section, map];
    }));
    const v5 = {};
    for (const [section, value] of v5Loaded) v5[section] = value;
    state.v5 = v5;
    if (profile) profile.stateV5Ms = (profile.stateV5Ms ?? 0) + clock() - started;
  }
  return state;
}

/** 按字段/集合条目做差异写入，避免 state 单文档随历史增长。 */
export async function writeStateDiffToComponents(db, owner, scope, previous, next, version, at = now(), batchSize = 0) {
  const keys = new Set([...Object.keys(previous ?? {}), ...Object.keys(next)]);
  // Preflight every identifier before staging or committing any statement.
  for (const key of keys) {
    if (key === 'v5') {
      if (previous?.v5 && !next?.v5) throw new Error('v5_state_missing');
      if (!next?.v5) continue;
      for (const section of V5_SECTIONS) {
        const before = previous?.v5?.[section] ?? {};
        const after = next.v5[section] ?? {};
        const beforeKeys = section === 'noa'
          ? (Object.keys(before).length ? [V5_NOA_KEY] : [])
          : Object.keys(before ?? {});
        const afterKeys = section === 'noa'
          ? (Object.keys(after).length ? [V5_NOA_KEY] : [])
          : Object.keys(after ?? {});
        for (const itemKey of [...beforeKeys, ...afterKeys]) assertItemKey(itemKey);
      }
      continue;
    }
    if (!COLLECTION_FIELDS.has(key)) { assertComponentKey(key); continue; }
    const before = previous?.[key] ?? (Array.isArray(next[key]) ? [] : {});
    const after = next[key] ?? (Array.isArray(before) ? [] : {});
    const beforeKeys = Array.isArray(before) ? before.map((_, index) => String(index)) : Object.keys(before);
    const afterKeys = Array.isArray(after) ? after.map((_, index) => String(index)) : Object.keys(after);
    for (const itemKey of [...beforeKeys, ...afterKeys]) assertItemKey(itemKey);
  }
  const statements = [];
  for (const key of keys) {
    if (key === 'v5') {
      if (!next?.v5) continue;
      // Fixed v5 map partitions; no @shape marker, no legacy collection id.
      for (const section of V5_SECTIONS) {
        const before = previous?.v5?.[section] ?? {};
        const after = next.v5[section] ?? {};
        const collection = v5CollectionId(section);
        if (section === 'noa') {
          const beforeHas = Object.keys(before).length > 0;
          const afterHas = Object.keys(after).length > 0;
          if (!beforeHas && !afterHas) continue;
          if (!afterHas) {
            statements.push(q(db, `DELETE FROM noa_v3_collection_item WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND collection_id=? AND item_key=?`,
              owner, scope.campaignId, scope.worldlineId, collection, V5_NOA_KEY));
          } else if (!beforeHas || JSON.stringify(before) !== JSON.stringify(after)) {
            statements.push(putItem(db, owner, scope.campaignId, scope.worldlineId, collection, V5_NOA_KEY, after, version, at));
          }
          continue;
        }
        const beforeMap = new Map(Object.entries(before ?? {}));
        const afterMap = new Map(Object.entries(after ?? {}));
        for (const [itemKey, value] of afterMap) {
          if (JSON.stringify(beforeMap.get(itemKey)) !== JSON.stringify(value)) {
            statements.push(putItem(db, owner, scope.campaignId, scope.worldlineId, collection, itemKey, value, version, at));
          }
        }
        for (const itemKey of beforeMap.keys()) if (!afterMap.has(itemKey)) {
          statements.push(q(db, `DELETE FROM noa_v3_collection_item WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND collection_id=? AND item_key=?`,
            owner, scope.campaignId, scope.worldlineId, collection, itemKey));
        }
      }
      continue;
    }
    if (COLLECTION_FIELDS.has(key)) {
      const shape = Array.isArray(next[key]) ? 'array' : 'map';
      statements.push(putComponent(db, owner, scope.campaignId, scope.worldlineId, scope.worldlineId, 'state', `${key}@shape`, shape, version, at));
      const before = previous?.[key] ?? (Array.isArray(next[key]) ? [] : {});
      const after = next[key] ?? (Array.isArray(before) ? [] : {});
      const beforeItems = Array.isArray(before) ? before.map((v, i) => [String(i), v]) : Object.entries(before);
      const afterItems = Array.isArray(after) ? after.map((v, i) => [String(i), v]) : Object.entries(after);
      const beforeMap = new Map(beforeItems);
      const afterMap = new Map(afterItems);
      for (const [itemKey, value] of afterMap) {
        if (JSON.stringify(beforeMap.get(itemKey)) !== JSON.stringify(value)) {
          statements.push(putItem(db, owner, scope.campaignId, scope.worldlineId, collectionId(scope.worldlineId, key), itemKey, value, version, at));
        }
      }
      for (const itemKey of beforeMap.keys()) if (!afterMap.has(itemKey)) {
        statements.push(q(db, `DELETE FROM noa_v3_collection_item WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND collection_id=? AND item_key=?`,
          owner, scope.campaignId, scope.worldlineId, collectionId(scope.worldlineId, key), itemKey));
      }
    } else if (JSON.stringify(previous?.[key]) !== JSON.stringify(next[key])) {
      statements.push(putComponent(db, owner, scope.campaignId, scope.worldlineId, scope.worldlineId, 'state', key, next[key], version, at));
    }
  }
  if (statements.length) {
    if (batchSize > 0) { for (let i = 0; i < statements.length; i += batchSize) await db.batch(statements.slice(i, i + batchSize)); }
    else await db.batch(statements);
  }
  return statements.length;
}

/** 组件级 checkpoint：只记录发生变化的组件/集合条目哈希。 */
export async function componentCheckpoint(db, owner, id, parentId = null) {
  const rows = await q(db, `SELECT entity_id,component_type,component_key,digest FROM noa_v3_component WHERE owner_id=?`, owner).all();
  const items = await q(db, `SELECT collection_id,item_key,digest FROM noa_v3_collection_item WHERE owner_id=?`, owner).all();
  const delta = { components: rows.results, items: items.results };
  const body = encode(delta);
  await q(db, `INSERT OR REPLACE INTO noa_v3_component_checkpoint VALUES (?,?,?,?,?,?)`, owner, id, parentId, body, hashText(body), now()).run();
  return ok({ id, parentId, components: delta.components.length, items: delta.items.length, bytes: Buffer.byteLength(body, 'utf8') });
}

export async function componentStats(db, owner) {
  const tables = ['noa_v3_schema', 'noa_v3_entity', 'noa_v3_component', 'noa_v3_collection_item', 'noa_v3_component_index', 'noa_v3_component_checkpoint'];
  const byteColumn = { noa_v3_schema: 'schema_json', noa_v3_entity: 'meta', noa_v3_component: 'body', noa_v3_collection_item: 'body', noa_v3_component_checkpoint: 'delta', noa_v3_doc: 'body', noa_v3_tx: 'body', noa_v3_rng: 'body', noa_v3_index: 'value', noa_v3_checkpoint: 'delta' };
  const columnFor = table => byteColumn[table] ? `length(${byteColumn[table]})` : '0';
  const result = {};
  for (const table of tables) {
    const row = await q(db, `SELECT count(*) AS records, coalesce(sum(${columnFor(table)}),0) AS bytes FROM ${table} WHERE owner_id=?`, owner).first();
    result[table] = { records: row?.records ?? 0, logicalBytes: row?.bytes ?? 0 };
  }
  return result;
}
