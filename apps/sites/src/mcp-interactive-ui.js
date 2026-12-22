import { V5_BUILTIN_SOURCE } from './mcp-v5-ui.js';
/**
 * REVIEW-009A minimal interactive UI probe host; REVIEW-009B boundary amendments.
 *
 * This is deliberately NOT the full UI SDK and NOT a security sandbox. Same-page
 * JavaScript shadowing, document Proxy and regex filtering are presentation
 * guardrails only: they cannot isolate arbitrary untrusted code. This probe runs
 * only trusted, locked, NOA-authored assets. Formal isolation is deferred until
 * real-platform capability evidence exists.
 *
 * The asset never receives the App SDK object, network primitives, dynamic code
 * generation, a generic callServerTool, or the host control object. All
 * authoritative calls use the scope captured from tool input; final legality
 * still belongs to the Action Program and the V3 kernel.
 */
export const INTERACTIVE_HOST_URI = 'ui://noa/host/v3.html';

export function interactiveMcpAppHtml(appImport, timing = false) {
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>NOA 交互式 UI 探针</title>
<style>
:root{color-scheme:light dark;font-family:system-ui,sans-serif}
body{margin:0;padding:12px}
#probe-status{font-size:12px;opacity:.75;margin-bottom:6px}
#probe-trust{font-size:11px;opacity:.62;margin:0 0 10px}
#asset-root{min-height:120px}
#fragment-toolbar{margin:8px 0}
#fragment-refresh{font:inherit;padding:6px 10px}
#probe-receipt{font-size:11px;white-space:pre-wrap;overflow-wrap:anywhere;opacity:.7}
</style>
</head>
<body>
<main>
<div id="probe-status" role="status">正在连接 NOA…</div>
<p id="probe-trust">受信任资产专用探针：仅运行 NOA 锁定发布的资产。同页 JS 遮蔽、Proxy 与正则过滤不是安全沙箱，不宣称可隔离任意不可信脚本。</p>
<div id="asset-root"></div>
<div id="fragment-toolbar"><button id="fragment-refresh" type="button" hidden title="仅重新读取权威状态，不会重复执行操作">刷新权威状态（静态面板）</button></div>
<pre id="probe-receipt"></pre>
</main>
<script type="module">
${appImport}
${V5_BUILTIN_SOURCE}
const app = new App({ name: 'noa-interactive-probe', version: '1.1.0' }, {});
const statusEl = document.getElementById('probe-status');
const assetRoot = document.getElementById('asset-root');
const fragmentRefresh = document.getElementById('fragment-refresh');
const receiptEl = document.getElementById('probe-receipt');
let mountedKey = null;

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
globalThis.noaMark = noaMark;

/* bridge:start */
function unwrap(result) {
  const structured = result?.structuredContent;
  const text = result?.content?.find(item => item?.type === 'text')?.text;
  const fallback = !structured && text ? JSON.parse(text) : null;
  if (result?.isError || structured?.ok === false || fallback?.ok === false) {
    const error = new Error(structured?.message ?? fallback?.message ?? 'NOA 调用失败');
    error.businessRejected = structured?.ok === false || fallback?.ok === false;
    throw error;
  }
  return structured ?? fallback?.data;
}

// Extractable bridge region must stay self-contained for contract tests.
const markBridge = globalThis.noaMark ?? (() => null);

/**
 * A committed action carries its own digest-bound asset and authoritative
 * projection. Only render it directly when every binding below matches the
 * receipt and the current host scope; otherwise callers fall back to ui_view.
 */
function committedUiView(result, receipt, expectedScope, expectedFormat) {
  const bundle = result?.uiView;
  if (!bundle?.asset || !Number.isSafeInteger(bundle.revision)
    || bundle.revision !== receipt.appliedRevision || bundle.receiptId !== receipt.id) return null;
  if (bundle.asset.format !== expectedFormat || bundle.asset.surface !== expectedScope?.surface) return null;
  if (!bundle.asset.assetId || !Number.isSafeInteger(bundle.asset.version)
    || typeof bundle.asset.html !== 'string' || !bundle.asset.digest) return null;
  const projection = bundle.projection;
  if (projection?.surface !== expectedScope.surface || projection.assetId !== bundle.asset.assetId
    || projection.assetVersion !== bundle.asset.version || projection.assetDigest !== bundle.asset.digest
    || projection.configVersion !== receipt.configVersion || projection.configDigest !== receipt.configDigest
    || projection.revision !== receipt.appliedRevision) return null;
  const storedReceipt = bundle.viewData?.receipt;
  if (storedReceipt?.id !== receipt.id || storedReceipt.campaignId !== receipt.campaignId
    || storedReceipt.worldlineId !== receipt.worldlineId
    || storedReceipt.campaignId !== expectedScope.campaignId
    || storedReceipt.worldlineId !== expectedScope.worldlineId) return null;
  return bundle;
}

// Authoritative values never leave the host by reference. JSON clone keeps the
// asset unable to mutate controller state through data()/read()/submit() results.
function snapshot(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

/**
 * Host-internal controller. It owns scope, revision, receipts and listeners.
 * Only the frozen facade from createAssetBridge() is ever given to asset code.
 */
function createProbeBridge(app, notify, showReceipt) {
  const FORMAT = 'html-interactive/v1';
  let scope = null;
  let revision = null;
  let historical = false;
  let historicalReceiptId = null;
  let allowed = new Set();
  let latest = null;
  const listeners = new Set();

  function setScope(args) {
    historical = Boolean(args?.receiptId);
    historicalReceiptId = typeof args?.receiptId === 'string' ? args.receiptId : null;
    if (args?.campaignId && args?.worldlineId && args?.surface)
      scope = { campaignId: args.campaignId, worldlineId: args.worldlineId, surface: args.surface };
  }
  function applyView(data) {
    if (!data?.asset || !Number.isSafeInteger(data.revision))
      throw new Error('NOA 未返回有效的权威投影');
    if (data.asset.format !== FORMAT)
      throw new Error('交互式 Bridge 不接受资产格式：' + data.asset.format);
    if (historical && historicalReceiptId && data.receiptId !== historicalReceiptId)
      throw new Error('历史回执只读：不得混入其他回执的权威投影');
    const receipt = data.viewData?.receipt;
    if (!receipt?.campaignId || !receipt?.worldlineId || !data.asset.surface)
      throw new Error('面板缺少权威作用域');
    const next = { campaignId: receipt.campaignId, worldlineId: receipt.worldlineId, surface: data.asset.surface };
    if (scope && (scope.campaignId !== next.campaignId || scope.worldlineId !== next.worldlineId || scope.surface !== next.surface))
      throw new Error('面板作用域发生变化');
    scope = next;
    revision = data.revision;
    latest = data;
    const ids = data.viewData?.data?.availableActionIds;
    allowed = new Set(Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : []);
    notifyProjection(data);
    return data;
  }
  function notifyProjection(data) {
    const safe = snapshot(data);
    for (const listener of Array.from(listeners)) {
      try { listener(safe); } catch (error) { /* asset listener faults never affect host state */ }
    }
    if (notify) notify(safe);
  }
  function requireScope() {
    if (!scope) throw new Error('缺少权威作用域');
    return scope;
  }
  async function read() {
    const locked = requireScope();
    // A historical view re-reads its own receipt; it must never silently
    // switch to the current authoritative projection.
    const args = historical && historicalReceiptId
      ? { ...locked, receiptId: historicalReceiptId }
      : { ...locked };
    markBridge('mcp.ui_view.request', { historical: Boolean(args.receiptId) });
    const data = unwrap(await app.callServerTool({ name: 'ui_view', arguments: args }));
    markBridge('mcp.ui_view.response', { historical: Boolean(args.receiptId) });
    applyView(data);
    return snapshot(data);
  }
  async function submit(actionId, params) {
    const locked = requireScope();
    if (historical) throw new Error('历史回执只读，禁止再次提交');
    if (!Number.isSafeInteger(revision)) throw new Error('权威版本未确认，请先只读刷新');
    if (typeof actionId !== 'string' || !allowed.has(actionId)) throw new Error('未授权的 Action：' + String(actionId));
    if (params !== undefined && (params === null || typeof params !== 'object' || Array.isArray(params)))
      throw new Error('Action 参数必须是对象');
    const clean = {};
    for (const [key, value] of Object.entries(params ?? {})) {
      if (['campaignId', 'worldlineId', 'surface', 'receiptId', 'expectedRevision', 'idempotencyKey', 'actionId'].includes(key))
        throw new Error('Action 参数不得覆盖权威作用域：' + key);
      if (Object.keys(clean).length >= 16) throw new Error('Action 参数过多');
      if (!['string', 'number', 'boolean'].includes(typeof value)) throw new Error('Action 参数类型不支持：' + key);
      if (typeof value === 'string' && value.length > 256) throw new Error('Action 参数过长：' + key);
      clean[key] = value;
    }
    const idempotencyKey = 'mcp-ui-' + crypto.randomUUID();
    // action_execute and ui_view have different schemas. Only ui_view accepts
    // surface/receiptId; passing the full locked scope here is rejected by the
    // real MCP tool validator. Build this request explicitly from action fields.
    const args = {
      campaignId: locked.campaignId,
      worldlineId: locked.worldlineId,
      actionId,
      params: clean,
      expectedRevision: revision,
      idempotencyKey
    };
    // A failed or unconfirmed submission clears revision: no automatic replay
    // of an Action that may already have been accepted.
    revision = undefined;
    let outcome = 'failed';
    try {
      markBridge('mcp.action_execute.request', { actionId });
      const result = unwrap(await app.callServerTool({ name: 'action_execute', arguments: args }));
      markBridge('mcp.action_execute.response', { actionId });
      const receipt = result?.receipt;
      if (!receipt?.id || !Number.isSafeInteger(receipt.appliedRevision))
        throw new Error('操作未返回有效的权威回执');
      if (showReceipt) showReceipt(snapshot(receipt));
      const embedded = committedUiView(result, receipt, locked, FORMAT);
      if (embedded) {
        applyView(embedded);
      } else {
        markBridge('mcp.ui_view.request', { receiptId: receipt.id, fallback: true });
        const refreshed = unwrap(await app.callServerTool({
          name: 'ui_view', arguments: { ...locked, receiptId: receipt.id }
        }));
        markBridge('mcp.ui_view.response', { receiptId: receipt.id, fallback: true });
        applyView(refreshed);
      }
      outcome = 'applied';
      return snapshot(receipt);
    } catch (error) {
      revision = undefined;
      outcome = error?.businessRejected ? 'businessRejected' : 'failed';
      throw error;
    } finally {
      markBridge('ui.actionable', { outcome });
    }
  }
  function onUpdate(listener) {
    if (typeof listener !== 'function') throw new Error('更新通知必须是函数');
    listeners.add(listener);
    return () => listeners.delete(listener);
  }
  return {
    setScope, applyView, read, submit, onUpdate,
    clearUpdateListeners: () => listeners.clear(),
    latest: () => latest,
    revision: () => revision,
    allowedActions: () => [...allowed],
    scope: () => (scope ? { ...scope } : null),
    historical: () => historical
  };
}

/** Frozen, asset-visible façade. No setScope/applyView; all values are copies. */
function createAssetBridge(controller) {
  return Object.freeze({
    read: () => controller.read(),
    submit: (actionId, params) => controller.submit(actionId, params),
    data: () => snapshot(controller.latest()),
    revision: () => controller.revision(),
    allowedActions: () => controller.allowedActions(),
    scope: () => controller.scope(),
    historical: () => controller.historical(),
    onUpdate: listener => controller.onUpdate(listener)
  });
}
/* bridge:end */

/* fragment:start */
// REVIEW-009B compatibility: the same opt-in host must remain usable for the
// existing html-fragment assets (GODS-UAT-001). This is the REVIEW-007A
// restricted fragment path: inert whitelisted DOM, id-only action filtering,
// read-only recovery and no automatic replay. It never evaluates asset JS.
const fragmentTags = new Set(['section','article','header','footer','div','h1','h2','h3','h4','p','span','strong','em',
  'ul','ol','li','dl','dt','dd','table','thead','tbody','tr','td','th','caption','small','br','hr']);
const fragmentStyles = ['background-color','color','padding','margin','display','gap','flex','flex-wrap','text-align'];
let fragmentScope = null;
let fragmentRevision = null;
let fragmentHistorical = false;
let fragmentBusy = false;

function fragmentBindingText(binding) {
  if (!binding?.found || binding.value == null || binding.value === '') return '—';
  const value = binding.value;
  if (Array.isArray(value)) return value.length ? value.join('、') : '—';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}
function copyFragmentNode(node, bindings) {
  if (node.nodeType === Node.TEXT_NODE) return document.createTextNode(node.textContent);
  if (node.nodeType !== Node.ELEMENT_NODE || !fragmentTags.has(node.localName)) return null;
  const copy = document.createElement(node.localName);
  for (const key of fragmentStyles) {
    const value = node.style.getPropertyValue(key);
    if (value) copy.style.setProperty(key, value);
  }
  const binding = node.getAttribute('data-noa-bind');
  if (binding !== null) {
    copy.textContent = fragmentBindingText(bindings.get(binding));
    return copy;
  }
  for (const child of node.childNodes) {
    const safe = copyFragmentNode(child, bindings);
    if (safe) copy.append(safe);
  }
  return copy;
}
function setFragmentStatus(data) {
  statusEl.textContent = '静态面板权威 R' + data.revision
    + (fragmentHistorical ? ' · 历史回执（只读）' : '') + ' · ' + data.asset.version;
}
function renderFragment(data) {
  if (!data?.asset || data.asset.format !== 'html-fragment' || !Number.isSafeInteger(data.revision))
    throw new Error('NOA 未返回有效的静态面板投影');
  const receipt = data.viewData?.receipt;
  if (!receipt?.campaignId || !receipt?.worldlineId || !data.asset.surface)
    throw new Error('静态面板缺少权威作用域');
  const next = { campaignId: receipt.campaignId, worldlineId: receipt.worldlineId, surface: data.asset.surface };
  if (fragmentScope && (fragmentScope.campaignId !== next.campaignId
      || fragmentScope.worldlineId !== next.worldlineId || fragmentScope.surface !== next.surface))
    throw new Error('静态面板作用域发生变化');
  fragmentScope = next;
  fragmentRevision = data.revision;
  const bindings = new Map(data.bindings.flatMap(item => [[item.id, item], [item.path, item]]));
  const source = document.createElement('template');
  source.innerHTML = data.asset.html;
  const fragment = document.createDocumentFragment();
  for (const node of source.content.childNodes) {
    const safe = copyFragmentNode(node, bindings);
    if (safe) fragment.append(safe);
  }
  assetRoot.replaceChildren(fragment);
  const toolbar = document.createElement('div');
  if (!fragmentHistorical) {
    const available = data.viewData?.data?.availableActions;
    const allowed = Array.isArray(available) ? new Set(available.filter(id => typeof id === 'string')) : null;
    const intents = (data.asset.actions ?? []).filter(intent =>
      !allowed || (typeof intent.id === 'string' && allowed.has(intent.id)));
    for (const intent of intents) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = intent.label || intent.id;
      button.addEventListener('click', () => executeFragment(intent, noaMark('ui.click', { actionId: intent.actionId })));
      toolbar.append(button);
    }
    if (!intents.length && allowed && allowed.size === 0) {
      const empty = document.createElement('p');
      empty.textContent = '当前没有可执行操作';
      toolbar.append(empty);
    }
  }
  assetRoot.append(toolbar);
  fragmentRefresh.hidden = false;
  fragmentRefresh.disabled = fragmentBusy || !fragmentScope || fragmentHistorical;
  setFragmentStatus(data);
}
async function refreshFragment() {
  const clickAt = noaMark('ui.refresh.click');
  if (fragmentBusy || !fragmentScope || fragmentHistorical) {
    noaMark('ui.refresh.actionable', clickAt === null ? null : { elapsedMs: noaClock() - clickAt, outcome: 'rejected' });
    return;
  }
  let outcome = 'failed';
  fragmentBusy = true;
  fragmentRefresh.disabled = true;
  try {
    noaMark('mcp.ui_view.request');
    renderFragment(unwrap(await app.callServerTool({ name: 'ui_view', arguments: fragmentScope })));
    noaMark('mcp.ui_view.response');
    outcome = 'applied';
  } catch (error) {
    setFragmentStatus({ revision: fragmentRevision ?? '?', asset: { version: '?' } });
    statusEl.textContent = '静态面板刷新失败：' + String(error?.message ?? error);
  } finally {
    fragmentBusy = false;
    fragmentRefresh.disabled = !fragmentScope || fragmentHistorical;
    noaMark('ui.refresh.actionable', clickAt === null ? null : { elapsedMs: noaClock() - clickAt, outcome });
  }
}
async function executeFragment(intent, clickAt = null) {
  if (fragmentBusy || fragmentHistorical || !fragmentScope || !Number.isSafeInteger(fragmentRevision)) {
    noaMark('ui.actionable', clickAt === null ? null : { elapsedMs: noaClock() - clickAt, outcome: 'rejected' });
    return;
  }
  let outcome = 'failed';
  fragmentBusy = true;
  fragmentRefresh.disabled = true;
  let committedRevision;
  try {
    const args = { campaignId: fragmentScope.campaignId, worldlineId: fragmentScope.worldlineId,
      actionId: intent.actionId, params: intent.params ?? {}, expectedRevision: fragmentRevision,
      idempotencyKey: 'mcp-ui-' + crypto.randomUUID() };
    noaMark('mcp.action_execute.request', { actionId: intent.actionId });
    const result = unwrap(await app.callServerTool({ name: 'action_execute', arguments: args }));
    noaMark('mcp.action_execute.response', { actionId: intent.actionId });
    if (!result?.receipt?.id || !Number.isSafeInteger(result.receipt.appliedRevision))
      throw new Error('操作未返回有效的权威回执');
    committedRevision = result.receipt.appliedRevision;
    const embedded = committedUiView(result, result.receipt, fragmentScope, 'html-fragment');
    if (embedded) {
      renderFragment(embedded);
      noaMark('ui.render.done', { revision: committedRevision, embedded: true });
    } else {
      noaMark('mcp.ui_view.request', { receiptId: result.receipt.id, fallback: true });
      const refreshed = unwrap(await app.callServerTool({
        name: 'ui_view', arguments: { ...fragmentScope, receiptId: result.receipt.id }
      }));
      noaMark('mcp.ui_view.response', { receiptId: result.receipt.id, fallback: true });
      renderFragment(refreshed);
      noaMark('ui.render.done', { revision: committedRevision, embedded: false });
    }
    outcome = 'applied';
  } catch (error) {
    outcome = error?.businessRejected ? 'businessRejected' : committedRevision !== undefined ? 'refreshFailed' : 'failed';
    const prefix = committedRevision !== undefined
      ? '已提交 R' + committedRevision + '，刷新失败'
      : (error?.businessRejected ? '操作被拒绝' : '操作未确认');
    statusEl.textContent = prefix + '：' + String(error?.message ?? error);
    fragmentRevision = undefined;
  } finally {
    fragmentBusy = false;
    fragmentRefresh.disabled = !fragmentScope || fragmentHistorical;
    noaMark('ui.actionable', clickAt === null ? null : { elapsedMs: noaClock() - clickAt, outcome });
  }
}
fragmentRefresh.addEventListener('click', refreshFragment);
/* fragment:end */

function applyData(data) {
  const asset = data.asset;
  if (asset.format === 'html-fragment') {
    mountedKey = null;
    renderFragment(data);
    return;
  }
  fragmentRefresh.hidden = true;
  const key = asset.assetId + ':' + asset.version + ':' + asset.digest;
  if (key !== mountedKey) {
    mountedKey = key;
    controller.clearUpdateListeners();
    mount(asset.html);
  }
  statusEl.textContent = '权威 R' + data.revision + ' · 资产 v' + asset.version
    + (controller.historical() ? ' · 历史回执（只读）' : '');
}

function mount(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const styles = [];
  const scripts = [];
  const nodes = [];
  const walk = parent => {
    for (const node of parent.childNodes) {
      if (node.nodeType !== 1) { nodes.push(node); continue; }
      const name = node.localName;
      if (name === 'html' || name === 'head' || name === 'body') { walk(node); continue; }
      if (name === 'style') { styles.push(node.textContent); continue; }
      if (name === 'script') { scripts.push(node.textContent); continue; }
      nodes.push(node.cloneNode(true));
    }
  };
  walk(template.content);
  assetRoot.replaceChildren();
  if (styles.length) {
    const style = document.createElement('style');
    style.textContent = styles.join('\\n');
    assetRoot.append(style);
  }
  for (const node of nodes) assetRoot.append(node);

  const source = scripts.join('\\n;\\n');
  if (!source) return;
  // Keep the official Bridge in this closure only. Asset code receives a
  // shadowed scope with no SDK object, no generic tool call and no network or
  // dynamic-code primitives. The server remains the authority boundary.
  const shadowed = ['App', 'app', 'callServerTool', 'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource',
    'Worker', 'SharedWorker', 'importScripts', 'globalThis', 'self', 'window', 'top', 'parent', 'opener',
    'frames', 'location', 'crypto', 'Function'];
  const safeDocument = new Proxy(document, {
    get(target, prop) {
      if (['defaultView', 'location', 'cookie', 'write', 'writeln', 'open', 'close', 'domain', 'referrer'].includes(prop))
        return undefined;
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
    set(target, prop, value) { return Reflect.set(target, prop, value, target); }
  });
  const params = shadowed.concat(['document', 'noa']);
  // A dynamically inserted script runs in global scope, so pass the two host
  // values through a short-lived, non-guessable global and remove it right
  // after the synchronous script execution.
  const token = '__noaProbe_' + Math.random().toString(36).slice(2);
  globalThis[token] = { doc: safeDocument, bridge: assetBridge };
  const values = shadowed.map(() => 'undefined').concat([
    'globalThis["' + token + '"].doc', 'globalThis["' + token + '"].bridge'
  ]);
  const wrapped = '(function (' + params.join(', ') + ') {\\n' + source + '\\n})(' + values.join(', ') + ');';
  const script = document.createElement('script');
  script.textContent = wrapped;
  try { assetRoot.append(script); }
  finally { delete globalThis[token]; }
}

const controller = createProbeBridge(app, applyData, receipt => {
  receiptEl.textContent = JSON.stringify(receipt, null, 2);
});
const assetBridge = createAssetBridge(controller);
app.ontoolinput = ({ arguments: args }) => {
  noaMark('host.tool_input');
  controller.setScope(args);
  if (args?.campaignId && args?.worldlineId && args?.surface) fragmentScope = {
    campaignId: args.campaignId, worldlineId: args.worldlineId, surface: args.surface
  };
  fragmentHistorical = Boolean(args?.receiptId);
};
app.ontoolresult = result => {
  noaMark('host.tool_result');
  try {
    const data = unwrap(result);
    if(['v5','a2ui'].includes(data?.builtin))renderV5Builtin(app,data,assetRoot);
    else if (data?.asset?.format === 'html-fragment') renderFragment(data);
    else controller.applyView(data);
  } catch (error) {
    statusEl.textContent = '面板错误：' + String(error?.message ?? error);
  }
};
try { await app.connect(); }
catch (error) { statusEl.textContent = 'NOA 连接失败：' + String(error?.message ?? error); }
</script>
</body></html>`;
}
