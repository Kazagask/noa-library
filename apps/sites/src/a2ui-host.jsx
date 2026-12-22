import React, {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {A2uiSurface, MarkdownComponentContext} from '@a2ui/react';
import {MessageProcessor} from '@a2ui/web_core';
import {basicCatalog, injectBasicCatalogStyles} from '@a2ui/web_core/catalogs/basic/v1';

import {browserCore} from './a2ui-visuals.jsx';
const roots = new WeakMap();
const catalogId = basicCatalog.id;
export const wire = (components, model={}, surfaceId='noa') => [
  {version:'1.0',createSurface:{surfaceId,catalogId}},
  {version:'1.0',updateComponents:{surfaceId,components}},
  {version:'1.0',updateDataModel:{surfaceId,path:'/',value:model}}
];

// Per-mount processor: data model and action listeners never cross surfaces.
export function Surface({messages, onAction}) {
  const [processor] = useState(()=>{
    const p=new MessageProcessor([basicCatalog,browserCore], onAction);
    try { p.processMessages(messages); return p; }
    catch(e){p.dispose();throw e;}
  });
  useEffect(()=>()=>processor.dispose(),[processor]);
  return <MarkdownComponentContext.Provider value={PlainText}>
    {Array.from(processor.model.surfacesMap.values()).map(s=><A2uiSurface key={s.id} surface={s}/>)}
  </MarkdownComponentContext.Provider>;
}
function PlainText({markdown}) {return <span style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{markdown}</span>;}
class Boundary extends React.Component {
  state={error:null};
  static getDerivedStateFromError(error){return {error};}
  componentDidCatch(error){console.error(error.stack);}
  render(){return this.state.error?<p role="alert">A2UI 渲染失败：{this.state.error.message}</p>:this.props.children;}
}

export function mount(root, element) {
  injectBasicCatalogStyles();
  if(roots.has(root)){const old=roots.get(root);old.observer.disconnect();old.r.unmount();}
  const r=createRoot(root);r.render(<Boundary>{element}</Boundary>);
  const observer=new MutationObserver(()=>{
    if(!root.isConnected){observer.disconnect();if(roots.get(root)?.r===r){r.unmount();roots.delete(root);}}
  });
  roots.set(root,{r,observer});observer.observe(document.body,{childList:true,subtree:true});
}

export const unwrap=reply=>{
  const r=reply?.structuredContent??JSON.parse(reply?.content?.find(x=>x.type==='text')?.text??'null');
  if(!r||r.ok===false||reply.isError)throw Error(r?.message??r?.code??'请求失败');
  return r.data??r;
};
const call=(app,name,args)=>app.callServerTool({name,arguments:args}).then(unwrap);

// Deterministic A2UI composition from trusted, existing read contracts.
function panel(entries,model={}){
  const components=[], handlers=new Map(), children=[];
  entries.forEach((entry,i)=>{
    const id='item_'+i;children.push(id);
    if(entry.click){
      const label=id+'_label';
      components.push({id:label,component:'Text',text:entry.text},
        {id,component:'Button',child:label,action:{event:{name:id,context:entry.context??{}}}});
      handlers.set(id,entry.click);
    }else if(entry.bind){
      components.push({id,component:'TextField',label:entry.text,value:{'@path':entry.bind},variant:entry.long?'longText':'shortText'});
    }else components.push({id,component:'Text',text:entry.text});
  });
  components.push({id:'root',component:'Column',children});
  return {messages:wire(components,model),onAction:async a=>{
    const fn=handlers.get(a.name);
    if(fn&&a.sourceComponentId===a.name)await fn(a.context);
  }};
}

function World({app,data,library=false}){
  const scope={campaignId:data.campaignId,worldlineId:data.worldlineId};
  const revision=React.useRef(data.revision), live=React.useRef(true), busy=React.useRef(false);
  const [screen,setScreen]=useState({entries:[{text:'正在读取…'}]});
  const [templates,setTemplates]=useState(null);
  const [error,setError]=useState('');
  const [generation,replace]=useState(0);
  useEffect(()=>{live.current=true;if(library)showLibrary();else run({tool:'worldline_manage',arguments:{...scope,op:'worldCard'}});return()=>{live.current=false;};},[]);
  const set=(entries,model={})=>{if(live.current){setTemplates(null);setScreen({entries,model});replace(v=>v+1);}};
  const fail=e=>{if(live.current)setError(String(e.message??e));};
  function guarded(fn){return async context=>{
    if(busy.current||!live.current)return;
    busy.current=true;setError('');
    try{await fn(context);}catch(e){fail(e);}finally{busy.current=false;}
  };}
  const read=(section,view,extra={})=>({tool:'state_read',arguments:{...scope,section,view,expectedRevision:revision.current,...extra}});
  const showLibrary=()=>set(Object.entries({actors:'人物',factions:'势力',spaces:'空间',clocks:'时间',schedules:'调度',noa:'导演规则'}).map(([s,text])=>({text,click:()=>run(read(s,s==='noa'?'card':'list'))})));
  async function run(query){
    const r=await call(app,query.tool,query.arguments);
    if(!live.current)return;
    const a=query.arguments, state=query.tool==='state_read', entries=[];
    if(state&&Number.isSafeInteger(r.revision))revision.current=r.revision;
    entries.push({text:'R'+revision.current+' · '+scope.campaignId+' / '+scope.worldlineId});
    const next=(text,q)=>entries.push({text,click:()=>run(q)});
    if(state&&a.view==='list'){
      for(const item of r.items??[])next(item.name??item.id??item.key,read(a.section,'card',{id:item.id??item.key}));
    }else if(state&&a.view==='card'){
      entries.push({text:JSON.stringify(r.card,null,2)});
      for(const x of r.unloaded??[])next('展开 '+x.path,x.nextQuery);
      if(r.refNextQuery)next('更多引用',r.refNextQuery);
      next('全部字段',read(a.section,'fields',{...(a.section==='noa'?{}:{id:a.id}),path:''}));
      entries.push({text:'编辑路径',bind:'/path'},{text:'新值 JSON',bind:'/value',long:true},
        {text:'提交单字段修改',context:{path:{'@path':'/path'},value:{'@path':'/value'}},click:async ({path,value})=>{
          if(typeof path!=='string'||!path.startsWith('/')||path.startsWith('/$ref'))throw Error('请输入可写字段路径');
          const desired=JSON.parse(value);
          if(!window.confirm('确认提交 '+path+'？'))return;
          const receipt=await call(app,'state_commit',{...scope,expectedRevision:revision.current,idempotencyKey:'ui-'+crypto.randomUUID(),operations:[{op:'set',section:a.section,...(a.section==='noa'?{}:{id:a.id}),path,value:desired}]});
          revision.current=receipt.revision??receipt.appliedRevision??revision.current;
          await run(read(a.section,'card',a.section==='noa'?{}:{id:a.id}));
        }});
    }else if(state&&a.view==='fields'){
      for(const f of r.fields??[])next(f.path,read(a.section,'value',{...a,path:f.path,cursor:undefined}));
    }else{
      entries.push({text:JSON.stringify(Object.hasOwn(r,'value')?r.value:r,null,2)});
      for(const item of r.items??[]){
        if(item.worldlineId===scope.worldlineId)next(item.worldlineId,{tool:'worldline_manage',arguments:{...scope,op:'worldlineCard'}});
        if(item.documentId)next(item.title??item.documentId,{tool:'worldline_manage',arguments:{...scope,op:'readSettingDocument',documentId:item.documentId,viewer:'gm',view:'value',path:''}});
      }
      for(const entry of Object.values(r.entries??{})){const q=entry?.nextQuery??entry;if(q?.tool&&q.arguments)next(entry.label??q.arguments.op??q.arguments.section,q);}
    }
    if(r.nextCursor)next('下一页',{...query,arguments:{...a,cursor:r.nextCursor}});
    set(entries,{path:'',value:''});
  }
  const menu=panel([
    {text:'世界',click:guarded(()=>run({tool:'worldline_manage',arguments:{...scope,op:'worldCard'}}))},
    {text:'世界设定',click:guarded(()=>run({tool:'worldline_manage',arguments:{...scope,op:'listSettingDocuments',viewer:'gm'}}))},
    {text:'档案导航',click:guarded(showLibrary)},
    {text:'副本页面',click:guarded(async()=>{
      const r=await call(app,'action_manage',{campaignId:scope.campaignId,op:'listA2ui'});
      if(live.current){setTemplates(r.items??[]);replace(v=>v+1);}
    })},
    {text:'刷新',click:guarded(async()=>{const r=await call(app,'ui_view',{...scope,surface:'v5'});revision.current=r.revision;await run({tool:'worldline_manage',arguments:{...scope,op:'worldCard'}});})}
  ]);
  const view=panel(screen.entries.map(e=>e.click?{...e,click:guarded(e.click)}:e),screen.model);
  return <section aria-label="NOA 世界面板">
    <Surface {...menu}/>{error&&<p role="alert">{error}</p>}
    <Boundary key={generation}>{templates?<TemplateBrowser app={app} scope={scope} items={templates}/>:<Surface {...view}/>}</Boundary>
  </section>;
}
export function renderV5Builtin(app,data,root){
  mount(root,data.builtin==='a2ui'?<RegisteredSurface app={app} layout={data}/>:<World app={app} data={data}/>);
}

// Host navigation is intentionally outside the protocol; all business panels
// share Surface, including the NOA profile and the library.
export const tabs=Object.freeze([
  {id:'world',label:'世界',icon:'◈',enabled:true},
  {id:'play',label:'跑团',icon:'⚄',enabled:false},
  {id:'noa',label:'诺娅',icon:'✦',enabled:true},
  {id:'library',label:'图书馆',icon:'▤',enabled:true},
  {id:'admin',label:'管理',icon:'⚙',enabled:true}
]);
const webApp={callServerTool:async input=>{
  const response=await fetch('/api/tools',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json','accept':'application/json'},body:JSON.stringify(input)});
  if(!response.ok)throw Error(response.status===401?'会话已失效，请重新登录':response.status===403?'需要所有者权限':'请求失败 HTTP '+response.status);
  return {structuredContent:await response.json()};
}};
function NoaProfile({app}){
  const [profile,setProfile]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[detail,setDetail]=useState(null),[version,refresh]=useState(0);
  const busy=React.useRef(false),live=React.useRef(true);
  async function load(){const r=await call(app,'persona_load',{});if(live.current){setProfile(r);refresh(n=>n+1);}}
  useEffect(()=>{live.current=true;load().catch(e=>{if(live.current)setError(e.message);});return()=>{live.current=false;};},[]);
  function run(fn){return async context=>{
    if(busy.current||!live.current)return;busy.current=true;
    try{await fn(context);if(live.current)setError('');}catch(e){if(live.current)setError(e.message);}finally{busy.current=false;}
  };}
  const prefs=profile?.core?.preferences;
  const home=prefs?.noaHome??{};
  const persona=home.personality??{};
  const save=async (changes)=>{
    if(!profile?.personaId||!Number.isSafeInteger(profile.revision))throw Error('人格档案不可写');
    const currentPrefs=prefs&&typeof prefs==='object'&&!Array.isArray(prefs)?prefs:{};
    const patch={parts:{preferences:{...currentPrefs,noaHome:{...home,...changes}}}};
    await call(app,'persona_update',{personaId:profile.personaId,expectedRevision:profile.revision,patch,idempotencyKey:'noa-home-'+crypto.randomUUID()});
    if(live.current){await load();setNotice('配置已提交并独立回读。模型执行仍待接入。');}
  };
  const entries=[{text:'✦ 诺娅 · 星夜银白'},{text:!profile?'正在读取人格档案…':'权威人格档案已读取'},
    ...(profile?[{text:'人格标识 '+String(profile.personaId??'未返回')},{text:'版本 '+String(profile.revision??'未返回')}]:[])];
  if(profile?.core){
    entries.push({text:'当前人格预设',bind:'/personality'},{text:'模型配置（标识）',bind:'/model'},{text:'思考强度',bind:'/reasoning'},
      {text:'保存人格配置',context:{name:{'@path':'/personality'},model:{'@path':'/model'},reasoning:{'@path':'/reasoning'}},click:run(async ({name,model,reasoning})=>{
        if([name,model,reasoning].some(x=>typeof x!=='string'||x.length>160))throw Error('配置格式无效');
        if(!window.confirm('保存人格配置？'))return;await save({personality:{name,model,reasoning}});
      })},
      {text:'衣装标识（视觉资产待迁移）',bind:'/skin'},{text:'保存衣装配置',context:{skin:{'@path':'/skin'}},click:run(async ({skin})=>{
        if(typeof skin!=='string'||skin.length>160)throw Error('衣装标识无效');
        if(!window.confirm('保存衣装配置？'))return;await save({skin});
      })},
      {text:'个人记忆',click:run(async()=>{const p=await call(app,'persona_load',{part:'episodes',limit:5});if(live.current)setDetail(p);})},
      {text:'个人资产档案',click:run(async()=>{const p=await call(app,'persona_load',{part:'artifacts',limit:5});if(live.current)setDetail(p);})});
  }
  entries.push({text:'独立聊天 · 待接入（未连接模型会话）'},{text:'Skill · 待接入（无可调用能力目录）'},{text:'立绘资源 · 等待资产迁移'});
  return <><Boundary key={version}><Surface {...panel(entries,{personality:persona.name??'',model:persona.model??'',reasoning:persona.reasoning??'',skin:home.skin??''})}/></Boundary>
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
    {detail&&<Boundary key={JSON.stringify(detail).slice(0,250)}><Surface {...panel([{text:JSON.stringify(detail,null,2)}])}/></Boundary>}</>;
}
// Same registered layout is mounted in independent processors, not copied into
// a second page registry. The host alone supplies scope and overlay chrome.
function RegisteredSurface({app,layout}){
  const [current,setCurrent]=useState(layout),[status,setStatus]=useState(''),[generation,refresh]=useState(0);
  const busy=React.useRef(false),live=React.useRef(true),locked=React.useRef(false);
  useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
  async function onAction(event){
    const actionId=current.actionBindings?.[event.name];
    if(!actionId||typeof actionId!=='string'||!Object.hasOwn(current.actionBindings??{},event.name)||busy.current||locked.current||!live.current)return;
    if(!window.confirm('执行 Action '+actionId+'？'))return;
    busy.current=true;const idempotencyKey='ui-action-'+crypto.randomUUID();
    const scope={campaignId:current.campaignId,worldlineId:current.worldlineId};
    try{
      const r=await call(app,'action_execute',{...scope,actionId,expectedRevision:current.revision,idempotencyKey,params:event.context??{},uiBinding:{surface:current.asset.surface,digest:current.asset.digest,sourceComponentId:event.sourceComponentId,event:event.name}});
      if(!live.current)return;
      if(!r.receipt?.id||r.receipt.status!=='applied')throw Error('未收到已提交回执');
      setStatus('已提交回执 '+r.receipt.id+' · R'+r.receipt.appliedRevision);
      try{
        const next=await call(app,'ui_view',{...scope,surface:current.asset.surface,mount:current.mount,params:current.params,expectedRevision:r.receipt.appliedRevision});
        if(live.current&&next.asset?.digest===current.asset.digest&&next.revision===r.receipt.appliedRevision){setCurrent(next);refresh(n=>n+1);}
        else{locked.current=true;if(live.current)setStatus(s=>s+'；界面版本已变，请关闭后重新打开');}
      }catch(e){locked.current=true;if(live.current)setStatus(s=>s+'；刷新失败，请关闭后重新打开');}
    }catch(e){locked.current=true;if(live.current)setStatus('提交未确认：'+e.message+'；请先查回执 '+idempotencyKey+'，不要重复点击');}
    finally{busy.current=false;}
  }
  return <><Boundary key={generation}><Surface messages={current.messages} onAction={onAction}/></Boundary>{status&&<p role="status">{status}</p>}</>;
}
function TemplateBrowser({app,scope,items}){
  const [instances,setInstances]=useState([]),[notice,setNotice]=useState(''),[overlay,setOverlay]=useState(null);
  const live=React.useRef(true),busy=React.useRef(false),serial=React.useRef(0);
  const dialog=React.useRef(null);
  useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
  useEffect(()=>{if(overlay&&!dialog.current?.open)dialog.current?.showModal();},[overlay]);
  async function open(t,mount,recordId){
    if(busy.current||!live.current)return;
    busy.current=true;setNotice('');
    try{
      const params=t.query?.idParameter?{[t.query.idParameter]:recordId}:undefined;
      const r=await call(app,'ui_view',{...scope,surface:t.surface,mount,...(params?{params}:{})});
      if(!live.current)return;
      if(r.campaignId!==scope.campaignId||r.worldlineId!==scope.worldlineId||r.asset?.digest!==t.digest)throw Error('布局或世界线已变化，请刷新注册列表');
      const instance={id:++serial.current,layout:r,label:t.label,mount};
      if(mount==='drawer'||mount==='modal')setOverlay(instance);
      else setInstances(current=>mount==='page'?[instance,...current.filter(x=>x.mount!=='page')].slice(0,4):[instance,...current].slice(0,4));
    }catch(e){if(live.current)setNotice(e.message);}finally{busy.current=false;}
  }
  const selector=panel(items.flatMap((t,i)=>{
    const path='/record_'+i,parameter=t.query?.idParameter;
    return [{text:t.label},...(parameter?[{text:'参数 '+parameter,bind:path}]:[]),
      ...t.mounts.map(mount=>({text:t.label+' · '+({inline:'内嵌',page:'页面',drawer:'抽屉',modal:'弹窗'}[mount]),context:parameter?{recordId:{'@path':path}}:{},click:context=>open(t,mount,context?.recordId)}))];
  }).concat(items.length?[]:[{text:'尚无已激活 A2UI 页面'}]),Object.fromEntries(items.map((_,i)=>['record_'+i,''])));
  const content=x=><article key={x.id} aria-label={x.label+' '+x.mount}><RegisteredSurface app={app} layout={x.layout}/></article>;
  return <section><Surface {...selector}/>{notice&&<p role="alert">{notice}</p>}
    {instances.map(x=><section key={x.id}>{content(x)}<button type="button" onClick={()=>setInstances(xs=>xs.filter(y=>y.id!==x.id))}>关闭 {x.label}</button></section>)}
    {overlay&&<dialog ref={dialog} className={'noa-overlay '+overlay.mount} onClose={()=>setOverlay(null)}><button type="button" onClick={()=>dialog.current?.close()}>关闭 {overlay.label}</button>{content(overlay)}</dialog>}
  </section>;
}
function AssetAdmin({app,scope}){
  const [generation,tick]=useState(0),[items,setItems]=useState([]),[notice,setNotice]=useState(''),[preview,setPreview]=useState(null);
  const running=React.useRef(false),live=React.useRef(true);
  const manage=(op,args={})=>call(app,'action_manage',{campaignId:scope.campaignId,op,...args});
  useEffect(()=>{
    live.current=true;
    if(scope.campaignId)manage('listA2ui').then(r=>{if(live.current){setItems(r.items??[]);tick(n=>n+1);}}).catch(e=>{if(live.current)setNotice(e.message);});
    return()=>{live.current=false;};
  },[]);
  const handle=fn=>async context=>{
    if(running.current||!scope.campaignId||!live.current)return;running.current=true;
    try{await fn(context);}catch(e){if(live.current)setNotice(e.message);}finally{running.current=false;}
  };
  async function refresh(){const r=await manage('listA2ui');if(live.current){setItems(r.items??[]);tick(n=>n+1);}}
  const entries=[{text:'A2UI 模板管理 · '+(scope.campaignId??'等待选择')},
    {text:'模板 JSON',bind:'/template',long:true},
    {text:'发布不可变版本',context:{template:{'@path':'/template'}},click:handle(async ({template})=>{
      const t=JSON.parse(template);const r=await manage('publishA2ui',{template:t});if(!live.current)return;
      setNotice('已登记 '+r.assetId+' v'+r.version+' · 尚未激活');
      const read=await manage('readA2ui',{assetId:t.assetId,surface:t.surface,version:t.version});
      if(live.current){setPreview({template:read.template,active:read.active});}
    })},
    ...items.flatMap(t=>[{text:t.label+' · v'+t.version+' · '+t.surface},
      {text:'查看 '+t.label,click:handle(async()=>{if(live.current)setPreview({registered:t});})},
      {text:'停用 '+t.label,click:handle(async()=>{if(!window.confirm('停用 '+t.label+'？'))return;await manage('deactivateA2ui',{surface:t.surface,expectedDigest:t.digest});if(live.current){setPreview(null);setNotice('已停用');await refresh();}})}]),
    {text:'刷新激活列表',click:handle(refresh)}];
  const example=JSON.stringify({assetId:'character.card',surface:'character-card',version:1,label:'人物卡',director:'查看人物',mounts:['inline','page'],query:{section:'actors',id:'实际人物ID'},components:[{id:'root',component:'Text',text:{'@path':'/card/name'}}]},null,2);
  return <section><Boundary key={generation}><Surface {...panel(entries,{template:example})}/></Boundary>
    {notice&&<p role="status">{notice}</p>}
    {preview?.template&&<Boundary key={preview.template.assetId+'/'+preview.template.version}>
      <Surface {...panel([{text:'已验证布局 · '+preview.template.label},{text:'激活版本 '+preview.template.version,click:handle(async()=>{
        await manage('activateA2ui',{assetId:preview.template.assetId,surface:preview.template.surface,version:preview.template.version,expectedDigest:preview.active?.digest??null});if(live.current){setNotice('已激活');setPreview(null);await refresh();}
      })}])}/></Boundary>}
    {preview?.registered&&<Boundary key={preview.registered.digest}><TemplateBrowser app={app} scope={scope} items={[preview.registered]}/></Boundary>}
  </section>;
}
function WebHost({app}){
  const initial=tabs.find(t=>t.enabled&&location.pathname==='/'+t.id)?.id??'world';
  const [tab,setTab]=useState(initial),[list,setList]=useState([]),[scope,setScope]=useState({}),[data,setData]=useState(null),[error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    call(app,'campaign_list',{}).then(r=>{
      if(!active)return;
      setList(r.campaigns??[]);
      const c=(r.campaigns??[]).find(x=>x.id===r.active?.campaignId)??r.campaigns?.[0];
      if(c)setScope({campaignId:c.id,worldlineId:c.worldlines.includes(r.active?.worldlineId)?r.active.worldlineId:c.worldlines[0]});
    }).catch(e=>{if(active)setError(e.message);});
    const pop=()=>setTab(tabs.find(t=>t.enabled&&location.pathname==='/'+t.id)?.id??'world');
    addEventListener('popstate',pop);
    return()=>{active=false;removeEventListener('popstate',pop);};
  },[]);
  useEffect(()=>{
    let active=true;setData(null);setError('');
    if(scope.campaignId&&scope.worldlineId)call(app,'ui_view',{...scope,surface:'v5'}).then(r=>{
      if(active&&r.campaignId===scope.campaignId&&r.worldlineId===scope.worldlineId)setData(r);
    }).catch(e=>{if(active)setError(e.message);});
    return()=>{active=false;};
  },[scope.campaignId,scope.worldlineId]);
  function selectTab(id){if(tabs.some(t=>t.id===id&&t.enabled)){history.pushState(null,'','/'+id);setTab(id);}}
  const selected=list.find(x=>x.id===scope.campaignId);
  const scopeKey=scope.campaignId+'/'+scope.worldlineId;
  const validData=!!data&&data?.campaignId===scope.campaignId&&data?.worldlineId===scope.worldlineId;
  return <div className="noa-shell">
    <header><strong>✦ NOA</strong><span>阿卡夏图书馆</span></header>
    <main>
      {(tab==='world'||tab==='library'||tab==='admin')&&<div className="noa-scope">
        <label>世界<select value={scope.campaignId??''} onChange={e=>{const c=list.find(x=>x.id===e.target.value);if(c)setScope({campaignId:c.id,worldlineId:c.worldlines[0]});}}>
          {!list.length&&<option value="">等待世界列表</option>}{list.map(c=><option key={c.id} value={c.id}>{c.title??c.id}</option>)}</select></label>
        <label>世界线<select value={scope.worldlineId??''} onChange={e=>setScope(s=>({...s,worldlineId:e.target.value}))}>{selected?.worldlines.map(w=><option key={w}>{w}</option>)}</select></label>
      </div>}
      {error&&<p role="alert">{error}</p>}
      {(tab==='world'||tab==='library')&&(validData?<World key={scopeKey+'/'+tab} app={app} data={data} library={tab==='library'}/>:<p>等待世界状态</p>)}
      {tab==='noa'&&<NoaProfile app={app} scope={scope}/>}
      {tab==='admin'&&<><AssetAdmin key={scopeKey} app={app} scope={scope}/><a href="/">打开现有管理后台（存量功能迁移中）</a></>}
    </main>
    <nav aria-label="底部导航">{tabs.filter(t=>t.enabled).map(t=><button key={t.id} aria-current={tab===t.id?'page':undefined} onClick={()=>selectTab(t.id)}><span aria-hidden="true">{t.icon}</span>{t.label}</button>)}</nav>
  </div>;
}
export function renderWebShell(root,app=webApp){mount(root,<WebHost app={app}/>);}
