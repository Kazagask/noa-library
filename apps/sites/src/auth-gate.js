/**
 * Browser access gate for the independent bearer-authenticated deployment.
 *
 * The page itself carries no business data. It validates a candidate token
 * against POST /api/auth, keeps it in sessionStorage (never in the URL), then
 * fetches the protected shell with the Authorization header and replaces the
 * document. Every subsequent /api/tools call from the shell re-sends the same
 * header; a 401 clears the stored token.
 */
export const authGateHtml = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>NOA · 访问验证</title>
<style>
:root{color-scheme:dark;font-family:system-ui,sans-serif;background:#131120;color:#efecfa}
body{margin:0;display:grid;min-height:100dvh;place-items:center;padding:20px;box-sizing:border-box}
.noa-gate{width:min(100%,420px);background:#1c1729;border:1px solid #514568;border-radius:16px;padding:22px}
h1{font-size:18px;margin:0 0 8px;color:#cbbcf6}p{margin:0 0 14px;font-size:13px;line-height:1.6;color:#c8badf}
form{display:grid;gap:10px}input,button{font:inherit;min-height:44px;border-radius:10px;padding:10px 12px;box-sizing:border-box}
input{color:inherit;background:#211c32;border:1px solid #4a3c63}button{color:#1a1330;background:#b8a4f5;border:none;font-weight:600}
#m{min-height:20px;margin:12px 0 0;font-size:12px;color:#ff92a0}
</style></head><body>
<main class="noa-gate">
<h1>NOA · 访问验证</h1>
<p>这是受访问令牌保护的私人部署。请输入访问令牌；令牌仅保存在当前标签页，不会写入地址栏。</p>
<form id="f"><input id="t" type="password" autocomplete="off" spellcheck="false" placeholder="访问令牌" required><button type="submit">进入</button></form>
<p id="m" role="alert"></p>
</main>
<script>
(function(){
  var f=document.getElementById('f'),t=document.getElementById('t'),m=document.getElementById('m');
  function msg(text){m.textContent=text||'';}
  function enter(token){
    msg('正在验证…');
    fetch('/api/auth',{method:'POST',headers:{Authorization:'Bearer '+token}}).then(function(r){
      return r.json().catch(function(){return {};}).then(function(j){return {ok:r.ok,j:j};});
    }).then(function(res){
      if(!res.ok){msg((res.j&&res.j.error)||'访问令牌无效');return null;}
      try{sessionStorage.setItem('noa.token',token);}catch(e){}
      return fetch(location.pathname,{headers:{Authorization:'Bearer '+token}}).then(function(r){
        if(!r.ok)throw new Error('页面加载失败 HTTP '+r.status);
        return r.text();
      }).then(function(html){document.open();document.write(html);document.close();});
    }).catch(function(e){msg('验证失败：'+String(e&&e.message||e));});
  }
  f.addEventListener('submit',function(ev){ev.preventDefault();var v=t.value.trim();if(v)enter(v);});
  var saved=null;try{saved=sessionStorage.getItem('noa.token');}catch(e){}
  if(saved){enter(saved);}
})();
</script>
</body></html>`;
