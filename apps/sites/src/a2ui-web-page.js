export const a2uiWebPage = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>NOA · 阿卡夏图书馆</title>
<style>
:root{color-scheme:dark;font-family:system-ui,sans-serif;background:#131120;color:#efecfa;--a2ui-color-primary:#b8a4f5;--a2ui-color-on-background:#efecfa}
*{box-sizing:border-box}body{margin:0}.noa-shell{max-width:760px;margin:auto;min-height:100dvh}
.noa-shell header{display:flex;align-items:center;justify-content:space-between;padding:16px 20px;border-bottom:1px solid #38304a;color:#cbbcf6}
.noa-shell main{padding:16px 16px calc(96px + env(safe-area-inset-bottom));overflow-wrap:anywhere}
.noa-scope{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:16px}
.noa-scope label{display:grid;gap:6px;font-size:12px;color:#c8badf}
.noa-scope select,.noa-shell nav button{font:inherit;min-height:44px;color:inherit;background:#211c32;border:1px solid #4a3c63;border-radius:10px;padding:8px;min-width:0;width:100%}
.noa-shell nav{position:fixed;bottom:0;left:50%;transform:translateX(-50%);width:min(100%,760px);display:flex;background:#1c1729;padding:8px 8px calc(8px + env(safe-area-inset-bottom));gap:6px;border-top:1px solid #514568}
.noa-shell nav button{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;font-size:12px;border:none;gap:3px}
.noa-shell nav button span{font-size:20px}.noa-shell nav button[aria-current]{background:#463562;color:#fff}
.noa-overlay{width:min(94vw,720px);max-height:85dvh;overflow:auto;color:inherit;background:#211c32;border:1px solid #65538a;border-radius:16px;padding:16px}.noa-overlay.drawer{position:fixed;inset:auto 0 0;margin:0 auto;width:min(100%,760px);border-radius:16px 16px 0 0;padding-bottom:calc(16px + env(safe-area-inset-bottom))}.noa-overlay::backdrop{background:#080611aa}a{color:#cbbcf6}
</style></head><body><div id="noa-root"></div><script>
${typeof NOA_BUNDLED_A2UI === 'string' ? NOA_BUNDLED_A2UI.replace(/<\/script/gi, '<\\/script')+';NoaA2uiHost.renderWebShell(document.getElementById("noa-root"));' : 'document.getElementById("noa-root").textContent="A2UI bundle missing";'}
</script></body></html>`;
