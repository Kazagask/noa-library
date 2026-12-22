import { V5_BUILTIN_SOURCE } from './mcp-v5-ui.js';
export const page = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>NOA Library · 阿卡夏图书馆</title>
<style>
:root{color-scheme:dark;--bg:#101315;--panel:#181d20;--line:#303a3e;--text:#eff0e8;--muted:#aebcb9;--accent:#dbcf99;--green:#a9d4bc;font-family:system-ui,"PingFang SC","Microsoft YaHei",sans-serif}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text)}.layout{max-width:1440px;margin:auto;display:grid;grid-template-columns:240px 1fr;min-height:100vh}aside{border-right:1px solid var(--line);padding:34px 22px;background:#121719}main{padding:42px clamp(20px,5vw,68px);min-width:0}.brand{font-family:Georgia,serif;font-size:24px;color:var(--accent);margin:0 0 5px;white-space:nowrap}.subtitle,.muted{color:var(--muted)}.subtitle{font-size:14px;margin:0 0 34px}nav{display:grid;gap:6px}button,select,input,textarea{font:inherit;color:inherit;background:#13181b;border:1px solid var(--line);border-radius:7px;padding:9px 12px;min-width:0}button{cursor:pointer;font-size:14px}button:hover,button:focus-visible,nav button[aria-selected=true]{border-color:#857954;color:var(--accent)}button.primary{background:var(--accent);color:#242117;border-color:var(--accent);font-weight:650}nav button{text-align:left;border-color:transparent;background:transparent}h1{margin:0;font-size:32px;font-weight:600;letter-spacing:.015em}h2{font-size:19px;margin:0 0 15px}h3{font-size:15px;margin:0 0 10px}.header{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:24px}.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:16px 0}.card{border:1px solid var(--line);border-radius:10px;background:var(--panel);padding:20px;margin-bottom:12px}.grid .card{margin:0}.value{color:var(--green);overflow-wrap:anywhere}.row{display:flex;flex-wrap:wrap;align-items:end;gap:10px;margin:12px 0}label{display:grid;gap:5px;color:var(--muted);font-size:14px}textarea{width:100%;min-height:260px;font-family:ui-monospace,monospace;font-size:14px}pre{padding:14px;background:#111618;border:1px solid var(--line);overflow:auto;max-height:500px;white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.6 ui-monospace,monospace}p{line-height:1.55}#notice{min-height:26px;margin:0 0 8px;color:var(--accent)}#notice.error{color:#ffabab}.tag{font-size:14px;color:var(--muted);margin-top:24px}.log{padding:8px 0;border-bottom:1px solid var(--line);overflow-wrap:anywhere}summary{cursor:pointer}#backup .row>*{max-width:100%}#backup button{min-height:44px}#export-campaign{max-width:100%;width:100%}#export-file{display:block;color:var(--accent);overflow-wrap:anywhere;padding:12px 0}#export-file[hidden]{display:none}#export-progress{overflow-wrap:anywhere}
.v5-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.v5-grid .card{margin:0}.v5-entry{display:block;width:100%;margin:4px 0;text-align:left}.v5-value{font-family:ui-monospace,monospace;overflow-wrap:anywhere}
@media(max-width:780px){.layout{display:block}aside{border-right:0;border-bottom:1px solid var(--line);padding:16px}.subtitle{margin-bottom:10px}nav{display:flex;flex-wrap:wrap}main{padding:22px 16px}.grid,.v5-grid{grid-template-columns:1fr}.header{align-items:start}}
</style></head>
<body><div class="layout"><aside><p class="brand">NOA Library</p><p class="subtitle">阿卡夏图书馆</p><nav aria-label="管理功能">
<button data-tab="overview" aria-selected="true">当前存档</button><button data-tab="persona" aria-selected="false">开发者模式</button><button data-tab="campaign" aria-selected="false">Campaign 与世界线</button><button data-tab="v5" aria-selected="false">V5 世界大卡</button><button data-tab="graph" aria-selected="false">图谱记忆</button><button data-tab="logs" aria-selected="false">执行记录与回执</button><button data-tab="backup" aria-selected="false">导入、备份与恢复</button></nav><p class="tag">仅所有者可访问</p></aside>
<main><div class="header"><h1 id="title">当前存档</h1><button id="refresh">重新加载</button></div><div role="status" id="notice"></div><button id="copy-diagnostic" hidden>复制诊断</button> <a id="sign-in" href="/signin-with-chatgpt?return_to=%2F" target="_top" hidden>重新登录站点</a>
<section id="overview"><div class="grid"><article class="card"><h3>Worker</h3><div class="value" id="worker">检查中</div></article><article class="card"><h3>D1 数据库</h3><div class="value" id="database">检查中</div></article><article class="card"><h3>MCP</h3><div class="value" id="mcp">检查中</div></article></div><article class="card"><h2>当前存档</h2><p id="active" class="muted"></p><p id="revisions"></p></article><div class="grid" id="dashboard">
<article class="card"><h3>人物</h3><p id="dash-actor"></p></article>
<article class="card"><h3>记忆</h3><p id="dash-memory"></p><button data-go="graph">查询记忆</button></article>
<article class="card"><h3>认知图谱</h3><p id="dash-graph"></p><button data-go="graph">浏览关系</button></article>
<article class="card"><h3>科研</h3><p id="dash-research"></p></article>
<article class="card"><h3>时间轴</h3><p id="dash-clock"></p><button data-go="logs">查看事件</button></article>
<article class="card"><h3>存档管理</h3><p>切换 Campaign、世界线或保存快照。</p><button data-go="campaign">管理存档</button></article></div></section>
<section id="persona" hidden><article class="card"><h2>合成 DEMO 验证</h2><p class="muted">在独立的 D1 测试档案中验证读写、冲突、认知权限和回执。测试结束后清理测试档案。</p><button id="diagnostics" class="primary">运行验证</button><div id="checks"></div></article><article class="card"><h2>诺娅人格</h2><label>档案 JSON<textarea id="profile" spellcheck="false"></textarea></label><div class="row"><button class="primary" id="save-profile">保存档案</button></div></article><article class="card"><h2>事务提交</h2><p class="muted">使用存档管理中选中的 Campaign 和世界线。读取最新版本后为本次内容保留事务键，重试沿用原键。</p><label>事务 JSON<textarea id="transaction" spellcheck="false" placeholder='{"statePatch":{"research":{"active_count":1}}}'></textarea></label><button id="commit-transaction">提交事务</button><div id="transaction-result"></div></article></section>
<section id="campaign" hidden><article class="card"><h2>Campaign 与世界线</h2><div class="row"><label>世界<select id="world-id"></select></label><label>Campaign<select id="campaign-id"></select></label><label>世界线<select id="line-id"></select></label><button class="primary" id="activate">设为当前存档</button></div><div class="row"><label>目标世界线<input id="fork-id" placeholder="wl-alternate"></label><button id="fork">从所选世界线分叉</button></div></article><article class="card"><h2>世界线快照</h2><div class="row"><label>快照标签<input id="checkpoint-label" placeholder="分叉前"></label><button id="checkpoint">保存快照</button></div><div class="row"><label>选择快照<select id="checkpoint-id"></select></label><button id="restore-checkpoint">恢复所选快照</button></div></article></section>
<section id="v5" hidden><article class="card"><h2>世界大卡（渐进展开）</h2><p class="muted">与 MCP 共用同一套工具语义；只读取元数据与入口，不装配完整世界书或世界状态。</p><div class="row"><button id="v5-worlds" class="primary">世界列表</button><button id="v5-catalog">设定目录</button><button id="v5-lines">世界线列表</button></div><div id="v5-world-list"></div><div id="v5-world-card"></div><div id="v5-setting-catalog"></div><div id="v5-worldline-list"></div><div id="v5-worldline-card"></div></article>
<article class="card"><h2>V5 业务富卡片</h2><div class="row"><label>分区<select id="v5-section"><option value="actors">人物</option><option value="factions">势力</option><option value="spaces">空间</option><option value="noa">导演规则</option><option value="clocks">时间轴</option><option value="schedules">调度</option></select></label><label>记录 ID<input id="v5-id" placeholder="actor.a"></label><button id="v5-load-card" class="primary">读取卡片</button></div><div id="v5-card"></div><div class="row"><label>字段路径<input id="v5-path" placeholder="/name"></label><button id="v5-load-value">按需读取字段</button></div><div id="v5-value"></div><div class="row"><label>编辑路径<input id="v5-edit-path" placeholder="/name"></label><label>新值 JSON<input id="v5-edit-value" placeholder="&quot;新名称&quot;"></label><button id="v5-save" class="primary">提交单字段</button></div><p class="muted">只提交明确路径；不提供整卡保存。冲突时自动回读最新版本，不静默覆盖。</p><div id="v5-edit-result"></div></article></section>
<section id="graph" hidden><article class="card"><h2>记忆查询</h2><div class="row"><label>角色视角<input id="viewer" placeholder="自动选择主视角，或输入 gm"></label><label>查询模式<select id="mode"><option value="recall">检索</option><option value="traverse">多跳</option></select></label><label>关键词或起始实体<input id="query" placeholder="person.player"></label><label>跳数<input id="hops" type="number" min="1" max="4" value="2"></label><label><span>包含角色信念</span><input type="checkbox" id="belief"></label><button id="search" class="primary">查询</button></div><div id="graph-result"></div></article></section>
<section id="logs" hidden><article class="card"><h2>执行回执</h2><div id="receipts"></div></article><article class="card"><h2>审计记录</h2><div id="events"></div></article></section>
<section id="backup" hidden><article class="card"><h2>Campaign 存档导出</h2><p class="muted">从当前权威导出所选 Campaign 的所有世界线、状态、图谱及快照。不会切换当前存档。</p><label>选择 Campaign<select id="export-campaign"><option value="">正在加载…</option></select></label><p class="muted" id="export-source"></p><div class="row"><button id="export-refresh">刷新列表</button><button id="export-json" disabled>导出 JSON</button><button id="export-jsonl" disabled>导出 JSONL</button></div><div class="row"><button id="export-actions" disabled>导出所选 Action / UI</button><button id="export-actions-all" disabled>导出全部 Action / UI</button></div><p class="muted">包含 Program 源码、配置、HTML 资产、所有已发布版本及激活指针；用于迁移，不执行 Action。</p><div id="campaign-export-result"></div><div class="row"><label>选择导入文件<input type="file" id="import-file" accept=".json,.jsonl"></label><button id="import">导入 Campaign</button></div></article><article class="card"><h2>全库逻辑归档</h2><p class="muted">包括人格、Campaign、世界线、快照、审计和回执。V3 逻辑归档不等同物理数据库备份，不包含 Action 发布定义及 UI 资产；不支持通过下方旧版恢复按钮导入。</p><button id="backup-download" disabled>准备归档</button><div id="archive-export-result"><p id="export-progress" role="status" aria-live="polite"></p><a id="export-file" hidden>下载已准备好的文件</a></div><div class="row"><label>备份文件<input type="file" id="backup-file" accept=".json"></label><button id="restore-backup">恢复备份</button></div></article></section>
</main></div><script>
${V5_BUILTIN_SOURCE}
const el=id=>document.getElementById(id);
const pretty=value=>JSON.stringify(value,null,2);
let data, lastDiagnostic, pendingTransaction, exportCatalog, exportBusy=false, exportUrl;
async function fetchJson(path,body){
 const headers={accept:'application/json'};
 if(body!==undefined)headers['content-type']='application/json';
 const response=await fetch(path,{headers,credentials:'same-origin',redirect:'manual',
   ...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)})});
 const status=response.status;
 if(response.type==='opaqueredirect'||status===401||status===403){
   throw Object.assign(Error(status===403?'站点拒绝访问，请确认使用所有者账号。':'站点会话已失效，请重新登录。'),
     {code:status===403?'access_denied':'sign_in_required',status,path});
 }
 let result;
 try { result=await response.json(); }
 catch { throw Object.assign(Error('后台接口返回了无法解析的响应。'),{code:'invalid_response',status,path}); }
 if(!response.ok)throw Object.assign(Error(result.error||'请求失败'),{code:result.code,status,path,details:result.details});
 return result;
}
const admin=(action,params={})=>fetchJson('/api/admin',{action,...params});
async function tool(name,args={}){
 const reply=await fetchJson('/api/tools',{name,arguments:args});
 if(!reply.ok)throw Object.assign(Error(reply.message),{code:reply.code,details:reply.details,path:'/api/tools'});
 return reply.data;
}
function notice(message,error=false){el('notice').textContent=message;el('notice').className=error?'error':'';}
function showError(error){
 lastDiagnostic={time:new Date().toISOString(),code:error.code||'client_error',status:error.status,path:error.path,message:error.message,scope:data?.active,details:error.details};
 notice(error.message+' · '+lastDiagnostic.code,true);el('copy-diagnostic').hidden=false;el('sign-in').hidden=!['sign_in_required','access_denied'].includes(lastDiagnostic.code);
}
function click(id,fn){el(id).onclick=async()=>{el(id).disabled=true;notice('');try{await fn()}catch(error){showError(error)}finally{el(id).disabled=false}};}
function output(target,value){const pre=document.createElement('pre');pre.textContent=pretty(value);target.replaceChildren(pre);}
function options(id,items,selected){
 el(id).replaceChildren(...items.map(([value,label])=>new Option(label,value,false,value===selected)));
}
function selection(){return {campaignId:el('campaign-id').value,worldlineId:el('line-id').value}}
function checkpoints(){
 const {campaignId,worldlineId}=selection();
 options('checkpoint-id',data.checkpoints.filter(cp=>cp.campaignId===campaignId&&cp.worldlineId===worldlineId).map(cp=>[cp.id,cp.label+' · '+cp.createdAt]));
}
function worlds(){
 const active=data.campaigns.find(c=>c.id===data.active.campaignId);
 options('world-id',[...new Set(data.campaigns.map(c=>c.worldId))].map(world=>[world,world]),active?.worldId);
 campaigns();
}
function campaigns(){
 const entries=data.campaigns.filter(c=>c.worldId===el('world-id').value);
 options('campaign-id',entries.map(c=>[c.id,c.title+' · '+c.id]),data.active.campaignId);lines();
}
function lines(){
 const campaign=data.campaigns.find(item=>item.id===el('campaign-id').value);
 options('line-id',campaign.lines.map(line=>[line,line]),data.active.campaignId===campaign.id?data.active.worldlineId:campaign.lines[0]);checkpoints();
}
function logs(id,items,label){
 const target=el(id);target.replaceChildren();
 if(!items.length){target.textContent='暂无记录';return;}
 for(const row of items){const details=document.createElement('details');details.className='log';const summary=document.createElement('summary');summary.textContent=label(row);const pre=document.createElement('pre');pre.textContent=pretty(row);details.append(summary,pre);target.append(details)}
}
async function load(){
 const [health,overview,state]=await Promise.all([fetchJson('/api/health'),admin('overview'),tool('state_read')]);
 data=overview;
 el('worker').textContent=health.worker==='ready'?'正常':health.worker;
 el('database').textContent=health.database==='ready'?'已连接':health.database;
 el('mcp').textContent=health.tools+' 个工具 · '+health.mcpProtocol;
 el('active').textContent=data.active.campaignId+' / '+data.active.worldlineId;
 el('revisions').textContent='状态 revision '+state.revision+' · 记忆 revision '+state.memoryRevision+' · 档案版本 '+data.version;
 el('profile').value=pretty(data.persona);
 worlds();
 const actor=state.state.actors.xiao_yan??Object.values(state.state.actors)[0];
 const art=actor?.main_art;
 el('dash-actor').textContent=[actor?.name,actor?.realm?.stage,art?.mutations?.at(-1)?.name].filter(Boolean).join(' · ')||'暂无人物';
 el('dash-clock').textContent=state.state.clock.date??(state.state.clock.elapsedMinutes==null?'日期未定':'自 '+state.state.clock.anchor+' 起 '+state.state.clock.elapsedMinutes+' 分钟 · 绝对日期未定');
 const scope=data.active;
 const [boot,graph,research]=await Promise.allSettled([
   tool('session_bootstrap',scope),
   tool('memory_traverse',{...scope,start:actor?.id??Object.keys(state.state.actors)[0],viewer:'gm',hops:2}),
   tool('state_read',{...scope,section:'research'})
 ]);
 el('dash-memory').textContent=boot.value?.memory?.[0]?.title??'暂无近期记忆';
 el('dash-graph').textContent=graph.value?graph.value.nodes.length+' 个节点 · '+graph.value.edges.length+' 条关系':'查看图谱';
 const project=research.value?.section?.projects?.find(row=>row.id==='EVOLUTION');
 el('dash-research').textContent=project?project.name+' · '+(project.session_status??project.status):'暂无科研分片';
 logs('receipts',data.receipts,r=>r.receipt.op+' · '+r.receipt.id+' · '+r.receipt.status);
 logs('events',data.events,r=>(r.op||r.type||'事件')+' · '+(r.at||''));
}
async function update(action,params){await admin(action,{expectedVersion:data.version,...params});await load();notice('已保存至 D1。');}
function setExportControls(){
 const selected=Boolean(exportCatalog&&el('export-campaign').value);
 el('export-json').disabled=exportBusy||!selected;el('export-jsonl').disabled=exportBusy||!selected;
 el('export-actions').disabled=exportBusy||!selected||exportCatalog?.source!=='v3-authority';el('export-actions-all').disabled=exportBusy||exportCatalog?.source!=='v3-authority';
 el('backup-download').disabled=exportBusy||!exportCatalog;el('export-refresh').disabled=exportBusy;el('export-campaign').disabled=exportBusy;
}
function exportStatus(message){el('export-progress').textContent=message;}
async function loadExportCatalog(){
 const previous=el('export-campaign').value;
 exportCatalog=null;setExportControls();el('export-source').textContent='正在从权威读取 Campaign…';
 try{
  const catalog=await admin('export_catalog');
  if(!Array.isArray(catalog.campaigns))throw Error('导出目录无效');
  exportCatalog=catalog;
  options('export-campaign',catalog.campaigns.map(c=>[c.id,(c.title||c.id)+' · '+c.id+' · '+(c.worldlines||[]).length+' 条世界线']),previous||catalog.active?.campaignId);
  el('export-source').textContent=(catalog.source==='v3-authority'?'V3 当前权威':'旧版权威')+' · '+catalog.campaigns.length+' 个 Campaign';
 }catch(error){el('export-source').textContent='读取失败：'+error.message;showError(error);}
 finally{setExportControls();}
}
function prepareDownload(name,parts,type){
 if(exportUrl)URL.revokeObjectURL(exportUrl);
 exportUrl=URL.createObjectURL(new Blob(parts,{type}));
 const link=el('export-file');link.href=exportUrl;link.download=name;link.textContent='下载 '+name;link.hidden=false;
 exportStatus('文件已准备好，请点击下方链接保存到设备。');link.focus();link.scrollIntoView({block:'nearest'});
}
function exportRun(fn,target='campaign-export-result'){return async()=>{
 if(exportBusy)return;exportBusy=true;setExportControls();
 el(target).append(el('export-progress'),el('export-file'));
 if(exportUrl){URL.revokeObjectURL(exportUrl);exportUrl=null;}el('export-file').hidden=true;
 try{await fn();}catch(error){exportStatus('导出失败：'+error.message+' · '+(error.code||'client_error'));showError(error);}
 finally{exportBusy=false;setExportControls();}
};}
async function exportCampaign(jsonl){
 const campaignId=el('export-campaign').value;
 if(!campaignId)throw Error('请先选择 Campaign');
 exportStatus('正在准备 '+campaignId+' 的完整存档…');
 const bundle=await admin('export',{campaignId});
 if(bundle.campaignId!==campaignId||bundle.format!=='noa-bundle'||!bundle.snapshots||(exportCatalog.source==='v3-authority'&&bundle.source!=='v3-authority'))throw Error('导出来源或 Campaign 不一致');
 prepareDownload(campaignId+(jsonl?'.jsonl':'.json'),[jsonl?JSON.stringify(bundle)+'\\n':pretty(bundle)],jsonl?'application/x-ndjson':'application/json');
}
async function exportActions(all){
 const selected=el('export-campaign').value;
 exportStatus('正在读取 Action / UI 定义目录…');
 const catalog=await admin('export_actions');
 if(catalog.source!=='v3-authority'||typeof catalog.anchor!=='string'||!Array.isArray(catalog.campaignIds))throw Error('Action 导出目录无效');
 const ids=all?catalog.campaignIds:[selected];
 if(!ids.length||ids.some(id=>!catalog.campaignIds.includes(id)))throw Error('Campaign 不存在，请刷新目录');
 const types=['programs','configs','assets','activePrograms','activeConfigs','activeAssets','campaignPresentation'];
 const counts=Object.fromEntries(types.map(type=>[type,0]));
 const campaigns=[];const warnings=[];
 for(const [i,campaignId] of ids.entries()){
  const group={campaignId,...Object.fromEntries(types.map(type=>[type,[]]))};
  let cursor;let previous;
  do{
   const part=await admin('export_actions',{campaignId,anchor:catalog.anchor,...(cursor?{cursor}:{})});
   if(part.source!=='v3-authority'||part.anchor!==catalog.anchor||part.campaignId!==campaignId||!Array.isArray(part.records)||part.done!==!part.nextCursor)throw Error('Action 导出分页版本不一致');
   for(const row of part.records){
    if(!types.includes(row.type)||!row.record||typeof row.record!=='object')throw Error('Action 定义记录无效');
    group[row.type].push(row.record);counts[row.type]++;
    if(row.warning)warnings.push({campaignId,type:row.type,recordId:row.record.programId??row.record.actionId??row.record.assetId??row.record.surface,version:row.record.version,sourceKey:row.sourceKey,warning:row.warning});
   }
   previous=cursor;cursor=part.nextCursor;
   if(cursor&&(!part.records.length||JSON.stringify(cursor)===JSON.stringify(previous)))throw Error('Action 导出游标没有推进');
   exportStatus('正在导出 '+(i+1)+' / '+ids.length+' 个 Campaign · '+Object.values(counts).reduce((a,b)=>a+b,0)+' 条定义');
  }while(cursor);
  campaigns.push(group);
 }
 const verified=await admin('export_actions',{anchor:catalog.anchor});
 if(verified.anchor!==catalog.anchor)throw Error('Action 导出期间权威发生变化');
 if(all)for(const type of types){
  const expected=catalog.totalCounts?.[type];
  if(!Number.isInteger(expected)||expected<counts[type])throw Error('Action 定义数量校验失败');
  if(expected!==counts[type])warnings.push({type,warning:'unmapped_campaign_records',count:expected-counts[type]});
 }
 const bundle={format:'noa-action-ui-bundle',version:1,scope:all?'all-campaigns':'campaign',exportedAt:new Date().toISOString(),source:'v3-authority',anchor:catalog.anchor,head:catalog.head,counts,campaigns,warnings};
 prepareDownload((all?'noa-all-campaigns':selected)+'-action-ui.json',[pretty(bundle)],'application/json');
 exportStatus('已准备 '+Object.values(counts).reduce((a,b)=>a+b,0)+' 条 Action / UI 定义'+(warnings.length?' · '+warnings.length+' 项迁移警告':'')+'，点击下方链接下载。内嵌客户端无法下载时请用外部浏览器打开。');
}
async function sha256Hex(bytes){
 if(!crypto.subtle)throw Error('当前浏览器无法进行归档校验，请使用 HTTPS 浏览器。');
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
}
async function exportBackup(){
 exportStatus('正在准备全库逻辑归档，请勿关闭页面…');
 if(exportCatalog?.source!=='v3-authority'){
  const backup=await admin('backup');prepareDownload('noa-library-backup.json',[pretty(backup)],'application/json');return;
 }
 const archiveId='ar-web-'+crypto.randomUUID();
 const header=await admin('backup',{archiveId,materialize:true});
 if(header.archiveId!==archiveId||header.format!=='noa-archive-v3'||header.integrity?.valid!==true||!Number.isSafeInteger(header.bytes)||header.bytes<=0||!Number.isSafeInteger(header.pages)||!Number.isSafeInteger(header.pageBytes)||header.pageBytes<=0||header.pages!==Math.ceil(header.bytes/header.pageBytes))throw Error('归档头或完整性校验无效');
 const bytes=new Uint8Array(header.bytes);
 for(let page=0;page<header.pages;page++){
  const part=await admin('backup',{archiveId,page,materialize:false});
  if(part.archiveId!==archiveId||part.sha256!==header.sha256||part.page!==page||part.bytes!==header.bytes||part.pageBytes!==header.pageBytes||part.pages!==header.pages||part.done!==(page===header.pages-1)||part.nextCursor!==(page===header.pages-1?null:page+1))throw Error('归档分片版本或顺序不一致');
  const data=Uint8Array.from(atob(part.base64),c=>c.charCodeAt(0));
  const offset=page*header.pageBytes;
  if(data.length!==Math.min(header.pageBytes,header.bytes-offset)||await sha256Hex(data)!==part.pageHash)throw Error('归档分片长度或 SHA-256 校验失败');
  bytes.set(data,offset);exportStatus('已校验归档 '+(page+1)+' / '+header.pages+' 页');
 }
 if(await sha256Hex(bytes)!==header.sha256||bytes[bytes.length-1]!==125)throw Error('完整归档 SHA-256 校验失败');
 // Include its verified digest for the existing V3 archive import protocol.
 prepareDownload('noa-archive-v3-'+archiveId+'.json',[bytes.subarray(0,bytes.length-1),',"sha256":"'+header.sha256+'"}'],'application/json');
}
async function file(id){const file=el(id).files[0];if(!file)throw Error('请先选择文件');return {name:file.name,text:await file.text()};}
document.querySelectorAll('nav button').forEach(button=>button.onclick=()=>{
 document.querySelectorAll('nav button').forEach(item=>{item.setAttribute('aria-selected',String(item===button));el(item.dataset.tab).hidden=item!==button});
 el('title').textContent=button.textContent;
 if(button.dataset.tab==='backup'&&!exportBusy)loadExportCatalog();
});
document.querySelectorAll('[data-go]').forEach(button=>button.onclick=()=>document.querySelector('[data-tab="'+button.dataset.go+'"]').click());
el('world-id').onchange=campaigns;
el('campaign-id').onchange=lines;
el('line-id').onchange=checkpoints;
click('refresh',async()=>{if(!el('backup').hidden)await loadExportCatalog();else await load();});
click('copy-diagnostic',async()=>{await navigator.clipboard.writeText(pretty(lastDiagnostic));notice('诊断已复制。')});
click('commit-transaction',async()=>{
 const payload=JSON.parse(el('transaction').value);
 const scope=selection(),fingerprint=JSON.stringify([scope,payload]);
 if (pendingTransaction?.fingerprint!==fingerprint) {
   const state=await tool('state_read',scope),id=crypto.randomUUID();
   pendingTransaction={fingerprint,request:{...payload,...scope,eventId:payload.eventId??id,idempotencyKey:payload.idempotencyKey??id,expectedRevision:payload.expectedRevision??state.revision}};
 }
 try {
   const result=await tool('event_commit',pendingTransaction.request);pendingTransaction=null;
   await load();output(el('transaction-result'),result);notice('事务已归档。');
 } catch(error) {
   if (error.code==='revision_conflict') pendingTransaction=null;
   throw error;
 }
});
click('diagnostics',async()=>{el('checks').textContent='正在验证…';try{const result=await fetchJson('/api/diagnostics',{});el('checks').replaceChildren(...result.checks.map(check=>{const p=document.createElement('p');p.textContent=(check.passed?'通过 · ':'失败 · ')+check.name;return p}));notice(result.pass?'DEMO 验证全部通过。':'部分验证失败。',!result.pass)}catch(e){el('checks').replaceChildren();throw e}});
click('save-profile',()=>update('persona',{persona:JSON.parse(el('profile').value)}));
click('activate',()=>update('activate',selection()));
click('fork',()=>update('fork',{...selection(),to:el('fork-id').value}));
click('checkpoint',async()=>{await tool('save_checkpoint',{...selection(),label:el('checkpoint-label').value||'管理控制台快照',idempotencyKey:crypto.randomUUID()});await load();notice('快照已保存。')});
click('restore-checkpoint',async()=>{if(el('checkpoint-id').value&&confirm('恢复所选快照并替换此世界线的当前状态？'))await update('restore_checkpoint',{...selection(),checkpointId:el('checkpoint-id').value})});
click('search',async()=>{const traverse=el('mode').value==='traverse';const query=el('query').value;const result=await tool(traverse?'memory_traverse':'memory_recall',{...selection(),...(el('viewer').value?{viewer:el('viewer').value}:{}),includeBeliefs:el('belief').checked,...(traverse?{start:query,hops:Number(el('hops').value)}:{query})});logs('graph-result',traverse?result.edges:result.hits,row=>row.title??(row.subject+' · '+row.predicate+' · '+row.object))});
el('export-refresh').onclick=loadExportCatalog;
el('export-campaign').onchange=setExportControls;
el('export-json').onclick=exportRun(()=>exportCampaign(false));
el('export-jsonl').onclick=exportRun(()=>exportCampaign(true));
el('export-actions').onclick=exportRun(()=>exportActions(false));
el('export-actions-all').onclick=exportRun(()=>exportActions(true));
click('import',async()=>{const input=await file('import-file');const bundles=input.name.endsWith('.jsonl')?input.text.trim().split(/\\r?\\n/).filter(Boolean).map(line=>JSON.parse(line)):[JSON.parse(input.text)];if(bundles.length!==1)throw Error('每次导入一个 Campaign');await update('import',{bundle:bundles[0]})});
el('backup-download').onclick=exportRun(exportBackup,'archive-export-result');
click('restore-backup',async()=>{const input=JSON.parse((await file('backup-file')).text);if(confirm('用备份替换当前全库档案？'))await update('restore_backup',{backup:input.backup,hash:input.hash})});
let v5Context={campaignId:null,worldlineId:null,revision:null,section:'actors',id:null};
function v5Entries(target,items,label,onPick){
 const box=el(target);box.replaceChildren();
 for(const item of items){const button=document.createElement('button');button.className='v5-entry';button.textContent=label(item);button.onclick=()=>onPick(item);box.append(button)}
}
function v5Scope(){return {campaignId:v5Context.campaignId,worldlineId:v5Context.worldlineId}}
async function v5Worlds(){
 const out=await tool('worldline_manage',{op:'worldList',limit:25});
 v5Entries('v5-world-list',out.items,item=>item.title+' · '+item.id,async item=>{v5Context.campaignId=item.id;notice('已选择世界 '+item.title);await v5WorldCard()});
}
async function v5WorldCard(){
 const out=await tool('worldline_manage',{campaignId:v5Context.campaignId,op:'worldCard'});
 v5Entries('v5-world-card',out.entries,item=>item.label,async item=>output(el('v5-value'),await tool(item.nextQuery.tool,item.nextQuery.arguments)));
}
async function v5Catalog(){
 const out=await tool('worldline_manage',{...v5Scope(),op:'listSettingDocuments',viewer:'gm',limit:25});
 v5Entries('v5-setting-catalog',out.items,item=>item.title+' · R'+item.revision+' · '+item.visibility,async item=>output(el('v5-value'),await tool(item.nextQuery.tool,item.nextQuery.arguments)));
}
async function v5Lines(){
 const out=await tool('worldline_manage',{campaignId:v5Context.campaignId,op:'listWorldlines',limit:25});
 v5Entries('v5-worldline-list',out.items,item=>item.worldlineId+' · rev '+item.revision,async item=>{v5Context.worldlineId=item.worldlineId;await v5WorldlineCard()});
}
async function v5WorldlineCard(){
 const out=await tool('worldline_manage',{...v5Scope(),op:'worldlineCard'});
 el('v5-worldline-card').textContent='revision '+out.revision+' · '+(out.v5Enabled?'V5 已启用':'旧模式');
 if(out.v5Enabled){const d=await tool('ui_view',{...v5Scope(),surface:'v5'});renderV5Builtin({callServerTool:async ({name,arguments:args})=>({structuredContent:await tool(name,args)})},d,el('v5-card'));}
 v5Entries('v5-world-card',out.entries,item=>item.label,async item=>output(el('v5-value'),await tool(item.nextQuery.tool,item.nextQuery.arguments)));
}
async function v5LoadCard(){
 if(!v5Context.worldlineId)throw Error('请先在世界线列表中选择世界线');
 v5Context.section=el('v5-section').value;v5Context.id=el('v5-id').value||null;
 const args={...v5Scope(),section:v5Context.section,view:'card',...(v5Context.id?{id:v5Context.id}:{})};
 const out=await tool('state_read',args);v5Context.revision=out.revision;
 const box=el('v5-card');box.replaceChildren();
 const pre=document.createElement('pre');pre.textContent=pretty(out.card);box.append(pre);
 for(const entry of out.unloaded??[]){const button=document.createElement('button');button.className='v5-entry';button.textContent='读取 '+entry.path+' ('+entry.bytes+' B)';button.onclick=()=>{el('v5-path').value=entry.path;return v5LoadValue()};box.append(button)}
 notice('卡片 revision '+out.revision+(out.truncated?' · 长字段按需读取':''));
}
async function v5LoadValue(){
 const path=el('v5-path').value.trim();if(!path)throw Error('请提供字段路径');
 const args={...v5Scope(),section:v5Context.section,view:'value',path,
   ...(v5Context.id?{id:v5Context.id}:{}),...(v5Context.revision!==null?{expectedRevision:v5Context.revision}:{})};
 const out=await tool('state_read',args);output(el('v5-value'),out);v5Context.revision=out.revision;
 if(out.nextCursor){const button=document.createElement('button');button.textContent='下一页';button.onclick=async()=>{const next=await tool('state_read',{...args,cursor:out.nextCursor});output(el('v5-value'),next);v5Context.revision=next.revision};el('v5-value').append(button)}
}
click('v5-worlds',v5Worlds);click('v5-catalog',v5Catalog);click('v5-lines',v5Lines);
click('v5-load-card',v5LoadCard);click('v5-load-value',v5LoadValue);
click('v5-save',async()=>{
 const path=el('v5-edit-path').value.trim();if(!path)throw Error('请提供明确编辑路径');
 const value=JSON.parse(el('v5-edit-value').value);
 const args={...v5Scope(),section:v5Context.section,expectedRevision:v5Context.revision,
   idempotencyKey:crypto.randomUUID(),operations:[{op:'set',section:v5Context.section,
     ...(v5Context.id?{id:v5Context.id}:{}),path,value}]};
 try{const result=await tool('state_commit',args);output(el('v5-edit-result'),result);v5Context.revision=result.revision;notice('单字段已提交，revision '+result.revision);await v5LoadCard()}
 catch(error){if(error.code==='revision_conflict'){await v5LoadCard();notice('版本冲突，已回读最新版本，请重新提交。',true)}throw error}
});
if(new URLSearchParams(location.search).get('tab')==='backup')document.querySelector('[data-tab="backup"]').click();else load().catch(showError);
</script></body></html>`;
