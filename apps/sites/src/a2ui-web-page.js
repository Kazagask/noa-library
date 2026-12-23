// Hosted Web shell document. The ONLY inline CSS kept here is the pre-paint
// boot backdrop (visible before the bundled NOA UI Kit CSS is injected); all
// component and layout styling comes from the shared design system.
export const a2uiWebPage = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>NOA · 阿卡夏图书馆</title>
<style>
:root{color-scheme:dark}
@media (prefers-color-scheme:light){:root{color-scheme:light}}
html,body{margin:0;padding:0}
</style>
<script>
(function(){try{var p=localStorage.getItem("noa.theme");var light=p==="daybreak"||p==="light"?true:p==="starlight"||p==="dark"?false:matchMedia("(prefers-color-scheme: light)").matches;var d=document.documentElement;d.style.colorScheme=light?"light":"dark";d.style.background=light?"#f4f6fc":"#0a0717";}catch(e){}})();
</script></head><body><div id="noa-root"></div><script>
${typeof NOA_BUNDLED_A2UI === 'string' ? NOA_BUNDLED_A2UI.replace(/<\/script/gi, '<\\/script')+';NoaA2uiHost.renderWebShell(document.getElementById("noa-root"));' : 'document.getElementById("noa-root").textContent="A2UI bundle missing";'}
</script></body></html>`;
