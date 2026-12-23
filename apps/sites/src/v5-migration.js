import { hashText, isObject, sha256 } from '../../../packages/core/shared.ts';
import { V5_SECTIONS } from './state-core.js';

/**
 * NOA-V5-AKASHA-001 Slice C2 — lossy, deterministic migration bundle.
 *
 * The bundle is a transport format, not a second authority. Every field is
 * copied from an explicit source; missing facts are reported as omissions and
 * are never invented. Staging uses existing noa_v3_index rows under `v5:*`
 * keys; activation is a separate atomic operation in storage-v3.
 */

export const MIGRATION_FORMAT = 'noa-v5-migration/v1';
export const MIGRATION_STAGING_KIND = 'v5.migration.staging';
export const MIGRATION_CATEGORIES = Object.freeze(['state', 'action', 'setting', 'memory', 'manifest']);
const INDEX_KINDS = Object.freeze({
  libraryDoc: 'v4.worldline.library',
  template: 'v4.worldline.template',
  binding: 'v4.worldline.settingBinding',
  actionConfig: 'v4.action.config',
  actionActive: 'v4.action.active',
  actionProgram: 'v4.action.program',
  actionProgramActive: 'v4.action.program.active',
  uiAsset: 'v4.ui.asset',
  uiActive: 'v4.ui.active',
  actionLast: 'v4.action.last'
});
const keyPart = value => hashText(`${typeof value}:${String(value)}`);
const indexPrefix = campaignId => `${keyPart(campaignId)}:`;
const indexRange = campaignId => [indexPrefix(campaignId), `${indexPrefix(campaignId)}\uffff`];
const select = async (db, sql, ...params) => (await db.prepare(sql).bind(...params).all()).results;
const first = async (db, sql, ...params) => db.prepare(sql).bind(...params).first();
const parse = text => { try { return JSON.parse(text); } catch { return undefined; } };
const encode = value => JSON.stringify(value);
const bytesOf = value => new TextEncoder().encode(JSON.stringify(value ?? null)).length;

function omit(omissions, path, reason) {
  omissions.push({ path, reason });
}

function mapActor(actor, omissions) {
  if (!isObject(actor)) return null;
  const mapped = { id: actor.id ?? actor.name ?? null };
  for (const field of ['name', 'status', 'title', 'summary', 'goals', 'conditions', 'knowledge', 'skills', 'equipment', 'location', 'affiliations']) {
    if (Object.hasOwn(actor, field)) mapped[field] = structuredClone(actor[field]);
  }
  if (!mapped.id) omit(omissions, 'actors', '源人物缺少可确认 id，未生成替代 ID');
  const unmapped = Object.keys(actor).filter(key => !Object.hasOwn(mapped, key) && key !== 'id');
  if (unmapped.length) omit(omissions, `actors/${mapped.id}`, `未映射字段：${unmapped.join(',')}`);
  return mapped;
}

export function mapLegacyState(state, omissions) {
  const v5 = { actors: {}, factions: {}, spaces: {}, noa: {}, clocks: {}, schedules: {} };
  for (const [key, actor] of Object.entries(state?.actors ?? {})) {
    const mapped = mapActor(actor, omissions);
    if (mapped?.id) v5.actors[key] = mapped;
  }
  if (state?.factions && isObject(state.factions)) {
    for (const [key, faction] of Object.entries(state.factions)) {
      if (!isObject(faction)) continue;
      v5.factions[key] = { ...structuredClone(faction), id: faction.id ?? key };
    }
  } else omit(omissions, 'factions', '源状态没有可确认的势力当前事实');
  if (state?.spaces && isObject(state.spaces)) {
    for (const [key, space] of Object.entries(state.spaces)) {
      if (!isObject(space)) continue;
      v5.spaces[key] = { ...structuredClone(space), id: space.id ?? key };
    }
  } else omit(omissions, 'spaces', '源状态没有可确认的空间当前事实');
  if (state?.noa && isObject(state.noa)) v5.noa = structuredClone(state.noa);
  else if (isObject(state?.flags?.directorRules)) v5.noa = structuredClone(state.flags.directorRules);
  else omit(omissions, 'noa', '源状态没有可确认的导演规则正文');
  if (state?.clock && isObject(state.clock)) {
    v5.clocks.main = { id: 'main', name: '源状态主时钟', now: Number(state.clock.turn) || 0, unit: state.clock.period ?? 'day' };
  } else omit(omissions, 'clocks', '源状态没有可确认的时钟当前值');
  omit(omissions, 'schedules', '旧 pendingEvents 不是 V5 调度权威；未猜测 dueAt/clockId/周期');
  omit(omissions, 'inventory/resources/quests/relations', '旧库存、资源、任务与关系图谱退出 V5 独立业务权威');
  return v5;
}

async function indexRows(db, owner, campaignId, kind, omissions) {
  const [from, to] = indexRange(campaignId);
  const rows = await select(db,
    'SELECT key,value FROM noa_v3_index WHERE owner_id=? AND kind=? AND key>=? AND key<? ORDER BY key LIMIT 501',
    owner, kind, from, to);
  if(rows.length>500 && omissions) omit(omissions,kind,'达到单次导出上限，余量未导出');
  return rows.slice(0,500).map(row => ({ key: row.key, value: parse(row.value) })).filter(row => isObject(row.value));
}

async function settingBundle(db, owner, campaignId, omissions) {
  const documents = (await indexRows(db, owner, campaignId, INDEX_KINDS.libraryDoc, omissions)).map(row => row.value);
  const templates = (await indexRows(db, owner, campaignId, INDEX_KINDS.template, omissions)).map(row => row.value);
  const bindingsRow = await select(db,
    'SELECT key,value FROM noa_v3_index WHERE owner_id=? AND kind=? AND key>=? AND key<? ORDER BY key LIMIT 500',
    owner, INDEX_KINDS.binding, indexPrefix(campaignId), `${indexPrefix(campaignId)}\uffff`);
  return {
    documents, templates,
    currentDocuments: (await indexRows(db,owner,campaignId,'v5.world.settingCurrent',omissions)).map(row=>row.value),
    currentTemplates: (await indexRows(db,owner,campaignId,'v5.world.templateCurrent',omissions)).map(row=>row.value),
    bindings: bindingsRow.map(row => ({ key: row.key, value: parse(row.value) })).filter(row => isObject(row.value))
  };
}

async function actionBundle(db, owner, campaignId, worldlineId, omissions) {
  const out = { keys: {} };
  for (const [name, kind] of Object.entries(INDEX_KINDS)) {
    if (!name.startsWith('action') && !name.startsWith('ui')) continue;
    let rows;
    if(name==='actionLast'){
      const prefix=indexPrefix(campaignId)+keyPart(worldlineId)+':';
      const scoped=await select(db,'SELECT key,value FROM noa_v3_index WHERE owner_id=? AND kind=? AND key>=? AND key<? ORDER BY key LIMIT 501',owner,kind,prefix,prefix+'\uffff');
      if(scoped.length>500)omit(omissions,kind,'达到单次导出上限，余量未导出');
      rows=scoped.slice(0,500).map(row=>({key:row.key,value:parse(row.value)})).filter(row=>isObject(row.value));
    }else rows=await indexRows(db,owner,campaignId,kind,omissions);
    out[name] = rows.map(row => row.value);
    out.keys[name] = rows.map(row => row.key);
  }
  const presentation=await first(db,'SELECT value FROM noa_v3_index WHERE owner_id=? AND kind=? AND key=?',owner,'v4.presentation.campaign',keyPart(campaignId));
  if(presentation){out.campaignPresentation=parse(presentation.value);}
  return out;
}

async function memoryBundle(db, owner, campaignId, worldlineId, omissions) {
  const out = { episodes: [], entities: [], relations: [], events: [], receipts: [] };
  const families = { episodes: 'episode', entities: 'entity', relations: 'relation' };
  for (const [group, kind] of Object.entries(families)) {
    const rows = await select(db,
      'SELECT body FROM noa_v3_doc WHERE owner_id=? AND family=? ORDER BY slot LIMIT 250',
      owner, `${kind}:${campaignId}:${worldlineId}`);
    for (const row of rows) {
      const value = parse(row.body);
      if (isObject(value)) out[group].push(value);
      if (out[group].length >= 250) {
        omit(omissions, `memory/${group}`, '达到单次导出上限，余量未导出');
        break;
      }
    }
  }
  const events = await select(db,
    'SELECT body FROM noa_v3_event WHERE owner_id=? AND campaign_id=? AND worldline_id=? ORDER BY seq LIMIT 250',
    owner, campaignId, worldlineId);
  out.events = events.map(row => parse(row.body)).filter(isObject);
  // worldline_id is not unique across Campaigns. Scope receipts before the
  // limit, and never infer a missing Campaign from a matching worldline name.
  const receipts = await select(db,
    `SELECT body FROM noa_v3_tx WHERE owner_id=? AND worldline_id=?
      AND CASE WHEN json_valid(body) THEN json_extract(body,'$.receipt.campaignId')=? AND json_extract(body,'$.receipt.worldlineId')=? ELSE 0 END
      ORDER BY seq,idempotency_key LIMIT 251`,
    owner, worldlineId, campaignId, worldlineId);
  out.receipts = receipts.slice(0, 250).map(row => parse(row.body)).filter(isObject);
  if (receipts.length > 250) omit(omissions, 'memory/receipts', '达到单次导出上限，余量未导出');
  const unscoped = await first(db,
    `SELECT count(*) AS count FROM noa_v3_tx WHERE owner_id=? AND worldline_id=?
      AND CASE WHEN json_valid(body) THEN
        json_extract(body,'$.receipt.campaignId') IS NULL OR json_extract(body,'$.receipt.worldlineId') IS NULL
        ELSE 1 END`, owner, worldlineId);
  if (unscoped?.count) omit(omissions, 'memory/receipts', '存在无法证明完整作用域的历史回执，未导入');
  return out;
}

export function stagingKey(campaignId, worldlineId, category) {
  return `v5:migration:${keyPart(campaignId)}:${keyPart(worldlineId)}:${category}`;
}

export function bundleDigest(bundle) {
  return hashText(encode({ ...bundle, digest: undefined }));
}

/** Build a complete, bounded, deterministic migration bundle from authoritative rows. */
export async function buildMigrationBundle(db, owner, input, loadState) {
  const { campaignId, worldlineId } = input;
  const revision = await first(db,
    'SELECT revision,memory_revision,rng_cursor,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?',
    owner, campaignId, worldlineId);
  if (!revision) return { failure: { code: 'scope_not_found', message: '指定的 Campaign/世界线不存在' } };
  const manifestDoc = await first(db,
    'SELECT body,digest,version FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot=?',
    owner, `manifest:${campaignId}:${worldlineId}`, '');
  if (!manifestDoc) return { failure: { code: 'scope_not_found', message: '世界线元数据缺失' } };
  const manifest = parse(manifestDoc.body);
  if (!isObject(manifest)) return { failure: { code: 'scope_not_found', message: '世界线元数据不可解析' } };
  const omissions = [];
  const state = await loadState({ campaignId, worldlineId });
  if (!state) return { failure: { code: 'scope_not_found', message: '源状态不可读取' } };
  const v5 = state.v5 ? structuredClone(state.v5) : mapLegacyState(state, omissions);
  for (const section of V5_SECTIONS) {
    if (!isObject(v5[section])) {
      omit(omissions, `v5/${section}`, '源数据不存在，未生成占位事实');
      v5[section] = section === 'noa' ? {} : {};
    }
  }
  const setting = await settingBundle(db, owner, campaignId, omissions);
  // Only migration may translate historical immutable records. Unambiguous
  // single versions are safe; multiple versions are deliberately omitted.
  if (!manifest.v5?.enabled) {
    for(const [group,idField,current] of [['documents','documentId','currentDocuments'],['templates','templateId','currentTemplates']]){
      const byId=new Map();
      for(const row of setting[group]){if(!byId.has(row[idField])) byId.set(row[idField],[]); byId.get(row[idField]).push(row);}
      for(const [id,rows] of byId){
        if(setting[current].some(row=>row[idField]===id)) continue;
        if(rows.length!==1){omit(omissions,`setting/${group}/${id}`,'存在多个历史版本，未自动选择');continue;}
        const row=rows[0];
        const value=group==='documents'?{campaignId,documentId:id,kind:row.kind,title:row.title,visibility:row.visibility,content:row.content,revision:1}
          :{campaignId,templateId:id,title:row.title,initial:mapLegacyState(row.initial,omissions),revision:1};
        value.digest=sha256({...value,digest:undefined});setting[current].push(value);
      }
    }
  }
  const action = await actionBundle(db, owner, campaignId, worldlineId, omissions);
  const memory = await memoryBundle(db, owner, campaignId, worldlineId, omissions);
  if (!setting.documents.length && !setting.currentDocuments.length) omit(omissions, 'setting/documents', ' Campaign 未发布版本化世界书文档');
  if (!setting.templates.length && !setting.currentTemplates.length) omit(omissions, 'setting/templates', ' Campaign 未发布开局模板');

  const bundle = {
    format: MIGRATION_FORMAT,
    source: {
      campaignId, worldlineId, revision: revision.revision,
      memoryRevision: revision.memory_revision, rngCursor: revision.rng_cursor,
      stateHash: revision.state_hash, v5AlreadyEnabled: Boolean(manifest.v5?.enabled)
    },
    v5,
    action,
    setting,
    memory,
    omissions,
    digest: null
  };
  bundle.digest = bundleDigest(bundle);
  return { bundle, manifest, revision, manifestDoc };
}

export function dryRunSummary(bundle) {
  const counts = {
    state: Object.fromEntries(V5_SECTIONS.map(section => [section, Object.keys(bundle.v5[section] ?? {}).length])),
    action: Object.fromEntries(Object.entries(bundle.action).filter(([key, value]) => key !== 'keys' && Array.isArray(value)).map(([key, value]) => [key, value.length])),
    setting: {
      documents: bundle.setting.documents.length,
      templates: bundle.setting.templates.length,
      bindings: bundle.setting.bindings.length
    },
    memory: Object.fromEntries(Object.entries(bundle.memory).map(([key, value]) => [key, value.length])),
    omissions: bundle.omissions.length
  };
  return {
    format: MIGRATION_FORMAT,
    digest: bundle.digest,
    bytes: bytesOf(bundle),
    source: bundle.source,
    counts,
    omissions: bundle.omissions,
    lossy: bundle.omissions.length > 0,
    note: 'dry-run 只读；不写入暂存、不改 manifest、不创建回执。'
  };
}

export function validateBundle(bundle) {
  if (!isObject(bundle) || bundle.format !== MIGRATION_FORMAT) return 'bundle_format_invalid';
  if (typeof bundle.digest !== 'string' || bundleDigest(bundle) !== bundle.digest) return 'bundle_digest_mismatch';
  if (!isObject(bundle.source) || !Number.isSafeInteger(bundle.source.revision)) return 'bundle_source_invalid';
  if (!isObject(bundle.v5)) return 'bundle_state_invalid';
  for (const section of V5_SECTIONS) if (!isObject(bundle.v5[section])) return 'bundle_state_invalid';
  if (!isObject(bundle.action) || !isObject(bundle.setting) || !isObject(bundle.memory)) return 'bundle_parts_invalid';
  if (!Array.isArray(bundle.omissions)) return 'bundle_omissions_invalid';
  if (!Array.isArray(bundle.memory.receipts) || bundle.memory.receipts.some(row =>
    !isObject(row?.receipt) || row.receipt.campaignId !== bundle.source.campaignId
    || row.receipt.worldlineId !== bundle.source.worldlineId)) return 'migration_receipt_scope_mismatch';
  return null;
}

export function stagingCategoriesFromBundle(bundle) {
  const categories = {};
  for (const category of MIGRATION_CATEGORIES) {
    categories[category] = category === 'state' ? bundle.v5
      : category === 'manifest' ? { ...bundle.source, format: bundle.format, omissions: bundle.omissions, digest: bundle.digest }
        : bundle[category];
  }
  return categories;
}
