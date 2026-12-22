import { fail, hashText, ok } from '../../../packages/core/shared.ts';
import { readComponent, readComponents, readCollection, readCollectionItem, V5_SECTIONS, v5CollectionId } from './state-core.js';

/**
 * State Access Adapter (NOA-ADAPT-002 Task 2).
 *
 * Exact section reads go through readComponent/readCollection/readDoc. They
 * never call stateFromComponents; the full-state path is only used when the
 * caller explicitly reads the unqualified state envelope.
 */
export const STATE_SECTIONS = Object.freeze({
  clock: { source: 'component', componentType: 'state', key: 'clock' },
  party: { source: 'working', key: 'party' },
  actors: { source: 'collection', collection: 'actors' },
  inventory: { source: 'collection', collection: 'inventory' },
  quests: { source: 'collection', collection: 'quests' },
  resources: { source: 'collection', collection: 'resources' },
  flags: { source: 'collection', collection: 'flags' },
  settlementLedger: { source: 'component', componentType: 'state', key: 'extension', pick: 'business.settlementLedger' },
  extension: { source: 'component', componentType: 'state', key: 'extension' },
  pendingEvents: { source: 'working', key: 'pendingEvents' },
  pendingHistory: { source: 'working', key: 'legacyPendingRecords' },
  scene: { source: 'working', key: 'scene' },
  manifest: { source: 'manifest' }
});

const wfamily = (base, c, w) => `${base}:${c}:${w}`;
const decode = text => JSON.parse(text);
const collectionId = (worldlineId, field) => `${worldlineId}:state:${field}`;
const summarizeCollectionValue = value => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (item === null || ['string', 'number', 'boolean'].includes(typeof item)) out[key] = item;
  }
  return out;
};
const jsonBytes = value => new TextEncoder().encode(JSON.stringify(value)).length;
const joinDocChunks = chunks => {
  const bytes = new Uint8Array(chunks.reduce((n, chunk) => n + atob(chunk).length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    const part = atob(chunk);
    for (let i = 0; i < part.length; i++) bytes[offset++] = part.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
};

async function readDocBody(db, owner, family, slot = '') {
  const row = await db.prepare('SELECT body,digest FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot=?')
    .bind(owner, family, slot).first();
  if (!row) return null;
  let text = row.body;
  if (!text) {
    const chunks = await db.prepare('SELECT body FROM noa_v3_doc_chunk WHERE owner_id=? AND family=? AND slot=? ORDER BY ordinal')
      .bind(owner, family, slot).all();
    if (!chunks.results.length) throw new Error('v3_shard_checksum');
    text = joinDocChunks(chunks.results.map(chunk => chunk.body));
  }
  if (hashText(text) !== row.digest) throw new Error('v3_shard_checksum');
  const value = decode(text);
  if (family.startsWith('working:') && value?.pendingEvents) {
    const [, campaignId, worldlineId] = family.split(':');
    const todos = await db.prepare('SELECT todo_id,status FROM noa_v3_todo WHERE owner_id=? AND campaign_id=? AND worldline_id=?')
      .bind(owner, campaignId, worldlineId).all();
    if (todos.results.length) {
      const status = new Map(todos.results.map(row => [row.todo_id, row.status]));
      return { ...value, pendingEvents: value.pendingEvents.map(todo => status.has(todo.id) ? { ...todo, status: status.get(todo.id) } : todo) };
    }
  }
  return value;
}

const pack = (scope, section, payload, revision, source, rowsRead) => ({
  campaignId: scope.campaignId, worldlineId: scope.worldlineId,
  section, ...payload, revision,
  // Keep the legacy clock envelope exact; observability metadata is additive on
  // the other sections where clients do not assert a closed key set.
  ...(section === 'clock' ? {} : { meta: { source, rowsRead } })
});

async function scopeRevision(db, owner, scope) {
  const row = await db.prepare('SELECT revision,memory_revision FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?')
    .bind(owner, scope.campaignId, scope.worldlineId).first();
  return { revision: row?.revision ?? null, memoryRevision: row?.memory_revision ?? 0 };
}

/** Discovery reads metadata/counts only; it never selects a world body. */
export async function discoverState(db, owner, scope) {
  const [components, collections, docs, revision] = await Promise.all([
    db.prepare('SELECT component_type,count(*) AS n FROM noa_v3_component WHERE owner_id=? AND campaign_id=? AND worldline_id=? GROUP BY component_type ORDER BY component_type').bind(owner, scope.campaignId, scope.worldlineId).all(),
    db.prepare('SELECT collection_id,count(*) AS n FROM noa_v3_collection_item WHERE owner_id=? AND campaign_id=? AND worldline_id=? GROUP BY collection_id ORDER BY collection_id').bind(owner, scope.campaignId, scope.worldlineId).all(),
    db.prepare('SELECT family,count(*) AS n FROM noa_v3_doc WHERE owner_id=? AND family LIKE ? GROUP BY family ORDER BY family').bind(owner, `%:${scope.campaignId}:${scope.worldlineId}`).all(),
    scopeRevision(db, owner, scope)
  ]);
  const builtins = Object.entries(STATE_SECTIONS).map(([name, entry]) => ({ name, source: entry.source, bounded: true }));
  return ok({
    campaignId: scope.campaignId, worldlineId: scope.worldlineId,
    revision: revision.revision, memoryRevision: revision.memoryRevision,
    sections: builtins,
    componentTypes: components.results.map(row => ({ type: row.component_type, rows: row.n })),
    collections: collections.results.map(row => ({ id: row.collection_id, rows: row.n })),
    documentFamilies: docs.results.map(row => ({ family: row.family, rows: row.n }))
  });
}

function nowCursor(lastKey, numeric, more) {
  if (!more || lastKey === undefined) return null;
  return numeric ? String(Number(lastKey) + 1) : `${lastKey}\u0000`;
}

export async function readStateSection(db, owner, scope, section, opts = {}) {
  const catalog = STATE_SECTIONS[section];
  const limit = Math.max(1, Math.min(100, Number(opts.limit ?? 25)));
  const cursor = opts.cursor === undefined ? null : String(opts.cursor);
  if (section === 'discover') return discoverState(db, owner, scope);
  if (catalog?.source === 'component') {
    const row = await readComponent(db, owner, scope, scope.worldlineId, catalog.componentType, catalog.key);
    if (!row) return fail('unsupported_section', `状态分片 ${section} 不存在`, { section });
    let value = row.value;
    if (catalog.pick) for (const part of catalog.pick.split('.')) value = value?.[part];
    if (section === 'party' || section === 'actors') return ok(pack(scope, section, { actors: value ?? {}, party: value ?? {} }, row.revision, `component:${catalog.componentType}/${catalog.key}`, 1));
    return ok(pack(scope, section, { [section]: value ?? null }, row.revision, `component:${catalog.componentType}/${catalog.key}`, 1));
  }
  if (catalog?.source === 'collection') {
    const shape = await readComponent(db, owner, scope, scope.worldlineId, 'state', `${catalog.collection}@shape`);
    const numeric = shape?.value === 'array';
    const itemKey = opts.itemKey ?? opts.entityId ?? opts.actorId;
    if (itemKey !== undefined) {
      const key = String(itemKey);
      const found = await readCollection(db, owner, scope, collectionId(scope.worldlineId, catalog.collection), 1, key, numeric);
      const row = found.find(entry => String(entry.key) === key);
      if (!row) return fail('state_item_not_found', `状态分片 ${section} 中不存在该记录`, { section, itemKey: key });
      return ok(pack(scope, section, {
        [section]: { [row.key]: row.value }, itemKey: row.key, nextCursor: null
      }, row.revision, `collection:${collectionId(scope.worldlineId, catalog.collection)}`, 1));
    }
    const start = cursor ?? (numeric ? 0 : '');
    const rows = await readCollection(db, owner, scope, collectionId(scope.worldlineId, catalog.collection), limit + 1, start, numeric);
    const more = rows.length > limit;
    const page = rows.slice(0, limit);
    let value = numeric ? page.map(row => row.value) : Object.fromEntries(page.map(row => [row.key, row.value]));
    const budget = Math.max(512, Number(opts.maxBytes ?? 4000) - 512);
    if (jsonBytes(value) > budget) {
      value = numeric ? page.map(row => summarizeCollectionValue(row.value))
        : Object.fromEntries(page.map(row => [row.key, summarizeCollectionValue(row.value)]));
    }
    const packed = pack(scope, section, { [section]: value, nextCursor: nowCursor(page.at(-1)?.key, numeric, more) }, shape?.revision ?? null, `collection:${collectionId(scope.worldlineId, catalog.collection)}`, rows.length);
    return ok(packed);
  }
  if (catalog?.source === 'working') {
    const family = wfamily('working', scope.campaignId, scope.worldlineId);
    let working;
    try { working = await readDocBody(db, owner, family); }
    catch { return fail('state_corrupt', 'V3 工作记忆文档校验失败', { family, section }); }
    if (!working) return fail('state_missing', 'V3 工作记忆缺失');
    const value = working[catalog.key] ?? (section === 'pendingEvents' ? [] : null);
    if (Array.isArray(value)) {
      const start = Number(cursor ?? 0);
      if (!Number.isInteger(start) || start < 0) return fail('invalid_arguments', '分页 cursor 非法', { section, cursor });
      const encoder = new TextEncoder();
      const budget = Math.max(512, Number(opts.maxBytes ?? 4000) - 512);
      const page = [];
      let bytes = 0;
      for (let index = start; index < value.length && page.length < limit; index++) {
        const itemBytes = encoder.encode(JSON.stringify(value[index])).length;
        if (page.length && bytes + itemBytes > budget) break;
        page.push(value[index]);
        bytes += itemBytes;
      }
      const next = start + page.length;
      return ok(pack(scope, section, {
        [section]: page, nextCursor: next < value.length ? String(next) : null
      }, null, 'doc:working', page.length));
    }
    return ok(pack(scope, section, { [section]: value }, null, 'doc:working', 1));
  }
  if (catalog?.source === 'manifest') {
    const family = wfamily('manifest', scope.campaignId, scope.worldlineId);
    let manifest;
    try { manifest = await readDocBody(db, owner, family); }
    catch { return fail('state_corrupt', 'V3 manifest 文档校验失败', { family, section }); }
    if (!manifest) return fail('state_missing', 'V3 manifest 缺失');
    return ok(pack(scope, section, { manifest }, null, 'doc:manifest', 1));
  }
  // Generic business sections: read only the declared component type, never the
  // full state envelope. A missing type is an explicit unsupported section.
  const rows = await readComponents(db, owner, scope, { componentType: section, limit: limit + 1 });
  if (rows.length) {
    const more = rows.length > limit;
    const page = rows.slice(0, limit);
    return ok(pack(scope, section, {
      items: page.map(row => ({ entityId: row.entityId, key: row.key, value: row.value, revision: row.revision })),
      nextCursor: more ? page.at(-1)?.key ?? null : null
    }, null, `component:${section}`, rows.length));
  }
  return fail('unsupported_section', `不支持的状态分片 ${section}`, { section, supported: Object.keys(STATE_SECTIONS).sort() });
}

/**
 * V4.1 read-query primitives. These reuse the same bounded component /
 * collection / document readers as readStateSection and never call
 * stateFromComponents. Callers receive raw rows so they can account for
 * physical reads separately from the returned projection.
 */
export const LEGACY_STATE_COLLECTIONS = Object.freeze(['actors', 'inventory', 'quests', 'resources', 'flags']);
// Union exposed to QUERY-001 config validation. Runtime resolution is strict:
// V5-enabled worldlines resolve only V5 sections; legacy worldlines only the
// five legacy collections. The two sets never mix in one worldline.
export const STATE_COLLECTIONS = Object.freeze([...new Set([...LEGACY_STATE_COLLECTIONS, ...V5_SECTIONS])]);

function collectionTarget(collection, v5Enabled) {
  if (v5Enabled === true) {
    if (!V5_SECTIONS.includes(collection)) throw new Error('state_collection_unknown');
    return { id: v5CollectionId(collection), numeric: false };
  }
  if (!LEGACY_STATE_COLLECTIONS.includes(collection)) throw new Error('state_collection_unknown');
  return { id: null, numeric: null }; // legacy numeric shape is read below
}

export async function readStateCollectionMeta(db, owner, scope, collection, options = {}) {
  if (options.v5Enabled === true) {
    collectionTarget(collection, true);
    return { numeric: false, revision: null };
  }
  collectionTarget(collection, false);
  const shape = await readComponent(db, owner, scope, scope.worldlineId, 'state', `${collection}@shape`);
  return { numeric: shape?.value === 'array', revision: shape?.revision ?? null };
}

export async function readStateCollectionSlice(db, owner, scope, collection, options = {}) {
  const v5 = options.v5Enabled === true;
  collectionTarget(collection, v5);
  const numeric = v5 ? false : options.numeric === true;
  const id = v5 ? v5CollectionId(collection) : collectionId(scope.worldlineId, collection);
  const start = options.itemKey !== undefined ? String(options.itemKey) : (options.cursor ?? (numeric ? 0 : ''));
  const rows = await readCollection(db, owner, scope, id, options.limit ?? 100, start, numeric);
  return rows.map(row => ({ key: row.key, value: row.value, revision: row.revision, digest: row.digest }));
}

export async function readStateCollectionItem(db, owner, scope, collection, itemKey, options = {}) {
  const v5 = options.v5Enabled === true;
  collectionTarget(collection, v5);
  const id = v5 ? v5CollectionId(collection) : collectionId(scope.worldlineId, collection);
  return readCollectionItem(db, owner, scope, id, String(itemKey));
}

export async function readStateDocument(db, owner, scope, family, slot = '') {
  const scoped = ['entity', 'relation', 'episode', 'extension', 'manifest', 'working'].includes(family);
  const name = scoped ? wfamily(family, scope.campaignId, scope.worldlineId) : null;
  if (!name) throw new Error('state_family_unknown');
  return readDocBody(db, owner, name, slot);
}
