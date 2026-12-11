/**
 * Minimal MCP Apps host support for the NOA V4 generic UI.
 *
 * Wire format constants come from the official @modelcontextprotocol/ext-apps
 * package. The host page loads the official App SDK from a pinned CDN build so
 * the UI uses the standard `ui/*` JSON-RPC bridge instead of a local RPC clone.
 */
import { RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';

export const MCP_APP_SDK_VERSION = '2.0.4';
export const MCP_APP_RESOURCE_URI = 'ui://noa/host/v1.html';
export const MCP_APP_MIME_TYPE = RESOURCE_MIME_TYPE;
export const MCP_APP_CDN_ORIGIN = 'https://esm.sh';

const resourceMeta = Object.freeze({
  prefersBorder: true,
  csp: {
    connectDomains: [],
    resourceDomains: [MCP_APP_CDN_ORIGIN]
  }
});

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
import { App } from "https://esm.sh/@modelcontextprotocol/ext-apps@2.0.4";

const out = document.getElementById('out');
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
const report = value => { out.textContent = JSON.stringify(value, null, 2); };
const setStatus = (text, ok = false) => {
  status.textContent = text;
  status.dataset.state = ok ? 'ok' : 'pending';
};
const rememberScope = value => {
  const receipt = value?.data?.receipt ?? value?.receipt;
  const asset = value?.data?.asset ?? value?.asset;
  if (!scope && receipt && asset) scope = {
    campaignId: receipt.campaignId,
    worldlineId: receipt.worldlineId,
    surface: asset.surface
  };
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

export const MCP_APP_RESOURCE = Object.freeze({
  uri: MCP_APP_RESOURCE_URI,
  name: 'noa-v4-mcp-app-host',
  description: 'Generic NOA V4 read-only MCP Apps bridge verifier.',
  mimeType: MCP_APP_MIME_TYPE,
  _meta: { ui: resourceMeta }
});

export function listMcpAppResources() {
  return { resources: [MCP_APP_RESOURCE] };
}

export function readMcpAppResource(uri) {
  if (uri !== MCP_APP_RESOURCE_URI) return null;
  return {
    contents: [{
      uri: MCP_APP_RESOURCE_URI,
      mimeType: MCP_APP_MIME_TYPE,
      text: HOST_HTML,
      _meta: { ui: resourceMeta }
    }]
  };
}

const appToolMeta = {
  ui_view: {
    ui: { resourceUri: MCP_APP_RESOURCE_URI, visibility: ['model', 'app'] },
    'ui/resourceUri': MCP_APP_RESOURCE_URI,
    'openai/outputTemplate': MCP_APP_RESOURCE_URI,
    'openai/widgetAccessible': true
  },
  action_execute: {
    ui: { visibility: ['model', 'app'] },
    'openai/widgetAccessible': true
  }
};

export function decorateMcpAppTools(list) {
  return list.map(tool => {
    const meta = appToolMeta[tool.name];
    return meta ? { ...tool, _meta: { ...(tool._meta ?? {}), ...structuredClone(meta) } } : tool;
  });
}

export const MCP_APP_SERVER_CAPABILITIES = Object.freeze({ tools: {}, resources: {} });
