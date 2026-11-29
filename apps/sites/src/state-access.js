import { fail, ok } from '../../../packages/core/shared.ts';
import { readComponent, readComponents, readCollection } from './state-core.js';

/**
 * State Access Adapter (NOA-ADAPT-002 Task 2).
 *
 * Exact section reads go through readComponent/readCollection/readDoc. They
 * never call stateFromComponents; the full-state path is only used when the
 * caller explicitly reads the unqualified state envelope.
 */
export const STATE_SECTIONS = Object.freeze({
  clock: { source: 'component', componentType: 'state', key: 'clock' },
  party: { source: 'component', componentType: 'state', key: 'actors' },
  actors: { source: 'component', componentType: 'state', key: 'actors' },
  inventory: { source: 'collection', collection: 'inventory' },
  quests: { source: 'collection', collection: 'quests' },
  resources: { source: 'collection', collection: 'resources' },
  flags: { source: 'collection', collection: 'flags' },
  settlementLedger: { source: 'component', componentType: 'state', key: 'extension', pick: 'business.settlementLedger' },
  pendingEvents: { source: 'working', key: 'pendingEvents' },
  pendingHistory: { source: 'working', key: 'legacyPendingRecords' },
  scene: { source: 'working', key: 'scene' },
  manifest: { source: 'manifest' }
});

const wfamily = (base, c, w) => `${base}:${c}:${w}`;
const decode = text => JSON.parse(text);
const collectionId = (worldlineId, field) => `${worldlineId}:state:${field}`;

async function readDocBody(db, owner, family, slot = '') {
  const row = await db.prepare('SELECT body,digest FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot=?')
    .bind(owner, family, slot).first();
  if (!row) return null;
  const value = decode(row.body);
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
    const start = cursor ?? (numeric ? 0 : '');
    const rows = await readCollection(db, owner, scope, collectionId(scope.worldlineId, catalog.collection), limit + 1, start, numeric);
    const more = rows.length > limit;
    const page = rows.slice(0, limit);
    const value = numeric ? page.map(row => row.value) : Object.fromEntries(page.map(row => [row.key, row.value]));
    const packed = pack(scope, section, { [section]: value, nextCursor: nowCursor(page.at(-1)?.key, numeric, more) }, shape?.revision ?? null, `collection:${collectionId(scope.worldlineId, catalog.collection)}`, rows.length);
    return ok(packed);
  }
  if (catalog?.source === 'working') {
    const working = await readDocBody(db, owner, wfamily('working', scope.campaignId, scope.worldlineId));
    if (!working) return fail('state_missing', 'V3 工作记忆缺失');
    return ok(pack(scope, section, { [section]: working[catalog.key] ?? (section === 'pendingEvents' ? [] : null) }, null, 'doc:working', 1));
  }
  if (catalog?.source === 'manifest') {
    const manifest = await readDocBody(db, owner, wfamily('manifest', scope.campaignId, scope.worldlineId));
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
