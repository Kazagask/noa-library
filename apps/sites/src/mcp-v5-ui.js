// Bundled once, shared by Web and all MCP App hosts.
// The trailing global export lets module-script hosts (A2UI resource) reach the
// same renderer surface that classic-script hosts get from `var NoaA2uiHost`.
const EXPORT_GLOBAL = ';if(typeof globalThis!=="undefined"&&typeof NoaA2uiHost!=="undefined")globalThis.NoaA2uiHost=NoaA2uiHost;';
export const V5_BUILTIN_SOURCE = typeof NOA_BUNDLED_A2UI === 'string'
  ? NOA_BUNDLED_A2UI.replace(/<\/script/gi, '<\\/script') + '\nconst { renderV5Builtin, bootMcpApp } = NoaA2uiHost;' + EXPORT_GLOBAL
  : 'const renderV5Builtin = (app,data,root)=>{root.textContent="A2UI bundle missing; build the Sites artifact.";}; const bootMcpApp = async ()=>{ throw new Error("A2UI bundle missing; build the Sites artifact."); };';
