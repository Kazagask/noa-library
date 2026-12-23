/**
 * MCP Apps host support for the NOA V5.1 A2UI host (CUTOVER-001).
 *
 * A2UI is the only business component protocol: exactly one UI resource
 * (`ui://noa/a2ui/v1.html`) is registered and every UI-capable tool binds to it.
 * The legacy V4 hosts (bridge verifier, dynamic HTML, interactive probe and the
 * REVIEW-006A experiment resources) are retired and never listed or readable.
 */
import { RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { a2uiMcpAppHtml, A2UI_MCP_APP_URI } from './mcp-a2ui-ui.js';

export const MCP_APP_SDK_VERSION = '2.0.4';
export const MCP_APP_A2UI_URI = A2UI_MCP_APP_URI;
export const MCP_APP_RESOURCE_URI = A2UI_MCP_APP_URI;
export const MCP_APP_MIME_TYPE = RESOURCE_MIME_TYPE;
export const MCP_APP_CDN_ORIGIN = 'https://esm.sh';

const resourceMeta = Object.freeze({
  prefersBorder: true,
  csp: {
    connectDomains: [],
    resourceDomains: [MCP_APP_CDN_ORIGIN]
  }
});

// The hosted document is self-contained; unbundled source loads the same SDK
// from the CSP-allowed CDN.
const appImport = typeof NOA_BUNDLED_APP_SDK === 'string'
  ? NOA_BUNDLED_APP_SDK.replace(/<\/script/gi, '<\\/script') + '\nconst { App } = NoaMcpAppSdk;'
  : 'import { App } from "https://esm.sh/@modelcontextprotocol/ext-apps@2.0.4";';

export const MCP_APP_RESOURCE = Object.freeze({
  uri: MCP_APP_A2UI_URI,
  name: 'noa-v5-a2ui-host',
  description: 'NOA V5.1 A2UI host: shared A2UI renderer over the official MCP Apps bridge (no arbitrary JS asset execution).',
  mimeType: MCP_APP_MIME_TYPE,
  _meta: { ui: resourceMeta }
});

export function listMcpAppResources() {
  return { resources: [MCP_APP_RESOURCE] };
}

// Pure function of NOA_UI_TIMING; cache both variants so repeated
// resources/read calls do not rebuild the document.
const hostHtmlCache = new Map();
export function readMcpAppResource(uri, env) {
  if (uri !== MCP_APP_A2UI_URI) return null;
  const uiTiming = env?.NOA_UI_TIMING === '1' || env?.NOA_UI_TIMING === 'true' || env?.NOA_UI_TIMING === true;
  const cacheKey = uiTiming ? '1' : '0';
  let html = hostHtmlCache.get(cacheKey);
  if (html === undefined) {
    html = a2uiMcpAppHtml(appImport, uiTiming);
    hostHtmlCache.set(cacheKey, html);
  }
  return { contents: [{ uri, mimeType: MCP_APP_MIME_TYPE, text: html, _meta: { ui: resourceMeta } }] };
}

export const MCP_APP_RESOURCE_URI_ENV = 'NOA_MCP_APP_RESOURCE_URI';

/** Legacy host selection is retired: UI tools always bind the single A2UI host. */
export function resolveMcpAppToolResourceUri() {
  return MCP_APP_A2UI_URI;
}

function appToolMeta() {
  const ui = { visibility: ['model', 'app'] };
  return {
    ui_view: { ui: { resourceUri: MCP_APP_A2UI_URI, ...ui }, 'openai/widgetAccessible': true },
    state_read: { ui, 'openai/widgetAccessible': true },
    worldline_manage: { ui, 'openai/widgetAccessible': true },
    action_execute: { ui, 'openai/widgetAccessible': true },
    action_manage: { ui, 'openai/widgetAccessible': true },
    a2ui_manage: { ui, 'openai/widgetAccessible': true },
    director_query: { ui, 'openai/widgetAccessible': true }
  };
}

export function decorateMcpAppTools(list) {
  const metaByTool = appToolMeta();
  return list.map(tool => {
    const meta = metaByTool[tool.name];
    return meta ? { ...tool, _meta: { ...(tool._meta ?? {}), ...structuredClone(meta) } } : tool;
  });
}

export const MCP_APP_SERVER_CAPABILITIES = Object.freeze({ tools: {}, resources: {} });
