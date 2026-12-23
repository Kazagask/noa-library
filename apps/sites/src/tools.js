/**
 * NOA-V5.1-CUTOVER-001 · V5 Only · A2UI First · final MCP tool surface.
 *
 * Thirteen tools are the complete ordinary Agent surface. Every legacy tool,
 * legacy op and legacy parameter is explicitly retired: unknown/retired names
 * fail with `unknown_tool`, and each schema below is the exact validation
 * contract (no implicit `common` injection, no registry override).
 */
import { fail, isObject, validateSchema } from '../../../packages/core/shared.ts';

const str = { type: 'string' };
const bool = { type: 'boolean' };
const obj = { type: 'object' };
const int = { type: 'integer', minimum: 0 };
const key = { type: 'string', pattern: '^[a-zA-Z0-9_.:-]{4,128}$' };
const version = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER - 1 };
const cursorValue = { type: ['integer', 'string'] };
const maxBytes = { type: 'integer', minimum: 64, maximum: 262144 };
const limit = { type: 'integer', minimum: 1, maximum: 200 };
const campaignId = { type: 'string', pattern: '^[a-zA-Z0-9_-]{1,64}$' };
const worldlineId = { type: 'string', pattern: '^wl-[a-zA-Z0-9_-]{1,64}$' };
const scope = { campaignId, worldlineId };

const definitions = {
  session_bootstrap: {
    description: '冷启动：返回当前或指定世界线的最小权威摘要（revision、时钟、诺娅人格引用、近期记忆）。resume=true（所有者）附带真实事务回执派生的近期活动与可用 Action/UI 索引；includeA2ui=true（所有者）附带激活 A2UI 模板的导演索引（仅模板 ID、调用参数与使用条件）。',
    properties: { ...scope, viewer: str, resume: bool, includeA2ui: bool, maxChars: { type: 'integer', minimum: 1000, maximum: 20000 }, maxBytes, asOf: str, limit: int },
    required: [], readOnly: true
  },
  worldline_manage: {
    description: '世界与世界线管理（所有者）。读：worldList/worldCard/listWorldlines/worldlineCard/listSettingDocuments/readSettingDocument(view=meta/fields/value)/readSetting/listTemplates/readTemplate。写：saveSettingDocument/deleteSettingDocument/saveTemplate/deleteTemplate（expectedRevision，创建为 0）、restart（templateId + expectedRevision + idempotencyKey，按锁定模板创建新开局世界线）、createCampaign（campaignId/worldlineId/title/idempotencyKey）、listCampaigns。',
    properties: {
      ...scope, op: { type: 'string', enum: ['worldList', 'worldCard', 'listWorldlines', 'worldlineCard', 'listSettingDocuments', 'readSettingDocument', 'readSetting', 'listTemplates', 'readTemplate', 'restart', 'saveSettingDocument', 'deleteSettingDocument', 'saveTemplate', 'deleteTemplate', 'listCampaigns', 'createCampaign'] },
      document: obj, template: obj, expectedRevision: version, templateId: str, idempotencyKey: key, rngSeed: int,
      viewer: str, documentId: str, view: { type: 'string', enum: ['meta', 'fields', 'value'] }, path: str,
      cursor: cursorValue, limit, maxBytes, title: str, worldId: str
    },
    required: ['op'], readOnly: false, destructive: true
  },
  state_read: {
    description: '读取 V5 权威分区（actors/factions/spaces/noa/clocks/schedules）的只读视图：view=list/card/fields/value，支持 where、id、path、fields、limit、cursor；expectedRevision 校验 revision。V5 是唯一在线状态模型。',
    properties: {
      ...scope, section: str, paths: { type: 'array', items: str }, fields: { type: 'array', items: str }, maxBytes,
      cursor: cursorValue, limit, itemKey: str, entityId: str, view: { type: 'string', enum: ['list', 'card', 'fields', 'value'] },
      id: str, path: str, where: { type: 'array', items: obj }, expectedRevision: version
    },
    required: [], readOnly: true
  },
  memory_recall: {
    description: '按世界线、角色认知与时间检索记忆，返回来源回执引用；cursor 为不透明分页游标。',
    properties: { ...scope, viewer: str, query: str, limit, maxBytes, cursor: cursorValue, asOf: str, includeL3: bool },
    required: ['query'], readOnly: true
  },
  memory_record: {
    description: '记录实体、关系或情景记忆（写操作：显式作用域 + idempotencyKey；V5 世界线仅接受与 V5 治理兼容的记忆类型）。',
    properties: { ...scope, kind: { type: 'string', enum: ['entity', 'relation', 'episode'] }, data: obj, idempotencyKey: key },
    required: ['campaignId', 'worldlineId', 'kind', 'data', 'idempotencyKey'], readOnly: false
  },
  action_manage: {
    description: 'Action 定义管理（所有者）。saveAction 直接保存并启用（expectedRevision 创建=0、编辑=目录 revision）；enableAction/disableAction/deleteAction 切换定义；listActions/readAction 独立回读。最小 Headless 参数示例：program={language:"javascript",source:"globalThis.noaAction={run(ctx){ctx.emit({op:\'set\',path:\'x\',value:1});return {outcome:\'SETTLED\',projection:{value:1}}}};"}；config={rule:{kind:"noa-v4-action-program/v1",params:{},stateScope:{reads:[],writes:["x"]},limits:{rngBudget:0,maxEffects:1},v5:{adapter:"noa-v5-operations/v1",effects:{x:{section:"actors",id:"actor.key",path:"/field"}}}}}。替换实际目标 ID/字段；无需手工 version/digest。可选 config.presentation={mode:"native",instructions:"自然语言"}。',
    properties: {
      campaignId, op: { type: 'string', enum: ['saveAction', 'enableAction', 'disableAction', 'deleteAction', 'listActions', 'readAction'] },
      actionId: str, expectedRevision: version, config: obj, program: obj, asset: obj, active: bool, version
    },
    required: ['campaignId', 'op'], readOnly: false
  },
  action_query: {
    description: '按已激活只读查询 Action 配置执行参数化投影（只读、无事务、无回执）。',
    properties: { ...scope, actionId: str, params: obj },
    required: ['campaignId', 'worldlineId', 'actionId'], readOnly: true
  },
  action_execute: {
    description: '按当前启用定义原子执行 Action；expectedRevision 是世界线 revision（非 Action revision），幂等重放使用原参数及原键；可携带 uiBinding（A2UI surface/digest/来源组件/事件名）做激活版本校验；V5 Headless 返回业务投影与回执，富卡正文用 ui_view/state_read 读取。',
    properties: { ...scope, actionId: str, actorId: str, expectedRevision: version, params: obj, uiBinding: obj, idempotencyKey: key },
    required: ['campaignId', 'worldlineId', 'actionId', 'expectedRevision', 'idempotencyKey'], readOnly: false
  },
  event_receipt: {
    description: '查询世界线事务回执：lookup 按事件 ID/幂等键/回执 ID 精确定位，或按 cursor/limit 稳定分页读取近期回执。',
    properties: { ...scope, lookup: str, cursor: int, limit, maxBytes },
    required: ['campaignId', 'worldlineId'], readOnly: true
  },
  a2ui_manage: {
    description: 'A2UI 模板治理（所有者）。publishA2ui 发布不可变版本（R2 模板存储 + 摘要）；activateA2ui/deactivateA2ui 按 expectedDigest CAS 切换激活指针；rollbackA2ui 回退到历史版本；listA2ui/listA2uiVersions/readA2ui/validateA2ui 只读查询。A2UI 是唯一业务组件描述与渲染协议。',
    properties: {
      campaignId, op: { type: 'string', enum: ['publishA2ui', 'validateA2ui', 'listA2ui', 'listA2uiVersions', 'readA2ui', 'activateA2ui', 'deactivateA2ui', 'rollbackA2ui'] },
      template: obj, assetId: str, surface: str, version, expectedDigest: { type: ['string', 'null'] }, active: bool
    },
    required: ['campaignId', 'op'], readOnly: false, destructive: true
  },
  director_query: {
    description: '按 scene/intent/text/role/budget 匹配激活 A2UI 模板的导演规则，仅返回模板 ID、调用参数与使用条件（只读、不加载模板正文）。',
    properties: { campaignId, scene: str, intent: str, text: str, role: { type: 'string', enum: ['owner', 'gm', 'player'] }, budget: int, limit: int },
    required: ['campaignId'], readOnly: true
  },
  ui_view: {
    description: '读取界面：surface=v5 返回内置面板；指定已激活 A2UI 模板 surface（params、mount=inline/page/drawer/modal）返回模板布局与作用域消息；receiptId 读取已提交 Action 的只读投影。模板停用或版本漂移时不会自动激活或重放。',
    properties: { ...scope, surface: str, receiptId: str, params: obj, mount: { type: 'string', enum: ['inline', 'page', 'drawer', 'modal'] }, expectedRevision: version },
    required: ['campaignId', 'worldlineId', 'surface'], readOnly: true
  },
  persona_manage: {
    description: '诺娅全局人格档案。op=load 读取档案及独立记忆分片（part=episodes/artifacts/bonds/inventory/ledger，cursor/limit 分页）；op=update（所有者）以独立 persona revision CAS 更新 patch，需 personaId、expectedRevision、patch、idempotencyKey。',
    properties: {
      op: { type: 'string', enum: ['load', 'update'] }, campaignId, personaId: str, part: str, cursor: cursorValue, limit, maxBytes,
      artifactId: str, itemKey: str, viewer: str, includeContent: bool, expectedRevision: version, patch: obj, idempotencyKey: key
    },
    required: ['op'], readOnly: false
  }
};

/** Every pre-CUTOVER-001 tool name plus previously retired maintenance names. */
export const RETIRED_MCP_TOOLS = Object.freeze([
  'vault_stats', 'vault_compact', 'vault_migrate', 'archive_export', 'archive_import', 'runtime_init', 'runtime_execute',
  'campaign_list', 'campaign_create', 'campaign_import', 'event_commit', 'save_checkpoint', 'save_restore',
  'state_commit', 'persona_load', 'persona_update', 'memory_traverse', 'memory_revise', 'memory_summarize', 'memory_layers',
  'extension_refresh', 'todo_status', 'session_recover', 'qa_create',
  'recovery_begin', 'recovery_push', 'recovery_status', 'recovery_verify', 'recovery_finalize', 'recovery_unfreeze',
  'recovery_repair_demo', 'recovery_abort'
]);
const retired = new Set(RETIRED_MCP_TOOLS);

export const tools = Object.entries(definitions).map(([name, def]) => ({
  name,
  description: def.description,
  inputSchema: { type: 'object', properties: def.properties, required: def.required, additionalProperties: false },
  annotations: {
    readOnlyHint: Boolean(def.readOnly),
    idempotentHint: true,
    destructiveHint: Boolean(def.destructive),
    openWorldHint: false
  }
}));

const toolByName = new Map(Object.entries(definitions).map(([name, def]) => [name, {
  inputSchema: { type: 'object', properties: def.properties, required: def.required, additionalProperties: false }
}]));

/** Tools that require the authenticated owner identity (all management/execution/UI tools). */
export const OWNER_ONLY_TOOLS = Object.freeze(['action_manage', 'action_execute', 'action_query', 'a2ui_manage', 'director_query', 'ui_view', 'worldline_manage']);
const ownerOnly = new Set(OWNER_ONLY_TOOLS);

export function isOwnerOnlyCall(name, args = {}) {
  if (ownerOnly.has(name)) return true;
  if (name === 'persona_manage') return args?.op === 'update';
  return false;
}

const WRITE_OPS = {
  action_manage: ['saveAction', 'enableAction', 'disableAction', 'deleteAction'],
  a2ui_manage: ['publishA2ui', 'activateA2ui', 'deactivateA2ui', 'rollbackA2ui'],
  worldline_manage: ['saveSettingDocument', 'deleteSettingDocument', 'saveTemplate', 'deleteTemplate', 'restart', 'createCampaign']
};

/** Authority writes are blocked while the authority is frozen. */
export function isWriteCall(name, args = {}) {
  if (name === 'memory_record') return true;
  if (name === 'persona_manage') return args?.op === 'update';
  const ops = WRITE_OPS[name];
  return Array.isArray(ops) && ops.includes(args?.op);
}

export function verifyToolArguments(name, raw) {
  if (retired.has(name)) return fail('unknown_tool', '工具已退役或不存在');
  const schema = toolByName.get(name)?.inputSchema;
  if (!schema) return fail('unknown_tool', '未知工具');
  if (!isObject(raw)) return fail('invalid_arguments', '参数必须为对象');
  const errors = validateSchema(raw, schema);
  if (errors.length || Object.values(raw).some(value => typeof value === 'string' && value.length > 4000)) {
    return fail('invalid_arguments', '参数校验失败', errors);
  }
  return null;
}
