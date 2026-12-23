import './shared-hash.ts';
import { createMcpHandler, ProtocolError, Server } from '@modelcontextprotocol/server';
import { fail, hashText } from '../../../packages/core/shared.ts';
import { a2uiWebPage } from './a2ui-web-page.js';
import { tools, verifyToolArguments, isOwnerOnlyCall, isWriteCall } from './tools.js';
import { RETIRED_ROUTES, adminActionRule } from './authority-matrix.js';
import {
  readAuthoritySnapshot, bootstrapV3, stateReadV3, memoryRecallV3, memoryRecordV3, eventReceiptV3,
  actionManageV3, actionQueryV3, actionExecuteV3, a2uiManageV3, directorQueryV3, uiViewV3,
  worldlineManageToolV3, personaLoadV3, personaUpdateV3, campaignListV3,
  archiveExportV3, exportCampaignV3, exportActionDefinitionsV4, verifyArchiveIntegrityV3, storageStatusV3
} from './storage-v3.js';
import { MCP_APP_SERVER_CAPABILITIES, decorateMcpAppTools, listMcpAppResources, readMcpAppResource } from './mcp-apps.js';
import { resolveAuth, bearerUnauthorized, authGateResponse } from './auth.js';
import { authGateHtml } from './auth-gate.js';
import { initSyntheticVault } from './synthetic-init.js';
import { cutoverEndpoint } from './cutover-001.js';

const release = '5.1-cutover-001';
const withRelease = data => ({ release, ...data });
const ok = data => ({ ok: true, data });

class HttpError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'SAMEORIGIN' };
const pageHeaders = {
  ...headers, 'content-type': 'text/html; charset=utf-8',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'self' https://chatgpt.com; base-uri 'none'; form-action 'none'"
};
const json = (data, status = 200) => Response.json(data, { status, headers });
const rpc = (id, result) => json({ jsonrpc: '2.0', id, result });
const rpcError = (id, code, message) => json({ jsonrpc: '2.0', id, error: { code, message } });
const toolResult = result => ({
  content: [{ type: 'text', text: JSON.stringify(result) }],
  structuredContent: result.ok ? (result.data ?? null) : { ok: false, code: result.code, message: result.message, ...(result.details !== undefined ? { details: result.details } : {}) },
  isError: !result.ok
});
const modernMcpVersion = '2026-07-28';
// Legacy initialize must negotiate: a client that offers a protocol version we
// still speak (e.g. mcp-remote's 2025 handshake) gets its own version echoed
// back per the MCP spec; only an unknown/absent offer falls back to the modern
// version.
const legacyMcpVersions = ['2026-07-28', '2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const protocolVersionKey = 'io.modelcontextprotocol/protocolVersion';

async function callMcpTool(env, owner, params) {
  return toolResult(await executeTool(env, owner, params));
}

async function modernMcp(request, message, env, owner) {
  const handler = createMcpHandler(() => {
    const server = new Server({ name: 'noa-library', version: release }, { capabilities: MCP_APP_SERVER_CAPABILITIES });
    server.setRequestHandler('tools/list', () => ({ tools: decorateMcpAppTools(tools, env) }));
    server.setRequestHandler('resources/list', () => listMcpAppResources(env));
    server.setRequestHandler('resources/read', ({ params }) => {
      const resource = readMcpAppResource(params.uri, env);
      if (!resource) throw new ProtocolError(-32602, '未知 MCP App 资源');
      return resource;
    });
    server.setRequestHandler('tools/call', ({ params }) => {
      if (!owner) throw new ProtocolError(-32001, '需要经过 Sites 验证的调用者身份');
      return callMcpTool(env, owner, params);
    });
    return server;
  }, { responseMode: 'json' });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('Accept', 'application/json, text/event-stream');
  const response = await handler.fetch(new Request(request, { headers: requestHeaders }), { parsedBody: message });
  const responseHeaders = new Headers(response.headers);
  for (const [name, value] of Object.entries(headers)) responseHeaders.set(name, value);
  return new Response(response.body, { status: response.status, headers: responseHeaders });
}

async function payload(request) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new HttpError('invalid_content_type', '需要 application/json', 415);
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError('invalid_json', '缺少 JSON 请求体');
  let bytes = 0, body = '';
  const decoder = new TextDecoder();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 1_950_000) {
      await reader.cancel();
      throw new HttpError('too_large', '请求体超过上限', 413);
    }
    body += decoder.decode(value, { stream: true });
  }
  try { return JSON.parse(body + decoder.decode()); }
  catch { throw new HttpError('invalid_json', 'JSON 无效'); }
}

async function mcp(request, env, owner) {
  let message;
  try { message = await payload(request.clone()); }
  catch (error) { return rpcError(null, -32700, error.message); }
  const { id = null, method, params } = message ?? {};
  if (message?.jsonrpc !== '2.0' || typeof method !== 'string') return rpcError(id, -32600, '无效的 JSON-RPC 请求');
  if (request.headers.get('MCP-Protocol-Version') === modernMcpVersion || params?._meta?.[protocolVersionKey] !== undefined)
    return modernMcp(request, message, env, owner);
  if (method === 'server/discover') return rpc(id, { supportedVersions: ['2026-07-28'], capabilities: MCP_APP_SERVER_CAPABILITIES });
  if (method === 'initialize') {
    const offered = params?.protocolVersion;
    const negotiated = typeof offered === 'string' && legacyMcpVersions.includes(offered) ? offered : modernMcpVersion;
    return rpc(id, { protocolVersion: negotiated, capabilities: MCP_APP_SERVER_CAPABILITIES, serverInfo: { name: 'noa-library', version: release } });
  }
  if (method === 'notifications/initialized') return new Response(null, { status: 202, headers });
  if (method === 'ping') return rpc(id, {});
  if (method === 'tools/list') return rpc(id, { tools: decorateMcpAppTools(tools, env) });
  if (method === 'resources/list') return rpc(id, listMcpAppResources(env));
  if (method === 'resources/read') {
    const resource = readMcpAppResource(params?.uri, env);
    return resource ? rpc(id, resource) : rpcError(id, -32602, '未知 MCP App 资源');
  }
  if (method !== 'tools/call') return rpcError(id, -32601, '未知方法');
  if (!owner) return rpcError(id, -32001, '需要经过 Sites 验证的调用者身份');
  return rpc(id, await callMcpTool(env, owner, params));
}

/** V5-only dispatch table: every one of the 13 tools maps to a V5 storage entry. */
const DISPATCH = {
  session_bootstrap: (db, owner, args, ctx) => bootstrapV3(db, owner, args, { allowGM: ctx.allowGM }),
  worldline_manage: (db, owner, args, ctx) => worldlineManageToolV3(db, owner, args, ctx.snapshot),
  state_read: (db, owner, args) => stateReadV3(db, owner, args),
  memory_recall: (db, owner, args, ctx) => memoryRecallV3(db, owner, args, { allowGM: ctx.allowGM, principal: ctx.allowGM ? 'gm' : 'player' }),
  memory_record: (db, owner, args, ctx) => memoryRecordV3(db, owner, args, ctx.snapshot),
  action_manage: (db, owner, args, ctx) => actionManageV3(db, owner, args, ctx.snapshot, ctx.bucket),
  action_query: (db, owner, args) => actionQueryV3(db, owner, args),
  action_execute: (db, owner, args, ctx) => actionExecuteV3(db, owner, args, { authority: ctx.snapshot, bucket: ctx.bucket }),
  event_receipt: (db, owner, args) => eventReceiptV3(db, owner, args.lookup, args.worldlineId, args.campaignId, args),
  a2ui_manage: (db, owner, args, ctx) => a2uiManageV3(db, owner, args, ctx.snapshot, ctx.bucket),
  director_query: (db, owner, args) => directorQueryV3(db, owner, args),
  ui_view: (db, owner, args, ctx) => uiViewV3(db, owner, args, ctx.bucket),
  persona_manage: (db, owner, args, ctx) => args.op === 'update'
    ? personaUpdateV3(db, owner, args, ctx.snapshot)
    : personaLoadV3(db, owner, args)
};

function ownerIdentity(env, owner) {
  if (typeof owner !== 'string' || !owner) return false;
  // With Sites owner binding, resolveAuth has already verified the principal.
  // Bearer deployments never inherit the Sites data-owner mapping.
  if (env.NOA_AUTH_MODE !== 'bearer' && env.NOA_DATA_OWNER)
    return owner === env.NOA_DATA_OWNER;
  return owner === env.NOA_REPAIR_OWNER || owner === env.NOA_AUTH_OWNER;
}

async function executeTool(env, owner, params) {
  try {
    const name = params?.name;
    const args = params?.arguments ?? {};
    const invalid = verifyToolArguments(name, args);
    if (invalid) return invalid;
    const allowGM = ownerIdentity(env, owner);
    if (isOwnerOnlyCall(name, args) && !allowGM) return fail('permission_denied', '该操作需要所有者权限');
    if ((name === 'session_bootstrap' || name === 'memory_recall') && args.viewer === 'gm' && !allowGM)
      return fail('permission_denied', 'viewer=gm 必须携带已验证的所有者身份');
    // V5 is the only online authority: no authority pointer to V5 means no
    // service, and no request may silently initialize a legacy V2 vault.
    const snapshot = await readAuthoritySnapshot(env.DB, owner);
    if (!snapshot || snapshot.target !== 'v3') return fail('v3_governance_not_adapted', 'V5 是唯一在线权威，旧权威路径已退役');
    if (Number(snapshot.frozen) === 1 && isWriteCall(name, args)) return fail('authority_frozen', '权威已冻结，禁止权威写入');
    const ctx = { allowGM, snapshot, bucket: env.NOA_ASSETS ?? null };
    if (name === 'action_execute') {
      // Optional isolated benchmark sink (never set in production deployments).
      const harnessProfile = env.NOA_ACTION_PROFILE && typeof env.NOA_ACTION_PROFILE === 'object'
        ? env.NOA_ACTION_PROFILE : null;
      const responseProfile = env.NOA_ACTION_PROFILE_RESPONSE === '1'
        || env.NOA_ACTION_PROFILE_RESPONSE === 'true'
        || env.NOA_ACTION_PROFILE_RESPONSE === true;
      const profile = responseProfile ? {} : harnessProfile;
      const clock = () => globalThis.performance?.now?.() ?? Date.now();
      const started = profile ? clock() : 0;
      const result = await actionExecuteV3(env.DB, owner, args, { ...(profile ? { profile } : {}), authority: snapshot, bucket: ctx.bucket });
      if (profile) profile.workerTotal = clock() - started;
      if (result.ok && profile) return ok(withRelease({ ...result.data, profile: { ...profile } }));
      return result.ok ? ok(withRelease(result.data)) : result;
    }
    const result = await DISPATCH[name](env.DB, owner, args, ctx);
    return result.ok ? ok(withRelease(result.data)) : result;
  } catch (error) {
    if (!(error instanceof HttpError)) console.error('NOA tool execution failed', error?.name, error?.stack ?? error?.message);
    return { ok: false, code: error?.code ?? 'service_error', message: error instanceof HttpError ? error.message : '服务端执行失败' };
  }
}

async function adminApi(env, owner, request) {
  if (!ownerIdentity(env, owner)) return json({ error: '管理操作需要所有者身份', code: 'permission_denied' }, 403);
  const input = await payload(request);
  const rule = adminActionRule(input?.action);
  if (rule.status !== 'adapted' || rule.access !== 'read')
    return json({ error: `管理操作 ${input?.action ?? '(未指定)'} 已退役或未登记`, code: 'operation_retired' }, 409);
  const snapshot = await readAuthoritySnapshot(env.DB, owner);
  if (!snapshot || snapshot.target !== 'v3')
    return json({ error: 'V5 是唯一在线权威，旧权威导出路径已退役', code: 'v3_governance_not_adapted' }, 409);
  if (input.action === 'backup' && Number(snapshot.frozen) === 1)
    return json({ error: '权威已冻结，归档仅允许只读下载', code: 'authority_frozen' }, 409);
  const bucket = env.NOA_ASSETS ?? null;
  let result;
  if (input.action === 'export_catalog') {
    result = await campaignListV3(env.DB, owner);
    if (result.ok) return json({ ...result.data, source: 'v5-authority' });
  } else if (input.action === 'storage_status') {
    return json(await storageStatusV3(env.DB, owner, bucket));
  } else if (input.action === 'archive_verify') {
    result = await verifyArchiveIntegrityV3(env.DB, owner, input.archiveId);
    if (result.ok) return json(result.data);
  } else if (input.action === 'export_actions') {
    result = await exportActionDefinitionsV4(env.DB, owner, input);
    if (result.ok) return json(result.data);
  } else if (input.action === 'export') {
    if (input.archiveId !== undefined || input.page !== undefined || input.cursor !== undefined) {
      const campaignId = input.campaignId ?? (await campaignListV3(env.DB, owner)).data?.active?.campaignId;
      const page = input.page ?? input.cursor;
      const id = input.archiveId;
      if (id !== undefined && (typeof id !== 'string' || !/^ar-[A-Za-z0-9_-]{1,120}$/.test(id))) return json({ error: '归档 ID 无效', code: 'invalid_arguments' }, 400);
      if (page !== undefined && (!Number.isSafeInteger(page) || page < 0 || !id)) return json({ error: '归档页码或 ID 无效', code: 'invalid_arguments' }, 400);
      result = await archiveExportV3(env.DB, owner, { campaignId, archiveId: id, pageBytes: input.pageBytes ?? 48000,
        ...(page !== undefined ? { page, materialize: false } : { materialize: input.materialize !== false }) }, bucket);
      if (result.ok) return json({ ...result.data, source: 'v5-authority', version: 3 });
    } else {
      const campaignId = input.campaignId ?? (await campaignListV3(env.DB, owner)).data?.active?.campaignId;
      result = await exportCampaignV3(env.DB, owner, campaignId, bucket);
      if (result.ok) return json(result.data);
    }
  } else {
    const page = input.page ?? input.cursor;
    const id = input.archiveId;
    if (id !== undefined && (typeof id !== 'string' || !/^ar-[A-Za-z0-9_-]{1,120}$/.test(id))) return json({ error: '归档 ID 无效', code: 'invalid_arguments' }, 400);
    if (page !== undefined && (!Number.isSafeInteger(page) || page < 0 || !id)) return json({ error: '归档页码或 ID 无效', code: 'invalid_arguments' }, 400);
    result = await archiveExportV3(env.DB, owner, { archiveId: id, pageBytes: input.pageBytes ?? 48000,
      ...(page !== undefined ? { page, materialize: false } : { materialize: input.materialize !== false }) }, bucket);
    if (result.ok) return json({ ...result.data, source: 'v5-authority', version: 3 });
  }
  return json({ error: result.message, code: result.code, details: result.details }, result.code === 'campaign_not_found' ? 404 : result.code === 'invalid_arguments' ? 400 : 409);
}

/** Protected streaming download: bounded physical chunks + HTTP Range resume. */
async function archiveStreamApi(env, owner, request, url) {
  if (!ownerIdentity(env, owner)) return json({ error: '管理操作需要所有者身份', code: 'permission_denied' }, 403);
  const snapshot = await readAuthoritySnapshot(env.DB, owner);
  if (!snapshot || snapshot.target !== 'v3')
    return json({ error: 'V5 是唯一在线权威，旧权威导出路径已退役', code: 'v3_governance_not_adapted' }, 409);
  const archiveId = url.searchParams.get('archiveId');
  if (!archiveId || !/^ar-[A-Za-z0-9_-]{1,120}$/.test(archiveId)) return json({ error: '归档 ID 无效', code: 'invalid_arguments' }, 400);
  const meta = await env.DB.prepare('SELECT * FROM noa_v3_archive WHERE owner_id=? AND id=?').bind(owner, archiveId).first();
  if (!meta) return json({ error: '归档不存在', code: 'archive_not_found' }, 404);
  const integrity = await env.DB.prepare('SELECT manifest FROM noa_v3_archive_integrity WHERE owner_id=? AND archive_id=?').bind(owner, archiveId).first();
  const rangeHeader = request.headers.get('range');
  let start = 0, end = meta.bytes - 1, partial = false;
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match || (!match[1] && !match[2])) return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${meta.bytes}` } });
    start = match[1] ? Number(match[1]) : meta.bytes - Number(match[2]);
    end = match[2] ? Math.min(meta.bytes - 1, Number(match[2])) : meta.bytes - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= meta.bytes)
      return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${meta.bytes}` } });
    partial = true;
  }
  const firstChunk = Math.floor(start / meta.chunk_bytes);
  const lastChunk = Math.floor(end / meta.chunk_bytes);
  let ordinal = firstChunk;
  // Stream physical archive chunks on demand so a full backup never has to be
  // loaded into memory; each chunk is verified against its stored digest.
  const stream = new ReadableStream({
    async pull(controller) {
      if (ordinal > lastChunk) { controller.close(); return; }
      const row = await env.DB.prepare('SELECT ordinal,body,digest FROM noa_v3_archive_chunk WHERE owner_id=? AND archive_id=? AND ordinal=?')
        .bind(owner, archiveId, ordinal).first();
      if (!row) { controller.error(new Error('归档分片缺失')); return; }
      if (hashText(row.body) !== row.digest) { controller.error(new Error('归档分片损坏')); return; }
      const bytes = Uint8Array.from(atob(row.body), ch => ch.charCodeAt(0));
      const chunkStart = ordinal * meta.chunk_bytes;
      const from = Math.max(start, chunkStart) - chunkStart;
      const to = Math.min(end + 1, chunkStart + bytes.length) - chunkStart;
      ordinal++;
      controller.enqueue(bytes.subarray(from, Math.max(from, to)));
    }
  });
  return new Response(stream, { status: partial ? 206 : 200, headers: {
    ...headers, 'content-type': 'application/octet-stream',
    'content-length': String(end + 1 - start),
    'accept-ranges': 'bytes',
    ...(partial ? { 'content-range': `bytes ${start}-${end}/${meta.bytes}` } : {}),
    'content-disposition': `attachment; filename="${archiveId}.json"`,
    'x-noa-archive-id': archiveId,
    'x-noa-archive-sha256': meta.sha256,
    'x-noa-archive-bytes': String(meta.bytes),
    'x-noa-archive-integrity': integrity ? String(JSON.parse(integrity.manifest)?.valid === true) : 'false'
  } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // Independent Cloudflare deployments authenticate with a bearer token and
    // never read the Sites identity header; Sites deployments keep their
    // owner-only gateway identity (see auth.js).
    const auth = await resolveAuth(request, env);
    const owner = auth.owner;
    const bearer = auth.mode === 'bearer';
    try {
      if (request.method === 'POST' && request.headers.has('origin') && request.headers.get('origin') !== url.origin) {
        return json({ error: '禁止跨站提交' }, 403);
      }
      if (bearer && url.pathname === '/api/auth') {
        return owner ? json({ ok: true, authMode: 'bearer' }) : bearerUnauthorized({ error: '访问令牌无效或缺失', code: 'unauthorized' });
      }
      if (url.pathname === '/api/admin/cutover-001')
        return await cutoverEndpoint(request, env, url);
      // Legacy maintenance and migration routes are retired: never dispatch.
      if (RETIRED_ROUTES.includes(url.pathname)) {
        return json({ error: '该旧协议路由已退役', code: 'route_retired' }, 410);
      }
      if (url.pathname === '/mcp' && request.method === 'POST') {
        if (bearer && !owner) return bearerUnauthorized();
        return await mcp(request, env, owner);
      }
      // Operational bootstrap for an empty independent development D1. Disabled
      // unless the deployment explicitly opts in; only creates the synthetic
      // NOA-CF-V51-UAT-* fixture and refuses once any vault exists.
      if (url.pathname === '/api/init-synthetic' && request.method === 'POST') {
        if (!bearer) return json({ error: '禁止访问', code: 'forbidden' }, 403);
        if (!owner) return bearerUnauthorized({ error: '需要访问令牌', code: 'unauthorized' });
        if (env.NOA_ALLOW_SYNTHETIC_INIT !== '1') return json({ error: '合成初始化未启用', code: 'synthetic_init_disabled' }, 403);
        if (owner !== (env.NOA_AUTH_OWNER || env.NOA_REPAIR_OWNER)) return json({ error: '禁止访问', code: 'forbidden' }, 403);
        const result = await initSyntheticVault(env.DB, owner, await payload(request));
        return json(result, result.ok ? 200 : result.code === 'already_initialized' ? 409 : 400);
      }
      if (!owner) {
        if (bearer) {
          // The gate page carries no business data; it exchanges a token for
          // the protected shell (see auth-gate.js). API routes fail closed.
          if (request.method === 'GET' && (['/world', '/noa', '/library', '/admin', '/ui', '/'].includes(url.pathname))) return authGateResponse(authGateHtml);
          return bearerUnauthorized();
        }
        return json({ error: '需要 Sites 登录' }, 401);
      }
      if (['/world', '/noa', '/library', '/admin', '/ui', '/'].includes(url.pathname) && request.method === 'GET')
        return new Response(a2uiWebPage, { headers: pageHeaders });
      if (url.pathname === '/api/tools' && request.method === 'POST') {
        return json(await executeTool(env, owner, await payload(request)));
      }
      if (url.pathname === '/api/health' && request.method === 'GET') {
        const status = await env.DB.prepare('SELECT version FROM noa_vault WHERE owner_id=?').bind(owner).first();
        return json({ worker: 'ready', database: 'ready', mcpProtocol: '2026-07-28', release, tools: tools.length,
          vault: status ? 'ready' : 'not_initialized', checkedAt: new Date().toISOString() });
      }
      if (url.pathname === '/api/admin' && request.method === 'POST') return await adminApi(env, owner, request);
      if (url.pathname === '/api/admin/backup' && request.method === 'GET') return await archiveStreamApi(env, owner, request, url);
      return json({ error: '找不到路径' }, 404);
    } catch (error) {
      if (!(error instanceof HttpError)) console.error('NOA worker failure', error?.name, error?.message);
      return json({ error: error instanceof HttpError ? error.message : '服务端执行失败', code: error?.code ?? 'service_error' }, error?.status ?? 500);
    }
  }
};
