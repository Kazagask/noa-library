// Local browser acceptance for the V5.1 A2UI presentation layer. Runs the
// real host bundle in Chromium against a synthetic tool transport: verifies
// four top-level pages, A2UI template runtime (inline/page/drawer/modal),
// action receipt + readback, preview no-commit, library edit round-trip,
// NOA profile slice isolation, admin registration/rollback, director match,
// SVG/Markdown/Progress/Chart/grid/sort components and theme switching.
// Synthetic transport only: this is NOT hosted business acceptance.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {resolve} from 'node:path';
import {mkdirSync} from 'node:fs';
const {chromium}=await import(process.env.PLAYWRIGHT_PATH??'playwright');
const SHOTS=process.env.NOA_SHOT_DIR||'';
if(SHOTS)mkdirSync(SHOTS,{recursive:true});
const result=await build({entryPoints:['src/a2ui-host.jsx'],bundle:true,write:false,format:'iife',globalName:'NoaA2uiHost',plugins:[{name:'a2ui-zod-compat',setup(b){b.onResolve({filter:/^zod$/},()=>({path:resolve('node_modules/zod/v3/index.js')}));}}],define:{'process.env.NODE_ENV':'"production"'}});
const browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),args:['--no-sandbox']});
const BASIC='https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';

async function openPage(width=390,height=844,path='/world'){
  const page=await browser.newPage({viewport:{width,height}});
  page.setDefaultTimeout(6000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://test.invalid/**',r=>r.fulfill({status:200,contentType:'text/html',body:'<div id="app"></div><div id="card"></div>'}));
  await page.goto('https://test.invalid'+path);
  await page.addScriptTag({content:result.outputFiles[0].text});
  await page.evaluate(BASIC=>{
    const RULE={scenes:['星港'],intents:['查看人物'],keywords:['人物','档案'],roles:['owner','gm'],priority:60,budget:1200};
    const comps=[
      {id:'root',component:'Column',children:['title','name','summary','note','ack']},
      {id:'title',component:'Text',text:'人物档案卡'},
      {id:'name',component:'Text',text:{'@path':'/card/name'}},
      {id:'summary',component:'Text',text:{'@path':'/card/summary'}},
      {id:'note',component:'TextField',label:'备注（本地草稿）',value:{'@path':'/draft/note'},variant:'shortText',placeholder:'输入备注'},
      {id:'ack',component:'Button',child:'ackLabel',action:{event:{name:'ack',context:{note:{'@path':'/draft/note'},source:'a2ui'}}}},
      {id:'ackLabel',component:'Text',text:'确认人物'}
    ];
    const TEMPLATE={assetId:'character.card',surface:'character-card',version:1,label:'人物卡',director:'查看人物时展示档案摘要',rule:RULE,mounts:['inline','page','drawer','modal'],query:{section:'actors',idParameter:'recordId'},draft:{note:''},actionBindings:{ack:'character.ack'},components:comps};
    const mk=(v)=>({...v,template:{...TEMPLATE,version:v.version,assetId:v.assetId,surface:v.surface,label:v.label,components:comps}});
    const v1={assetId:'character.card',surface:'character-card',version:1,label:'人物卡',director:TEMPLATE.director,digest:'d1',mounts:TEMPLATE.mounts,rule:RULE};
    window.state={
      rev:7,
      profile:{personaId:'noa',revision:1,core:{identity:{name:'诺娅'},preferences:{preserve:true,noaHome:{personality:{name:'神女'},skin:'default',pendant:'none',model:{id:'test-model',reasoning:'high'}}}}},
      actors:[{id:'p1',name:'合成人物',summary:'星港领航员',status:'active'}],
      card:{id:'p1',name:'合成人物',summary:'初版摘要'},
      versions:[{...v1,active:true,activeDigest:'d1',activeVersion:1}],
      templates:{'character-card@1':mk(v1)},
      active:{'character-card':{...mk(v1)}},
      actions:{'character.ack':{enabled:true,revision:1,surface:'character-card'}},
      editActions:{},
      idem:new Map(), receipts:[],
      calls:[],
      catalogId:BASIC
    };
    const tmsg=(components,model,surfaceId='noa')=>[{version:'1.0',createSurface:{surfaceId,catalogId:BASIC,components,dataModel:model}}];
    window.tmsg=tmsg;
    window.api={callServerTool:async req=>{
      window.state.calls.push(req);
      const {name,arguments:a={}}=req;
      const S=window.state;
      const data=(()=>{
        if(name==='campaign_list')return {active:{campaignId:'test',worldlineId:'wl-test'},campaigns:[{id:'test',title:'测试世界',worldlines:['wl-test','wl-alt']},{id:'test2',title:'第二世界',worldlines:['wl-x']}]};
        if(name==='ui_view'){
          if(a.surface==='v5'){
            if(a.campaignId!==undefined&&(a.campaignId!=='test'||!['wl-test','wl-alt'].includes(a.worldlineId)))throw Error('未知世界线');
            return {builtin:'v5',campaignId:a.campaignId??'test',worldlineId:a.worldlineId??'wl-test',revision:S.rev};
          }
          const cur=S.active[a.surface];
          if(!cur)throw Error('A2UI 模板未激活');
          if(a.mount&&!cur.mounts.includes(a.mount))throw Error('挂载方式未授权');
          if(a.params&&cur.template.query?.idParameter&&!a.params[cur.template.query.idParameter])throw Error('缺少记录参数');
          if(a.params?.recordId==='missing')throw Error('记录不存在');
          return {builtin:'a2ui',campaignId:a.campaignId,worldlineId:a.worldlineId,surface:a.surface,revision:S.rev,mount:a.mount??'inline',params:a.params??{},asset:{assetId:cur.assetId,surface:cur.surface,version:cur.version,label:cur.label,digest:cur.digest},actionBindings:cur.template.actionBindings,messages:tmsg(cur.template.components,{card:S.card,draft:cur.template.draft??{},params:a.params??{},meta:{label:cur.label,surface:a.surface,campaignId:a.campaignId,worldlineId:a.worldlineId,revision:S.rev,mount:a.mount??'inline'}})};
        }
        if(name==='session_bootstrap')return {campaignId:'test',worldlineId:a.worldlineId??'wl-test',revision:S.rev,state:{clock:{name:'星历',now:12,unit:'日'}},scene:{name:'星港',summary:'浮空港与星轨集市'},memory:[{id:'m1',title:'星港事变',summary:'星轨被封锁',at:'第10日'}],pendingSchedules:[{id:'s1',description:'夜间巡礼',dueAt:12,status:'scheduled'}],waitingOn:[{id:'w1',label:'等待议会回信',status:'pending'}],resume:{recent:[{receiptId:'r0',actionId:'world.tick',revision:7,status:'applied',at:'刚刚'}]},a2ui:[{surface:'character-card',label:'人物卡',version:1,digest:'d1'}]};
        if(name==='worldline_manage'){
          if(a.op==='listCampaigns')return {active:{campaignId:'test',worldlineId:'wl-test'},campaigns:[{id:'test',title:'测试世界',status:'active',worldlines:['wl-test','wl-alt'],v5ByWorldline:{'wl-test':true,'wl-alt':true}},{id:'test2',title:'第二世界',status:'active',worldlines:['wl-x'],v5ByWorldline:{'wl-x':true}}]};
          if(a.op==='worldCard')return {view:'worldCard',id:'test',title:'合成世界',worldId:'w-1',status:'active',entries:[{id:'e1',label:'星图',nextQuery:{tool:'worldline_manage',arguments:{campaignId:'test',op:'worldlineCard'}}}]};
          if(a.op==='worldList')return {items:[{id:'test',title:'合成世界'},{id:'test2',title:'第二世界'}]};
          if(a.op==='worldlineCard')return {view:'worldlineCard',campaignId:'test',worldlineId:a.worldlineId??'wl-test',revision:S.rev,memoryRevision:2,v5Enabled:true,entries:[{id:'e2',label:'星港纪事',nextQuery:{tool:'worldline_manage',arguments:{campaignId:'test',op:'listSettingDocuments',viewer:'gm',limit:50}}}]};
          if(a.op==='listSettingDocuments')return {items:[{title:'星港纪事',documentId:'doc-1',kind:'worldbook',version:3,visibility:'gm',nextQuery:{tool:'worldline_manage',arguments:{campaignId:'test',op:'worldlineCard'}}}]};
          throw Error('未知 worldline_manage 操作 '+a.op);
        }
        if(name==='a2ui_manage'||name==='action_manage'){
          const activeList=Object.values(S.active).map(t=>({assetId:t.assetId,surface:t.surface,version:t.version,label:t.label,director:t.director,digest:t.digest,mounts:t.mounts,rule:t.rule,query:t.template?.query??TEMPLATE.query}));
          if(a.op==='listA2ui')return {items:activeList};
          if(a.op==='listA2uiVersions')return {items:S.versions,active:activeList};
          if(a.op==='validateA2ui'){const f=[];if(!a.template||!Array.isArray(a.template.components))f.push('模板字段无效');if(String(a.template?.surface)==='')f.push('模板标识无效');return {valid:f.length===0,error:f[0]};}
          if(a.op==='publishA2ui'){
            const t=a.template;const ex=S.versions.find(v=>v.surface===t.surface&&v.version===t.version);
            if(ex)return {assetId:t.assetId,surface:t.surface,version:t.version,digest:ex.digest,duplicate:true};
            const digest='d'+t.version+'-'+t.assetId.length;
            S.versions.push({assetId:t.assetId,surface:t.surface,version:t.version,label:t.label,director:t.director,digest,mounts:t.mounts,rule:t.rule});
            S.templates[t.surface+'@'+t.version]={...t,digest};
            return {assetId:t.assetId,surface:t.surface,version:t.version,digest,duplicate:false};
          }
          if(a.op==='activateA2ui'||a.op==='rollbackA2ui'){
            const cur=S.active[a.surface]??null;
            if((cur?.digest??null)!==(a.expectedDigest??null))throw Error('激活冲突：expectedDigest 不匹配');
            let target=null;
            if(a.op==='rollbackA2ui'){
              const lower=S.versions.filter(v=>v.surface===a.surface&&v.version<(a.version??(cur?.version??0))).sort((x,y)=>y.version-x.version);
              target=a.version?S.versions.find(v=>v.surface===a.surface&&v.version===a.version):lower[0];
            }else target=S.versions.find(v=>v.surface===a.surface&&v.version===a.version);
            if(!target)throw Error('目标版本不存在');
            const tpl=S.templates[target.surface+'@'+target.version]??{...TEMPLATE,assetId:target.assetId,surface:target.surface,version:target.version,label:target.label};
            S.active[a.surface]={...tpl,digest:target.digest,rule:target.rule,mounts:target.mounts};
            for(const v of S.versions)if(v.surface===a.surface){v.active=v.version===target.version;v.activeDigest=v.digest;v.activeVersion=target.version;}
            return {active:{surface:a.surface,version:target.version,digest:target.digest},previous:cur?.digest??null,...(a.op==='rollbackA2ui'?{rolledBack:true}:{})};
          }
          if(a.op==='deactivateA2ui'){
            const cur=S.active[a.surface];
            if(!cur||cur.digest!==a.expectedDigest)throw Error('停用冲突：expectedDigest 不匹配');
            delete S.active[a.surface];
            for(const v of S.versions)if(v.surface===a.surface){v.active=false;}
            return {active:null,previous:cur.digest};
          }
          if(a.op==='readA2ui'){
            const v=S.versions.find(x=>x.surface===a.surface&&(a.version===undefined||x.version===a.version)&&(a.assetId===undefined||x.assetId===a.assetId));
            if(!v)throw Error('A2UI 对象缺失');
            const tpl=S.templates[v.surface+'@'+v.version]??{components:comps,draft:{note:''}};
            return {asset:{assetId:v.assetId,surface:v.surface,version:v.version,digest:v.digest,label:v.label},template:{components:tpl.components,draft:tpl.draft??{}},readOnly:true};
          }
          if(a.op==='listActions')return {items:[...Object.entries(S.actions),...Object.entries(S.editActions)].map(([actionId,v])=>({actionId,...v}))};
          if(a.op==='saveAction'){
            const cur=S.editActions[a.actionId];
            const rev=cur?.revision??0;
            if(rev!==a.expectedRevision)throw Error('Action 定义冲突');
            S.editActions[a.actionId]={...a,revision:rev+1,enabled:true};
            return {actionId:a.actionId,revision:rev+1};
          }
          if(a.op==='readAction'){
            const cur=S.editActions[a.actionId];
            return {active:cur?{actionId:a.actionId,...cur}:null};
          }
          if(a.op==='listConfigs')return {items:Object.entries(S.actions).map(([actionId,v])=>({actionId,...v}))};
          if(a.op==='readConfig')return {record:{actionId:a.actionId,...S.actions[a.actionId]},readOnly:true};
          if(a.op==='enableAction'||a.op==='disableAction'){
            const cur=S.actions[a.actionId];if(!cur||cur.revision!==a.expectedRevision)throw Error('Action 定义冲突');
            cur.enabled=a.op==='enableAction';cur.revision++;
            return {actionId:a.actionId,enabled:cur.enabled,revision:cur.revision};
          }
          if(a.op==='directorQuery'){
            const role=a.role??'owner';
            const items=S.versions.filter(v=>S.active[v.surface]&&S.active[v.surface].version===v.version&&(v.rule?.roles??['owner','gm']).includes(role)).map(v=>({id:v.surface,assetId:v.assetId,version:v.version,digest:S.active[v.surface]?.digest??v.digest,label:v.label,summary:v.director,useWhen:{scenes:['星港'],intents:['查看人物'],keywords:['人物','档案'],roles:['owner','gm'],priority:60},mounts:v.mounts,parameter:'recordId',call:{tool:'ui_view',arguments:{surface:v.surface,params:{recordId:'p1'}}},budgetHint:1200}));
            return {items,total:items.length,considered:S.versions.length,denied:role==='player'?items.length:0,unmatched:0,truncated:false,budget:a.budget??1200,role};
          }
          throw Error('未知 action_manage 操作 '+a.op);
        }
        if(name==='director_query'){
          const role=a.role??'owner';
          const items=S.versions.filter(v=>S.active[v.surface]&&S.active[v.surface].version===v.version&&(v.rule?.roles??['owner','gm']).includes(role)).map(v=>({id:v.surface,assetId:v.assetId,version:v.version,digest:S.active[v.surface]?.digest??v.digest,label:v.label,summary:v.director,useWhen:{scenes:['星港'],intents:['查看人物'],keywords:['人物','档案'],roles:['owner','gm'],priority:60},mounts:v.mounts,parameter:'recordId',call:{tool:'ui_view',arguments:{surface:v.surface,params:{recordId:'p1'}}},budgetHint:1200}));
          return {items,total:items.length,considered:S.versions.length,denied:role==='player'?items.length:0,unmatched:0,truncated:false,budget:a.budget??1200,role};
        }
        if(name==='persona_manage'){
          if(a.op==='load'){
            if(a.part==='episodes')return {items:[{id:'ep1',title:'初遇',summary:'在星港初次相遇',at:'第1日'}]};
            if(a.part==='artifacts')return {items:[{id:'a1',name:'星之碎片',summary:'微弱发光'}]};
            return structuredClone(S.profile);
          }
          if(a.op==='update'){
            if(a.personaId!==S.profile.personaId||a.expectedRevision!==S.profile.revision)throw Error('人格档案版本冲突');
            S.profile.core.preferences=structuredClone(a.patch.parts.preferences);S.profile.revision++;
            return {revision:S.profile.revision};
          }
          throw Error('未模拟的 persona_manage 操作 '+a.op);
        }
        if(name==='persona_load'){
          if(a.part==='episodes')return {items:[{id:'ep1',title:'初遇',summary:'在星港初次相遇',at:'第1日'}]};
          if(a.part==='artifacts')return {items:[{id:'a1',name:'星之碎片',summary:'微弱发光'}]};
          return structuredClone(S.profile);
        }
        if(name==='persona_update'){
          if(a.personaId!==S.profile.personaId||a.expectedRevision!==S.profile.revision)throw Error('人格档案版本冲突');
          S.profile.core.preferences=structuredClone(a.patch.parts.preferences);S.profile.revision++;
          return {revision:S.profile.revision};
        }
        if(name==='state_read'){
          if(a.section==='actors'&&(a.view==='list'||!a.view))return {items:S.actors.map(x=>({...x})),revision:S.rev};
          if(a.view==='card')return {found:true,revision:S.rev,card:{...S.card},unloaded:[{path:'/history',nextQuery:{tool:'state_read',arguments:{section:a.section,id:a.id,view:'value',path:'/history'}}}],refNextQuery:{tool:'state_read',arguments:{section:a.section,id:a.id,view:'card'}}};
          if(a.view==='fields')return {fields:[{path:'/summary',type:'string',bytes:20},{path:'/history',type:'string',bytes:120}],revision:S.rev};
          if(a.view==='value'){
            if(a.path==='/history'){
              if(a.cursor==='c2')return {value:'第二段历史。',slice:{totalBytes:12},revision:S.rev};
              return {value:'第一段历史。',slice:{nextCursor:'c2',totalBytes:12},revision:S.rev};
            }
            return {value:String(S.card.summary??''),revision:S.rev};
          }
          return {items:[],revision:S.rev};
        }
        if(name==='state_commit'){
          if(a.expectedRevision!==S.rev)throw Error('状态版本冲突');
          for(const op of a.operations??[])if(op.op==='set'&&(op.section==='actors'||op.section==='noa')){
            if(op.path==='/summary')S.card.summary=op.value;
          }
          S.rev++;
          return {revision:S.rev,receipt:{id:'v4receipt-edit-1',status:'applied',appliedRevision:S.rev}};
        }
        if(name==='action_execute'){
          if(S.idem.has(a.idempotencyKey))return S.idem.get(a.idempotencyKey);
          if(a.expectedRevision!==S.rev)throw Error('状态版本冲突');
          S.rev++;
          const out={receipt:{id:'v4receipt-ui-1',status:'applied',appliedRevision:S.rev,actionId:a.actionId},duplicate:false};
          S.idem.set(a.idempotencyKey,out);S.receipts.push(a);
          return out;
        }
        if(name==='vault_stats')return {release:'v48-synthetic',counts:{campaigns:2,records:5}};
        throw Error('未模拟的工具 '+name);
      })();
      return {structuredContent:{data}};
    }};
    NoaA2uiHost.renderWebShell(document.querySelector('#app'),window.api);
  },BASIC);
  return {page,errors};
}

const callsOf=page=>page.evaluate(()=>window.state.calls);
const lastCall=(calls,name,op)=>[...calls].reverse().find(c=>c.name===name&&(!op||c.arguments?.op===op));

// ---------------------------------------------------------------------------
// 1) Main flow at 390px
// ---------------------------------------------------------------------------
{
  const {page,errors}=await openPage(390,844);
  // --- World page
  await page.locator('section[aria-label="世界"] h1').filter({hasText:'合成世界'}).waitFor();
  assert.equal(await page.locator('nav.noa-nav button').count(),4);
  const navTexts=(await page.locator('nav.noa-nav button').allTextContents()).map(t=>t.replace(/[^\u4e00-\u9fa5]/g,''));
  assert.deepEqual(navTexts,['世界','诺娅','图书馆','管理']);
  assert.equal(await page.getByText('跑团',{exact:true}).count(),0,'reserved 跑团 tab must stay hidden');
  for(const t of ['此刻','重大事件','待办事项','动态注册页面','最近活动','星港事变','夜间巡礼','世界档案目录'])await page.getByText(t,{exact:false}).first().waitFor();
  await page.getByText('R7 · test / wl-test',{exact:true}).waitFor();
  await page.getByText('星历 · 第 12 日',{exact:true}).waitFor();
  if(SHOTS)await page.screenshot({path:resolve(SHOTS,'web-390-world.png'),fullPage:true});

  // --- Template runtime on the world page: inline + page + drawer + modal
  await page.getByPlaceholder('输入 character-card 的 recordId').fill('p1');
  await page.getByRole('button',{name:'内嵌',exact:true}).click();
  const inline=page.locator('section[aria-label="人物卡 内嵌"]');
  await inline.getByText('合成人物',{exact:true}).waitFor();
  await inline.getByText('初版摘要',{exact:true}).waitFor();
  await page.getByRole('button',{name:'页面',exact:true}).click();
  await page.locator('section[aria-label="人物卡 页面"]').getByText('初版摘要',{exact:true}).waitFor();
  await page.getByRole('button',{name:'抽屉',exact:true}).click();
  const drawer=page.locator('dialog.noa-overlay.drawer');
  await drawer.getByText('初版摘要',{exact:true}).waitFor();
  await drawer.getByRole('button',{name:'关闭'}).click();
  await drawer.waitFor({state:'detached'});
  await page.getByRole('button',{name:'弹窗',exact:true}).click();
  const modal=page.locator('dialog.noa-overlay.modal');
  await modal.getByText('初版摘要',{exact:true}).waitFor();
  await modal.getByRole('button',{name:'关闭'}).click();
  await modal.waitFor({state:'detached'});

  // Action submit + receipt + authoritative readback in the inline instance
  await inline.getByPlaceholder('输入备注').fill('已阅');
  await inline.getByRole('button',{name:'确认人物'}).click();
  await inline.getByText('已提交回执 v4receipt-ui-1 · R8',{exact:true}).waitFor();
  let calls=await callsOf(page);
  const exec=calls.filter(c=>c.name==='action_execute');
  assert.equal(exec.length,1);
  assert.equal(exec[0].arguments.actionId,'character.ack');
  assert.equal(exec[0].arguments.expectedRevision,7);
  assert.deepEqual(exec[0].arguments.params,{note:'已阅',source:'a2ui'});
  assert.equal(exec[0].arguments.uiBinding.surface,'character-card');
  assert.equal(exec[0].arguments.uiBinding.digest,'d1');
  assert.equal(exec[0].arguments.uiBinding.event,'ack');
  assert.match(exec[0].arguments.idempotencyKey,/^ui-action-k-/);
  const uiv=calls.filter(c=>c.name==='ui_view'&&c.arguments.surface==='character-card');
  assert.equal(uiv.at(-1).arguments.expectedRevision,8,'post-transaction refresh must use applied revision');
  // unloaded/missing record → notice, not silent success
  await page.getByPlaceholder('输入 character-card 的 recordId').fill('missing');
  await page.getByRole('button',{name:'内嵌',exact:true}).click();
  await page.getByText('打开失败：记录不存在',{exact:false}).waitFor();
  assert.equal((await callsOf(page)).filter(c=>c.name==='action_execute').length,1);

  // --- Dual theme switch: 星夜 Starlight / 晨曦 Daybreak / 系统 System
  const shellRoot=page.locator('#app > div');
  const starBtn=page.getByRole('button',{name:'主题 · 星夜',exact:true});
  const dayBtn=page.getByRole('button',{name:'主题 · 晨曦',exact:true});
  const sysBtn=page.locator('[data-theme-option="system"]');
  // default preference is 'system' and is NOT written until the user chooses
  assert.equal(await page.evaluate(()=>localStorage.getItem('noa.theme')),null);
  assert.equal(await sysBtn.getAttribute('aria-pressed'),'true');
  assert.equal(await shellRoot.getAttribute('data-theme-pref'),'system');
  // 晨曦 (Daybreak, light)
  await dayBtn.click();
  assert.equal(await dayBtn.getAttribute('aria-pressed'),'true');
  assert.equal(await starBtn.getAttribute('aria-pressed'),'false');
  assert.ok((await shellRoot.getAttribute('class')).includes('noa-theme-light'));
  assert.ok((await shellRoot.getAttribute('class')).includes('a2ui-light'));
  assert.equal(await shellRoot.getAttribute('data-theme'),'light');
  assert.equal(await shellRoot.getAttribute('data-theme-pref'),'daybreak');
  assert.equal(await page.evaluate(()=>localStorage.getItem('noa.theme')),'daybreak');
  const dayBg=await shellRoot.evaluate(el=>getComputedStyle(el).backgroundColor);
  const dayRadiusBtn=await page.locator('section[aria-label="世界"] button').first().evaluate(el=>getComputedStyle(el).borderRadius);
  // 星夜 (Starlight, dark)
  await starBtn.click();
  assert.equal(await starBtn.getAttribute('aria-pressed'),'true');
  assert.ok((await shellRoot.getAttribute('class')).includes('noa-theme-dark'));
  assert.ok((await shellRoot.getAttribute('class')).includes('a2ui-dark'));
  assert.equal(await shellRoot.getAttribute('data-theme'),'dark');
  assert.equal(await shellRoot.getAttribute('data-theme-pref'),'starlight');
  assert.equal(await page.evaluate(()=>localStorage.getItem('noa.theme')),'starlight');
  const darkBg=await shellRoot.evaluate(el=>getComputedStyle(el).backgroundColor);
  assert.notEqual(dayBg,darkBg,'switching theme must change resolved surface colors');
  assert.equal(dayRadiusBtn,'12px','button radius must be 12px');
  // 系统: follows the OS colour scheme (matchMedia) at runtime
  const prefersLight=await page.evaluate(()=>matchMedia('(prefers-color-scheme: light)').matches);
  await sysBtn.click();
  assert.equal(await sysBtn.getAttribute('aria-pressed'),'true');
  assert.equal(await page.evaluate(()=>localStorage.getItem('noa.theme')),'system');
  assert.equal(await shellRoot.getAttribute('data-theme'),prefersLight?'light':'dark');
  assert.equal(await sysBtn.getAttribute('aria-label'),'主题 · 系统（跟随系统，当前'+(prefersLight?'晨曦':'星夜')+'）');
  await page.emulateMedia({colorScheme:prefersLight?'dark':'light'});
  await page.waitForFunction(want=>document.querySelector('#app > div')?.dataset.theme===want,prefersLight?'dark':'light');
  assert.equal(await sysBtn.getAttribute('aria-label'),'主题 · 系统（跟随系统，当前'+(prefersLight?'星夜':'晨曦')+'）');
  await page.emulateMedia({colorScheme:null});
  await page.waitForFunction(want=>document.querySelector('#app > div')?.dataset.theme===want,prefersLight?'light':'dark');
  // preference persistence: a fresh mount reads `noa.theme` back (daybreak)
  await dayBtn.click();
  await page.evaluate(()=>{NoaA2uiHost.renderWebShell(document.querySelector('#card'),window.api);});
  const remount=page.locator('#card > div');
  await page.waitForFunction(()=>document.querySelector('#card > div')?.dataset.theme==='light');
  assert.equal(await remount.getAttribute('data-theme-pref'),'daybreak');
  assert.ok((await remount.getAttribute('class')).includes('noa-theme-light'));
  assert.equal(await page.evaluate(()=>localStorage.getItem('noa.scope')),null,'theme preference must stay isolated from world scope/saves');
  await page.evaluate(()=>{document.querySelector('#card').remove();});
  await page.evaluate(()=>{try{localStorage.removeItem('noa.theme');}catch{}});
  await sysBtn.click();
  assert.equal(await sysBtn.getAttribute('aria-pressed'),'true');

  // --- Library page
  await page.locator('nav.noa-nav').getByRole('button',{name:/图书馆/}).click();
  const lib=page.locator('section[aria-label="图书馆"]');
  await lib.locator('h1').filter({hasText:'档案阅览室'}).waitFor();
  await lib.getByText('合成人物',{exact:true}).first().waitFor();
  if(SHOTS)await page.screenshot({path:resolve(SHOTS,'web-390-library.png'),fullPage:true});
  // search filters
  await lib.getByPlaceholder('输入关键词').fill('不存在的人');
  await lib.getByRole('button',{name:'检索',exact:true}).click();
  await lib.getByText('没有符合的条目',{exact:true}).waitFor();
  await lib.getByRole('button',{name:'清除筛选',exact:true}).click();
  await lib.getByRole('button',{name:'查看 合成人物'}).click();
  await lib.getByText('初版摘要',{exact:true}).waitFor();
  // progressive long field: slice append + progress
  await lib.getByRole('button',{name:'展开 /history'}).click();
  await lib.getByText('第一段历史。',{exact:false}).waitFor();
  assert.equal(await lib.getByRole('progressbar',{name:'已加载字节'}).getAttribute('aria-valuenow'),'50');
  await lib.getByRole('button',{name:'加载更多',exact:true}).click();
  await lib.getByText('第二段历史。',{exact:false}).waitFor();
  await lib.getByText('第一段历史。第二段历史。',{exact:false}).waitFor();
  assert.equal(await lib.getByRole('progressbar',{name:'已加载字节'}).getAttribute('aria-valuenow'),'100');
  // back, reopen card, typed edit with confirmation + readback
  await lib.getByRole('button',{name:'返回分类',exact:true}).click();
  await lib.getByRole('button',{name:'查看 合成人物'}).click();
  await lib.getByText('类型化编辑',{exact:true}).waitFor();
  await lib.getByPlaceholder('/summary').fill('/$ref/id');
  await lib.getByPlaceholder('输入新值').fill('非法路径');
  await lib.getByRole('button',{name:'提交修改',exact:true}).click();
  await lib.getByText('请输入可写字段路径',{exact:false}).waitFor();
  await lib.getByPlaceholder('/summary').fill('/summary');
  await lib.getByPlaceholder('输入新值').fill('修订摘要');
  await lib.getByRole('button',{name:'提交修改',exact:true}).click();
  await lib.getByText('/summary ← 修订摘要',{exact:true}).waitFor();
  assert.equal((await callsOf(page)).filter(c=>c.name==='state_commit').length,0,'draft edit must not commit before confirm');
  await lib.getByRole('button',{name:'确认写入',exact:true}).click();
  await lib.getByText('已通过 Action 提交并回读权威状态（R9）',{exact:true}).waitFor();
  await lib.getByText('修订摘要',{exact:true}).first().waitFor();
  calls=await callsOf(page);
  const saved=calls.find(c=>c.name==='action_manage'&&c.arguments.op==='saveAction');
  assert.ok(saved,'typed edit must be saved as an executable Action');
  assert.equal(saved.arguments.expectedRevision,0);
  assert.deepEqual(saved.arguments.config.rule.v5.effects.value,{section:'actors',id:'p1',path:'/summary'});
  const commit=calls.find(c=>c.name==='action_execute'&&String(c.arguments.idempotencyKey).startsWith('ui-edit-'));
  assert.equal(commit.arguments.expectedRevision,8);
  assert.equal(commit.arguments.params.value,'修订摘要');
  assert.match(commit.arguments.idempotencyKey,/^ui-edit-k-/);
  // other categories: 势力 list empty state, 世界书 setting documents, 权威档案 worldline card
  await lib.getByRole('button',{name:'势力',exact:true}).click();
  await lib.getByText('没有符合的条目',{exact:false}).or(lib.getByText('该分类尚未登记记录',{exact:false})).first().waitFor();
  await lib.getByRole('button',{name:'世界书',exact:true}).click();
  await lib.getByText('星港纪事',{exact:true}).waitFor();
  await lib.getByRole('button',{name:'阅读 星港纪事'}).click();
  await lib.getByRole('button',{name:'打开 星港纪事'}).waitFor();
  await lib.getByRole('button',{name:'权威档案',exact:true}).click();
  await lib.getByText('v5Enabled',{exact:false}).or(lib.getByText('启用',{exact:false})).first().waitFor();

  // --- NOA page: independent personality / outfit / model slices
  await page.locator('nav.noa-nav').getByRole('button',{name:/诺娅/}).click();
  const noa=page.locator('section[aria-label="诺娅"]');
  await noa.getByText('人格标识 noa',{exact:true}).waitFor();
  await noa.getByText('初遇',{exact:false}).first().waitFor();
  await noa.getByRole('button',{name:'加载个人资产档案',exact:true}).click();
  await noa.getByText('星之碎片',{exact:false}).first().waitFor();
  assert.equal(await noa.getByRole('img',{name:/诺娅立绘/}).count()>=1,true);
  if(SHOTS)await page.screenshot({path:resolve(SHOTS,'web-390-noa.png'),fullPage:true});
  // preview outfit does not save
  await noa.getByRole('radio',{name:'鹈鹕羽衣'}).click();
  await noa.getByRole('button',{name:'预览衣装',exact:true}).click();
  await noa.getByText('已预览衣装「鹈鹕羽衣」，尚未保存。',{exact:true}).waitFor();
  assert.equal((await callsOf(page)).filter(c=>c.name==='persona_manage'&&c.arguments.op==='update').length,0);
  await noa.getByRole('button',{name:'保存衣装配置',exact:true}).click();
  await page.getByText('衣装配置已提交并独立回读。模型执行仍待接入。',{exact:true}).waitFor();
  let home=await page.evaluate(()=>window.state.profile.core.preferences);
  assert.deepEqual(home,{preserve:true,noaHome:{personality:{name:'神女'},skin:'pelican',pendant:'none',model:{id:'test-model',reasoning:'high'}}});
  // personality
  await noa.getByRole('radio',{name:'夜巡者'}).click();
  await noa.getByRole('button',{name:'保存人格预设',exact:true}).click();
  await page.getByText('人格预设已提交并独立回读。模型执行仍待接入。',{exact:true}).waitFor();
  home=await page.evaluate(()=>window.state.profile.core.preferences);
  assert.deepEqual(home,{preserve:true,noaHome:{personality:{name:'夜巡者'},skin:'pelican',pendant:'none',model:{id:'test-model',reasoning:'high'}}});
  // pendant
  await noa.locator('select.noa-select').selectOption('halo');
  await noa.getByRole('button',{name:'保存头像挂件',exact:true}).click();
  await page.getByText('头像挂件已提交并独立回读。模型执行仍待接入。',{exact:true}).waitFor();
  home=await page.evaluate(()=>window.state.profile.core.preferences);
  assert.deepEqual(home.noaHome,{personality:{name:'夜巡者'},skin:'pelican',pendant:'halo',model:{id:'test-model',reasoning:'high'}});
  // model
  await noa.getByPlaceholder('例如 astral-7b').fill('astral-7b');
  await noa.getByPlaceholder('low / medium / high').fill('medium');
  await noa.getByRole('button',{name:'保存模型配置',exact:true}).click();
  await page.getByText('模型配置已提交并独立回读。模型执行仍待接入。',{exact:true}).waitFor();
  home=await page.evaluate(()=>window.state.profile.core.preferences);
  assert.deepEqual(home,{preserve:true,noaHome:{personality:{name:'夜巡者'},skin:'pelican',pendant:'halo',model:{id:'astral-7b',reasoning:'medium'}}});
  assert.equal(await page.evaluate(()=>window.state.profile.revision),5);
  const updates=(await callsOf(page)).filter(c=>c.name==='persona_manage'&&c.arguments.op==='update');
  assert.equal(updates.length,4);
  assert.equal(new Set(updates.map(u=>u.arguments.idempotencyKey)).size,4);
  for(const u of updates)assert.ok(u.arguments.expectedRevision>=1&&u.arguments.patch.parts.preferences.preserve===true);
  // unconnected capabilities clearly marked, not fake buttons
  await noa.getByText('Skill 管理',{exact:true}).waitFor();
  await noa.getByText('独立聊天',{exact:true}).waitFor();
  assert.equal(await noa.getByRole('button',{name:'管理 Skill'}).count(),0);
  assert.equal(await noa.getByRole('button',{name:'进入对话'}).count(),0);
  assert.ok(await noa.getByText('待接入',{exact:true}).count()>=3);

  // --- Admin page
  await page.locator('nav.noa-nav').getByRole('button',{name:/管理/}).click();
  const admin=page.locator('section[aria-label="管理"]');
  await admin.locator('h1').filter({hasText:'管理中心'}).waitFor();
  await admin.getByText('合成世界',{exact:false}).first().waitFor();
  await admin.getByRole('button',{name:'查看 星图',exact:true}).waitFor();
  if(SHOTS)await page.screenshot({path:resolve(SHOTS,'web-390-admin.png'),fullPage:true});
  // A2UI registration module
  await admin.getByRole('button',{name:'A2UI 注册',exact:true}).click();
  await admin.getByText('页面 character-card',{exact:true}).waitFor();
  await admin.getByText('激活版本 v1 · 人物卡',{exact:false}).waitFor();
  // validate
  await admin.getByRole('button',{name:'校验模板',exact:true}).click();
  await admin.getByText('校验通过 · character.card v1',{exact:true}).waitFor();
  // preview: renders in preview mode and never calls action_execute / publish
  await admin.getByRole('button',{name:'渲染预览',exact:true}).click();
  const preview=admin.locator('section[aria-label="模板预览"]');
  await preview.getByText('示例人物 · 人物卡',{exact:true}).waitFor();
  await preview.getByRole('button',{name:'确认收到'}).click();
  await preview.getByText('预览模式：不提交任何业务事务',{exact:true}).waitFor();
  assert.equal((await callsOf(page)).filter(c=>c.name==='action_execute').length,2,'preview must not submit actions');
  assert.equal((await callsOf(page)).filter(c=>c.name==='a2ui_manage'&&c.arguments.op==='publishA2ui').length,0);
  // publish immutable v2
  const tpl=await page.evaluate(()=>JSON.parse(document.querySelector('section[aria-label="管理"] textarea').value));
  tpl.version=2;
  await admin.locator('textarea').fill(JSON.stringify(tpl,null,2));
  await admin.getByRole('button',{name:'发布不可变版本',exact:true}).click();
  await admin.getByText('已登记 character.card v2',{exact:false}).waitFor();
  await admin.getByRole('button',{name:'激活 v2',exact:true}).click();
  await admin.getByRole('button',{name:'确认',exact:true}).click();
  await admin.getByText('已激活 character-card v2',{exact:true}).waitFor();
  await admin.getByText('激活版本 v2 · 人物卡',{exact:false}).waitFor();
  calls=await callsOf(page);
  assert.equal(lastCall(calls,'a2ui_manage','activateA2ui').arguments.expectedDigest,'d1');
  assert.equal(lastCall(calls,'a2ui_manage','activateA2ui').arguments.version,2);
  // rollback to v1 by expectedDigest
  await admin.getByRole('button',{name:'回退到 v1',exact:true}).click();
  await admin.getByRole('button',{name:'确认',exact:true}).click();
  await admin.getByText('已回退到 character-card v1',{exact:true}).waitFor();
  await admin.getByText('激活版本 v1 · 人物卡',{exact:false}).waitFor();
  calls=await callsOf(page);
  const rb=lastCall(calls,'a2ui_manage','rollbackA2ui');
  assert.equal(rb.arguments.expectedDigest,'d2-'+'character.card'.length);
  assert.equal(rb.arguments.surface,'character-card');
  assert.equal(rb.arguments.version,1);
  // deactivate
  await admin.getByRole('button',{name:'停用 character-card',exact:true}).click();
  await admin.getByRole('button',{name:'确认',exact:true}).click();
  await admin.getByText('已停用 character-card',{exact:true}).waitFor();
  await admin.getByText('未激活',{exact:true}).first().waitFor();
  assert.equal(lastCall(await callsOf(page),'a2ui_manage','deactivateA2ui').arguments.expectedDigest,'d1');
  // re-activate v1 for mount validation section
  await admin.getByRole('button',{name:'激活 v1',exact:true}).first().click();
  await admin.getByRole('button',{name:'确认',exact:true}).click();
  await admin.getByText('已激活 character-card v1',{exact:true}).waitFor();
  await admin.getByText('挂载验证',{exact:true}).waitFor();
  // assets module digest verify
  await admin.getByRole('button',{name:'资产管理',exact:true}).click();
  await admin.getByText('已激活页面',{exact:false}).first().waitFor();
  await admin.getByRole('button',{name:'校验摘要',exact:true}).first().click();
  await admin.getByText(/R2 回读与摘要校验通过/).waitFor();
  // actions module: read config, toggle with confirm
  await admin.getByRole('button',{name:'Action 管理',exact:true}).click();
  await admin.getByText('character.ack',{exact:false}).first().waitFor();
  await admin.getByRole('button',{name:'读取配置',exact:true}).first().click();
  await admin.getByText('Action 配置 · character.ack',{exact:true}).waitFor();
  await admin.getByRole('button',{name:'停用 character.ack',exact:true}).click();
  await admin.getByRole('button',{name:'确认',exact:true}).click();
  await admin.getByText('已停用 character.ack',{exact:true}).waitFor();
  assert.equal(lastCall(await callsOf(page),'action_manage','disableAction').arguments.expectedRevision,1);
  // director module: match + capability description only (no layout)
  await admin.getByRole('button',{name:'导演规则',exact:true}).click();
  await admin.getByPlaceholder('例如 星港').fill('星港');
  await admin.getByPlaceholder('例如 查看人物').fill('查看人物');
  await admin.getByRole('button',{name:'匹配模板',exact:true}).click();
  await admin.getByText('匹配完成 · 命中 1 个模板',{exact:true}).waitFor();
  await admin.getByText('模板 ID：character-card · v1',{exact:false}).first().waitFor();
  await admin.getByText('recordId',{exact:true}).first().waitFor();
  await admin.getByText('场景：星港；意图：查看人物；关键词：人物/档案',{exact:true}).waitFor();
  await admin.getByText('导演规则索引',{exact:true}).waitFor();
  const dq=lastCall(await callsOf(page),'director_query');
  assert.deepEqual({scene:dq.arguments.scene,intent:dq.arguments.intent,role:dq.arguments.role},{scene:'星港',intent:'查看人物',role:'owner'});
  // data module + dev mode JSON only when explicitly enabled
  await admin.getByRole('button',{name:'数据管理',exact:true}).click();
  await admin.getByRole('table',{name:'最近回执'}).waitFor();
  assert.equal(await admin.getByText('开发者视图',{exact:false}).count(),0);
  await admin.getByRole('switch',{name:/开发者模式/}).click();
  await admin.getByRole('button',{name:'应用显示模式',exact:true}).click();
  await admin.getByText('开发者视图 · 当前管理模块原始数据',{exact:true}).waitFor();
  // diag module
  await admin.getByRole('button',{name:'系统诊断',exact:true}).click();
  await admin.getByText('服务状态',{exact:false}).first().waitFor();
  // switch back to a business module with dev mode off: raw JSON gone
  await admin.getByRole('switch',{name:/开发者模式/}).click();
  await admin.getByRole('button',{name:'应用显示模式',exact:true}).click();
  await page.waitForTimeout(200);
  assert.equal(await admin.getByText('开发者视图',{exact:false}).count(),0);

  assert.deepEqual(errors,[],'no page errors');
  await page.close();
  console.log('PASS: web shell 390 — world/library/noa/admin flows');
}

// ---------------------------------------------------------------------------
// 2) Component gallery: SVG allow/reject, Markdown, Chart, Progress,
//    ItemGrid, LocalOrder, Table, Timeline, fallback, theme, MCP App frame
// ---------------------------------------------------------------------------
{
  const {page,errors}=await openPage(390,844);
  await page.evaluate(()=>{
    const c='https://noa.local/catalogs/core/v1';
    const card=document.querySelector('#card');
    NoaA2uiHost.renderV5Builtin(window.api,{builtin:'a2ui',campaignId:'test',worldlineId:'wl-test',surface:'gallery',revision:7,mount:'inline',asset:{surface:'gallery',digest:'g1'},actionBindings:{},messages:window.tmsg([
      {id:'root',component:'Column',children:['svgok','svgno','md','chart','progress','grid','order','table','timeline','empty','unknown']},
      {id:'svgok',component:'Svg','@catalogId':c,markup:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><circle cx="10" cy="10" r="9" fill="purple"/></svg>',description:'王庭纹章'},
      {id:'svgno',component:'Svg','@catalogId':c,markup:'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',description:'恶意纹章'},
      {id:'md',component:'RichMarkdown','@catalogId':c,text:'**任务状态**\n\n- 进度正常\n\n| 列 | 值 |\n|---|---|\n| 甲 | 1 |'},
      {id:'chart',component:'Chart','@catalogId':c,label:'星轨趋势',values:[3,5,4,8,6,9]},
      {id:'progress',component:'Progress','@catalogId':c,label:'任务',value:70},
      {id:'grid',component:'ItemGrid','@catalogId':c,label:'背包',columns:2,items:[{id:'a',label:'长剑',detail:'装备'},{id:'b',label:'药水',detail:'消耗品'}]},
      {id:'order',component:'LocalOrder','@catalogId':c,label:'出战顺序',items:[{id:'a',label:'甲'},{id:'b',label:'乙'}]},
      {id:'table',component:'Table','@catalogId':c,caption:'回执表',columns:['Action','状态'],rows:[['world.tick','applied']]},
      {id:'timeline',component:'Timeline','@catalogId':c,label:'最近活动',items:[{id:'t1',title:'星港事变',detail:'封锁',time:'第10日'}]},
      {id:'empty',component:'EmptyState','@catalogId':c,title:'暂无内容',detail:'稍后再试',glyph:'✦'},
      {id:'unknown',component:'Badge','@catalogId':c,text:'待接入',tone:'warning'}
    ],{card:{},draft:{},params:{},meta:{}},'gallery')},card);
  });
  await page.getByRole('img',{name:'王庭纹章'}).waitFor();
  await page.getByText('SVG 已拒绝',{exact:false}).waitFor();
  await page.locator('#card strong').filter({hasText:'任务状态'}).waitFor();
  await page.locator('#card table').filter({hasText:'甲'}).waitFor();
  const chart=page.getByRole('img',{name:'星轨趋势 折线图'});
  await chart.waitFor();
  assert.ok((await chart.locator('polyline').count())>=1);
  assert.equal(await page.getByRole('progressbar',{name:'任务'}).getAttribute('aria-valuenow'),'70');
  assert.equal(await page.locator('#card .noa-progress-fill').getAttribute('style'),'width: 70%;');
  await page.getByRole('region',{name:'背包'}).getByText('长剑').waitFor();
  const order=page.getByRole('region',{name:'出战顺序'});
  await order.getByRole('button',{name:'乙 上移'}).click();
  assert.match(await order.locator('li').first().innerText(),/乙/);
  await order.getByRole('button',{name:'乙 下移'}).click();
  assert.match(await order.locator('li').first().innerText(),/甲/);
  await page.locator('#card').getByText('world.tick',{exact:true}).waitFor();
  await page.locator('#card').getByText('星港事变',{exact:true}).waitFor();
  await page.locator('#card').getByText('暂无内容',{exact:true}).waitFor();
  assert.equal(await page.locator('#card').getByText('待接入',{exact:true}).count(),1);
  // MCP App host path: renderV5Builtin a2ui layout inside the MCP frame
  if(SHOTS)await page.screenshot({path:resolve(SHOTS,'mcp-app-390-gallery.png'),fullPage:true});
  // error recovery: a template that throws in render is caught by Boundary
  await page.evaluate(()=>{
    NoaA2uiHost.renderV5Builtin(window.api,{builtin:'a2ui',campaignId:'test',worldlineId:'wl-test',surface:'broken',revision:7,mount:'inline',asset:{surface:'broken',digest:'g2'},actionBindings:{},messages:[{version:'1.0',createSurface:{surfaceId:'broken',catalogId:'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json',components:[{id:'root',component:'Column',children:['missing-node']}],dataModel:{}}}]},document.querySelector('#card'));
  });
  // Either the processor rejects (Boundary alert) or an empty surface; must not crash the page.
  await page.waitForTimeout(300);
  assert.deepEqual(errors,[],'no page errors in gallery');
  // multi-surface state sync: world page instance refreshes after an action, sibling stays consistent via re-read
  await page.close();
  console.log('PASS: component gallery + MCP frame + error boundary');
}

// ---------------------------------------------------------------------------
// 3) Viewport matrix screenshots for the four top-level pages
// ---------------------------------------------------------------------------
if(SHOTS){
  for(const width of [375,402,430]){
    const {page,errors}=await openPage(width,900);
    const open=async(tab,label)=>{
      if(tab!=='world')await page.locator('nav.noa-nav').getByRole('button',{name:new RegExp(label)}).click();
      await page.locator('section[aria-label="'+label+'"]').locator('h1').first().waitFor();
      await page.waitForTimeout(250);
    };
    await open('world','世界');await page.screenshot({path:resolve(SHOTS,`web-${width}-world.png`),fullPage:true});
    await open('noa','诺娅');await page.getByText('人格标识 noa',{exact:true}).waitFor();await page.waitForTimeout(250);await page.screenshot({path:resolve(SHOTS,`web-${width}-noa.png`),fullPage:true});
    await open('library','图书馆');await page.getByRole('button',{name:'查看 合成人物'}).waitFor();await page.waitForTimeout(250);await page.screenshot({path:resolve(SHOTS,`web-${width}-library.png`),fullPage:true});
    await open('admin','管理');await page.getByText('合成世界',{exact:false}).first().waitFor();await page.waitForTimeout(250);await page.screenshot({path:resolve(SHOTS,`web-${width}-admin.png`),fullPage:true});
    // touch target + overflow sanity: bottom nav visible and no horizontal scroll
    const overflow=await page.evaluate(()=>({doc:document.documentElement.scrollWidth,win:innerWidth}));
    assert.ok(overflow.doc<=overflow.win+1,`horizontal overflow at ${width}px: ${overflow.doc}>${overflow.win}`);
    const navBox=await page.locator('nav.noa-nav').boundingBox();
    assert.ok(navBox&&navBox.height>=44,`bottom nav too small at ${width}px`);
    assert.deepEqual(errors,[],`no page errors at ${width}px`);
    await page.close();
  }
  // MCP App render matrix (same A2UI component renderer as the MCP App resource) across all four viewports
  for(const width of [375,390,402,430]){
    const {page,errors}=await openPage(width,844);
    await page.evaluate(()=>NoaA2uiHost.renderV5Builtin(window.api,{builtin:'v5',campaignId:'test',worldlineId:'wl-test',revision:7,label:'合成世界'},document.querySelector('#card')));
    await page.locator('#card').getByText('合成世界',{exact:false}).first().waitFor();
    await page.waitForTimeout(250);
    await page.screenshot({path:resolve(SHOTS,`mcp-app-${width}-world.png`),fullPage:true});
    const mcpOverflow=await page.evaluate(()=>({doc:document.documentElement.scrollWidth,win:innerWidth}));
    assert.ok(mcpOverflow.doc<=mcpOverflow.win+1,`MCP App horizontal overflow at ${width}px: ${mcpOverflow.doc}>${mcpOverflow.win}`);
    await page.close();
  }
  for(const width of [375,390,402,430]){
    const {page,errors}=await openPage(width,844);
    await page.evaluate(()=>{
      const c='https://noa.local/catalogs/core/v1';
      NoaA2uiHost.renderV5Builtin(window.api,{builtin:'a2ui',campaignId:'test',worldlineId:'wl-test',surface:'mcp-card',revision:7,mount:'inline',asset:{surface:'mcp-card',digest:'m1'},actionBindings:{},messages:window.tmsg([
        {id:'root',component:'Column',children:['title','md','chart','progress','grid']},
        {id:'title',component:'Heading','@catalogId':c,text:'星港档案',size:'section'},
        {id:'md',component:'RichMarkdown','@catalogId':c,text:'**任务状态**\n\n- 进度正常'},
        {id:'chart',component:'Chart','@catalogId':c,label:'星轨趋势',values:[3,5,4,8]},
        {id:'progress',component:'Progress','@catalogId':c,label:'任务',value:70},
        {id:'grid',component:'ItemGrid','@catalogId':c,label:'背包',columns:2,items:[{id:'a',label:'长剑',detail:'装备'}]}
      ],{card:{},draft:{},params:{},meta:{}},'mcp-card')},document.querySelector('#card'));
    });
    await page.getByRole('img',{name:'星轨趋势 折线图'}).waitFor();
    await page.waitForTimeout(200);
    await page.screenshot({path:resolve(SHOTS,`mcp-app-${width}-gallery.png`),fullPage:true});
    assert.deepEqual(errors,[],`no page errors in MCP App frame at ${width}px`);
    await page.close();
  }
  console.log('PASS: viewport matrix 375/390/402/430 screenshots');
}
await browser.close();
console.log('PASS: V5.1 presentation rework local browser acceptance (synthetic transport; hosted acceptance pending)');
