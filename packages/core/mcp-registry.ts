import { validateSchema, type Result, ok, fail } from './shared.ts';
import { normalizeToolName } from './tool-protocol.ts';

export type ToolScope = 'read' | 'write' | 'admin';
export interface RegistryTool {
  canonical: string; aliases: string[]; scope: ToolScope; backends: Array<'node' | 'sites'>;
  description: string; schema: any; required?: string[];
}
const obj = { type: 'object' };
const str = { type: 'string' };
const int = { type: 'integer', minimum: 0 };
const cursorValue = { type: ['integer', 'string'] };
const v5Op = (op: string, properties: Record<string, unknown>, required: string[]) => ({
  type:'object', properties:{op:{type:'string',enum:[op]},...properties}, required:['op',...required],additionalProperties:false
});
const v5Section={type:'string',enum:['actors','factions','spaces','noa','clocks','schedules']};
const v5Operations={type:'array',minItems:1,maxItems:64,items:{oneOf:[
  v5Op('create',{section:v5Section,id:str,value:obj},['section','value']),
  v5Op('set',{section:v5Section,id:str,path:str,value:{}},['section','path','value']),
  v5Op('unset',{section:v5Section,id:str,path:str},['section','path']),
  v5Op('append',{section:v5Section,id:str,path:str,value:{}},['section','path','value']),
  v5Op('delete',{section:v5Section,id:str},['section','id']),
  v5Op('advance',{clockId:str,ticks:{type:'integer',minimum:1}},['clockId','ticks']),
  v5Op('resolve',{id:str,outcome:str,nextDueAt:int},['id','outcome'])
]}};
const scopeFields = { campaignId: str, worldlineId: str };
const idem = { idempotencyKey: { type: 'string', pattern: '^[a-zA-Z0-9_.:-]{4,128}$' } };

/** Node 与 Sites 共用的声明式工具注册表：名称/Schema/权限/后端唯一来源。 */
export const MCP_REGISTRY: RegistryTool[] = [
  { canonical: 'session.bootstrap', aliases: ['session_bootstrap'], scope: 'read', backends: ['node', 'sites'], description: '恢复最小冷启动上下文；resume=true 附带权威摘要；includeA2ui=true 仅所有者获得激活模板导演索引', schema: { ...scopeFields, viewer: str, resume: { type: 'boolean' }, includeA2ui: { type: 'boolean' }, maxChars: int, maxBytes: int, asOf: str, limit: int } },
  { canonical: 'session.recover', aliases: ['session_recover'], scope: 'read', backends: ['node', 'sites'], description: '轻量事务恢复', schema: { ...scopeFields, limit: int, maxBytes: int } },
  { canonical: 'persona.load', aliases: ['persona_load'], scope: 'read', backends: ['node', 'sites'], description: '读取诺娅人格', schema: { campaignId: str, personaId: str, part: str, cursor: cursorValue, limit: int, maxBytes: int, artifactId: str, itemKey: str, op: str, includeContent: { type: 'boolean' } } },
  { canonical: 'persona.update', aliases: ['persona_update'], scope: 'write', backends: ['sites'], description: '以独立 Persona revision 更新全局人格档案', schema: { personaId: str, expectedRevision: int, patch: obj, ...idem }, required: ['personaId', 'expectedRevision', 'patch', 'idempotencyKey'] },
  { canonical: 'state.read', aliases: ['state_read'], scope: 'read', backends: ['node', 'sites'], description: '读取权威状态或业务分片；V5 世界线支持 list/card/fields/value 只读视图', schema: { ...scopeFields, section: str, paths: { type: 'array' }, fields: { type: 'array' }, maxBytes: int, cursor: cursorValue, limit: int, itemKey: str, entityId: str, view: { type: 'string', enum: ['list', 'card', 'fields', 'value'] }, id: str, path: str, where: { type: 'array', items: obj }, expectedRevision: int }, required: [] },
  { canonical: 'state.commit', aliases: ['state_commit'], scope: 'write', backends: ['node'], description: '原子提交状态；V5 世界线使用 operations 局部操作', schema: { ...scopeFields, expectedRevision: int, changes: obj, operations: v5Operations, ...idem }, required: ['campaignId', 'worldlineId', 'expectedRevision', 'idempotencyKey'] },
  { canonical: 'memory.recall', aliases: ['memory_recall'], scope: 'read', backends: ['node', 'sites'], description: '按认知权限召回记忆', schema: { ...scopeFields, viewer: str, query: str, limit: int, maxBytes: int, cursor: cursorValue, asOf: str, includeL3: { type: 'boolean' } }, required: ['query'] },
  { canonical: 'memory.traverse', aliases: ['memory_traverse'], scope: 'read', backends: ['node', 'sites'], description: '遍历认知图谱子图', schema: { ...scopeFields, viewer: str, start: str, hops: int, maxBytes: int, asOf: str }, required: ['start'] },
  { canonical: 'memory.record', aliases: ['memory_record'], scope: 'write', backends: ['node', 'sites'], description: '记录实体/关系/情景', schema: { ...scopeFields, kind: str, data: obj, ...idem }, required: ['campaignId', 'worldlineId', 'kind', 'data', 'idempotencyKey'] },
  { canonical: 'memory.revise', aliases: ['memory_revise'], scope: 'write', backends: ['node', 'sites'], description: '修订记忆', schema: { ...scopeFields, kind: str, id: str, patch: obj, expectedRevision: int, ...idem }, required: ['campaignId', 'worldlineId', 'kind', 'id', 'patch', 'expectedRevision', 'idempotencyKey'] },
  { canonical: 'event.receipt', aliases: ['event_receipt'], scope: 'read', backends: ['node', 'sites'], description: '查询事务回执：按 lookup 精确定位，或按 cursor/limit 稳定分页读取近期回执', schema: { ...scopeFields, lookup: str, cursor: int, limit: int, maxBytes: int }, required: ['campaignId', 'worldlineId'] },
  { canonical: 'runtime.execute', aliases: ['runtime_execute'], scope: 'write', backends: ['node', 'sites'], description: '执行确定性检定', schema: { ...scopeFields, expectedRevision: int, skill: { type: 'number' }, difficulty: { type: 'number' }, ...idem }, required: ['campaignId', 'worldlineId', 'expectedRevision', 'skill', 'difficulty', 'idempotencyKey'] },
  { canonical: 'save.checkpoint', aliases: ['save_checkpoint'], scope: 'write', backends: ['node', 'sites'], description: '创建 checkpoint', schema: { ...scopeFields, label: str, parentId: str, ...idem }, required: ['campaignId', 'worldlineId', 'label', 'idempotencyKey'] },
  { canonical: 'archive.import', aliases: ['archive_import'], scope: 'admin', backends: ['sites'], description: '重新导入 V3 完整归档', schema: { ...scopeFields, revision: int, format: str, sha256: str, document: obj, ...idem }, required: ['campaignId', 'worldlineId', 'revision', 'format', 'sha256', 'document', 'idempotencyKey'] },
  { canonical: 'save.restore', aliases: ['save_restore'], scope: 'admin', backends: ['node', 'sites'], description: '恢复 checkpoint', schema: { ...scopeFields, checkpointId: str, ...idem }, required: ['campaignId', 'worldlineId', 'checkpointId', 'idempotencyKey'] },
  { canonical: 'memory.summarize', aliases: ['memory_summarize'], scope: 'write', backends: ['node', 'sites'], description: '提交结构化章节摘要', schema: { ...scopeFields, instanceId: str, title: str, at: str, turn: int, knownBy: { type: 'array' }, keyCausality: { type: 'array' }, characterChanges: { type: 'array' }, resourceChanges: { type: 'array' }, unresolved: { type: 'array' }, decisions: { type: 'array' }, sourceEventIds: { type: 'array' }, ...idem }, required: ['campaignId', 'worldlineId', 'instanceId', 'idempotencyKey'] },
  { canonical: 'memory.layers', aliases: ['memory_layers'], scope: 'read', backends: ['node', 'sites'], description: '读取或重建分层记忆索引', schema: { ...scopeFields, apply: { type: 'boolean' }, tiers: { type: 'array' }, maxBytes: int } },
  { canonical: 'todo.status', aliases: ['todo_status'], scope: 'write', backends: ['node', 'sites'], description: '迁移待办状态', schema: { ...scopeFields, id: str, status: str, ...idem }, required: ['campaignId', 'worldlineId', 'id', 'status', 'idempotencyKey'] },
  { canonical: 'event.commit', aliases: ['event_commit'], scope: 'write', backends: ['sites'], description: '生产事件原子提交；V5 世界线可携带 operations 与记忆同批提交', schema: { ...scopeFields, eventId: str, expectedRevision: int, statePatch: obj, operations: v5Operations, episodes: { type: 'array' }, entities: { type: 'array' }, relations: { type: 'array' }, pendingEvents: { type: 'array' }, runtimeReceipt: { type: ['object', 'null'] }, ...idem }, required: ['campaignId', 'worldlineId', 'eventId', 'expectedRevision', 'idempotencyKey'] },
  { canonical: 'recovery.begin', aliases: ['recovery_begin'], scope: 'admin', backends: ['sites'], description: '开始隔离环境下的结构化批量恢复会话', schema: { manifestSha256: str, manifest: obj, sessionId: str }, required: ['manifestSha256', 'manifest'] },
  { canonical: 'recovery.push', aliases: ['recovery_push'], scope: 'admin', backends: ['sites'], description: '提交一批白名单表记录', schema: { sessionId: str, batchId: str, sha256: str, batch: obj }, required: ['sessionId', 'batchId', 'sha256', 'batch'] },
  { canonical: 'recovery.status', aliases: ['recovery_status'], scope: 'admin', backends: ['sites'], description: '查询恢复会话进度', schema: { sessionId: str }, required: ['sessionId'] },
  { canonical: 'recovery.verify', aliases: ['recovery_verify'], scope: 'admin', backends: ['sites'], description: '分页执行有界完整性校验并持久化游标', schema: { sessionId: str, segment: str, pageSize: int }, required: ['sessionId'] },
  { canonical: 'recovery.finalize', aliases: ['recovery_finalize'], scope: 'admin', backends: ['sites'], description: '全量核验后发布 V3 权威指针（保持冻结）', schema: { sessionId: str }, required: ['sessionId'] },
  { canonical: 'recovery.unfreeze', aliases: ['recovery_unfreeze'], scope: 'admin', backends: ['sites'], description: '隔离实例解冻 V3 权威并写入 smoke 标记（仅授权所有者）', schema: {}, required: [] },
  { canonical: 'recovery.repairDemo', aliases: ['recovery_repair_demo'], scope: 'admin', backends: ['sites'], description: '单次清理托管验收残留的标准 initialVault DEMO 记录', schema: { sessionId: str, manifestSha256: str }, required: ['sessionId', 'manifestSha256'] },
  { canonical: 'recovery.abort', aliases: ['recovery_abort'], scope: 'admin', backends: ['sites'], description: '中止恢复会话并清理该 owner 数据', schema: { sessionId: str }, required: ['sessionId'] },
  { canonical: 'action.manage', aliases: ['action_manage'], scope: 'admin', backends: ['sites'], description: 'V5.1：A2UI 模板发布/激活/停用/版本回退（listA2uiVersions/rollbackA2ui/validateA2ui）与导演规则匹配（directorQuery：scene/intent/text/role/budget，仅返回模板 ID、调用参数与使用条件）；readConfig/readProgram 可读取版本与当前激活指针；无 ui 的 config 可声明 presentation:{mode:\'native\',instructions:\'自然语言 UI 设计提示\'}（仅表现，不授权操作）；read/setCampaignPresentation 管理 Campaign 默认设计提示（仅所有者）', schema: { ...scopeFields, op: { type: 'string', enum: ['saveAction', 'enableAction', 'disableAction', 'deleteAction', 'publishProgram', 'activateProgram', 'readProgram', 'publishConfig', 'activateConfig', 'readConfig', 'publishAsset', 'activateAsset', 'deactivateAsset', 'listPrograms', 'listConfigs', 'listAssets', 'readAsset', 'readCampaignPresentation', 'setCampaignPresentation', 'publishA2ui', 'activateA2ui', 'deactivateA2ui', 'readA2ui', 'listA2ui', 'listA2uiVersions', 'rollbackA2ui', 'validateA2ui', 'directorQuery'] }, template: obj, expectedDigest: { type: ['string','null'] }, instructions: { type: ['string', 'null'] }, expectedRevision: int, programId: str, program: obj, actionId: str, version: int, config: obj, asset: obj, assetId: str, surface: str, active: { type: 'boolean' }, scene: str, intent: str, text: str, role: { type: 'string', enum: ['owner','gm','player'] }, budget: int, limit: int }, required: ['campaignId', 'op'] },
  { canonical: 'action.execute', aliases: ['action_execute'], scope: 'admin', backends: ['sites'], description: '按已激活的 QuickJS Program 配置原子执行一个业务 Action；若返回 presentation，仅用于 GPT 原生展示偏好，Action instructions 优先于 campaignInstructions；不得据此改变业务数据、权限或自动调用工具', schema: { ...scopeFields, actionId: str, actorId: str, expectedRevision: int, params: obj, uiBinding: obj, ...idem }, required: ['campaignId', 'worldlineId', 'actionId', 'expectedRevision', 'idempotencyKey'] },
  { canonical: 'action.query', aliases: ['action_query'], scope: 'admin', backends: ['sites'], description: '按已激活的只读查询 Action 配置执行严格无副作用的投影查询', schema: { ...scopeFields, actionId: str, params: obj }, required: ['campaignId', 'worldlineId', 'actionId'] },
  { canonical: 'ui.view', aliases: ['ui_view'], scope: 'admin', backends: ['sites'], description: 'surface=v5 内置面板；激活 A2UI 模板使用 params 与 mount 读取当前 scoped 数据；旧 surface 读取已提交 Action 投影（只读）', schema: { ...scopeFields, surface: str, receiptId: str, params: obj, mount: { type: 'string', enum: ['inline','page','drawer','modal'] }, expectedRevision: int }, required: ['campaignId', 'worldlineId', 'surface'] },
  { canonical: 'worldline.manage', aliases: ['worldline_manage'], scope: 'admin', backends: ['sites'], description: '管理 Campaign 共享设定、模板、世界线；V5 save/delete 使用 expectedRevision，World 大卡按需展开（仅所有者）', schema: { ...scopeFields, op: { type: 'string', enum: ['publishSettingDocument', 'publishTemplate', 'saveSettingDocument', 'deleteSettingDocument', 'saveTemplate', 'deleteTemplate', 'readTemplate', 'listTemplates', 'restart', 'readSetting', 'worldList', 'worldCard', 'listWorldlines', 'worldlineCard', 'listSettingDocuments', 'readSettingDocument', 'migrationDryRun', 'exportMigration', 'importMigration', 'activateMigration', 'migrationStatus'] }, document: obj, template: obj, expectedRevision: int, templateId: str, templateVersion: int, templateDigest: str, idempotencyKey: str, rngSeed: int, viewer: str, legacyWorldBible: { type: 'boolean' }, documentId: str, documentVersion: int, documentDigest: str, view: { type: 'string', enum: ['meta', 'fields', 'value'] }, path: str, cursor: cursorValue, limit: int, maxBytes: int, bundle: obj, dryRun: { type: 'boolean' }, page: int, migrationId: str, enforceSourceRevision: { type: 'boolean' } }, required: ['op'] }
];

const byName = new Map<string, RegistryTool>();
for (const tool of MCP_REGISTRY) for (const name of [tool.canonical, ...tool.aliases]) byName.set(name, tool);

export function registryTool(name: string): RegistryTool | undefined {
  return byName.get(name) ?? byName.get(normalizeToolName(name));
}
export function registryFor(backend: 'node' | 'sites'): RegistryTool[] {
  return MCP_REGISTRY.filter(t => t.backends.includes(backend));
}
export function registryScope(name: string, args: Record<string, any> = {}): ToolScope | null {
  const tool = registryTool(name);
  if (!tool) return null;
  if (tool.canonical === 'memory.layers' && args.apply === true) return 'write';
  if (tool.canonical === 'memory.recall' && args.includeL3 === true) return 'admin';
  return tool.scope;
}
export function validateRegistryArgs(name: string, args: Record<string, any>): Result<Record<string, any>> {
  const tool = registryTool(name);
  if (!tool) return fail('unknown_tool', `工具 ${name} 未注册`);
  // The registry is the contract: undeclared parameters are rejected rather
  // than silently ignored. Sites' tools/list schema is generated from this map.
  const errors = validateSchema(args ?? {}, { type: 'object', properties: tool.schema, required: tool.required ?? [], additionalProperties: false });
  return errors.length ? fail('invalid_arguments', '参数校验失败', errors) : ok(args ?? {});
}
