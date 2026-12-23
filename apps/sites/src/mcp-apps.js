/**
 * Minimal MCP Apps host support for the NOA V4 generic UI.
 *
 * Wire format constants come from the official @modelcontextprotocol/ext-apps
 * package. The host page loads the official App SDK from a pinned CDN build so
 * the UI uses the standard `ui/*` JSON-RPC bridge instead of a local RPC clone.
 */
import { V5_BUILTIN_SOURCE } from './mcp-v5-ui.js';
import { RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { dynamicMcpAppHtml } from './mcp-dynamic-ui.js';
import { interactiveMcpAppHtml, INTERACTIVE_HOST_URI } from './mcp-interactive-ui.js';
import { a2uiMcpAppHtml, A2UI_MCP_APP_URI } from './mcp-a2ui-ui.js';

export const MCP_APP_SDK_VERSION = '2.0.4';
export const MCP_APP_RESOURCE_URI = 'ui://noa/host/v1.html';
export const MCP_APP_DYNAMIC_URI = 'ui://noa/host/v2.html';
// NOA-V5.1 independent A2UI host. Legacy hosts remain registered for
// compatibility; deployments opt in explicitly via NOA_MCP_APP_RESOURCE_URI.
export const MCP_APP_A2UI_URI = A2UI_MCP_APP_URI;
// REVIEW-009A opt-in probe host. Never the default: existing v30 deployments
// keep their current resourceUri unless Sites explicitly sets the env below.
export const MCP_APP_INTERACTIVE_URI = INTERACTIVE_HOST_URI;
export const MCP_APP_MIME_TYPE = RESOURCE_MIME_TYPE;
export const MCP_APP_CDN_ORIGIN = 'https://esm.sh';

// Independent versioned URIs for the REVIEW-006A static-resource control
// experiment. They are registered in addition to the existing host resource;
// no business tool or host implementation is bound to them.
export const MCP_APP_EXPERIMENT_URIS = Object.freeze({
  static: 'ui://noa/experiment/static/v2.html',
  staticDomain: 'ui://noa/experiment/static-domain/v2.html',
  control: 'ui://noa/experiment/control/v2.html'
});
export const MCP_APP_DOMAIN_ENV = 'NOA_MCP_APP_DOMAIN';

const resourceMeta = Object.freeze({
  prefersBorder: true,
  csp: {
    connectDomains: [],
    resourceDomains: [MCP_APP_CDN_ORIGIN]
  }
});

// Hosted resources are self-contained like the verified private Quickstart.
// Unbundled source loads the same SDK from the existing CSP-allowed CDN.
const appImport = typeof NOA_BUNDLED_APP_SDK === 'string'
  ? NOA_BUNDLED_APP_SDK.replace(/<\/script/gi, '<\\/script') + '\nconst { App } = NoaMcpAppSdk;'
  : 'import { App } from "https://esm.sh/@modelcontextprotocol/ext-apps@2.0.4";';

const HOST_HTML_SOURCE = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>NOA V4 MCP App Host</title>
<style>
:root { color-scheme: light dark; font-family: system-ui, sans-serif; }
body { margin: 0; padding: 12px; }
button { padding: 8px 12px; cursor: pointer; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; background: rgba(127,127,127,.12); padding: 10px; border-radius: 8px; }
.muted { opacity: .72; font-size: 12px; }
</style>
</head>
<body>
<main>
  <h3>NOA V4 MCP App Bridge</h3>
  <div id="status" class="muted">Connecting to MCP Apps bridge…</div>
  <button id="refresh" disabled>Refresh read-only state</button>
  <pre id="out"></pre>
</main>
<script type="module">
${appImport}
${V5_BUILTIN_SOURCE}

let out = document.getElementById('out');
const status = document.getElementById('status');
const refresh = document.getElementById('refresh');
const app = new App({ name: 'noa-mcp-app-host', version: '1.0.0' }, {});
let scope = null;

const unwrap = result => {
  if (result?.structuredContent?.data !== undefined) return result.structuredContent;
  if (result?.structuredContent && typeof result.structuredContent === 'object') return { data: result.structuredContent };
  const text = result?.content?.find?.(entry => entry?.type === 'text')?.text;
  return text ? JSON.parse(text) : null;
};
const report = value => { const data=value?.data??value; if(['v5','a2ui'].includes(data?.builtin)){const panel=document.createElement('section');out.replaceWith(panel);out=panel;renderV5Builtin(app,data,panel);return;}out.textContent=JSON.stringify(value,null,2); };
const setStatus = (text, ok = false) => {
  status.textContent = text;
  status.dataset.state = ok ? 'ok' : 'pending';
};
const rememberScope = value => {
  const data = value?.data;
  const { campaignId, worldlineId } = data?.viewData?.receipt ?? {};
  const surface = data?.asset?.surface;
  if (!scope && campaignId && worldlineId && surface) scope = { campaignId, worldlineId, surface };
};

app.ontoolinput = params => {
  const args = params?.arguments ?? {};
  if (args.campaignId && args.worldlineId && args.surface) scope = {
    campaignId: args.campaignId, worldlineId: args.worldlineId, surface: args.surface
  };
};
app.ontoolresult = result => {
  const value = unwrap(result);
  rememberScope(value);
  report(value ?? result);
  refresh.disabled = !scope || Boolean(result?.isError);
  setStatus(result?.isError ? 'Read-only call failed' : 'Read-only call completed', !result?.isError);
};

try {
  await app.connect();
  const host = app.getHostVersion?.();
  const capabilities = app.getHostCapabilities?.() ?? {};
  setStatus('Bridge connected' + (host?.name ? ' to ' + host.name : '') + (capabilities.serverTools ? ' (server tools enabled)' : ''), true);
  refresh.disabled = !scope;
  refresh.addEventListener('click', async () => {
    if (!scope) { setStatus('Waiting for initial ui_view context'); return; }
    setStatus('Calling ui_view through MCP Apps bridge…');
    try {
      const result = await app.callServerTool({ name: 'ui_view', arguments: scope });
      const value = unwrap(result);
      rememberScope(value);
      report(value ?? result);
      setStatus(result?.isError ? 'ui_view failed' : 'ui_view completed', !result?.isError);
      if (!result?.isError && app.updateModelContext) {
        await app.updateModelContext({ content: [{ type: 'text', text:
          'NOA V4 read-only MCP App check: revision=' + (value?.data?.revision ?? 'unknown') +
          ', surface=' + scope.surface + ', campaignId=' + scope.campaignId }] });
      }
    } catch (error) {
      setStatus('Bridge call error: ' + String(error?.message ?? error));
      report({ error: String(error?.message ?? error) });
    }
  });
} catch (error) {
  setStatus('Bridge handshake failed: ' + String(error?.message ?? error));
  report({ error: String(error?.message ?? error) });
}
</script>
</body>
</html>`;
// Keep the embedded HTML byte-identical regardless of checkout line endings.
const HOST_HTML = HOST_HTML_SOURCE.replace(/\r\n/g, '\n');

// A and B have identical HTML and no business behavior. The host requires
// the SDK handshake even for a component whose visible content is static.
const STATIC_HTML_SOURCE = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>Hello NOA</title>
</head>
<body>
<p>Hello NOA</p>
<script type="module">
${appImport}
await new App({ name: 'noa-static-control', version: '1.0.0' }, {}).connect();
</script>
</body>
</html>`;
const STATIC_HTML = STATIC_HTML_SOURCE.replace(/\r\n/g, '\n');

function appDomain(env) {
  const raw = env?.[MCP_APP_DOMAIN_ENV];
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') return null;
  // The experiment requires the registered app domain, not a generated
  // widget sandbox origin.
  if (url.hostname === 'localhost' || url.hostname.endsWith('.localhost') ||
      url.hostname === 'web-sandbox.oaiusercontent.com' ||
      url.hostname.endsWith('.web-sandbox.oaiusercontent.com')) return null;
  return url.origin;
}

function metaWithDomain(domain) {
  return Object.freeze({ ...resourceMeta, domain });
}

function descriptor(uri, name, description, meta) {
  return Object.freeze({ uri, name, description, mimeType: MCP_APP_MIME_TYPE, _meta: { ui: meta } });
}

function contents(uri, text, meta) {
  return { contents: [{ uri, mimeType: MCP_APP_MIME_TYPE, text, _meta: { ui: meta } }] };
}

export const MCP_APP_RESOURCE = Object.freeze({
  uri: MCP_APP_RESOURCE_URI,
  name: 'noa-v4-mcp-app-host',
  description: 'Generic NOA V4 read-only MCP Apps bridge verifier.',
  mimeType: MCP_APP_MIME_TYPE,
  _meta: { ui: resourceMeta }
});

export function listMcpAppResources(env) {
  const domain = appDomain(env);
  const experiment = [
    descriptor(
      MCP_APP_EXPERIMENT_URIS.static,
      'noa-v4-mcp-app-static',
      'REVIEW-006A static control: plain HTML, unchanged metadata.',
      resourceMeta
    )
  ];
  if (domain) experiment.push(descriptor(
    MCP_APP_EXPERIMENT_URIS.staticDomain,
    'noa-v4-mcp-app-static-domain',
    'REVIEW-006A domain control: same plain HTML plus the registered app domain.',
    metaWithDomain(domain)
  ));
  experiment.push(descriptor(
    MCP_APP_EXPERIMENT_URIS.control,
    'noa-v4-mcp-app-control',
    'REVIEW-006A URI control: original HTML and metadata on a fresh URI.',
    resourceMeta
  ));
  return { resources: [MCP_APP_RESOURCE, ...experiment, descriptor(
    MCP_APP_DYNAMIC_URI, 'noa-v4-dynamic-ui', 'NOA authoritative UI asset and declared actions.', resourceMeta
  ), descriptor(
    MCP_APP_INTERACTIVE_URI, 'noa-v4-interactive-probe',
    'REVIEW-009A narrow-bridge host for NOA-authored interactive HTML/CSS/JS probe assets.', resourceMeta
  ), descriptor(
    MCP_APP_A2UI_URI, 'noa-v5-a2ui-host',
    'NOA V5.1 A2UI host: shared A2UI renderer over the official MCP Apps bridge (no arbitrary JS asset execution).', resourceMeta
  )] };
}

// Host documents are pure functions of (uri, NOA_UI_TIMING). Cache the two
// boolean variants per URI so repeated resources/read calls do not rebuild and
// re-serialize the same 10–15 KB document.
const hostHtmlCache = new Map();
function cachedHostHtml(uri, uiTiming, build) {
  const key = `${uri}|${uiTiming ? '1' : '0'}`;
  let html = hostHtmlCache.get(key);
  if (html === undefined) {
    html = build();
    hostHtmlCache.set(key, html);
  }
  return html;
}

export function readMcpAppResource(uri, env) {
  const uiTiming = env?.NOA_UI_TIMING === '1' || env?.NOA_UI_TIMING === 'true' || env?.NOA_UI_TIMING === true;
  if (uri === MCP_APP_DYNAMIC_URI)
    return contents(uri, cachedHostHtml(uri, uiTiming, () => dynamicMcpAppHtml(appImport, uiTiming)), resourceMeta);
  if (uri === MCP_APP_INTERACTIVE_URI)
    return contents(uri, cachedHostHtml(uri, uiTiming, () => interactiveMcpAppHtml(appImport, uiTiming)), resourceMeta);
  if (uri === MCP_APP_A2UI_URI)
    return contents(uri, cachedHostHtml(uri, uiTiming, () => a2uiMcpAppHtml(appImport, uiTiming)), resourceMeta);
  if (uri === MCP_APP_RESOURCE_URI) return contents(uri, HOST_HTML, resourceMeta);
  if (uri === MCP_APP_EXPERIMENT_URIS.static) return contents(uri, STATIC_HTML, resourceMeta);
  if (uri === MCP_APP_EXPERIMENT_URIS.control) return contents(uri, HOST_HTML, resourceMeta);
  if (uri === MCP_APP_EXPERIMENT_URIS.staticDomain) {
    const domain = appDomain(env);
    return domain ? contents(uri, STATIC_HTML, metaWithDomain(domain)) : null;
  }
  return null;
}

export const MCP_APP_RESOURCE_URI_ENV = 'NOA_MCP_APP_RESOURCE_URI';

export function resolveMcpAppToolResourceUri(env) {
  const raw = env?.[MCP_APP_RESOURCE_URI_ENV];
  if (typeof raw !== 'string' || !raw.trim()) return MCP_APP_RESOURCE_URI;
  const uri = raw.trim();
  const allowed = new Set([MCP_APP_RESOURCE_URI, MCP_APP_DYNAMIC_URI, MCP_APP_INTERACTIVE_URI,
    MCP_APP_A2UI_URI, ...Object.values(MCP_APP_EXPERIMENT_URIS)]);
  if (!allowed.has(uri)) return MCP_APP_RESOURCE_URI;
  // B is not registered without a real app domain; never advertise a resource
  // that resources/read would reject.
  if (uri === MCP_APP_EXPERIMENT_URIS.staticDomain && !appDomain(env)) return MCP_APP_RESOURCE_URI;
  return uri;
}

const NO_ENV_META_KEY = Object.freeze({});
const appToolMetaCache = new WeakMap();
function appToolMeta(env) {
  const cacheKey = env && typeof env === 'object' ? env : NO_ENV_META_KEY;
  const resourceUri = resolveMcpAppToolResourceUri(env);
  let byUri = appToolMetaCache.get(cacheKey);
  if (!byUri) {
    byUri = new Map();
    appToolMetaCache.set(cacheKey, byUri);
  }
  const cached = byUri.get(resourceUri);
  if (cached) return cached;
  const meta = {
    ui_view: {
      ui: { resourceUri, visibility: ['model', 'app'] },
      'openai/widgetAccessible': true
    },
    state_read: {ui:{visibility:['model','app']},'openai/widgetAccessible':true},
    state_commit: {ui:{visibility:['model','app']},'openai/widgetAccessible':true},
    worldline_manage: {ui:{visibility:['model','app']},'openai/widgetAccessible':true},
    action_execute: {
      ui: { visibility: ['model', 'app'] },
      'openai/widgetAccessible': true
    }
  };
  byUri.set(resourceUri, meta);
  return meta;
}

export function decorateMcpAppTools(list, env) {
  const metaByTool = appToolMeta(env);
  return list.map(tool => {
    const meta = metaByTool[tool.name];
    return meta ? { ...tool, _meta: { ...(tool._meta ?? {}), ...structuredClone(meta) } } : tool;
  });
}

export const MCP_APP_SERVER_CAPABILITIES = Object.freeze({ tools: {}, resources: {} });
