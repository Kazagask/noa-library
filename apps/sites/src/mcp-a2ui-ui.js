import { V5_BUILTIN_SOURCE } from './mcp-v5-ui.js';

/**
 * NOA-V5.1 independent A2UI MCP App host (ui://noa/a2ui/v1.html).
 *
 * This resource only adapts the official MCP Apps App SDK bridge to the same
 * bundled A2UI renderer used by the hosted Web shell. It deliberately carries
 * no business components and no template interpreter of its own, and it never
 * executes arbitrary legacy HTML/JS assets.
 *
 * The document renders a visible boot line and catches both module-load and
 * handshake errors in-page, so an initialisation failure never becomes a blank
 * frame. Built artifacts inline the pinned App SDK and the shared A2UI bundle.
 */
export const A2UI_MCP_APP_URI = 'ui://noa/a2ui/v1.html';

export function a2uiMcpAppHtml(appImport) {
  const bundled = !/^\s*import\s/.test(appImport);
  const importPreamble = bundled ? '' : appImport + '\n';
  // Bundled SDK and A2UI source sit at module top level (same layout as the
  // legacy v1/v2/v3 hosts); the async bootstrap only wires the bridge.
  const sdkBootstrap = bundled ? appImport + '\n' : '';
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="noa-mcp-resource" content="${A2UI_MCP_APP_URI}">
<title>NOA · A2UI</title>
<style>
/* Boot/failure fallback only: these two states render before (or instead of)
   the shared NOA UI Kit stylesheet, so they carry their own token mirrors. */
:root{color-scheme:dark;--noa-boot-fg:#bdb5df;--noa-boot-bg:#1b1536;--noa-boot-danger:#ff9aa6}
@media (prefers-color-scheme:light){:root{color-scheme:light;--noa-boot-fg:#4f4a7a;--noa-boot-bg:#ffffff;--noa-boot-danger:#a82f44}}
html,body{margin:0;padding:0;background:transparent}
body{font-family:system-ui,-apple-system,"PingFang SC","Hiragino Sans GB","Noto Sans SC",sans-serif}
#noa-mcp-root{min-height:1px}
.noa-boot{margin:0;padding:12px;font-size:13px;line-height:1.5;color:var(--noa-boot-fg)}
.noa-mcp-fallback{margin:0;padding:12px;border:1px solid color-mix(in srgb,var(--noa-boot-danger) 55%,transparent);border-radius:16px;color:var(--noa-boot-danger);background:var(--noa-boot-bg);font-size:13px;line-height:1.5;overflow-wrap:anywhere}
</style>
</head>
<body>
<div id="noa-mcp-root" data-noa-mcp-phase="booting" data-noa-resource-uri="${A2UI_MCP_APP_URI}"><p class="noa-boot" role="status">正在加载 NOA A2UI…</p></div>
<script>
window.__noaMcpFail=function(message){var root=document.getElementById('noa-mcp-root');if(!root)return;root.setAttribute('data-noa-mcp-phase','fallback');var p=document.createElement('p');p.className='noa-mcp-fallback';p.setAttribute('role','alert');p.textContent='A2UI 宿主加载失败：'+String(message||'未知错误');root.replaceChildren(p);};
window.addEventListener('error',function(event){var root=document.getElementById('noa-mcp-root');if(root&&root.getAttribute('data-noa-mcp-phase')==='booting')window.__noaMcpFail(event.message||'脚本错误');});
window.addEventListener('unhandledrejection',function(event){var root=document.getElementById('noa-mcp-root');if(root&&root.getAttribute('data-noa-mcp-phase')==='booting')window.__noaMcpFail(event.reason&&event.reason.message||String(event.reason||'未处理异常'));});
</script>
<script type="module">
${importPreamble}${sdkBootstrap}${V5_BUILTIN_SOURCE}
(async function(){
  var root=document.getElementById('noa-mcp-root');
  try{
    if(typeof App!=='function'||typeof bootMcpApp!=='function'||typeof globalThis.NoaA2uiHost!=='object')throw new Error('A2UI bundle missing');
    var app=new App({name:'noa-a2ui-mcp-host',version:'5.1.0'},{});
    await bootMcpApp(app,root);
  }catch(error){
    window.__noaMcpFail&&window.__noaMcpFail(error&&error.message?error.message:String(error));
  }
})();
</script>
</body>
</html>`;
}
