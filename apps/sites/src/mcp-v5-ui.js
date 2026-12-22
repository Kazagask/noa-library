// Bundled once, shared by Web and all MCP App hosts.
export const V5_BUILTIN_SOURCE = typeof NOA_BUNDLED_A2UI === 'string'
  ? NOA_BUNDLED_A2UI.replace(/<\/script/gi, '<\\/script') + '\nconst { renderV5Builtin } = NoaA2uiHost;'
  : 'function renderV5Builtin(app,data,root){root.textContent="A2UI bundle missing; build the Sites artifact.";}';
