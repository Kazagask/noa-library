import './shared-hash.ts';
import { createMcpHandler, ProtocolError, Server } from '@modelcontextprotocol/server';
import { productionMaintenance } from './production-maintenance.js';
import { repairSave, verifyRepair } from './repair.js';
import { fail } from '../../../packages/core/shared.ts';
import { page } from './page.js';
import { a2uiWebPage } from './a2ui-web-page.js';
import { tools, runTool, RETIRED_MCP_TOOLS } from './tools.js';
import { transact, VaultError } from './vault.js';
import { manage } from './admin.js';
import { verifyFormal } from './verify-formal.js';
import { verifyDemo } from './diagnostics.js';
import { verifyToolArguments } from './tools.js';
import { transactVault, storageStats } from './storage-v2.js';
import { isQaId, useQaBusinessRules } from './qa-v2.js';
import { hasV3, commitEventV3, eventReceiptV3, recoveryV3, bootstrapV3, checkpointV3, restoreCheckpointV3, runtimeExecuteV3, stateReadV3, memoryRecallV3, memoryTraverseV3, statsV3, personaLoadV3, personaUpdateV3, campaignListV3, campaignCreateV3, memoryLayersV3, archiveExportV3, exportCampaignV3, exportActionDefinitionsV4, archiveImportV3, authorityFrozen, memoryRecordV3, memoryReviseV3, memorySummarizeV3, todoStatusV3, runtimeInitV3, extensionRefreshV3, actionManageV3, actionExecuteV3, actionQueryV3, uiViewV3, worldlineManageToolV3, readAuthoritySnapshot } from './storage-v3.js';
import { recoveryTool, recoveryMachineTool } from './recovery-batch.js';
import { personaMigrateV3, PERSONA_MIGRATION_STATUS } from './persona-migration.js';
import { AUTHORITY_MATRIX, ADMIN_API_MATRIX, adminActionRule } from './authority-matrix.js';
import { MCP_APP_SERVER_CAPABILITIES, decorateMcpAppTools, listMcpAppResources, readMcpAppResource } from './mcp-apps.js';
import { resolveAuth, bearerUnauthorized, authGateResponse } from './auth.js';
import { authGateHtml } from './auth-gate.js';
import { initSyntheticVault } from './synthetic-init.js';

const release='2.2.4-storage-reliability';
const withRelease = data => ({release,...data});
const ok = data => ({ok:true,data});

const headers = { 'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer','x-frame-options':'SAMEORIGIN' };
const json = (data,status=200) => Response.json(data,{status,headers});
const rpc = (id,result) => json({jsonrpc:'2.0',id,result});
const rpcError = (id,code,message) => json({jsonrpc:'2.0',id,error:{code,message}});
const toolResult = result => ({
  content:[{type:'text',text:JSON.stringify(result)}],
  structuredContent: result.ok ? (result.data ?? null) : {ok:false,code:result.code,message:result.message},
  isError:!result.ok
});
const modernMcpVersion = '2026-07-28';
// Legacy initialize must negotiate: a client that offers a protocol version we
// still speak (e.g. mcp-remote's 2025 handshake) gets its own version echoed
// back per the MCP spec; only an unknown/absent offer falls back to the modern
// version. Without this, conforming clients reject the initialize result.
const legacyMcpVersions = ['2026-07-28', '2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const protocolVersionKey = 'io.modelcontextprotocol/protocolVersion';

async function callMcpTool(env, owner, params) {
  return toolResult(await executeTool(env, owner, params));
}

async function modernMcp(request, message, env, owner) {
  const handler = createMcpHandler(() => {
    const server = new Server({name:'noa-library',version:release}, {capabilities:MCP_APP_SERVER_CAPABILITIES});
    server.setRequestHandler('tools/list', () => ({tools:decorateMcpAppTools(tools,env)}));
    server.setRequestHandler('resources/list', () => listMcpAppResources(env));
    server.setRequestHandler('resources/read', ({params}) => {
      const resource = readMcpAppResource(params.uri, env);
      if (!resource) throw new ProtocolError(-32602, '未知 MCP App 资源');
      return resource;
    });
    server.setRequestHandler('tools/call', ({params}) => {
      if (!owner) throw new ProtocolError(-32001, '需要经过 Sites 验证的调用者身份');
      return callMcpTool(env,owner,params);
    });
    return server;
  }, {responseMode:'json'});
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('Accept', 'application/json, text/event-stream');
  const response = await handler.fetch(new Request(request, {headers:requestHeaders}), {parsedBody:message});
  const responseHeaders = new Headers(response.headers);
  for (const [name, value] of Object.entries(headers)) responseHeaders.set(name, value);
  return new Response(response.body, {status:response.status, headers:responseHeaders});
}

async function payload(request) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new VaultError('invalid_content_type','需要 application/json',415);
  const reader = request.body?.getReader();
  if (!reader) throw new VaultError('invalid_json','缺少 JSON 请求体');
  let bytes = 0, body = '';
  const decoder = new TextDecoder();
  for (;;) {
    const {value,done} = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 1_950_000) {
      await reader.cancel();
      throw new VaultError('too_large','请求体超过上限',413);
    }
    body += decoder.decode(value,{stream:true});
  }
  try { return JSON.parse(body + decoder.decode()); }
  catch { throw new VaultError('invalid_json','JSON 无效'); }
}

async function mcp(request,env,owner) {
  let message;
  try { message = await payload(request.clone()); }
  catch(error) { return rpcError(null,-32700,error.message); }
  const {id=null,method,params} = message ?? {};
  if (message?.jsonrpc !== '2.0' || typeof method !== 'string') return rpcError(id,-32600,'无效的 JSON-RPC 请求');
  if (request.headers.get('MCP-Protocol-Version') === modernMcpVersion || params?._meta?.[protocolVersionKey] !== undefined)
    return modernMcp(request,message,env,owner);
  if (method==='server/discover') return rpc(id,{supportedVersions:['2026-07-28'],capabilities:MCP_APP_SERVER_CAPABILITIES});
  if (method==='initialize') {
    const offered = params?.protocolVersion;
    const negotiated = typeof offered==='string' && legacyMcpVersions.includes(offered) ? offered : modernMcpVersion;
    return rpc(id,{protocolVersion:negotiated,capabilities:MCP_APP_SERVER_CAPABILITIES,serverInfo:{name:'noa-library',version:release}});
  }
  if (method==='notifications/initialized') return new Response(null,{status:202,headers});
  if (method==='ping') return rpc(id,{});
  if (method==='tools/list') return rpc(id,{tools:decorateMcpAppTools(tools,env)});
  if (method==='resources/list') return rpc(id,listMcpAppResources(env));
  if (method==='resources/read') {
    const resource = readMcpAppResource(params?.uri, env);
    return resource ? rpc(id,resource) : rpcError(id,-32602,'未知 MCP App 资源');
  }
  if (method!=='tools/call') return rpcError(id,-32601,'未知方法');
  if (!owner) return rpcError(id,-32001,'需要经过 Sites 验证的调用者身份');
  return rpc(id,await callMcpTool(env,owner,params));
}

/** Applying recovery owns the target D1: never let business reads initialize V2 DEMO data. */
async function applyingRecoverySession(db, owner) {
  if (!owner) return null;
  try {
    const row = await db.prepare('SELECT session_id FROM noa_recovery_session WHERE owner_id=? AND state=? LIMIT 1').bind(owner, 'applying').first();
    return row?.session_id ?? null;
  } catch { return null; }
}

async function executeTool(env,owner,params) {
  try {
    const name=params?.name;
    const args=params?.arguments ?? {};
    if (RETIRED_MCP_TOOLS.includes(name)) return fail('unknown_tool','工具已退役');
    const invalid=verifyToolArguments(name,args);
    if (invalid) return invalid;
    // Sites authenticates this identity at the owner-only gateway. The configured
    // GM identity additionally ties privileged tools to the canonical owner.
    const allowGM=owner===(env.NOA_REPAIR_OWNER);
    // V4 management/execution/UI are owner-scoped first-cut entries. Gate them
    // before the V3-bytecode branch so a non-owner cannot fall through to a
    // legacy path that reports a different error or reaches unrelated state.
    if (['action_manage','action_execute','action_query','ui_view','worldline_manage'].includes(name) && !allowGM)
      return fail('permission_denied','该操作需要所有者权限');
    const legacyRoll=name==='runtime_execute' && !Object.hasOwn(args,'expectedRevision');
    const isolatedLegacyRoll=env.NOA_RECOVERY_MODE==='isolated' && !!env.NOA_RECOVERY_OWNER;
    const productionLegacyRoll=env.NOA_RECOVERY_MODE!=='isolated'
      && env.NOA_ALLOW_PRODUCTION_LEGACY_RNG==='1' && !!env.NOA_PRODUCTION_OWNER
      && owner===env.NOA_PRODUCTION_OWNER;
    if (legacyRoll && (!allowGM || !(isolatedLegacyRoll || productionLegacyRoll)))
      return fail('invalid_arguments','runtime_execute 必须提供 expectedRevision');
    // Structured recovery is owner-only and only exists in a disposable isolated D1.
    // The authenticated MCP identity (oai-authenticated-user-id) is mapped to the
    // fixed data owner by NOA_RECOVERY_OWNER; callers cannot choose the data owner.
    if (name.startsWith('recovery_')) {
      if (!allowGM || !env.NOA_REPAIR_OWNER || owner!==env.NOA_REPAIR_OWNER) throw new VaultError('forbidden','恢复接口需要 Sites 验证的所有者身份',403);
      if (env.NOA_RECOVERY_MODE!=='isolated' || !env.NOA_RECOVERY_OWNER) return fail('recovery_not_allowed','恢复接口仅允许隔离恢复环境执行');
      const result=await recoveryTool(env.DB,env.NOA_RECOVERY_OWNER,name,args,{ isolated:env.NOA_RECOVERY_MODE==='isolated', ownerAuthenticated:allowGM });
      return result.ok?ok(withRelease(result.data)):result;
    }
    const isQA=isQaId(args.campaignId);
    // In an isolated recovery instance the gateway-authenticated caller is mapped
    // to the fixed recovery data owner. Authentication still uses the header owner.
    const effectiveOwner=env.NOA_RECOVERY_MODE==='isolated' && env.NOA_RECOVERY_OWNER && allowGM ? env.NOA_RECOVERY_OWNER : owner;
    if (env.NOA_RECOVERY_MODE==='isolated' && env.NOA_RECOVERY_OWNER && effectiveOwner===env.NOA_RECOVERY_OWNER) {
      const active=await applyingRecoverySession(env.DB,effectiveOwner);
      if (active) return fail('recovery_in_progress',`恢复会话 ${active} 正在执行，业务接口暂不可用`);
    }
    const vaultOwner=isQA?effectiveOwner+'/qa/'+args.campaignId:effectiveOwner;
    // One request-level authority snapshot serves the Worker gate, the frozen
    // check and every V3 write fence. The atomic fence is still revalidated
    // inside the commit batch; only the redundant pointer reads are removed.
    const authoritySnapshot=await readAuthoritySnapshot(env.DB,vaultOwner);
    const v3Active=authoritySnapshot ? authoritySnapshot.target==='v3' : await hasV3(env.DB,vaultOwner);
    const v3Frozen=authoritySnapshot
      ? authoritySnapshot.target==='v3' && Number(authoritySnapshot.frozen)===1
      : await authorityFrozen(env.DB,vaultOwner);
    if (isQA && (args.worldlineId!==undefined && args.worldlineId!=='wl-qa')) {
      throw new VaultError('invalid_qa_scope','QA 仅支持 wl-qa');
    }
    if (name==='persona_update' && !v3Active) {
      return fail('v3_governance_not_adapted','persona_update 仅支持 V3 权威');
    }
    const section=name==='state_read'?args.section:null;
    const qaCompat=name==='event_commit' && isQA && args.eventId==='qa-initialize'
      && args.expectedRevision===0 && args.idempotencyKey==='qa-initialize'
      && Object.keys(args).length===5;
    // campaign_create 是正式 V3 业务创建能力：拒绝 QA 隔离作用域与一切 V2 回退路径。
    if (name==='campaign_create') {
      if (!allowGM) return fail('permission_denied','该操作需要所有者权限');
      if (isQA || args.worldlineId==='wl-qa') return fail('invalid_arguments','campaign_create 不支持 QA 隔离作用域');
      if (!v3Active) return fail('v3_governance_not_adapted','campaign_create 仅支持 V3 权威');
    }
    const privileged=qaCompat || ['vault_stats','archive_export','archive_import','save_restore'].includes(name)
      || section==='storage-stats' || section==='manifest' || section?.startsWith('archive_export.');
    if (privileged && !allowGM) throw new VaultError('forbidden','此操作需要所有者权限',403);
    if (name==='vault_stats' || section==='storage-stats') {
      const [v2,v3]=await Promise.all([
        storageStats(env.DB,vaultOwner),
        v3Active?statsV3(env.DB,vaultOwner):Promise.resolve(null)
      ]);
      return ok(withRelease({...v2,v3}));
    }
    if (name==='archive_import' && !v3Active) {
      if ((await storageStats(env.DB,vaultOwner)).schemaVersion===2)
        return fail('production_maintenance_required','V2 已存在，禁止经普通归档入口激活 V3');
      const result=await archiveImportV3(env.DB,vaultOwner,args,authoritySnapshot);
      return result.ok?ok(withRelease(result.data)):result;
    }
    // V2.2：常规 event_commit / event_receipt / session_recover / bootstrap 使用增量内核，
    // 不再 inflate/flatten 整个 Vault。
    if (v3Active) {
      // Generic matrix-driven default deny: unlisted/rejected tools, admin scope
      // and every authority write are gated here, not by a tool-name blacklist.
      const matrix = AUTHORITY_MATRIX[name];
      if (!matrix || matrix.status === 'reject') return fail('unsupported_operation', `工具 ${name} 未在 V3 权威矩阵中登记或已拒绝`);
      if (matrix.scope === 'admin' && !allowGM) return fail('permission_denied', '该操作需要所有者权限');
      if (args.viewer === 'gm' && !allowGM) return fail('permission_denied', 'viewer=gm 必须携带已验证的所有者身份');
      // Persona is a global domain, not a Campaign/Worldline resource; its own
      // personaId/expectedRevision contract is validated by the adapter.
      if (matrix.access === 'write' && name !== 'persona_update' && name !== 'action_manage' && name !== 'worldline_manage' && (!args.campaignId || !args.worldlineId)) return fail('invalid_arguments', 'V3 写入工具必须显式指定 campaignId 与 worldlineId');
      const worldReadOp = name==='worldline_manage' && ['worldList','worldCard','listWorldlines','worldlineCard','listSettingDocuments','readSettingDocument','readSetting','listTemplates','readTemplate','migrationDryRun','exportMigration','migrationStatus'].includes(args.op);
      if (v3Frozen && matrix.access === 'write' && !worldReadOp) return fail('authority_frozen', 'V3 权威已冻结，禁止权威写入');
      // archive_export is read-only only in download mode; materialization is a
      // write and must be explicitly authorized while frozen.
      if (v3Frozen && name === 'archive_export' && args.materialize !== false) return fail('authority_frozen', '冻结实例的归档仅允许只读下载');
      if (name==='archive_export') { const result=await archiveExportV3(env.DB,vaultOwner,args); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='archive_import') { const result=await archiveImportV3(env.DB,vaultOwner,args,authoritySnapshot); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='persona_load') { const result=await personaLoadV3(env.DB,vaultOwner,args); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='persona_update') { const result=await personaUpdateV3(env.DB,vaultOwner,args,authoritySnapshot); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='campaign_list') { const result=await campaignListV3(env.DB,vaultOwner); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='campaign_create') { const result=await campaignCreateV3(env.DB,vaultOwner,args,authoritySnapshot); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='memory_record') { const result=await memoryRecordV3(env.DB,vaultOwner,args,authoritySnapshot); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='memory_revise') { const result=await memoryReviseV3(env.DB,vaultOwner,args,authoritySnapshot); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='memory_summarize') { const result=await memorySummarizeV3(env.DB,vaultOwner,args,authoritySnapshot); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='todo_status') { const result=await todoStatusV3(env.DB,vaultOwner,args,authoritySnapshot); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='runtime_init') { const result=await runtimeInitV3(env.DB,vaultOwner,args,authoritySnapshot); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='memory_layers') { const result=await memoryLayersV3(env.DB,vaultOwner,args); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='state_commit') {
        if (args.changes===undefined && args.operations===undefined) return fail('invalid_arguments','state_commit 必须提供 changes 或 operations');
        const result=await commitEventV3(env.DB,vaultOwner,{...args,eventId:`state-${args.idempotencyKey}`,statePatch:args.changes},authoritySnapshot);
        return result.ok?ok(withRelease(result.data)):result;
      }
      if (name==='state_read') { const result=await stateReadV3(env.DB,vaultOwner,args); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='memory_recall') { const result=await memoryRecallV3(env.DB,vaultOwner,args,{allowGM,principal:allowGM?'gm':'player'}); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='memory_traverse') { const result=await memoryTraverseV3(env.DB,vaultOwner,args,{allowGM,principal:allowGM?'gm':'player'}); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='extension_refresh') { const result=await extensionRefreshV3(env.DB,vaultOwner,args); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='event_commit') { const result=await commitEventV3(env.DB,vaultOwner,args,authoritySnapshot); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='event_receipt') { const result=await eventReceiptV3(env.DB,vaultOwner,args.lookup,args.worldlineId,args.campaignId,args); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='session_recover') { const result=await recoveryV3(env.DB,vaultOwner,args.limit,args); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='session_bootstrap') { const result=await bootstrapV3(env.DB,vaultOwner,args,{allowGM}); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='runtime_execute') { const result=await runtimeExecuteV3(env.DB,vaultOwner,args,{allowServerRevision:legacyRoll&&!isQA},authoritySnapshot); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='action_manage') { const result=await actionManageV3(env.DB,vaultOwner,args,authoritySnapshot,env.NOA_ASSETS); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='action_execute') {
        // REVIEW-010A benchmark hook: an isolated harness may pass a profile
        // sink through env. REVIEW-010B additionally allows an isolated
        // deployment to request a fresh per-call profile in the response.
        // Production deployments never set these fields.
        const harnessProfile = env.NOA_ACTION_PROFILE && typeof env.NOA_ACTION_PROFILE === 'object'
          ? env.NOA_ACTION_PROFILE : null;
        const responseProfile = env.NOA_ACTION_PROFILE_RESPONSE === '1'
          || env.NOA_ACTION_PROFILE_RESPONSE === 'true'
          || env.NOA_ACTION_PROFILE_RESPONSE === true;
        const profile = responseProfile ? {} : harnessProfile;
        const clock = () => globalThis.performance?.now?.() ?? Date.now();
        const started = profile ? clock() : 0;
        const result=await actionExecuteV3(env.DB,vaultOwner,args,{ ...(profile ? { profile } : {}), authority: authoritySnapshot, bucket: env.NOA_ASSETS });
        if (profile) profile.workerTotal = clock() - started;
        if (result.ok && profile) return ok(withRelease({ ...result.data, profile: { ...profile } }));
        return result.ok?ok(withRelease(result.data)):result;
      }
      if (name==='action_query') { const result=await actionQueryV3(env.DB,vaultOwner,args); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='ui_view') { const result=await uiViewV3(env.DB,vaultOwner,args,env.NOA_ASSETS); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='worldline_manage') { const result=await worldlineManageToolV3(env.DB,vaultOwner,args,authoritySnapshot); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='save_checkpoint') { const result=await checkpointV3(env.DB,vaultOwner,{id:args.idempotencyKey,parentId:args.parentId,createdAt:args.at,label:args.label,campaignId:args.campaignId,worldlineId:args.worldlineId},authoritySnapshot); return result.ok?ok(withRelease(result.data)):result; }
      if (name==='save_restore') { const result=await restoreCheckpointV3(env.DB,vaultOwner,args.checkpointId,args,authoritySnapshot); return result.ok?ok(withRelease(result.data)):result; }
    }
    if (legacyRoll) return fail('invalid_arguments','runtime_execute 必须提供 expectedRevision');
    const storage=privileged || isQA?await storageStats(env.DB,vaultOwner):null;
    if (isQA && storage?.schemaVersion!==2) throw new VaultError('qa_not_found','请先使用 qa_create',404);
    const readMode=name==='state_read' && !section?.startsWith('archive_export.')?(section?.split('/')[0]==='pendingHistory'?'pendingHistory':'state')
      : ['memory_recall','memory_traverse','session_bootstrap','persona_load','campaign_list'].includes(name)?'memory':undefined;
    return await transactVault(env.DB,vaultOwner,(doc,version,view)=>{
      if (isQA && name!=='archive_export' && !section?.startsWith('archive_export.')) useQaBusinessRules(doc,args.campaignId);
      return runTool(doc,name,args,owner,
        {allowGM,archiveManifest:view?withRelease({...view.migration,generation:view.epoch,storageVersion:version}):null});
    },readMode);
  } catch(error) {
    if (String(error.message).includes('noa_production_paused')) return fail('authority_frozen','正式 V2 处于维护停写状态');
    if (!(error instanceof VaultError)) console.error('NOA tool execution failed',error.name,error.stack ?? error.message);
    return {ok:false,code:error.code ?? 'service_error',message:error instanceof VaultError ? error.message : '服务端执行失败'};
  }
}

export default {
  async fetch(request,env) {
    const url = new URL(request.url);
    // Independent Cloudflare deployments authenticate with a bearer token and
    // never read the Sites identity header; Sites deployments keep their
    // existing owner-only gateway identity (see auth.js).
    const auth = await resolveAuth(request, env);
    const owner = auth.owner;
    const bearer = auth.mode === 'bearer';
    try {
      if (request.method === 'POST' && request.headers.has('origin') && request.headers.get('origin') !== url.origin) {
        return json({error:'禁止跨站提交'},403);
      }
      if (bearer && url.pathname==='/api/auth') {
        return owner ? json({ok:true,authMode:'bearer'}) : bearerUnauthorized({error:'访问令牌无效或缺失',code:'unauthorized'});
      }
      if (url.pathname==='/mcp' && request.method==='POST') {
        if (bearer && !owner) return bearerUnauthorized();
        return await mcp(request,env,owner);
      }
      // Operational bootstrap for an empty independent development D1. Disabled
      // unless the deployment explicitly opts in; only creates the synthetic
      // NOA-CF-V51-UAT-* fixture and refuses once any vault exists.
      if (url.pathname==='/api/init-synthetic' && request.method==='POST') {
        if (!bearer) return json({error:'禁止访问',code:'forbidden'},403);
        if (!owner) return bearerUnauthorized({error:'需要访问令牌',code:'unauthorized'});
        if (env.NOA_ALLOW_SYNTHETIC_INIT !== '1') return json({error:'合成初始化未启用',code:'synthetic_init_disabled'},403);
        if (owner !== (env.NOA_AUTH_OWNER || env.NOA_REPAIR_OWNER)) return json({error:'禁止访问',code:'forbidden'},403);
        const result = await initSyntheticVault(env.DB, owner, await payload(request));
        return json(result, result.ok ? 200 : result.code === 'already_initialized' ? 409 : 400);
      }
      if (url.pathname==='/api/production-maintenance' && request.method==='POST') {
        const result=await productionMaintenance(env,owner,request.headers,()=>payload(request));
        return json(result,result.ok?200:result.code==='forbidden'?403:409);
      }
      // Sites' owner-only gateway also authenticates its service-access callers.
      // This path only operates on a disposable synthetic fixture.
      if (url.pathname==='/api/diagnostics' && request.method==='POST') {
        return json(await verifyDemo(env.DB,owner ?? 'sites-service'));
      }
      if (url.pathname==='/api/migrate-save-481' && request.method==='POST') {
        if (!env.NOA_MIGRATION_SECRET || request.headers.get('x-noa-migration-secret')!==env.NOA_MIGRATION_SECRET
          || !env.NOA_MIGRATION_OWNER || (owner && owner!==env.NOA_MIGRATION_OWNER)) return json({error:'禁止访问'},403);
        const migrationOwner=env.NOA_MIGRATION_OWNER;
        const input=await payload(request);
        if (input.verify!==true && await hasV3(env.DB,migrationOwner) && env.NOA_ALLOW_LEGACY_GOVERNANCE!=='1') return json({error:'campaign import 尚未完成 V3 权威适配，已默认禁用',code:'v3_governance_not_adapted'},409);
        if (input.verify===true) return json(await verifyFormal(env.DB,migrationOwner));
        const result=await transact(env.DB,migrationOwner,doc=>runTool(doc,'campaign_import',input,migrationOwner));
        return json(result,result.ok?200:400);
      }
      if (url.pathname==='/api/repair-authority' && request.method==='POST') {
        if (!env.NOA_REPAIR_SECRET || request.headers.get('x-noa-repair-secret')!==env.NOA_REPAIR_SECRET
          || !env.NOA_REPAIR_OWNER || (owner && owner!==env.NOA_REPAIR_OWNER)) return json({error:'禁止访问',code:'forbidden'},403);
        const input=await payload(request);
        if (input.action==='apply' && await hasV3(env.DB,env.NOA_REPAIR_OWNER) && env.NOA_ALLOW_LEGACY_GOVERNANCE!=='1') return json({error:'repair apply 尚未完成 V3 权威适配，已默认禁用',code:'v3_governance_not_adapted'},409);
        if (input.action==='apply') return json(await repairSave(env.DB,env.NOA_REPAIR_OWNER));
        if (input.action==='verify') return json(await verifyRepair(env.DB,env.NOA_REPAIR_OWNER));
        return json({error:'未知操作'},400);
      }
      // Maintenance-only Persona authority migration. It uses an independent
      // secret and never falls back to the older repair secret. The
      // Sites-authenticated repair identity and isolated-recovery gate are
      // still required; this is never an MCP tool and never changes the
      // ordinary persona_update whitelist.
      if (url.pathname==='/api/persona-migrate' && request.method==='POST') {
        if (!env.NOA_PERSONA_MIGRATION_SECRET
          || request.headers.get('x-noa-persona-migration-secret')!==env.NOA_PERSONA_MIGRATION_SECRET
          || !env.NOA_REPAIR_OWNER || (owner && owner!==env.NOA_REPAIR_OWNER)) return json({error:'禁止访问',code:'forbidden'},403);
        if (env.NOA_RECOVERY_MODE!=='isolated' || !env.NOA_RECOVERY_OWNER) return json({error:'Persona 迁移仅允许隔离恢复环境执行',code:'persona_migration_not_allowed'},403);
        const input=await payload(request);
        if (!PERSONA_MIGRATION_STATUS.OPS.includes(String(input?.op ?? 'apply'))) return json({error:'不支持的 Persona 迁移操作',code:'unsupported_operation'},400);
        // The repair owner authenticates the maintenance call; the fixed recovery
        // owner owns the isolated D1 data. Caller-supplied owner fields never
        // participate in the engine call.
        const migrationInput={ ...input };
        delete migrationInput.owner;
        delete migrationInput.ownerId;
        delete migrationInput.dataOwner;
        const result=await personaMigrateV3(env.DB,env.NOA_RECOVERY_OWNER,migrationInput,{maintenance:true,isolated:true});
        return json(result,result.ok?200:400);
      }
      // Independent machine route for the isolated recovery owner. The Sites
      // Service Access gateway consumes and validates the service token before
      // proxying; the Worker validates only NOA_MACHINE_SECRET. No MCP user
      // identity is read or forged.
      if (url.pathname==='/api/maintenance' && request.method==='POST') {
        const machineKey = request.headers.get('x-noa-machine-key');
        if (!env.NOA_MACHINE_SECRET || machineKey!==env.NOA_MACHINE_SECRET) return json({error:'禁止访问',code:'forbidden'},403);
        if (env.NOA_RECOVERY_MODE!=='isolated' || !env.NOA_RECOVERY_OWNER) return json({error:'恢复接口仅允许隔离恢复环境执行',code:'recovery_not_allowed'},403);
        const input=await payload(request);
        const allowed=new Set(['recovery_status','recovery_verify','recovery_finalize','recovery_repair_demo','recovery_unfreeze']);
        if (!allowed.has(input?.op)) return json({error:'机器接口不允许该操作',code:'machine_op_not_allowed'},403);
        const isUnfreeze=input.op==='recovery_unfreeze';
        if (isUnfreeze && (!env.NOA_REPAIR_OWNER || (owner && owner!==env.NOA_REPAIR_OWNER))) {
          return json({error:'禁止访问',code:'forbidden'},403);
        }
        if (isUnfreeze) {
          const invalid=verifyToolArguments(input.op,input.args ?? {});
          if (invalid) return json(invalid,400);
        }
        const authorization=isUnfreeze
          ? {isolated:true,machineAuthenticated:true}
          : {isolated:true,ownerAuthenticated:true};
        const result=await recoveryMachineTool(env.DB,env.NOA_RECOVERY_OWNER,'machine:noa-infra-003',input.op,input.args ?? {},authorization);
        return json(result,result.ok?200:400);
      }
      if (!owner) {
        if (bearer) {
          // The gate page carries no business data; it exchanges a token for
          // the protected shell (see auth-gate.js). API routes fail closed.
          if (request.method==='GET' && (['/world','/noa','/library','/admin'].includes(url.pathname) || url.pathname==='/')) return authGateResponse(authGateHtml);
          return bearerUnauthorized();
        }
        return json({error:'需要 Sites 登录'},401);
      }
      if (['/world','/noa','/library','/admin'].includes(url.pathname) && request.method==='GET') return new Response(a2uiWebPage,{headers:{
        ...headers,'content-type':'text/html; charset=utf-8',
        'content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'self' https://chatgpt.com; base-uri 'none'; form-action 'none'"
      }});
      if (url.pathname==='/' && request.method==='GET') return new Response(page,{headers:{
        ...headers,'content-type':'text/html; charset=utf-8',
        'content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'self' https://chatgpt.com; base-uri 'none'; form-action 'none'"
      }});
      if (url.pathname==='/api/tools' && request.method==='POST') {
        return json(await executeTool(env,owner,await payload(request)));
      }
      if (url.pathname==='/api/health' && request.method==='GET') {
        const status=await env.DB.prepare('SELECT version FROM noa_vault WHERE owner_id=?').bind(owner).first();
        return json({worker:'ready',database:'ready',mcpProtocol:'2026-07-28',release,tools:tools.length,
          vault:status?'ready':'not_initialized',checkedAt:new Date().toISOString()});
      }
      if (url.pathname==='/api/admin' && request.method==='POST') {
        if (env.NOA_RECOVERY_MODE==='isolated' && env.NOA_RECOVERY_OWNER) {
          const active=await applyingRecoverySession(env.DB,env.NOA_RECOVERY_OWNER);
          if (active) return json({error:`恢复会话 ${active} 正在执行，业务接口暂不可用`,code:'recovery_in_progress'},409);
        }
        const input = await payload(request);
        // The admin route is matrix-driven. Unknown actions default-deny, and
        // V3/frozen authorities only admit explicitly whitelisted pure reads.
        const adminMatrix = ADMIN_API_MATRIX['/api/admin'];
        const rule = adminActionRule(input?.action);
        if (!adminMatrix) {
          return json({error:'管理 API 未登记',code:'unsupported_operation'},409);
        }
        if (rule.access === 'write' && await authorityFrozen(env.DB,owner)) {
          return json({error:'权威已冻结，禁止后台写入',code:'authority_frozen'},409);
        }
        if (rule.status !== 'adapted') {
          return json({error:`管理操作 ${input?.action ?? '(未指定)'} 未登记或已拒绝`,code:'unsupported_operation'},409);
        }
        // Export is authority-aware and independent of the legacy overview UI.
        // Keep the same authenticated owner mapping as the MCP V3 archive.
        if (['export_catalog','export','export_actions','backup'].includes(input.action)) {
          const isolated = env.NOA_RECOVERY_MODE==='isolated' && env.NOA_RECOVERY_OWNER;
          const allowGM = owner===env.NOA_REPAIR_OWNER;
          if (isolated && !allowGM) return json({error:'导出需要所有者身份',code:'forbidden'},403);
          const dataOwner = isolated ? env.NOA_RECOVERY_OWNER : owner;
          if (await hasV3(env.DB,dataOwner)) {
            if (!allowGM) return json({error:'导出需要所有者身份',code:'forbidden'},403);
            let result;
            if (input.action==='export_catalog') {
              result=await campaignListV3(env.DB,dataOwner);
              if (result.ok) return json({...result.data,source:'v3-authority'});
            } else if (input.action==='export_actions') {
              result=await exportActionDefinitionsV4(env.DB,dataOwner,input);
              if(result.ok) return json(result.data);
            } else if (input.action==='export') {
              // Legacy direct clients may omit campaignId; the V3 active Campaign
              // is the only explicit default, never the caller's V2 DEMO.
              const campaignId=input.campaignId ?? (await campaignListV3(env.DB,dataOwner)).data?.active?.campaignId;
              result=await exportCampaignV3(env.DB,dataOwner,campaignId);
              if(result.ok) return json(result.data);
            } else {
              const page = input.page;
              const id = input.archiveId;
              if (id!==undefined && (typeof id!=='string'||!/^ar-[A-Za-z0-9_-]{1,120}$/.test(id))) return json({error:'归档 ID 无效',code:'invalid_arguments'},400);
              if (page!==undefined && (!Number.isSafeInteger(page)||page<0||!id)) return json({error:'归档页码或 ID 无效',code:'invalid_arguments'},400);
              // Download cannot implicitly create a new archive. First click is
              // an explicit materialization, bound to a fresh browser archive ID.
              result=await archiveExportV3(env.DB,dataOwner,{archiveId:id,pageBytes:48000,...(page!==undefined?{page,materialize:false}:{materialize:input.materialize!==false})});
              if(result.ok) return json({...result.data,source:'v3-authority',version:3});
            }
            return json({error:result.message,code:result.code,details:result.details},result.code==='campaign_not_found'?404:result.code==='invalid_arguments'?400:409);
          }
          // Isolation must not initialize a caller's empty legacy vault.
          if (isolated) return json({error:'隔离 V3 权威不可用，禁止回退到旧档',code:'authority_not_v3'},409);
          if (input.action==='export_actions') return json({error:'Action/UI 导出需要 V3 权威',code:'authority_not_v3'},409);
          if (input.action==='export_catalog') return json(await transactVault(env.DB,owner,(document,version)=>{
            const {value}=manage(document,version,{action:'overview'},owner);
            return {value:{active:value.active,source:'legacy',campaigns:value.campaigns.map(c=>({id:c.id,title:c.title,worldlines:c.lines}))}};
          }));
        }
        if (rule.access === 'write' && await hasV3(env.DB,owner)) {
          return json({error:`管理操作 ${input.action} 尚未适配 V3，已默认拒绝`,code:'unsupported_operation'},409);
        }
        return json(await transactVault(env.DB,owner,(document,version)=>manage(document,version,input ?? {},owner)));
      }
      return json({error:'找不到路径'},404);
    } catch(error) {
      if (String(error.message).includes('noa_production_paused')) return json(fail('authority_frozen','正式 V2 处于维护停写状态'),409);
      if (!(error instanceof VaultError)) console.error('NOA worker failure',error.name,error.message);
      return json({error:error instanceof VaultError ? error.message : '服务端执行失败',code:error.code ?? 'service_error'},error.status ?? 500);
    }
  }
};
