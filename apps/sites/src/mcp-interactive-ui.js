/**
 * REVIEW-009A minimal interactive UI probe host.
 *
 * This is deliberately NOT the full UI SDK. It mounts a self-contained,
 * NOA-authored HTML/CSS/JS asset delivered in ui_view structuredContent and
 * exposes one narrow Bridge. The asset never receives the App SDK object,
 * network primitives, dynamic code generation or a generic callServerTool.
 * All authoritative calls use the scope captured from tool input, and final
 * legality still belongs to the Action Program and the V3 kernel.
 */
export const INTERACTIVE_HOST_URI = 'ui://noa/host/v3.html';

export function interactiveMcpAppHtml(appImport) {
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>NOA 交互式 UI 探针</title>
<style>
:root{color-scheme:light dark;font-family:system-ui,sans-serif}
body{margin:0;padding:12px}
#probe-status{font-size:12px;opacity:.75;margin-bottom:8px}
#asset-root{min-height:120px}
#probe-receipt{font-size:11px;white-space:pre-wrap;overflow-wrap:anywhere;opacity:.7}
</style>
</head>
<body>
<main>
<div id="probe-status" role="status">正在连接 NOA…</div>
<div id="asset-root"></div>
<pre id="probe-receipt"></pre>
</main>
<script type="module">
${appImport}
const app = new App({ name: 'noa-interactive-probe', version: '1.0.0' }, {});
const statusEl = document.getElementById('probe-status');
const assetRoot = document.getElementById('asset-root');
const receiptEl = document.getElementById('probe-receipt');
let mountedKey = null;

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

function createProbeBridge(app, notify, showReceipt) {
  const FORMAT = 'html-interactive/v1';
  let scope = null;
  let revision = null;
  let historical = false;
  let allowed = new Set();
  let latest = null;

  function setScope(args) {
    historical = Boolean(args?.receiptId);
    if (args?.campaignId && args?.worldlineId && args?.surface)
      scope = { campaignId: args.campaignId, worldlineId: args.worldlineId, surface: args.surface };
  }
  function applyView(data) {
    if (!data?.asset || data.asset.format !== FORMAT || !Number.isSafeInteger(data.revision))
      throw new Error('NOA 未返回有效的交互式 UI 资产');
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
    return data;
  }
  function requireScope() {
    if (!scope) throw new Error('缺少权威作用域');
    return scope;
  }
  async function read() {
    const locked = requireScope();
    const data = unwrap(await app.callServerTool({ name: 'ui_view', arguments: { ...locked } }));
    applyView(data);
    if (notify) notify(data);
    return data;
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
    const args = { ...locked, actionId, params: clean, expectedRevision: revision, idempotencyKey };
    // A failed or unconfirmed submission clears revision: no automatic replay
    // of an Action that may already have been accepted.
    revision = undefined;
    try {
      const result = unwrap(await app.callServerTool({ name: 'action_execute', arguments: args }));
      const receipt = result?.receipt;
      if (!receipt?.id || !Number.isSafeInteger(receipt.appliedRevision))
        throw new Error('操作未返回有效的权威回执');
      if (showReceipt) showReceipt(receipt);
      const refreshed = unwrap(await app.callServerTool({
        name: 'ui_view', arguments: { ...locked, receiptId: receipt.id }
      }));
      applyView(refreshed);
      if (notify) notify(refreshed);
      return receipt;
    } catch (error) {
      revision = undefined;
      throw error;
    }
  }
  return {
    setScope, applyView, read, submit,
    data: () => latest,
    revision: () => revision,
    allowedActions: () => [...allowed],
    scope: () => (scope ? { ...scope } : null),
    historical: () => historical
  };
}
/* bridge:end */

function applyData(data) {
  const asset = data.asset;
  const key = asset.assetId + ':' + asset.version + ':' + asset.digest;
  if (key !== mountedKey) {
    mountedKey = key;
    mount(asset.html);
  }
  statusEl.textContent = '权威 R' + data.revision + ' · 资产 v' + asset.version
    + (bridge.historical() ? ' · 历史回执（只读）' : '');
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
  globalThis[token] = { doc: safeDocument, bridge };
  const values = shadowed.map(() => 'undefined').concat([
    'globalThis["' + token + '"].doc', 'globalThis["' + token + '"].bridge'
  ]);
  const wrapped = '(function (' + params.join(', ') + ') {\\n' + source + '\\n})(' + values.join(', ') + ');';
  const script = document.createElement('script');
  script.textContent = wrapped;
  try { assetRoot.append(script); }
  finally { delete globalThis[token]; }
}

const bridge = createProbeBridge(app, applyData, receipt => {
  receiptEl.textContent = JSON.stringify(receipt, null, 2);
});
app.ontoolinput = ({ arguments: args }) => bridge.setScope(args);
app.ontoolresult = result => {
  try {
    const data = unwrap(result);
    bridge.applyView(data);
    applyData(data);
  } catch (error) {
    statusEl.textContent = '面板错误：' + String(error?.message ?? error);
  }
};
try { await app.connect(); }
catch (error) { statusEl.textContent = 'NOA 连接失败：' + String(error?.message ?? error); }
</script>
</body></html>`;
}
