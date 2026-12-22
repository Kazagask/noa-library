import { V5_BUILTIN_SOURCE } from './mcp-v5-ui.js';
// UI assets contain presentation data only. The host renders allowlisted
// markup and converts declared intents into existing MCP tool calls.
export function dynamicMcpAppHtml(appImport, timing = false) {
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>NOA 动态面板</title>
<style>
:root{color-scheme:light dark;font-family:system-ui,sans-serif}
body{margin:0;padding:12px}
#toolbar,#actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:8px 0}
button{font:inherit;padding:6px 10px}
</style>
</head>
<body>
<main>
<div id="panel"></div>
<div id="actions"></div>
<div id="toolbar"><button id="refresh" disabled title="仅重新读取权威状态，不会重复执行操作">刷新权威状态</button></div>
<p id="status" role="status">正在连接 NOA…</p>
</main>
<script type="module">
${appImport}
${V5_BUILTIN_SOURCE}
const app = new App({ name: 'noa-dynamic-ui', version: '1.0.0' }, {});
const panel = document.getElementById('panel');
const actions = document.getElementById('actions');
const refresh = document.getElementById('refresh');
const status = document.getElementById('status');
const tags = new Set(['section','article','header','footer','div','h1','h2','h3','h4','p','span','strong','em',
  'ul','ol','li','dl','dt','dd','table','thead','tbody','tr','td','th','caption','small','br','hr']);
const styles = ['background-color','color','padding','margin','display','gap','flex','flex-wrap','text-align'];
let scope;
let revision;
let busy = false;
let historical = false;

// NOA-V4-REVIEW-010B: opt-in elapsed-time markers only. No authority state,
// business decision, tool argument or DOM binding is changed by these calls.
const __noaTiming = ${timing ? 'true' : 'false'};
const __noaPerf = [];
const noaClock = () => globalThis.performance?.now?.() ?? Date.now();
function noaMark(label, detail) {
  if (!__noaTiming) return null;
  const entry = { label, at: noaClock(), detail: detail ?? null };
  __noaPerf.push(entry);
  try { console.info('NOA_TIMING', JSON.stringify(entry)); } catch (_) {}
  globalThis.__noaPerf = __noaPerf;
  return entry.at;
}

function resultData(result) {
  const structured = result?.structuredContent;
  const text = result?.content?.find(item => item.type === 'text')?.text;
  const fallback = !structured && text ? JSON.parse(text) : null;
  if (result?.isError || structured?.ok === false || fallback?.ok === false) {
    const error = new Error(structured?.message ?? fallback?.message ?? 'NOA 调用失败');
    error.businessRejected = structured?.ok === false || fallback?.ok === false;
    throw error;
  }
  return structured ?? fallback?.data;
}

function bindingText(binding) {
  if (!binding?.found || binding.value == null || binding.value === '') return '—';
  const value = binding.value;
  if (Array.isArray(value)) return value.length ? value.join('、') : '—';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function copyNode(node, bindings) {
  if (node.nodeType === Node.TEXT_NODE) return document.createTextNode(node.textContent);
  if (node.nodeType !== Node.ELEMENT_NODE || !tags.has(node.localName)) return null;
  const copy = document.createElement(node.localName);
  for (const key of styles) {
    const value = node.style.getPropertyValue(key);
    if (value) copy.style.setProperty(key, value);
  }
  const binding = node.getAttribute('data-noa-bind');
  if (binding !== null) {
    copy.textContent = bindingText(bindings.get(binding));
    return copy;
  }
  for (const child of node.childNodes) {
    const safe = copyNode(child, bindings);
    if (safe) copy.append(safe);
  }
  return copy;
}

function render(data) {
  if(['v5','a2ui'].includes(data?.builtin)){scope={campaignId:data.campaignId,worldlineId:data.worldlineId,surface:data.surface};revision=data.revision;actions.replaceChildren();renderV5Builtin(app,data,panel);return;}
  if (!data?.asset || data.asset.format !== 'html-fragment' || !Number.isSafeInteger(data.revision))
    throw new Error('NOA 未返回有效的面板投影');
  const receipt = data.viewData?.receipt;
  if (!receipt?.campaignId || !receipt?.worldlineId || !data.asset.surface) throw new Error('面板缺少权威作用域');
  const nextScope = { campaignId: receipt.campaignId, worldlineId: receipt.worldlineId, surface: data.asset.surface };
  if (scope && (scope.campaignId !== nextScope.campaignId || scope.worldlineId !== nextScope.worldlineId || scope.surface !== nextScope.surface))
    throw new Error('面板作用域发生变化');
  scope = nextScope;
  revision = data.revision;
  const bindings = new Map(data.bindings.flatMap(item => [[item.id, item], [item.path, item]]));
  // NOA Programs may publish the legal action ids in their authoritative
  // projection. The host only filters declared intents; it never decides the
  // business outcome itself. Absence keeps backward compatibility.
  const available = data.viewData?.data?.availableActions;
  const allowedActions = Array.isArray(available)
    ? new Set(available.filter(id => typeof id === 'string'))
    : null;
  const source = document.createElement('template');
  source.innerHTML = data.asset.html;
  const fragment = document.createDocumentFragment();
  for (const node of source.content.childNodes) {
    const safe = copyNode(node, bindings);
    if (safe) fragment.append(safe);
  }
  panel.replaceChildren(fragment);
  actions.replaceChildren();
  if (!historical) {
    // The projection list contains asset action ids, not MCP tool ids. Never
    // let a shared actionId authorize a different declared action/params pair.
    const intents = (data.asset.actions ?? []).filter(intent =>
      !allowedActions || (typeof intent.id === 'string' && allowedActions.has(intent.id)));
    for (const intent of intents) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = intent.label || intent.id;
      button.addEventListener('click', () => executeAction(intent, noaMark('ui.click', { actionId: intent.actionId })));
      actions.append(button);
    }
    if (!intents.length && allowedActions && allowedActions.size === 0) {
      const empty = document.createElement('p');
      empty.textContent = '当前没有可执行操作';
      actions.append(empty);
    }
  }
  status.textContent = '权威版本 R' + revision + (historical ? ' · 历史回执，只读' : '');
  updateControls();
}

function updateControls() {
  // Refresh is a read-only recovery path: it must not require an execution
  // revision and never replays a business action.
  refresh.disabled = busy || !scope || historical;
  for (const button of actions.querySelectorAll('button')) button.disabled = busy || !Number.isSafeInteger(revision);
}

async function view(receiptId) {
  const args = receiptId ? { ...scope, receiptId } : scope;
  noaMark('mcp.ui_view.request', { receiptId: receiptId ?? null });
  const result = await app.callServerTool({name:'ui_view',arguments:args});
  noaMark('mcp.ui_view.response', { receiptId: receiptId ?? null });
  return resultData(result);
}

/**
 * A committed action already carries the digest-bound asset and authoritative
 * projection. Accept it for rendering only when it is strictly bound to this
 * receipt/scope/revision; otherwise fall back to a fresh ui_view read.
 */
function embeddedUiView(result, receipt) {
  const bundle = result?.uiView;
  if (!bundle?.asset || !Number.isSafeInteger(bundle.revision)
    || bundle.revision !== receipt.appliedRevision || bundle.receiptId !== receipt.id) return null;
  if (bundle.asset.format !== 'html-fragment' || bundle.asset.surface !== scope?.surface) return null;
  if (!bundle.asset.assetId || !Number.isSafeInteger(bundle.asset.version)
    || typeof bundle.asset.html !== 'string' || !bundle.asset.digest) return null;
  const projection = bundle.projection;
  if (projection?.surface !== scope.surface || projection.assetId !== bundle.asset.assetId
    || projection.assetVersion !== bundle.asset.version || projection.assetDigest !== bundle.asset.digest
    || projection.configVersion !== receipt.configVersion || projection.configDigest !== receipt.configDigest
    || projection.revision !== receipt.appliedRevision) return null;
  const storedReceipt = bundle.viewData?.receipt;
  if (storedReceipt?.id !== receipt.id || storedReceipt.campaignId !== receipt.campaignId
    || storedReceipt.worldlineId !== receipt.worldlineId) return null;
  return bundle;
}

async function refreshView() {
  const clickAt = noaMark('ui.refresh.click');
  if (busy || !scope) {
    noaMark('ui.refresh.actionable', clickAt === null ? null : { elapsedMs: noaClock() - clickAt, outcome: 'rejected' });
    return;
  }
  let outcome = 'failed';
  busy = true;
  updateControls();
  try {
    render(await view());
    outcome = 'applied';
  } catch (error) {
    status.textContent = '刷新失败：' + String(error?.message ?? error);
  } finally {
    busy = false;
    updateControls();
    noaMark('ui.refresh.actionable', clickAt === null ? null : { elapsedMs: noaClock() - clickAt, outcome });
  }
}

async function executeAction(intent, clickAt = null) {
  noaMark('bridge.submit', { actionId: intent.actionId });
  // A cleared revision means the last submission result is unknown. Business
  // execution stays blocked, while the explicit refresh button remains usable.
  if (busy || historical || !scope || !Number.isSafeInteger(revision)) {
    noaMark('ui.actionable', clickAt === null ? null : { elapsedMs: noaClock() - clickAt, outcome: 'rejected' });
    return;
  }
  let outcome = 'failed';
  busy = true;
  updateControls();
  let committedRevision;
  try {
    const { campaignId, worldlineId } = scope;
    const args = {campaignId, worldlineId, actionId:intent.actionId, params:intent.params ?? {},
      expectedRevision:revision, idempotencyKey:'mcp-ui-' + crypto.randomUUID()};
    status.textContent = '正在执行操作…';
    noaMark('mcp.action_execute.request', { actionId: intent.actionId });
    const rawResult = await app.callServerTool({name:'action_execute',arguments:args});
    noaMark('mcp.action_execute.response', { actionId: intent.actionId });
    const result = resultData(rawResult);
    if (!result?.receipt?.id || !Number.isSafeInteger(result.receipt.appliedRevision))
      throw new Error('操作未返回有效的权威回执');
    committedRevision = result.receipt.appliedRevision;
    const embedded = embeddedUiView(result, result.receipt);
    if (embedded) {
      render(embedded);
      noaMark('ui.render.done', { revision: committedRevision, embedded: true });
    } else {
      render(await view(result.receipt.id));
      noaMark('ui.render.done', { revision: committedRevision, embedded: false });
    }
    outcome = 'applied';
  } catch (error) {
    outcome = error?.businessRejected ? 'businessRejected' : committedRevision !== undefined ? 'refreshFailed' : 'failed';
    const prefix = committedRevision !== undefined
      ? '已提交 R' + committedRevision + '，刷新失败'
      : (error?.businessRejected ? '操作被拒绝' : '操作未确认');
    status.textContent = prefix + '：' + String(error?.message ?? error);
    // A failed submission leaves the authoritative revision unconfirmed —
    // including after a receipt, where a retry could duplicate the action.
    // Block all business execution until a read-only refresh restores state.
    revision = undefined;
  } finally {
    busy = false;
    updateControls();
    noaMark('ui.actionable', clickAt === null ? null : { elapsedMs: noaClock() - clickAt, outcome });
  }
}

app.ontoolinput = ({arguments: args}) => {
  noaMark('host.tool_input');
  historical = Boolean(args?.receiptId);
  if (args?.campaignId && args?.worldlineId && args?.surface) {
    const { campaignId, worldlineId, surface } = args;
    scope = { campaignId, worldlineId, surface };
  }
};
app.ontoolresult = result => {
  noaMark('host.tool_result');
  try { render(resultData(result)); }
  catch (error) { status.textContent = String(error?.message ?? error); }
};
refresh.addEventListener('click', refreshView);
try { await app.connect(); }
catch (error) { status.textContent = 'NOA 连接失败：' + String(error?.message ?? error); }
</script>
</body></html>`;
}
