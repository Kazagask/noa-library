// UI assets contain presentation data only. The host renders allowlisted
// markup and converts declared intents into existing MCP tool calls.
export function dynamicMcpAppHtml(appImport) {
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
<div id="toolbar"><button id="refresh" disabled>刷新权威状态</button></div>
<p id="status" role="status">正在连接 NOA…</p>
</main>
<script type="module">
${appImport}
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

function resultData(result) {
  const structured = result?.structuredContent;
  const text = result?.content?.find(item => item.type === 'text')?.text;
  const fallback = !structured && text ? JSON.parse(text) : null;
  if (result?.isError || structured?.ok === false || fallback?.ok === false)
    throw new Error(structured?.message ?? fallback?.message ?? 'NOA 调用失败');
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
    const intents = (data.asset.actions ?? []).filter(intent =>
      !allowedActions || allowedActions.has(intent.id) || allowedActions.has(intent.actionId));
    for (const intent of intents) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = intent.label || intent.id;
      button.addEventListener('click', () => run(intent));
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
  refresh.disabled = busy || !scope || historical;
  for (const button of actions.querySelectorAll('button')) button.disabled = busy || !Number.isSafeInteger(revision);
}

async function view(receiptId) {
  const args = receiptId ? { ...scope, receiptId } : scope;
  return resultData(await app.callServerTool({name:'ui_view',arguments:args}));
}

async function run(intent) {
  if (busy || historical || !scope || !Number.isSafeInteger(revision)) return;
  busy = true;
  updateControls();
  let committedRevision;
  try {
    if (!intent) render(await view());
    else {
      const { campaignId, worldlineId } = scope;
      const args = {campaignId, worldlineId, actionId:intent.actionId, params:intent.params ?? {},
        expectedRevision:revision, idempotencyKey:'mcp-ui-' + crypto.randomUUID()};
      status.textContent = '正在执行操作…';
      const result = resultData(await app.callServerTool({name:'action_execute',arguments:args}));
      if (!result?.receipt?.id || !Number.isSafeInteger(result.receipt.appliedRevision))
        throw new Error('操作未返回有效的权威回执');
      committedRevision = result.receipt.appliedRevision;
      render(await view(result.receipt.id));
    }
  } catch (error) {
    if (intent) revision = undefined;
    const prefix = committedRevision === undefined ? '操作未确认' : '已提交 R' + committedRevision + '，刷新失败';
    status.textContent = (intent ? prefix : '刷新失败') + '：' + String(error?.message ?? error);
  } finally {
    busy = false;
    updateControls();
  }
}

app.ontoolinput = ({arguments: args}) => {
  historical = Boolean(args?.receiptId);
  if (args?.campaignId && args?.worldlineId && args?.surface) {
    const { campaignId, worldlineId, surface } = args;
    scope = { campaignId, worldlineId, surface };
  }
};
app.ontoolresult = result => {
  try { render(resultData(result)); }
  catch (error) { status.textContent = String(error?.message ?? error); }
};
refresh.addEventListener('click', () => run());
try { await app.connect(); }
catch (error) { status.textContent = 'NOA 连接失败：' + String(error?.message ?? error); }
</script>
</body></html>`;
}
