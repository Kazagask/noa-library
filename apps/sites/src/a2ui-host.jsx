import React, {useEffect, useMemo, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {A2uiSurface, MarkdownComponentContext} from '@a2ui/react';
import {MessageProcessor} from '@a2ui/web_core';
import {injectBasicCatalogStyles} from '@a2ui/web_core/catalogs/basic/v1';

import {browserCore} from './a2ui-visuals.jsx';
// Official basic catalog (v1) with NOA UI Kit render implementations. The
// catalog id, schemas, functions and event bindings are unchanged.
import {basicReactCatalog} from './a2ui-basic.jsx';
import {createUi, renderViewModel, renderFallback} from './a2ui-view.js';
import {injectNoaTheme, applyTheme} from './a2ui-theme.js';
import {cn, ThemeProvider, ThemeSegmented, Dialog, Toaster, Alert, Button, Select, GlyphIcon, useTheme} from './ui/index.js';
import {UiPreview} from './ui-preview.jsx';

const roots=new WeakMap();
const catalogId=basicReactCatalog.id;

// ---------------------------------------------------------------------------
// A2UI wire: host owns lifecycle, data model and action dispatch. Every
// business panel on every page is an A2UI Surface built from a ViewModel.
// ---------------------------------------------------------------------------
export const wire=(components,model={},surfaceId='noa')=>[
  {version:'1.0',createSurface:{surfaceId,catalogId}},
  {version:'1.0',updateComponents:{surfaceId,components}},
  {version:'1.0',updateDataModel:{surfaceId,path:'/',value:model}}
];

export function Surface({messages,onAction}){
  const actionRef=useRef(onAction);
  actionRef.current=onAction;
  const processor=useMemo(()=>{
    const p=new MessageProcessor([basicReactCatalog,browserCore],a=>actionRef.current?.(a));
    try{p.processMessages(messages);return p;}
    catch(e){p.dispose();throw e;}
  },[messages]);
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
  render(){return this.state.error?<Alert tone="danger" role="alert">A2UI 渲染失败：{this.state.error.message}</Alert>:this.props.children;}
}

export function mount(root, element) {
  injectBasicCatalogStyles();
  injectNoaTheme();
  if(roots.has(root)){const old=roots.get(root);old.observer.disconnect();old.r.unmount();}
  const r=createRoot(root);r.render(<Boundary>{element}</Boundary>);
  const observer=new MutationObserver(()=>{
    if(!root.isConnected){observer.disconnect();if(roots.get(root)?.r===r){r.unmount();roots.delete(root);}}
  });
  roots.set(root,{r,observer});observer.observe(document.body,{childList:true,subtree:true});
  return {unmount(){observer.disconnect();try{r.unmount();}catch{/* already unmounted */}if(roots.get(root)?.r===r)roots.delete(root);}};
}
export function unmount(root){
  const entry=roots.get(root);
  if(!entry)return;
  entry.observer.disconnect();
  try{entry.r.unmount();}catch{/* already unmounted */}
  roots.delete(root);
}

export const unwrap=reply=>{
  const r=reply?.structuredContent??JSON.parse(reply?.content?.find(x=>x.type==='text')?.text??'null');
  if(!r||r.ok===false||reply?.isError){
    const e=Error(r?.message??r?.code??'请求失败');
    e.code=typeof r?.code==='string'?r.code:'';
    e.details=r?.details&&typeof r.details==='object'?r.details:undefined;
    e.businessRejected=!!(r&&r.ok===false);
    throw e;
  }
  return r.data??r;
};
const call=(app,name,args)=>app.callServerTool({name,arguments:args}).then(unwrap);
// Owner-protected operational API. Never inflates maxBytes: export reads are
// bounded by server-side chunk/page limits and carried by explicit cursors.
const adminApi=async input=>{
  const res=await fetch('/api/admin',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json',accept:'application/json'},body:JSON.stringify(input)});
  const body=await res.json().catch(()=>null);
  if(!res.ok||body?.code){const e=Error(body?.error??body?.message??'管理 API 请求失败');e.code=body?.code??'http_'+res.status;throw e;}
  return body;
};

const errText=e=>String(e?.message??e??'未知错误');
const one=v=>Array.isArray(v)?v[0]:v;
const shortDigest=d=>typeof d==='string'&&d.length>16?d.slice(0,10)+'…'+d.slice(-4):String(d??'—');
const newKey=prefix=>prefix+'-'+((globalThis.crypto?.randomUUID?.()??(Date.now().toString(36)+Math.random().toString(36).slice(2,10))));
function useAlive(){const live=useRef(true);useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);return live;}

// ViewModel → A2UI view helper. `render(ui)` returns root block ids; the
// returned object is consumed by <Surface {...view}/>.
function buildView(render){
  const ui=createUi();
  const ids=render(ui);
  const {components,handlers,model}=ui.finish(ids);
  return {
    messages:wire(components,model),
    onAction:async a=>{
      const fn=handlers.get(a?.name);
      if(!fn){if(process.env.NODE_ENV!=='production')console.warn('unhandled A2UI action',a?.name);return;}
      await fn(a?.context??{},a);
    }
  };
}

// ---------------------------------------------------------------------------
// Synthetic art (approved for this cycle; no existing assets are migrated).
// All drawings use the restricted SafeSvg allowlist.
// ---------------------------------------------------------------------------
const SKINS=Object.freeze([
  {id:'default',label:'星夜礼服',colors:['#b9a3ff','#3a2a78','#f5f2ff']},
  {id:'pelican',label:'鹈鹕羽衣',colors:['#e8ebf7','#8b9bd8','#1b2a5e']},
  {id:'silver',label:'银白战袍',colors:['#e8ebf7','#6a6f9e','#2a2550']},
  {id:'dawn',label:'晨曦礼装',colors:['#f2c66f','#c98b6b','#4a2a55']}
]);
const outfitOf=id=>SKINS.find(s=>s.id===id)??{id:String(id||'default'),label:String(id||'星夜礼服'),colors:SKINS[0].colors};
const OUTFIT_OPTIONS=SKINS.map(s=>({label:s.label,value:s.id}));
const PENDANTS=Object.freeze([
  {id:'none',label:'无挂件'},{id:'halo',label:'星环'},{id:'laurel',label:'月桂'},{id:'feather',label:'霜羽'}
]);
const pendantLabel=id=>PENDANTS.find(p=>p.id===id)?.label??'无挂件';
const PERSONALITY_PRESETS=Object.freeze([
  {label:'神女',value:'神女'},{label:'星海引路人',value:'星海引路人'},{label:'夜巡者',value:'夜巡者'},{label:'书记官',value:'书记官'}
]);

const art={
  world:()=>`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 220">
    <defs><radialGradient id="wg" cx="50%" cy="40%" r="70%"><stop offset="0" stop-color="#cbbcf6" stop-opacity="0.55"/><stop offset="0.55" stop-color="#6b4fd8" stop-opacity="0.22"/><stop offset="1" stop-color="#0a0717" stop-opacity="0"/></radialGradient></defs>
    <circle cx="110" cy="110" r="104" fill="url(#wg)"/>
    <circle cx="110" cy="110" r="82" fill="none" stroke="#b9a3ff" stroke-opacity="0.45" stroke-width="1.5"/>
    <circle cx="110" cy="110" r="64" fill="none" stroke="#e8ebf7" stroke-opacity="0.28" stroke-width="1" stroke-dasharray="3 7"/>
    <path d="M110 30 L128 92 L190 110 L128 128 L110 190 L92 128 L30 110 L92 92 Z" fill="#e8ebf7" fill-opacity="0.86"/>
    <path d="M110 62 L121 99 L158 110 L121 121 L110 158 L99 121 L62 110 L99 99 Z" fill="#8b71ff"/>
    <circle cx="110" cy="110" r="9" fill="#f5f2ff"/>
    <circle cx="48" cy="54" r="2.2" fill="#f5f2ff" fill-opacity="0.85"/><circle cx="172" cy="62" r="1.8" fill="#f5f2ff" fill-opacity="0.7"/><circle cx="160" cy="168" r="2" fill="#b9a3ff" fill-opacity="0.8"/><circle cx="56" cy="158" r="1.6" fill="#e8ebf7" fill-opacity="0.6"/>
  </svg>`,
  library:()=>`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 220">
    <defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e8ebf7" stop-opacity="0.5"/><stop offset="1" stop-color="#8b71ff" stop-opacity="0.16"/></linearGradient></defs>
    <rect x="28" y="38" width="164" height="144" rx="18" fill="url(#lg)" stroke="#b9a3ff" stroke-opacity="0.5"/>
    <path d="M66 62 H154 V156 H66 Z" fill="none" stroke="#e8ebf7" stroke-width="1.6" stroke-opacity="0.7"/>
    <path d="M110 62 V156" stroke="#e8ebf7" stroke-width="1.2" stroke-opacity="0.5"/>
    <path d="M78 84 H100 M78 100 H100 M78 116 H96 M120 84 H142 M120 100 H142 M120 116 H136" stroke="#b9a3ff" stroke-width="2.4" stroke-linecap="round"/>
    <circle cx="110" cy="46" r="9" fill="#e8ebf7" fill-opacity="0.9"/>
    <path d="M110 26 L114 40 L110 36 L106 40 Z" fill="#f2c66f"/>
  </svg>`,
  portrait:(skinId,pendant='none')=>{
    const c=outfitOf(skinId).colors;
    const pendantArt={
      none:'',
      halo:'<ellipse cx="150" cy="78" rx="56" ry="15" fill="none" stroke="#f2c66f" stroke-width="4" stroke-opacity="0.85"/>',
      laurel:'<path d="M96 128 C84 150 86 176 102 190 M204 128 C216 150 214 176 198 190" fill="none" stroke="#7ee0b3" stroke-width="5" stroke-linecap="round" stroke-opacity="0.8"/>',
      feather:'<path d="M104 70 C86 52 88 36 108 28 C118 44 120 58 114 72 Z" fill="#e8ebf7" fill-opacity="0.85"/><path d="M198 74 C216 56 216 40 198 30 C188 46 186 60 192 74 Z" fill="#9ad4ff" fill-opacity="0.75"/>'
    }[pendant]??'';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 400">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c[1]}"/><stop offset="1" stop-color="#0a0717"/></linearGradient>
        <radialGradient id="halo" cx="50%" cy="26%" r="46%"><stop offset="0" stop-color="${c[0]}" stop-opacity="0.5"/><stop offset="1" stop-color="${c[0]}" stop-opacity="0"/></radialGradient>
        <linearGradient id="robe" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c[0]}"/><stop offset="1" stop-color="${c[1]}"/></linearGradient>
      </defs>
      <rect x="0" y="0" width="300" height="400" fill="url(#bg)"/>
      <circle cx="150" cy="118" r="120" fill="url(#halo)"/>
      <circle cx="54" cy="58" r="2.2" fill="${c[2]}" fill-opacity="0.9"/><circle cx="236" cy="44" r="1.8" fill="${c[2]}" fill-opacity="0.8"/><circle cx="248" cy="148" r="2.4" fill="${c[0]}" fill-opacity="0.7"/><circle cx="42" cy="182" r="1.6" fill="${c[2]}" fill-opacity="0.6"/><circle cx="210" cy="96" r="1.4" fill="${c[2]}" fill-opacity="0.7"/><circle cx="84" cy="98" r="1.5" fill="${c[0]}" fill-opacity="0.8"/>
      <circle cx="246" cy="62" r="22" fill="${c[2]}" fill-opacity="0.9"/><circle cx="238" cy="56" r="20" fill="${c[1]}"/>
      ${pendantArt}
      <path d="M150 132 C112 132 86 160 76 214 C64 282 62 340 60 400 L240 400 C238 340 236 282 224 214 C214 160 188 132 150 132 Z" fill="url(#robe)"/>
      <path d="M150 132 L150 400" stroke="${c[2]}" stroke-opacity="0.28" stroke-width="2"/>
      <path d="M112 196 C126 210 138 232 142 260 C128 250 114 232 106 212 Z" fill="${c[2]}" fill-opacity="0.2"/>
      <path d="M188 196 C174 210 162 232 158 260 C172 250 186 232 194 212 Z" fill="${c[2]}" fill-opacity="0.2"/>
      <path d="M96 170 C92 120 116 84 150 84 C184 84 208 120 204 170 C192 154 176 144 150 144 C124 144 108 154 96 170 Z" fill="${c[1]}"/>
      <ellipse cx="150" cy="118" rx="34" ry="40" fill="${c[2]}"/>
      <path d="M116 108 C112 84 130 70 152 72 C176 74 190 92 186 116 C174 102 164 96 150 96 C136 96 126 100 116 108 Z" fill="${c[1]}"/>
      <path d="M150 152 L162 172 L150 196 L138 172 Z" fill="${c[0]}"/>
      <circle cx="150" cy="172" r="6" fill="${c[2]}"/>
    </svg>`;
  }
};

// ---------------------------------------------------------------------------
// Shared runtime pieces.
// ---------------------------------------------------------------------------
const MOUNT_LABEL={inline:'内嵌',page:'页面',drawer:'抽屉',modal:'弹窗'};

function useTemplateRuntime(app,scope,setNotice){
  const alive=useAlive();
  const busy=useRef(false),serial=useRef(0);
  const [instances,setInstances]=useState([]);
  const [overlay,setOverlay]=useState(null);
  async function openTemplate(t,mount,params){
    if(params===null){setNotice?.('请先填写记录 ID');return;}
    if(busy.current||!alive.current)return;
    busy.current=true;setNotice?.('');
    try{
      const r=await call(app,'ui_view',{...scope,surface:t.surface,mount,...(params?{params}:{})});
      if(!alive.current)return;
      if(r.campaignId!==scope.campaignId||r.worldlineId!==scope.worldlineId||r.asset?.digest!==t.digest)throw Error('布局或世界线已变化，请刷新注册列表');
      const inst={id:++serial.current,layout:r,label:t.label??t.surface,mount};
      if(mount==='drawer'||mount==='modal')setOverlay(inst);
      else setInstances(xs=>mount==='page'?[inst,...xs.filter(x=>x.mount!=='page')].slice(0,4):[inst,...xs].slice(0,4));
    }catch(e){if(alive.current)setNotice?.('打开失败：'+errText(e));}
    finally{busy.current=false;}
  }
  return {
    instances,overlay,openTemplate,
    closeInstance:id=>setInstances(xs=>xs.filter(x=>x.id!==id)),
    closeOverlay:()=>setOverlay(null)
  };
}

function OverlayHost({app,overlay,onClose}){
  if(!overlay)return null;
  const drawer=overlay.mount==='drawer';
  return <Dialog
    key={overlay.id}
    open
    variant={drawer?'drawer':'dialog'}
    label={overlay.label}
    title={overlay.label+' · '+(MOUNT_LABEL[overlay.mount]??overlay.mount)}
    closeLabel="关闭"
    onClose={onClose}
  >
    <RegisteredSurface app={app} layout={overlay.layout}/>
  </Dialog>;
}

function MountedInstances({app,runtime}){
  if(!runtime.instances.length)return null;
  return <div className="noa-stack">
    {runtime.instances.map(x=><section key={x.id} className="noa-stack" aria-label={x.label+' '+MOUNT_LABEL[x.mount]}>
      <div className="noa-section-head"><h2>{x.label}</h2><small>{MOUNT_LABEL[x.mount]??x.mount}</small></div>
      <article aria-label={x.label+' '+x.mount}><RegisteredSurface app={app} layout={x.layout}/></article>
      <div className="noa-inline-actions"><Button variant="ghost" size="sm" onClick={()=>runtime.closeInstance(x.id)}>关闭 {x.label}</Button></div>
    </section>)}
  </div>;
}

// Registered template surface: executes only declared action bindings via
// Action Gateway with receipt, idempotent retry protection and authoritative
// post-transaction refresh. Preview mode never commits business transactions.
// Explicit mount context for one instance. Never derives scope from current
// page selection or mutable global state: campaignId/worldlineId/surface,
// digest, revision, params, mount and an optional historical receiptId are
// captured when the instance is opened and stay bound to that instance.
export function instanceScope(layout){
  return Object.freeze({
    campaignId:layout?.campaignId??null,
    worldlineId:layout?.worldlineId??null,
    surface:layout?.asset?.surface??layout?.surface??null,
    digest:layout?.asset?.digest??null,
    revision:Number.isSafeInteger(layout?.revision)?layout.revision:null,
    params:layout?.params&&typeof layout.params==='object'?{...layout.params}:{},
    mount:layout?.mount??'inline',
    receiptId:layout?.receiptId??null
  });
}

function uiFailureState(e){
  const code=typeof e?.code==='string'?e.code:'';
  const detail=errText(e);
  if(code==='revision_conflict')return {kind:'conflict',title:'版本冲突',detail:detail+'；请关闭后重新打开权威视图'};
  if(code==='record_not_found')return {kind:'missing',title:'记录不存在',detail};
  if(code==='invalid_arguments')return {kind:'invalid',title:'参数不合法',detail};
  if(code==='ui_binding_not_found'||code==='ui_asset_not_active'||code==='action_config_not_active')return {kind:'inactive',title:'模板未激活或已停用',detail};
  if(code==='asset_unavailable'||code==='ui_asset_digest_mismatch')return {kind:'asset',title:'模板资产不可用',detail};
  if(e?.businessRejected)return {kind:'rejected',title:'业务请求被拒绝',detail};
  if(e?.code==='network'||/fetch|network|Failed to fetch|宿主|bridge|connect/i.test(detail))return {kind:'comm',title:'宿主通信失败',detail};
  return {kind:'unknown',title:'读取失败',detail};
}

function RegisteredSurface({app,layout,preview=false,refreshToken=0}){
  const [current,setCurrent]=useState(layout);
  const [status,setStatus]=useState('');
  const [failure,setFailure]=useState(null);
  const [receipt,setReceipt]=useState(null);
  const [generation,tick]=useState(0);
  const [retrying,setRetrying]=useState(false);
  const busy=useRef(false),live=useAlive(),locked=useRef(false);
  useEffect(()=>{setCurrent(layout);locked.current=false;setStatus('');setFailure(null);setReceipt(null);},[layout]);
  async function onAction(event){
    if(preview){setStatus('预览模式：不提交任何业务事务');return;}
    // Historical/deactivated cards: the template is no longer active. Actions
    // stay disabled until the owner explicitly re-opens an active surface;
    // never auto-activate, replay or substitute expectedRevision here.
    if(failure?.kind==='inactive'){setStatus('模板未激活或已停用，Action 已禁用');return;}
    const cur=current;
    const name=event?.name;
    const actionId=cur.actionBindings?.[name];
    if(!actionId||typeof actionId!=='string'||!Object.hasOwn(cur.actionBindings??{},name)){setStatus('未声明的 Action 事件，已忽略');return;}
    if(busy.current||locked.current||!live.current)return;
    busy.current=true;setFailure(null);setReceipt(null);
    const idempotencyKey='ui-action-'+newKey('k');
    const ctx=instanceScope(cur);
    if(!ctx.campaignId||!ctx.worldlineId||!ctx.surface){setFailure({kind:'invalid',title:'挂载上下文不完整',detail:'缺少 campaignId / worldlineId / surface'});busy.current=false;return;}
    const scope={campaignId:ctx.campaignId,worldlineId:ctx.worldlineId};
    setStatus('正在提交 '+actionId+'…');
    let committed=null;
    try{
      const r=await call(app,'action_execute',{...scope,actionId,expectedRevision:ctx.revision,idempotencyKey,params:event.context??{},uiBinding:{surface:ctx.surface,digest:ctx.digest,sourceComponentId:event.sourceComponentId,event:name}});
      if(!live.current)return;
      if(!r.receipt?.id||r.receipt.status!=='applied')throw Error('未收到已提交回执');
      committed=r.receipt;
      setReceipt({id:committed.id,revision:committed.appliedRevision,actionId,status:committed.status});
      // The single receipt line below carries the committed id; avoid a duplicate status line.
      setStatus('');
    }catch(e){
      locked.current=true;
      const failure=e?.businessRejected?{kind:'rejected',title:'提交被拒绝',detail:errText(e)}:{kind:'unknown',title:'提交未确认',detail:errText(e)+'；请先查回执 '+idempotencyKey+'，不要重复点击'};
      if(live.current){setStatus('');setFailure(failure);}
      busy.current=false;
      return;
    }
    if(!live.current){busy.current=false;return;}
    try{
      const next=await call(app,'ui_view',{...scope,surface:ctx.surface,mount:ctx.mount,params:ctx.params,expectedRevision:committed.appliedRevision});
      if(!live.current)return;
      if(next.asset?.digest===ctx.digest&&next.revision===committed.appliedRevision&&next.campaignId===ctx.campaignId&&next.worldlineId===ctx.worldlineId){setCurrent(next);locked.current=false;tick(n=>n+1);}
      else{locked.current=true;setFailure({kind:'conflict',title:'界面版本已变化',detail:'提交已生效，但界面版本已变；请关闭后重新打开当前页面'});}
    }catch(e){
      locked.current=true;
      const f=uiFailureState(e);
      if(live.current)setFailure({...f,title:'已提交 R'+committed.appliedRevision+'，刷新失败 · '+f.title,detail:f.detail+'；请关闭后重新打开'});
    }finally{busy.current=false;}
  }
  async function retry(){
    if(retrying||busy.current)return;
    setRetrying(true);
    const ctx=instanceScope(current);
    try{
      const args={campaignId:ctx.campaignId,worldlineId:ctx.worldlineId,surface:ctx.surface,mount:ctx.mount,...(ctx.params&&Object.keys(ctx.params).length?{params:ctx.params}:{})};
      const next=await call(app,'ui_view',args);
      if(!live.current)return;
      if(next.campaignId===ctx.campaignId&&next.worldlineId===ctx.worldlineId&&next.asset?.digest===ctx.digest){setCurrent(next);setFailure(null);locked.current=false;tick(n=>n+1);}
      else setFailure({kind:'conflict',title:'界面版本已变化',detail:'请关闭后重新打开当前页面'});
    }catch(e){
      if(!live.current)return;
      const f=uiFailureState(e);
      if(f.kind==='inactive')locked.current=true;
      setFailure(f);
    }
    finally{if(live.current)setRetrying(false);}
  }
  const scope=current?instanceScope(current):{};
  const inactive=failure?.kind==='inactive';
  return <div className="noa-surface-instance" data-noa-surface={scope.surface??''} data-noa-mount={scope.mount??''} data-noa-revision={scope.revision===null?'':String(scope.revision)} data-noa-actions-disabled={inactive?'true':undefined}>
    <div aria-disabled={inactive?'true':undefined} style={inactive?{pointerEvents:'none',opacity:0.55}:undefined}>
      <Boundary key={generation+refreshToken}>
        <Surface messages={current.messages} onAction={onAction}/>
      </Boundary>
    </div>
    {status&&<Alert tone="info" role="status">{status}</Alert>}
    {receipt&&<p className="noa-order-label" data-noa-receipt={receipt.id}>已提交回执 {receipt.id} · R{receipt.revision}</p>}
    {failure&&<Alert
      tone="danger"
      role="alert"
      data-noa-error={failure.kind}
      title={failure.title}
      action={failure.kind!=='rejected'&&failure.kind!=='conflict'
        ?<Button variant="default" size="sm" loading={retrying} disabled={retrying} onClick={retry}>{retrying?'重试中…':'重试读取'}</Button>
        :undefined}
    >{failure.detail}</Alert>}
    {preview&&<p className="noa-order-label">预览模式 · 仅本机渲染，不写入草稿、不提交业务事务。</p>}
  </div>;
}

// Historical receipts are immutable snapshots. This view shows only the
// receipt/projection stored with the transaction and never reads current
// state or executes legacy HTML/JS assets in the A2UI host.
function HistoryReceiptView({data}){
  const receipt=data?.receipt??data?.viewData?.receipt??{};
  const asset=data?.asset??{};
  const snapshot=data?.viewData?.data;
  const legacy=typeof asset.format==='string'&&asset.format!=='a2ui/v1';
  const revision=Number.isSafeInteger(data?.revision)?data.revision:(Number.isSafeInteger(receipt.appliedRevision)?receipt.appliedRevision:null);
  const view=buildView(ui=>{
    const blocks=[
      {type:'heading',text:'历史回执 · 只读快照',size:'title'},
      {type:'fallback',value:{
        回执ID:String(data?.receiptId??receipt.id??'—'),
        Action:String(receipt.actionId??data?.viewData?.action?.actionId??'—'),
        提交版本:revision===null?'—':'R'+revision,
        状态:String(receipt.status??'—'),
        资产页面:String(asset.surface??'—'),
        资产格式:String(asset.format??'—'),
        资产版本:'v'+String(asset.version??'—'),
        摘要:shortDigest(asset.digest),
        说明:'历史回执绑定提交时的不可变快照，不读取当前可变状态。'
      }}
    ];
    if(legacy)blocks.push(ui.errorState('旧版 HTML 资产已退役','该历史资产格式为 '+String(asset.format??'未知')+'；旧版 HTML/JS 渲染器与宿主已退役，A2UI 是唯一业务组件协议，此历史资产不再提供渲染。'));
    else if(snapshot!==undefined&&snapshot!==null)blocks.push({type:'heading',text:'提交时数据快照',size:'section'},{type:'fallback',value:snapshot});
    return renderViewModel({template:'history.receipt',blocks},ui);
  });
  return <div className="noa-stack" data-noa-history="true" data-noa-revision={revision===null?'':String(revision)} data-noa-surface={String(asset.surface??'')}>
    <Boundary><Surface {...view}/></Boundary>
  </div>;
}

function templateBlocks(ui,items,{openTemplate,drafts,remember}){
  if(!items?.length)return [{type:'empty',title:'尚无已激活模板',detail:'在「管理 · A2UI 注册」发布并激活模板后，会出现在这里。',glyph:'✦'}];
  const blocks=[];
  items.forEach((t,i)=>{
    const param=t.query?.idParameter;
    const key='param_'+i;
    const mountButtons=(t.mounts??[]).map(m=>ui.button(MOUNT_LABEL[m]??m,ctx=>{
      if(remember&&ctx)remember(ctx);
      const value=String(ctx?.[key]??'').trim();
      if(param&&!value)return openTemplate(t,m,null);
      return openTemplate(t,m,param?{[param]:value}:undefined);
    },{variant:m==='page'?'primary':'borderless',context:param?{[key]:{'@path':'/draft/'+key}}:undefined}));
    const kids=[];
    if(param)kids.push(ui.input({key,label:'记录 ID（'+param+'）',placeholder:'输入 '+t.surface+' 的 '+param,value:drafts?.[key]??''}));
    kids.push(ui.row(mountButtons));
    blocks.push(ui.cardWith({icon:'✦',title:t.label??t.surface,subtitle:(t.director||'模板')+' · v'+t.version,badge:t.surface,tone:'violet',blocks:kids}));
  });
  return blocks;
}

// ---------------------------------------------------------------------------
// 世界 — first screen overview: title, clock, scene, events, todos, dynamic
// templates, recent activity. World/worldline switching lives in the top bar.
// ---------------------------------------------------------------------------
function WorldPage({app,scope,data,title}){
  const alive=useAlive();
  const generation=useRef(0);
  const busy=useRef(false);
  const [rev,setRev]=useState(Number.isSafeInteger(data?.revision)?data.revision:0);
  const [boot,setBoot]=useState(null);
  const [world,setWorld]=useState(null);
  const [templates,setTemplates]=useState(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [drafts,setDrafts]=useState({});
  const runtime=useTemplateRuntime(app,scope,setNotice);
  useEffect(()=>{if(Number.isSafeInteger(data?.revision))setRev(data.revision);},[data?.revision]);

  async function loadAll(){
    if(!scope.campaignId||!scope.worldlineId)return;
    const gen=++generation.current;
    setLoading(true);setError('');
    try{
      const [b,card,list,v]=await Promise.all([
        call(app,'session_bootstrap',{...scope,includeA2ui:true,resume:true}),
        call(app,'worldline_manage',{campaignId:scope.campaignId,op:'worldCard'}).catch(()=>null),
        call(app,'a2ui_manage',{campaignId:scope.campaignId,op:'listA2ui'}).catch(()=>null),
        call(app,'ui_view',{...scope,surface:'v5'}).catch(()=>null)
      ]);
      if(!alive.current||gen!==generation.current)return;
      setBoot(b??{});setWorld(card);setTemplates(Array.isArray(list?.items)?list.items:[]);
      if(Number.isSafeInteger(v?.revision))setRev(v.revision);
      else if(Number.isSafeInteger(b?.revision))setRev(b.revision);
      setLoading(false);
    }catch(e){
      if(alive.current&&gen===generation.current){setError(errText(e));setLoading(false);}
    }
  }
  useEffect(()=>{loadAll();return()=>{generation.current++;};},[scope.campaignId,scope.worldlineId]);
  const guard=fn=>async(...args)=>{
    if(busy.current||!alive.current)return;
    busy.current=true;
    try{await fn(...args);}catch(e){if(alive.current)setError(errText(e));}
    finally{busy.current=false;}
  };

  const worldTitle=world?.title??title??'未命名世界';
  const clock=boot?.state?.clock??null;
  const scene=boot?.scene;
  const sceneName=typeof scene==='string'?scene:(scene?.name??scene?.title??'');
  const sceneSummary=typeof scene==='string'?'':(scene?.summary??scene?.description??'');
  const memory=Array.isArray(boot?.memory)?boot.memory:[];
  const todoMap=new Map();
  for(const t of [...(Array.isArray(boot?.pendingSchedules)?boot.pendingSchedules:[]),...(Array.isArray(boot?.waitingOn)?boot.waitingOn:[])]){
    if(t&&t.id&&!todoMap.has(t.id))todoMap.set(t.id,t);
  }
  const todos=[...todoMap.values()];
  const recent=Array.isArray(boot?.resume?.recent)?boot.resume.recent:[];
  const entries=Array.isArray(world?.entries)?world.entries:[];
  const tplItems=templates??[];

  if(loading&&!boot&&!error){
    return <Surface {...buildView(ui=>[ui.hero({eyebrow:'世界',title:worldTitle,subtitle:'正在读取世界线概况…',art:art.world(),artAlt:'世界徽记'}),ui.skeleton(5)])}/>;
  }
  if(error&&!boot){
    return <div className="noa-stack">
      <Surface {...buildView(ui=>[ui.hero({eyebrow:'世界',title:worldTitle,art:art.world(),artAlt:'世界徽记'}),ui.errorState('世界概况读取失败',error),ui.row([ui.button('重试',guard(loadAll),{variant:'primary'})])])}/>
    </div>;
  }
  const view=buildView(ui=>{
    const blocks=[
      {type:'hero',eyebrow:'世界 · '+(world?.status??'V5 世界线'),title:worldTitle,subtitle:sceneName?('当前场景：'+sceneName):'当前世界的概况、时间、待办与动态页面。',art:art.world(),artAlt:'世界徽记',tone:'violet'},
      {type:'text',text:'R'+rev+' · '+scope.campaignId+' / '+scope.worldlineId},
      {type:'actions',buttons:[{label:'刷新世界',variant:'primary',onClick:guard(loadAll)}]},
      {type:'section',title:'此刻',subtitle:'时钟与当前场景',columns:2,blocks:[
        ui.cardWith({icon:'◷',title:'时间',subtitle:clock?((clock.name??'时钟')+' · 第 '+(clock.now??'—')+' '+(clock.unit??'')).trim():'尚未登记时钟',blocks:[ui.text(clock?('当前 '+String(clock.now??'—')+' '+String(clock.unit??'')):'世界线没有可用时钟记录。')]}),
        ui.cardWith({icon:'⌖',title:'场景',subtitle:sceneName||'尚未登记场景',blocks:[ui.text(sceneSummary||(sceneName?'处于当前场景之中。':'世界线尚未设置场景。'))]})
      ]},
      {type:'section',title:'重大事件',subtitle:'世界线与情景记忆',blocks:memory.length?[
        {type:'timeline',label:'重大事件',items:memory.map((m,i)=>({id:String(m.id??('m'+i)),title:String(m.title??'未命名事件'),detail:String(m.summary??''),time:String(m.at??'')}))}
      ]:[{type:'empty',title:'暂无重大事件',detail:'世界线尚未记录情景记忆。',glyph:'✦'}]},
      {type:'section',title:'待办事项',subtitle:'排期与等待事项',blocks:todos.length?[
        {type:'itemGrid',label:'待办事项',columns:1,items:todos.map(t=>({id:String(t.id),label:String(t.description??t.label??t.id),detail:[t.dueAt!==undefined?('到期 '+t.dueAt):'',t.clockId?('时钟 '+t.clockId):'',t.source??''].filter(Boolean).join(' · ')||'等待处理',badge:String(t.status??'待办'),tone:t.status==='scheduled'?'violet':'warning'}))}
      ]:[{type:'empty',title:'暂无待办',detail:'没有待处理排期或等待事项。',glyph:'◷'}]},
      {type:'section',title:'动态注册页面',subtitle:'副本级 A2UI 模板 · 内嵌 / 页面 / 抽屉 / 弹窗',blocks:[
        {type:'grid',columns:1,blocks:templateBlocks(ui,tplItems,{openTemplate:runtime.openTemplate,drafts,remember:ctx=>setDrafts(d=>({...d,...ctx}))})}
      ]},
      {type:'section',title:'最近活动',blocks:recent.length?[
        {type:'timeline',label:'最近活动',items:recent.map((r,i)=>({id:String(r.receiptId??r.id??i),title:String(r.actionId??r.op??r.title??'提交'),detail:'R'+String(r.revision??'—')+' · '+String(r.status??'已记录')+(r.op&&r.actionId?' · '+String(r.op):''),time:String(r.at??r.committedAt??'')}))}
      ]:[{type:'empty',title:'暂无活动',detail:'尚未记录 Action 回执。',glyph:'◎'}]},
    ];
    if(entries.length)blocks.push({type:'section',title:'世界档案目录',blocks:[{type:'itemGrid',label:'世界档案目录',columns:2,items:entries.map((e,i)=>({id:String(e.id??('e'+i)),label:String(e.label??e.id??'条目'),detail:''}))}]});
    return renderViewModel({template:'world.overview',blocks},ui);
  });
  return <section aria-label="世界" className="noa-stack">
    {error&&<Alert tone="danger" role="alert">{error}</Alert>}
    <Boundary><Surface {...view}/></Boundary>
    {notice&&<Alert tone="info" role="status">{notice}</Alert>}
    <MountedInstances app={app} runtime={runtime}/>
    <OverlayHost app={app} overlay={runtime.overlay} onClose={runtime.closeOverlay}/>
  </section>;
}

// ---------------------------------------------------------------------------
// 诺娅 — character-exclusive homepage. Personality, outfit, pendant, model,
// memory and skills are separate sections; each save patches only its own
// slice of preferences.noaHome and re-reads the authoritative profile.
// ---------------------------------------------------------------------------
function NoaPage({app}){
  const alive=useAlive();
  const generation=useRef(0);
  const busy=useRef(false);
  const [profile,setProfile]=useState(null);
  const [episodes,setEpisodes]=useState(null);
  const [artifacts,setArtifacts]=useState(null);
  const [previewSkin,setPreviewSkin]=useState(null);
  const [drafts,setDrafts]=useState({});
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');

  async function loadProfile(){
    const gen=++generation.current;
    try{
      const p=await call(app,'persona_manage',{op:'load'});
      if(!alive.current||gen!==generation.current)return;
      setProfile(p);setLoading(false);
    }catch(e){if(alive.current&&gen===generation.current){setError(errText(e));setLoading(false);}}
  }
  async function loadEpisodes(){
    try{const p=await call(app,'persona_manage',{op:'load',part:'episodes',limit:5});if(alive.current)setEpisodes(Array.isArray(p?.items)?p.items:[]);}
    catch(e){if(alive.current)setError('个人记忆读取失败：'+errText(e));}
  }
  async function loadArtifacts(){
    try{const p=await call(app,'persona_manage',{op:'load',part:'artifacts',limit:6});if(alive.current)setArtifacts(Array.isArray(p?.items)?p.items:[]);}
    catch(e){if(alive.current)setError('个人资产读取失败：'+errText(e));}
  }
  useEffect(()=>{loadProfile();loadEpisodes();return()=>{generation.current++;};},[]);
  // Drafts are isolated per persona: switching personaId resets every draft to
  // that persona's authoritative values instead of carrying stale edits over.
  const draftPersona=useRef(null);
  useEffect(()=>{
    if(!profile)return;
    const home=profile.core?.preferences?.noaHome&&typeof profile.core.preferences.noaHome==='object'&&!Array.isArray(profile.core.preferences.noaHome)?profile.core.preferences.noaHome:{};
    const persona=home.personality&&typeof home.personality==='object'?home.personality:{};
    const authorized={personality:persona.name||'神女',skin:home.skin||'default',pendant:home.pendant||'none',modelId:home.model?.id||persona.model||'',reasoning:home.model?.reasoning||persona.reasoning||''};
    const switched=draftPersona.current!==profile.personaId;
    draftPersona.current=profile.personaId;
    setDrafts(d=>switched?authorized:{
      ...d,
      personality:d.personality||authorized.personality,
      skin:d.skin||authorized.skin,
      pendant:d.pendant||authorized.pendant,
      modelId:d.modelId||authorized.modelId,
      reasoning:d.reasoning||authorized.reasoning
    });
    setPreviewSkin(null);
  },[profile?.revision,profile?.personaId]);

  async function saveHome(changes,label){
    if(busy.current)return;
    busy.current=true;setError('');setNotice('');
    try{
      // Re-read the authoritative profile before composing the patch so each
      // save only replaces its own slice (personality / outfit / pendant /
      // model) on top of the latest preferences, never a stale snapshot.
      let latest=await call(app,'persona_manage',{op:'load'});
      if(!alive.current)return;
      for(let attempt=0;;attempt++){
        if(!latest?.personaId||!Number.isSafeInteger(latest.revision))throw Error('人格档案不可写');
        const prefs=latest.core?.preferences&&typeof latest.core.preferences==='object'&&!Array.isArray(latest.core.preferences)?latest.core.preferences:{};
        const home=prefs.noaHome&&typeof prefs.noaHome==='object'&&!Array.isArray(prefs.noaHome)?prefs.noaHome:{};
        const patch={parts:{preferences:{...prefs,noaHome:{...home,...changes}}}};
        try{
          await call(app,'persona_manage',{op:'update',personaId:latest.personaId,expectedRevision:latest.revision,patch,idempotencyKey:'noa-home-'+newKey('k')});
          break;
        }catch(e){
          if(e?.code==='revision_conflict'&&attempt<1){
            latest=await call(app,'persona_manage',{op:'load'});
            if(!alive.current)return;
            continue;
          }
          throw e;
        }
      }
      if(!alive.current)return;
      await loadProfile();
      if(alive.current)setNotice(label+'已提交并独立回读。模型执行仍待接入。');
    }catch(e){if(alive.current)setError(label+'保存失败：'+errText(e));}
    finally{busy.current=false;}
  }
  const savePersonality=async ctx=>{
    const name=String(one(ctx.personality)??'').trim();
    if(!name||name.length>120)return setError('人格预设无效');
    const home=profile?.core?.preferences?.noaHome??{};
    const persona=home.personality??{};
    setDrafts(d=>({...d,personality:name}));
    await saveHome({personality:{...persona,name}},'人格预设');
  };
  const saveOutfit=async ctx=>{
    const skin=String(one(ctx.skin)??'').trim();
    if(!skin||skin.length>120)return setError('衣装标识无效');
    setDrafts(d=>({...d,skin}));
    await saveHome({skin},'衣装配置');
  };
  const savePendant=async ctx=>{
    const pendant=String(one(ctx.pendant)??'none');
    setDrafts(d=>({...d,pendant}));
    await saveHome({pendant},'头像挂件');
  };
  const saveModel=async ctx=>{
    const id=String(ctx.modelId??'').trim(),reasoning=String(ctx.reasoning??'').trim();
    if(!id||id.length>120)return setError('模型标识无效');
    if(!reasoning||reasoning.length>40)return setError('思考强度无效');
    setDrafts(d=>({...d,modelId:id,reasoning}));
    await saveHome({model:{id,reasoning}},'模型配置');
  };

  const home=profile?.core?.preferences?.noaHome??{};
  const persona=home.personality??{};
  const currentSkin=home.skin??'default';
  const shownSkin=previewSkin??drafts.skin??currentSkin;
  const pendant=home.pendant??'none';
  const displayName=profile?.core?.identity?.name??persona.name??'诺娅';
  const modelValue=home.model?.id??persona.model??'';
  const reasoningValue=home.model?.reasoning??persona.reasoning??'';

  if(loading&&!profile){
    return <Surface {...buildView(ui=>[ui.hero({eyebrow:'诺娅',title:'角色主页',subtitle:'正在读取人格档案…',art:art.portrait(currentSkin,pendant),artAlt:'诺娅立绘',tone:'dawn'}),ui.skeleton(5)])}/>;
  }
  if(error&&!profile){
    return <div className="noa-stack"><Surface {...buildView(ui=>[ui.errorState('人格档案读取失败',error),ui.row([ui.button('重试',()=>{setError('');loadProfile();},{variant:'primary'})])])}/></div>;
  }
  const presets=[...PERSONALITY_PRESETS];
  if(drafts.personality&&!presets.some(p=>p.value===drafts.personality))presets.push({label:drafts.personality,value:drafts.personality});
  const view=buildView(ui=>{
    const blocks=[
      {type:'hero',eyebrow:'诺娅 · 角色专属主页',title:displayName,subtitle:'星夜银白 · 人格、衣装与模型配置相互独立',art:art.portrait(shownSkin,pendant),artAlt:'诺娅立绘',tone:'dawn'},
      {type:'card',icon:'✦',title:'角色档案',subtitle:'权威人格档案',badge:'R'+String(profile?.revision??'—'),blocks:[
        {type:'text',text:'人格标识 '+String(profile?.personaId??'未返回')},
        {type:'text',text:'版本 '+String(profile?.revision??'未返回')}
      ]},
      ui.cardWith({icon:'✧',title:'立绘',subtitle:'当前衣装：'+outfitOf(shownSkin).label+(previewSkin&&previewSkin!==currentSkin?'（预览中，尚未保存）':'')+' · 挂件：'+pendantLabel(pendant),blocks:[ui.svg(art.portrait(shownSkin,pendant),'诺娅立绘 · '+outfitOf(shownSkin).label)]}),
      {type:'form',icon:'❖',title:'人格预设',subtitle:'选择预设并单独保存；不会改动衣装或模型配置。',badge:persona.name?('当前 '+persona.name):'未设置',fields:[
        {kind:'radio',key:'personality',label:'人格预设',options:presets,value:drafts.personality||presets[0].value}
      ],actions:[{label:'保存人格预设',variant:'primary',include:['personality'],onClick:savePersonality}]},
      {type:'form',icon:'✧',title:'衣装图鉴',subtitle:'先预览立绘，再单独保存；不会改动人格或模型配置。',badge:'当前 '+outfitOf(currentSkin).label,fields:[
        {kind:'radio',key:'skin',label:'衣装图鉴',options:OUTFIT_OPTIONS,value:drafts.skin||'default'}
      ],actions:[
        {label:'预览衣装',variant:'default',include:['skin'],onClick:ctx=>{const v=String(one(ctx.skin)??'default');setDrafts(d=>({...d,skin:v}));setPreviewSkin(v);setNotice('已预览衣装「'+outfitOf(v).label+'」，尚未保存。');}},
        {label:'保存衣装配置',variant:'primary',include:['skin'],onClick:saveOutfit}
      ]},
      {type:'form',icon:'◈',title:'头像挂件',subtitle:'挂件独立保存，仅影响头像与立绘装饰。',badge:'当前 '+pendantLabel(pendant),fields:[
        {kind:'select',key:'pendant',label:'头像挂件',options:PENDANTS.map(p=>({label:p.label,value:p.id})),value:drafts.pendant||'none'}
      ],actions:[{label:'保存头像挂件',variant:'default',include:['pendant'],onClick:savePendant}]},
      {type:'form',icon:'⚙',title:'模型与思考强度',subtitle:'独立保存模型偏好；执行通道尚未接入，当前仅保存配置。',badge:'执行待接入',fields:[
        {kind:'input',key:'modelId',label:'模型标识',placeholder:'例如 astral-7b',value:drafts.modelId??modelValue},
        {kind:'input',key:'reasoning',label:'思考强度',placeholder:'low / medium / high',value:drafts.reasoning??reasoningValue}
      ],actions:[{label:'保存模型配置',variant:'primary',include:['modelId','reasoning'],onClick:saveModel}]},
      {type:'section',title:'个人记忆',subtitle:'独立人格记忆（episodes）',blocks:episodes&&episodes.length?[
        {type:'timeline',label:'个人记忆',items:episodes.map((e,i)=>({id:String(e.id??e.key??('ep'+i)),title:String(e.title??e.key??'记忆'),detail:String(e.summary??e.detail??e.text??''),time:String(e.at??e.createdAt??'')}))},
        {type:'row',blocks:[ui.button('刷新个人记忆',()=>loadEpisodes(),{variant:'borderless'}),ui.button('加载个人资产档案',()=>loadArtifacts(),{variant:'borderless'})]}
      ]:[
        {type:'empty',title:episodes?'暂无个人记忆':'正在读取个人记忆…',detail:'诺娅尚未记录个人情景。',glyph:'✧'},
        {type:'row',blocks:[ui.button('刷新个人记忆',()=>loadEpisodes(),{variant:'borderless'}),ui.button('加载个人资产档案',()=>loadArtifacts(),{variant:'borderless'})]}
      ]},
      ...(artifacts?[{type:'section',title:'个人资产档案',blocks:artifacts.length?[ui.itemGrid({label:'个人资产档案',columns:2,items:artifacts.map((a,i)=>({id:String(a.id??a.key??('ar'+i)),label:String(a.name??a.title??a.key??'资产'),detail:String(a.summary??a.detail??'')}))})]:[{type:'empty',title:'暂无个人资产',detail:'尚未登记个人资产档案。',glyph:'▣'}]}]:[]),
      ui.cardWith({icon:'✦',title:'Skill 管理',badge:'待接入',tone:'warning',blocks:[ui.text('Skill 能力目录尚未接入，当前没有可调用的技能。'),ui.row([ui.button('管理 Skill',()=>{},{disabled:true})])]}),
      ui.cardWith({icon:'✉',title:'独立聊天',subtitle:'独立聊天入口',badge:'待接入',tone:'warning',blocks:[ui.text('模型会话与聊天通道尚未连接，当前不能发起对话。'),ui.row([ui.button('进入对话',()=>{},{disabled:true})])]})
    ];
    return renderViewModel({template:'noa.home',blocks},ui);
  });
  return <section aria-label="诺娅" className="noa-stack">
    {error&&<Alert tone="danger" role="alert">{error}</Alert>}
    {notice&&<Alert tone="success" role="status">{notice}</Alert>}
    <Boundary><Surface {...view}/></Boundary>
  </section>;
}

// ---------------------------------------------------------------------------
// 图书馆 — independent archive reading/retrieval page (not the world debug
// panel): categories, search, detail cards, references, progressive long
// field loading and typed editing with confirmation + authoritative readback.
// ---------------------------------------------------------------------------
const LIBRARY_CATEGORIES=Object.freeze([
  {id:'actors',label:'人物',kind:'state'},
  {id:'factions',label:'势力',kind:'state'},
  {id:'spaces',label:'空间',kind:'state'},
  {id:'clocks',label:'时间',kind:'state'},
  {id:'worldbook',label:'世界书',kind:'setting'},
  {id:'authority',label:'权威档案',kind:'authority'}
]);
const ENVELOPE_KEYS=new Set(['mode','readOnly','committed','campaignId','worldlineId','revision','memoryRevision','view','nextCursor','complete','truncated','page','slice','readRef','note','nextQuery','refNextQuery','refComplete','unloadedTruncated','unloadedTotal']);
const EDITABLE_SECTIONS=new Set(['actors','factions','spaces','clocks','noa']);
function humanize(data){
  const out={};
  for(const [k,v] of Object.entries(data??{}))if(!ENVELOPE_KEYS.has(k))out[k]=v;
  return out;
}

function LibraryPage({app,scope,data}){
  const alive=useAlive();
  const generation=useRef(0);
  const busy=useRef(false);
  const revision=useRef(Number.isSafeInteger(data?.revision)?data.revision:0);
  const [category,setCategory]=useState('actors');
  const [result,setResult]=useState(null);
  const [values,setValues]=useState({});
  const [nextInfo,setNextInfo]=useState(null);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [drafts,setDrafts]=useState({search:'',editPath:'',editType:'string',editValue:''});
  const [keyword,setKeyword]=useState('');
  const [pendingEdit,setPendingEdit]=useState(null);

  const catOf=id=>LIBRARY_CATEGORIES.find(c=>c.id===id)??LIBRARY_CATEGORIES[0];
  const queryFor=cat=>{
    if(cat.kind==='state')return {tool:'state_read',arguments:{...scope,section:cat.id,view:'list',limit:50}};
    if(cat.kind==='setting')return {tool:'worldline_manage',arguments:{...scope,op:'listSettingDocuments',viewer:'gm',limit:50}};
    return {tool:'worldline_manage',arguments:{...scope,op:'worldlineCard'}};
  };
  async function runQuery(title,query,opts={}){
    const gen=++generation.current;
    setLoading(true);setError('');
    try{
      const d=await call(app,query.tool,query.arguments);
      if(!alive.current||gen!==generation.current)return;
      if(query.tool==='state_read'&&Number.isSafeInteger(d.revision))revision.current=d.revision;
      const a=query.arguments??{};
      const key=[query.tool,a.op??a.section??'',a.id??a.documentId??a.worldlineId??'',a.path??''].join('|');
      if(typeof d.value==='string'){
        setValues(prev=>opts.append?{...prev,[key]:(prev[key]??'')+d.value}:{...prev,[key]:d.value});
      }
      setResult({title,query,data:d,key});
      const cursor=d.slice?.nextCursor??d.nextCursor??null;
      setNextInfo(cursor?{title,query,key,cursor}:null);
    }catch(e){if(alive.current&&gen===generation.current)setError(errText(e));}
    finally{if(alive.current&&gen===generation.current)setLoading(false);}
  }
  async function openCategory(catId,kw=keyword){
    const cat=catOf(catId);
    setCategory(catId);setPendingEdit(null);setKeyword(kw);
    await runQuery(cat.label,queryFor(cat));
  }
  useEffect(()=>{if(scope.campaignId&&scope.worldlineId)openCategory('actors','');return()=>{generation.current++;};},[scope.campaignId,scope.worldlineId]);

  const openCard=(section,id,label)=>runQuery(label??String(id),{tool:'state_read',arguments:{...scope,section,...(section==='noa'?{}:{id}),view:'card'}});
  function prepareEdit(ctx,a){
    const path=String(ctx.editPath??'').trim();
    const type=String(ctx.editType??'string');
    const raw=String(ctx.editValue??'');
    setDrafts(d=>({...d,editPath:path,editType:type,editValue:raw}));
    if(!path.startsWith('/')||path.startsWith('/$ref'))return setError('请输入可写字段路径（以 / 开头，且不能是 /$ref）');
    let value;
    try{
      if(type==='number'){value=Number(raw);if(!raw.trim()||!Number.isFinite(value))throw Error('不是有效数字');}
      else if(type==='boolean'){if(raw!=='true'&&raw!=='false')throw Error('请输入 true 或 false');value=raw==='true';}
      else if(type==='json'){value=JSON.parse(raw);}
      else value=raw;
      const carried=type==='json'?JSON.stringify(value):value;
      if(typeof carried==='string'&&carried.length>512)throw Error('值序列化后超过 512 字符上限（Action Program 参数上限）');
    }catch(e){return setError('新值无效：'+errText(e));}
    setError('');
    setPendingEdit({section:a.section,id:a.id,path,type,value,title:result?.title??'记录'});
  }
  // V5 write convention: state writes happen only through the Action Runtime.
  // Editing a field saves a bounded Headless Action Program (one `value` param,
  // mapped by rule.v5.effects to the target V5 section/record/path) and then
  // commits it with action_execute under expectedRevision + idempotencyKey.
  function editActionSource(type){
    return type==='json'
      ? "globalThis.noaAction={run:function(ctx){var v=JSON.parse(ctx.params.value);ctx.emit({op:'set',path:'value',value:v});return {outcome:'SETTLED',projection:{value:v}};}};"
      : "globalThis.noaAction={run:function(ctx){ctx.emit({op:'set',path:'value',value:ctx.params.value});return {outcome:'SETTLED',projection:{value:ctx.params.value}};}};";
  }
  async function saveEditAction(job,actionId,expectedRevision){
    const paramType=job.type==='number'?'number':job.type==='boolean'?'boolean':'string';
    const target={section:job.section,...(job.section==='noa'?{}:{id:job.id}),path:job.path};
    const config={rule:{kind:'noa-v4-action-program/v1',params:{value:paramType},stateScope:{reads:[],writes:['value']},limits:{rngBudget:0,maxEffects:1},
      v5:{adapter:'noa-v5-operations/v1',effects:{value:target}}}};
    return call(app,'action_manage',{campaignId:scope.campaignId,op:'saveAction',actionId,expectedRevision,config,program:{language:'javascript',source:editActionSource(job.type)}});
  }
  async function commitEdit(){
    if(!pendingEdit||busy.current||!alive.current)return;
    busy.current=true;setError('');setNotice('');
    const job=pendingEdit;
    const actionId='library.edit.'+job.section;
    try{
      const paramValue=job.type==='json'?JSON.stringify(job.value):job.value;
      const listed=await call(app,'action_manage',{campaignId:scope.campaignId,op:'listActions'});
      const existing=(listed?.items??[]).find(x=>x.actionId===actionId);
      let expectedActionRevision=existing&&Number.isSafeInteger(existing.revision)?existing.revision:0;
      for(let attempt=0;;attempt++){
        try{
          await saveEditAction(job,actionId,expectedActionRevision);
          break;
        }catch(e){
          if(e?.code==='revision_conflict'&&attempt<1){
            const cur=await call(app,'action_manage',{campaignId:scope.campaignId,op:'readAction',actionId}).catch(()=>null);
            if(cur?.active&&Number.isSafeInteger(cur.active.revision)){expectedActionRevision=cur.active.revision;continue;}
          }
          throw e;
        }
      }
      if(!alive.current)return;
      const receipt=await call(app,'action_execute',{campaignId:scope.campaignId,worldlineId:scope.worldlineId,actionId,expectedRevision:revision.current,idempotencyKey:'ui-edit-'+newKey('k'),params:{value:paramValue}});
      if(!alive.current)return;
      const nextRev=Number.isSafeInteger(receipt?.receipt?.appliedRevision)?receipt.receipt.appliedRevision:(Number.isSafeInteger(receipt?.revision)?receipt.revision:revision.current+1);
      revision.current=nextRev;
      setPendingEdit(null);
      await openCard(job.section,job.id,job.title);
      if(alive.current)setNotice('已通过 Action 提交并回读权威状态（R'+nextRev+'）');
    }catch(e){
      if(alive.current){
        if(e?.code==='revision_conflict'){
          if(Number.isSafeInteger(e.details?.actual))revision.current=e.details.actual;
          setError('写入未确认：世界状态版本已变化（'+errText(e)+'）；请重新打开记录核对后再提交。');
        }else setError('写入未确认：'+errText(e)+'；请刷新后核对，不要重复提交。');
      }
    }finally{busy.current=false;}
  }

  const view=buildView(ui=>{
    const blocks=[
      {type:'hero',eyebrow:'图书馆 · 阿卡夏档案',title:'档案阅览室',subtitle:'人物、势力、空间、时间、世界书与权威档案的独立检索与阅读。',art:art.library(),artAlt:'图书馆徽记',tone:'silver'},
      {type:'row',blocks:LIBRARY_CATEGORIES.map(c=>ui.button(c.label,()=>openCategory(c.id),{variant:category===c.id?'primary':'default'}))},
      {type:'form',icon:'⌕',title:'档案检索',subtitle:'在当前分类中按名称、摘要或标题筛选',fields:[
        {kind:'input',key:'search',label:'关键词',placeholder:'输入关键词',value:drafts.search}
      ],actions:[
        {label:'检索',variant:'primary',include:['search'],onClick:ctx=>{const kw=String(ctx.search??'').trim();setDrafts(d=>({...d,search:kw}));openCategory(category,kw);}},
        {label:'清除筛选',variant:'borderless',include:['search'],onClick:()=>{setDrafts(d=>({...d,search:''}));openCategory(category,'');}}
      ]}
    ];
    if(pendingEdit){
      const preview=typeof pendingEdit.value==='string'?pendingEdit.value:JSON.stringify(pendingEdit.value);
      blocks.unshift({type:'card',icon:'⚠',title:'确认写入',subtitle:pendingEdit.path+' ← '+preview.slice(0,120),badge:'待确认',tone:'warning',blocks:[
        {type:'row',blocks:[ui.button('确认写入',()=>commitEdit(),{variant:'primary'}),ui.button('取消',()=>setPendingEdit(null),{variant:'borderless'})]}
      ]});
    }
    if(loading&&!result){blocks.push(ui.skeleton(4));return renderViewModel({template:'library.reader',blocks},ui);}
    if(error&&!result){blocks.push(ui.errorState('档案读取失败',error));return renderViewModel({template:'library.reader',blocks},ui);}
    if(!result)return renderViewModel({template:'library.reader',blocks},ui);
    const {title,query,data:d,key}=result;
    const a=query.arguments??{};
    const kw=keyword.toLowerCase();
    const matches=it=>!kw||[it.name,it.title,it.summary,it.label,it.kind,it.id,it.documentId].some(x=>typeof x==='string'&&x.toLowerCase().includes(kw));

    if(query.tool==='state_read'&&a.view==='list'){
      blocks.push({type:'heading',text:title,size:'title'});
      const items=(d.items??[]).filter(matches);
      if(kw)blocks.push({type:'text',text:'筛选：「'+keyword+'」 · '+items.length+' 条'});
      if(!items.length)blocks.push({type:'empty',title:'没有符合的条目',detail:kw?'可调整关键词或切换分类。':'该分类尚未登记记录。',glyph:'▤'});
      for(const it of items.slice(0,50)){
        const name=String(it.name??it.id??'未命名');
        blocks.push(ui.cardWith({icon:'❖',title:name,subtitle:String(it.summary??it.type??'')||'—',badge:String(it.status??it.type??a.section),tone:'silver',blocks:[ui.row([ui.button('查看 '+name,()=>openCard(a.section,it.id,name),{variant:'primary'})])]}));
      }
    }else if(query.tool==='state_read'&&a.view==='card'){
      blocks.push({type:'heading',text:title,size:'title'});
      if(d.found===false)blocks.push({type:'empty',title:'未找到该记录',detail:'记录不存在或已被删除。',glyph:'▤'});
      else{
        blocks.push({type:'fallback',value:d.card??{}});
        const row=[];
        for(const u of d.unloaded??[])row.push(ui.button('展开 '+String(u.path),()=>runQuery(title+' · '+String(u.path),u.nextQuery),{variant:'default'}));
        if(d.refNextQuery)row.push(ui.button('关联引用',()=>runQuery(title+' · 关联引用',d.refNextQuery),{variant:'default'}));
        if(EDITABLE_SECTIONS.has(a.section))row.push(ui.button('全部字段',()=>runQuery(title+' · 字段',{tool:'state_read',arguments:{...scope,section:a.section,...(a.section==='noa'?{}:{id:a.id}),view:'fields',path:''}}),{variant:'borderless'}));
        if(row.length)blocks.push({type:'row',blocks:row});
        if(EDITABLE_SECTIONS.has(a.section)){
          blocks.push({type:'form',icon:'✎',title:'类型化编辑',subtitle:'写入前需确认；提交后按权威状态回读。',badge:'R'+revision.current,fields:[
            {kind:'input',key:'editPath',label:'字段路径',placeholder:'/summary',value:drafts.editPath},
            {kind:'select',key:'editType',label:'字段类型',options:[{label:'字符串',value:'string'},{label:'数字',value:'number'},{label:'布尔',value:'boolean'},{label:'JSON 值',value:'json'}],value:drafts.editType},
            {kind:'input',key:'editValue',label:'新值',long:true,placeholder:'输入新值',value:drafts.editValue}
          ],actions:[{label:'提交修改',variant:'primary',include:['editPath','editType','editValue'],onClick:ctx=>prepareEdit(ctx,a)}]});
        }
      }
    }else if(query.tool==='state_read'&&a.view==='fields'){
      blocks.push({type:'heading',text:title,size:'title'});
      const fields=d.fields??[];
      if(!fields.length)blocks.push({type:'empty',title:'没有可读取字段',detail:'该路径下没有字段。',glyph:'▤'});
      for(const f of fields.slice(0,60)){
        blocks.push(ui.cardWith({icon:'·',title:String(f.path||'(根)'),subtitle:String(f.type??'')+(f.bytes!==undefined?' · '+f.bytes+' B':''),tone:'silver',blocks:[ui.row([ui.button('查看字段',()=>runQuery(title+' · '+String(f.path),{tool:'state_read',arguments:{...scope,section:a.section,...(a.section==='noa'?{}:{id:a.id}),view:'value',path:f.path}}),{variant:'borderless'})])]}));
      }
    }else if(query.tool==='state_read'&&a.view==='value'){
      blocks.push({type:'heading',text:title,size:'title'});
      if(typeof d.value==='string'){
        const text=values[key]??d.value;
        blocks.push({type:'md',text:text||'（空）'});
        const total=d.slice?.totalBytes;
        if(d.slice||typeof total==='number')blocks.push({type:'progress',label:'已加载字节',value:total?Math.min(100,Math.round(((values[key]??'').length/(total||1))*100)):100});
      }else blocks.push({type:'fallback',value:d.value});
    }else if(query.tool==='worldline_manage'&&a.op==='worldlineCard'){
      blocks.push({type:'heading',text:title,size:'title'});
      blocks.push({type:'fallback',value:{revision:d.revision,memoryRevision:d.memoryRevision,v5Enabled:d.v5Enabled}});
      for(const e of Array.isArray(d.entries)?d.entries:[]){
        if(e?.nextQuery)blocks.push(ui.cardWith({icon:'▤',title:String(e.label??e.id??'档案'),tone:'silver',blocks:[ui.row([ui.button('打开 '+String(e.label??e.id??'档案'),()=>runQuery(String(e.label??e.id??'档案'),e.nextQuery),{variant:'primary'})])]}));
      }
    }else if(query.tool==='worldline_manage'&&a.op==='listSettingDocuments'){
      blocks.push({type:'heading',text:title,size:'title'});
      const items=(d.items??[]).filter(matches);
      if(kw)blocks.push({type:'text',text:'筛选：「'+keyword+'」 · '+items.length+' 条'});
      if(!items.length)blocks.push({type:'empty',title:'没有符合的文档',detail:'可切换分类或调整关键词。',glyph:'▤'});
      for(const it of items.slice(0,50)){
        const name=String(it.title??it.documentId??'未命名文档');
        blocks.push(ui.cardWith({icon:'▤',title:name,subtitle:String(it.kind??'')+' · v'+String(it.version??'—'),badge:String(it.visibility??'设定'),tone:'silver',blocks:[ui.row([ui.button('阅读 '+name,()=>runQuery(name,it.nextQuery),{variant:'primary'})])]}));
      }
    }else{
      blocks.push({type:'heading',text:title,size:'title'});
      if('value' in d&&typeof d.value==='string')blocks.push({type:'md',text:values[key]??d.value});
      else{
        const body=humanize(d);
        if(Object.keys(body).length)blocks.push({type:'fallback',value:body});
      }
      const row=[];
      for(const f of Array.isArray(d.fields)?d.fields:[]){
        if(typeof f?.path!=='string')continue;
        const q=f.nextQuery??{tool:'state_read',arguments:{...scope,section:a.section,...(a.section==='noa'?{}:{id:a.id}),view:'value',path:f.path}};
        row.push(ui.button('查看 '+f.path,()=>runQuery(title+' · '+f.path,q),{variant:'default'}));
      }
      for(const e of Array.isArray(d.entries)?d.entries:[]){
        if(e?.nextQuery)row.push(ui.button(String(e.label??e.id??'打开'),()=>runQuery(String(e.label??e.id??'打开'),e.nextQuery),{variant:'default'}));
      }
      for(const item of Array.isArray(d.items)?d.items:[]){
        if(item?.nextQuery)row.push(ui.button(String(item.title??item.label??item.documentId??'打开'),()=>runQuery(String(item.title??item.label??item.documentId??'打开'),item.nextQuery),{variant:'default'}));
      }
      if(row.length)blocks.push({type:'row',blocks:row});
    }
    const tail=[];
    if(nextInfo){const sliceMore=!!(nextInfo.cursor&&result.data?.slice);tail.push(ui.button(sliceMore?'加载更多':'继续加载',()=>runQuery(nextInfo.title,{...nextInfo.query,arguments:{...nextInfo.query.arguments,cursor:nextInfo.cursor}},{append:sliceMore}),{variant:'primary',context:undefined}));}
    tail.push(ui.button('返回分类',()=>openCategory(category),{variant:'borderless'}));
    blocks.push({type:'row',blocks:tail});
    return renderViewModel({template:'library.reader',blocks},ui);
  });
  return <section aria-label="图书馆" className="noa-stack">
    {error&&<Alert tone="danger" role="alert">{error}</Alert>}
    {notice&&<Alert tone="success" role="status">{notice}</Alert>}
    <Boundary><Surface {...view}/></Boundary>
  </section>;
}

// ---------------------------------------------------------------------------
// 管理 — mobile management center: world, assets, A2UI registration, actions,
// director rules, data, diagnostics. Every mutation confirms in-page and
// re-reads authoritative state. Raw JSON is shown only in developer mode.
// ---------------------------------------------------------------------------
const ADMIN_MODULES=Object.freeze([
  {id:'world',label:'世界管理',icon:'◈'},
  {id:'settings',label:'设定管理',icon:'▤'},
  {id:'assets',label:'资产管理',icon:'▣'},
  {id:'a2ui',label:'A2UI 注册',icon:'✦'},
  {id:'actions',label:'Action 管理',icon:'⚡'},
  {id:'director',label:'导演规则',icon:'◎'},
  {id:'data',label:'数据管理',icon:'⛁'},
  {id:'storage',label:'存储管理',icon:'⛃'},
  {id:'diag',label:'系统诊断',icon:'✚'}
]);
const EXAMPLE_TEMPLATE={
  assetId:'character.card',surface:'character-card',version:1,label:'人物卡',director:'查看人物时展示档案摘要',
  rule:{scenes:['星港'],intents:['查看人物'],keywords:['人物','档案'],roles:['owner','gm'],priority:60,budget:1200},
  mounts:['inline','page','drawer','modal'],
  query:{section:'actors',idParameter:'recordId'},
  actionBindings:{ack:'character.ack'},
  draft:{note:''},
  components:[
    {id:'root',component:'Column',children:['title','badge','name','summary','note','ack']},
    {id:'title',component:'Heading','@catalogId':'https://noa.local/catalogs/core/v1',text:'人物档案',size:'section'},
    {id:'badge',component:'Badge','@catalogId':'https://noa.local/catalogs/core/v1',text:'权威档案',tone:'violet'},
    {id:'name',component:'Text',text:{'@path':'/card/name'}},
    {id:'summary',component:'Text',text:{'@path':'/card/summary'}},
    {id:'note',component:'TextField',label:'备注（本地草稿）',value:{'@path':'/draft/note'},variant:'shortText'},
    {id:'ack',component:'Button',variant:'primary',child:'ack_label',action:{event:{name:'ack',context:{note:{'@path':'/draft/note'}}}}},
    {id:'ack_label',component:'Text',text:'确认收到'}
  ]
};
const stringifyTemplate=t=>JSON.stringify(t,null,2);

function AdminPage({app,scope}){
  const alive=useAlive();
  const generation=useRef(0);
  const busy=useRef(false);
  const [module,setModule]=useState('world');
  const [data,setData]=useState(null);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [drafts,setDrafts]=useState({templateJson:stringifyTemplate(EXAMPLE_TEMPLATE),scene:'',intent:'',text:'',role:'owner',budget:'',limit:''});
  const [preview,setPreview]=useState(null);
  const [pending,setPending]=useState(null);
  const [actionDetail,setActionDetail]=useState(null);
  const [receipts,setReceipts]=useState(null);
  const [settingDetail,setSettingDetail]=useState(null);
  const [storageResult,setStorageResult]=useState(null);
  const [diag,setDiag]=useState(null);
  const [devMode,setDevMode]=useState(false);
  const runtime=useTemplateRuntime(app,scope,setNotice);
  const manage=(op,args={})=>call(app,'a2ui_manage',{campaignId:scope.campaignId,op,...args});

  const WORLD_PAGE=8;
  async function loadWorld(){
    const gen=++generation.current;
    setLoading(true);setError('');setPreview(null);setActionDetail(null);setNotice('');
    const stepErrors=[];
    const safe=async(label,fn)=>{try{return await fn();}catch(e){stepErrors.push(label+'：'+errText(e));return null;}};
    // Metadata-first, bounded per-step reads. Each step is isolated so one
    // failing panel stays recoverable without discarding the rest.
    const card=await safe('世界卡',()=>call(app,'worldline_manage',{campaignId:scope.campaignId,op:'worldCard'}));
    const line=await safe('世界线摘要',()=>call(app,'worldline_manage',{...scope,op:'worldlineCard'}));
    const list=await safe('世界列表',()=>call(app,'worldline_manage',{campaignId:scope.campaignId,op:'worldList',limit:WORLD_PAGE}));
    if(!alive.current||gen!==generation.current)return;
    if(!card&&!line&&!list){setError(stepErrors.join('；')||'世界管理读取失败');setLoading(false);return;}
    setData({kind:'world',list:list?{items:Array.isArray(list.items)?list.items:[],nextCursor:list.nextCursor??null,complete:list.complete!==false,limit:list.page?.limit??WORLD_PAGE}:{items:[],nextCursor:null,complete:true,limit:WORLD_PAGE},card,line,stepErrors});
    if(stepErrors.length)setError('部分数据未加载：'+stepErrors.join('；'));
    setLoading(false);
  }
  async function loadMoreWorld(){
    const cur=data?.kind==='world'?data:null;
    if(!cur?.list?.nextCursor||busy.current||!alive.current)return;
    busy.current=true;setError('');
    try{
      const r=await call(app,'worldline_manage',{campaignId:scope.campaignId,op:'worldList',limit:WORLD_PAGE,cursor:cur.list.nextCursor});
      if(!alive.current)return;
      setData(x=>{
        if(x?.kind!=='world')return x;
        const seen=new Set(x.list.items.map(w=>w.id));
        const incoming=(Array.isArray(r.items)?r.items:[]).filter(w=>!seen.has(w.id));
        return {...x,list:{items:[...x.list.items,...incoming],nextCursor:r.nextCursor??null,complete:r.complete!==false,limit:r.page?.limit??WORLD_PAGE}};
      });
    }catch(e){if(alive.current)setError('加载更多世界失败：'+errText(e));}
    finally{busy.current=false;}
  }
  async function loadMoreSettings(){
    const cur=data?.kind==='settings'?data:null;
    if(!cur?.docs?.nextCursor||busy.current||!alive.current)return;
    busy.current=true;setError('');
    try{
      const r=await call(app,'worldline_manage',{campaignId:scope.campaignId,op:'listSettingDocuments',viewer:'gm',limit:20,cursor:cur.docs.nextCursor});
      if(!alive.current)return;
      setData(x=>{
        if(x?.kind!=='settings')return x;
        const seen=new Set(x.docs.items.map(d=>d.documentId));
        const incoming=(Array.isArray(r.items)?r.items:[]).filter(d=>!seen.has(d.documentId));
        return {...x,docs:{items:[...x.docs.items,...incoming],nextCursor:r.nextCursor??null,complete:r.complete!==false,limit:20}};
      });
    }catch(e){if(alive.current)setError('加载更多设定文档失败：'+errText(e));}
    finally{busy.current=false;}
  }
  async function loadModule(id){
    const gen=++generation.current;
    if(id==='world'){await loadWorld();return;}
    setLoading(true);setError('');setPreview(null);setActionDetail(null);setReceipts(null);setSettingDetail(null);setStorageResult(null);
    try{
      if(id==='assets'||id==='a2ui'||id==='director'){
        const r=await manage('listA2uiVersions');
        if(!alive.current||gen!==generation.current)return;
        setData({kind:id,versions:Array.isArray(r.items)?r.items:[],active:Array.isArray(r.active)?r.active:[],truncated:!!r.truncated,prev:data?.kind===id?data.prev:null});
      }else if(id==='actions'){
        const r=await call(app,'action_manage',{campaignId:scope.campaignId,op:'listActions'});
        if(!alive.current||gen!==generation.current)return;
        setData({kind:'actions',items:Array.isArray(r.items)?r.items:[],prev:null});
      }else if(id==='settings'){
        const stepErrors=[];
        const safe=async(label,fn)=>{try{return await fn();}catch(e){stepErrors.push(label+'：'+errText(e));return null;}};
        const docs=await safe('设定目录',()=>call(app,'worldline_manage',{campaignId:scope.campaignId,op:'listSettingDocuments',viewer:'gm',limit:20}));
        const tpls=await safe('模板目录',()=>call(app,'worldline_manage',{campaignId:scope.campaignId,op:'listTemplates'}));
        if(!alive.current||gen!==generation.current)return;
        if(!docs&&!tpls){setError(stepErrors.join('；')||'设定管理读取失败');setLoading(false);return;}
        setData({kind:'settings',docs:docs?{items:Array.isArray(docs.items)?docs.items:[],nextCursor:docs.nextCursor??null,complete:docs.complete!==false,limit:docs.page?.limit??20}:{items:[],nextCursor:null,complete:true,limit:20},
          templates:Array.isArray(tpls?.items)?tpls.items:[],stepErrors});
        if(stepErrors.length)setError('部分设定数据未加载：'+stepErrors.join('；'));
      }else if(id==='data'){
        const r=await call(app,'session_bootstrap',{...scope,includeA2ui:true,resume:true});
        if(!alive.current||gen!==generation.current)return;
        setData({kind:'data',boot:r});
      }else if(id==='storage'){
        const stepErrors=[];
        const safe=async(label,fn)=>{try{return await fn();}catch(e){stepErrors.push(label+'：'+errText(e));return null;}};
        const status=await safe('存储状态',()=>adminApi({action:'storage_status'}));
        const catalog=await safe('Campaign 目录',()=>adminApi({action:'export_catalog'}));
        if(!alive.current||gen!==generation.current)return;
        setData({kind:'storage',status,catalog:catalog?.campaigns??[],stepErrors});
        if(stepErrors.length)setError('部分存储信息未加载：'+stepErrors.join('；'));
      }else{
        let health=null;
        try{const res=await fetch('/api/health',{credentials:'same-origin',headers:{accept:'application/json'}});if(res.ok)health=await res.json();}catch{/* health is optional in synthetic hosts */}
        if(!alive.current||gen!==generation.current)return;
        setData({kind:'diag',stats:null});
        setDiag(health);
      }
    }catch(e){if(alive.current&&gen===generation.current)setError(errText(e));}
    finally{if(alive.current&&gen===generation.current)setLoading(false);}
  }
  useEffect(()=>{if(scope.campaignId&&scope.worldlineId)loadModule(module);return()=>{generation.current++;};},[module,scope.campaignId,scope.worldlineId]);

  const guard=fn=>async(...args)=>{
    if(busy.current||!alive.current)return;
    busy.current=true;setError('');
    try{await fn(...args);}catch(e){if(alive.current)setError(errText(e));}
    finally{busy.current=false;}
  };
  const askConfirm=(title,detail,run)=>setPending({title,detail,run});
  const remembered=ctx=>setDrafts(d=>({...d,...ctx}));

  // Setting documents are read in bounded segments (meta → fields → path/value)
  // and written back with CAS. Segment edit materializes the current content
  // through the same paged reader, replaces one JSON Pointer target and saves.
  const fetchSettingNode=async(documentId,path,cursor)=>{
    const args={campaignId:scope.campaignId,op:'readSettingDocument',documentId,viewer:'gm',view:'value',path};
    if(cursor!==undefined&&cursor!==null)args.cursor=cursor;
    return call(app,'worldline_manage',args);
  };
  const readSettingNode=async(documentId,path,first)=>{
    const d=first??await fetchSettingNode(documentId,path);
    if(d?.found===false)return undefined;
    if(d.type==='string'){
      let text=d.value??'',next=d.slice?.nextCursor??null;
      while(next){const p=await fetchSettingNode(documentId,path,next);text+=p.value??'';next=p.slice?.nextCursor??null;}
      return text;
    }
    if(d.type!=='object'&&d.type!=='array')return d.value??null;
    const entries=[...(d.fields??d.entries??[])];
    let next=d.nextCursor??null;
    while(next){const p=await fetchSettingNode(documentId,path,next);entries.push(...(p.fields??p.entries??[]));next=p.nextCursor??null;}
    if(d.type==='array'){const arr=[];for(const e of entries)arr[Number(e.index)]=await readSettingNode(documentId,e.path);return arr;}
    const obj={};for(const e of entries)obj[e.key]=await readSettingNode(documentId,e.path);return obj;
  };
  const saveSettingSegment=async ctx=>{
    const documentId=String(ctx.documentId??'').trim(),path=String(ctx.segmentPath??'').trim(),raw=String(ctx.segmentValue??'').trim();
    if(!documentId)throw Error('需要设定文档 ID');
    if(!path.startsWith('/'))throw Error('分段路径必须以 / 开头（JSON Pointer）');
    let value;try{value=JSON.parse(raw);}catch(e){throw Error('分段值必须是合法 JSON');}
    const meta=await call(app,'worldline_manage',{campaignId:scope.campaignId,op:'readSettingDocument',documentId,viewer:'gm',view:'meta'});
    const expected=String(ctx.expectedRevision??'').trim();
    const rev=expected===''?Number(meta.revision):Number(expected);
    if(!Number.isSafeInteger(rev)||rev<0)throw Error('expectedRevision 必须为非负整数');
    const content=(await readSettingNode(documentId,''))??{};
    if(typeof content!=='object'||content===null)throw Error('设定正文不是对象或数组，无法分段编辑');
    const tokens=path.split('/').slice(1).map(s=>s.replace(/~1/g,'/').replace(/~0/g,'~'));
    let target=content;
    for(let i=0;i<tokens.length-1;i++){
      const k=tokens[i];
      if(!target||typeof target!=='object'||!(k in target))throw Error('分段路径不存在：'+path);
      target=target[k];
    }
    const last=tokens[tokens.length-1];
    if(Array.isArray(target)){
      const idx=Number(last);
      if(!Number.isInteger(idx)||idx<0||idx>=target.length)throw Error('数组分段下标越界：'+path);
      target[idx]=value;
    }else{
      if(!target||typeof target!=='object'||!(last in target))throw Error('分段路径不存在：'+path);
      target[last]=value;
    }
    const r=await call(app,'worldline_manage',{campaignId:scope.campaignId,op:'saveSettingDocument',documentId,expectedRevision:rev,document:{title:meta.title,kind:meta.kind,visibility:meta.visibility,content}});
    if(alive.current){setError('');setNotice('分段已保存 '+path+' · r'+String(r.revision));await loadModule('settings');}
  };
  function parseTemplate(raw){
    let t;
    try{t=JSON.parse(String(raw??''));}catch(e){throw Error('模板 JSON 解析失败：'+errText(e));}
    if(!t||typeof t!=='object'||Array.isArray(t))throw Error('模板必须是 JSON 对象');
    return t;
  }
  const handleValidate=async ctx=>{
    remembered(ctx);
    const t=parseTemplate(ctx.templateJson);
    const r=await manage('validateA2ui',{template:t});
    if(r.valid){setError('');setNotice('校验通过 · '+t.assetId+' v'+t.version);}
    else{setNotice('');setError('校验未通过：'+String(r.error??'未知错误'));}
  };
  const handlePreview=async ctx=>{
    remembered(ctx);
    const t=parseTemplate(ctx.templateJson);
    const r=await manage('validateA2ui',{template:t});
    if(!r.valid){setNotice('');setError('校验未通过：'+String(r.error??'未知错误'));setPreview(null);return;}
    const params=t.query?.idParameter?{[t.query.idParameter]:'sample'}:{};
    setError('');
    setPreview({
      builtin:'a2ui',campaignId:scope.campaignId,worldlineId:scope.worldlineId,surface:t.surface,revision:0,mount:'inline',
      asset:{surface:t.surface,digest:'preview'},params,actionBindings:{},
      messages:[{version:'1.0',createSurface:{surfaceId:'preview',catalogId,components:t.components,dataModel:{card:{id:'sample',name:'示例人物 · '+String(t.label??''),summary:'示例概要：用于验证布局与绑定渲染。',status:'active'},draft:t.draft??{},params,meta:{label:t.label,surface:t.surface,campaignId:scope.campaignId,worldlineId:scope.worldlineId,revision:0,mount:'inline'}}}}]
    });
    setNotice('预览已生成（不发布、不激活、不提交业务事务）');
  };
  const handlePublish=async ctx=>{
    remembered(ctx);
    const t=parseTemplate(ctx.templateJson);
    const r=await manage('publishA2ui',{template:t});
    setError('');
    setNotice('已登记 '+r.assetId+' v'+r.version+' · 摘要 '+shortDigest(r.digest)+(r.duplicate?'（同版本已存在）':' · 尚未激活'));
    await loadModule(module);
  };
  const refreshVersions=()=>loadModule(module==='a2ui'||module==='assets'||module==='director'?module:'a2ui');
  const runModuleAction=fn=>guard(async()=>{
    await fn();
    if(alive.current)await loadModule(module);
  });

  const view=buildView(ui=>{
    const blocks=[
      {type:'hero',eyebrow:'管理 · 移动端管理中心',title:'管理中心',subtitle:'世界、资产、A2UI 注册、Action、导演规则、数据与系统诊断。',art:art.world(),artAlt:'管理中心徽记',tone:'silver'},
      {type:'row',blocks:ADMIN_MODULES.map(m=>ui.button(m.label,()=>{setNotice('');setError('');setModule(m.id);},{variant:module===m.id?'primary':'default'}))},
      {type:'heading',text:ADMIN_MODULES.find(m=>m.id===module)?.label??'管理',size:'title'}
    ];
    if(pending){
      blocks.unshift({type:'card',icon:'⚠',title:pending.title,subtitle:pending.detail,badge:'待确认',tone:'warning',blocks:[
        {type:'row',blocks:[
          ui.button('确认',async()=>{const job=pending;setPending(null);await job.run();},{variant:'primary'}),
          ui.button('取消',()=>setPending(null),{variant:'borderless'})
        ]}
      ]});
    }
    const d=data;
    if(loading&&(!d||d.kind!==module)){blocks.push(ui.skeleton(4));return renderViewModel({template:'admin.center',blocks},ui);}

    if(module==='world'&&d?.kind==='world'){
      const items=Array.isArray(d.list?.items)?d.list.items:[];
      const partial=(Array.isArray(d.stepErrors)?d.stepErrors:[]);
      blocks.push({type:'fallback',value:{世界:items.map(w=>String(w.title??w.id)),已加载世界:String(items.length)+(d.list?.complete===false?'（还有更多）':''),当前世界卡:d.card?.title??'—',世界标识:d.card?.worldId??'—',状态:d.card?.status??'—',世界线:String(scope.worldlineId),世界线版本:d.line?.revision??'—',记忆版本:d.line?.memoryRevision??'—',V5启用:d.line?.v5Enabled===true?'是':'否',...(partial.length?{未加载部分:partial.join('；')}:{})}});
      if(partial.length)blocks.push(ui.errorState('部分世界数据未加载',partial.join('；')));
      if(d.list?.nextCursor)blocks.push({type:'row',blocks:[ui.button('加载更多世界',()=>loadMoreWorld(),{variant:'default'})]});
      for(const e of Array.isArray(d.card?.entries)?d.card.entries:[]){
        blocks.push(ui.cardWith({icon:'◈',title:String(e.label??e.id??'条目'),tone:'silver',blocks:[ui.row([ui.button('查看 '+String(e.label??e.id??'条目'),guard(async()=>{
          const args=e.nextQuery?.arguments??{};
          const bounded=args.op==='listSettingDocuments'&&args.limit===undefined?{...args,limit:20}:args;
          const r=await call(app,e.nextQuery.tool,bounded);
          if(alive.current)setData(x=>({...x,detail:{label:e.label??e.id,data:r}}));
        }),{variant:'borderless'})])]}));
      }
      if(d.detail)blocks.push(ui.cardWith({icon:'▤',title:String(d.detail.label??'详情'),blocks:[{type:'fallback',value:humanize(d.detail.data??{})}]}));
      blocks.push({type:'row',blocks:[ui.button('刷新世界管理',runModuleAction(()=>{}),{variant:'borderless'})]});
    }
    if(module==='settings'&&d?.kind==='settings'){
      const docs=d.docs?.items??[],tpls=d.templates??[];
      blocks.push({type:'fallback',value:{设定文档:String(docs.length)+(d.docs?.complete===false?'（还有更多）':''),世界线模板:String(tpls.length),读取策略:'目录分页 + 字段发现 + 路径分段读取，不放大 maxBytes'}});
      for(const doc of docs){
        const did=doc.documentId??doc.id;
        const kids=[ui.button('字段发现（meta）',guard(async()=>{
          const r=await call(app,'worldline_manage',{campaignId:scope.campaignId,op:'readSettingDocument',documentId:did,viewer:'gm',view:'meta'});
          if(alive.current)setSettingDetail({label:did,view:'meta',data:r});
        }),{variant:'default'})];
        const fields=Array.isArray(settingDetail?.data?.fields)?settingDetail.data.fields:[];
        if(settingDetail?.label===did&&fields.length){
          for(const f of fields.slice(0,12))kids.push(ui.button('读取片段 '+String(f.path??f.key),guard(async()=>{
            const r=await call(app,'worldline_manage',{campaignId:scope.campaignId,op:'readSettingDocument',documentId:did,viewer:'gm',view:'value',path:f.path});
            if(alive.current)setSettingDetail({label:did,view:'value',path:f.path,data:r});
          }),{variant:'borderless'}));
        }
        blocks.push(ui.cardWith({icon:'▤',title:String(doc.title??did),subtitle:'ID '+String(did)+' · '+String(doc.kind??'设定')+' · '+(doc.visibility==='gm'?'仅 GM':'公开')+' · r'+String(doc.revision??'—'),badge:'设定',tone:'silver',blocks:[ui.row(kids)]}));
      }
      if(d.docs?.nextCursor)blocks.push({type:'row',blocks:[ui.button('加载更多设定文档',()=>loadMoreSettings(),{variant:'default'})]});
      if(!docs.length)blocks.push({type:'empty',title:'尚无设定文档',detail:'通过设定编辑表单按 CAS 版本创建。',glyph:'▤'});
      if(settingDetail)blocks.push(ui.cardWith({icon:'⌁',title:'设定分段读取 · '+settingDetail.label+' ('+settingDetail.view+')',blocks:[{type:'fallback',value:humanize(settingDetail.data??{})}]}));
      for(const t of tpls.slice(0,20))blocks.push(ui.cardWith({icon:'◈',title:String(t.title??t.templateId),subtitle:'模板 '+String(t.templateId)+' · r'+String(t.revision??'—'),badge:'模板',tone:'violet',blocks:[ui.row([ui.button('读取模板',guard(async()=>{
        const r=await call(app,'worldline_manage',{campaignId:scope.campaignId,op:'readTemplate',templateId:t.templateId});
        if(alive.current)setSettingDetail({label:String(t.templateId),view:'template',data:r});
      }),{variant:'borderless'})])]}));
      blocks.push({type:'form',icon:'✎',title:'设定文档 CAS 编辑',subtitle:'按 expectedRevision 创建新版本；需提供完整 document（title/kind/visibility/content）。',badge:'worldline_manage',fields:[
        {kind:'input',key:'documentId',label:'设定 ID',placeholder:'例如 setting.world-overview'},
        {kind:'input',key:'expectedRevision',label:'期望 revision（创建填 0）',placeholder:'0'},
        {kind:'input',key:'documentJson',label:'设定文档 JSON',long:true,value:'{"title":"设定标题","kind":"worldBible","visibility":"public","content":{}}'}
      ],actions:[{label:'保存设定文档',variant:'primary',onClick:guard(async ctx=>{
        const doc=parseTemplate(ctx.documentJson);
        const rev=Number(ctx.expectedRevision);
        if(!Number.isSafeInteger(rev)||rev<0)throw Error('expectedRevision 必须为非负整数');
        const r=await call(app,'worldline_manage',{campaignId:scope.campaignId,op:'saveSettingDocument',documentId:ctx.documentId,expectedRevision:rev,document:doc});
        if(alive.current){setError('');setNotice('设定文档已保存 · r'+String(r.revision));await loadModule('settings');}
      })}]});
      blocks.push({type:'form',icon:'✎',title:'分段编辑（JSON Pointer）',subtitle:'分段读取当前正文 → 仅替换指定分段 → 按 expectedRevision CAS 保存；大字段独立读取。',badge:'分段编辑',fields:[
        {kind:'input',key:'documentId',label:'设定 ID',placeholder:'例如 setting.lore'},
        {kind:'input',key:'segmentPath',label:'分段路径',placeholder:'/overview'},
        {kind:'input',key:'expectedRevision',label:'期望 revision（留空取当前）',placeholder:'自动读取'},
        {kind:'input',key:'segmentValue',label:'分段新值（JSON）',long:true,placeholder:'"新的分段内容"'}
      ],actions:[{label:'保存分段修改',variant:'primary',onClick:guard(saveSettingSegment)}]});
      blocks.push({type:'form',icon:'◈',title:'模板 CAS 编辑',subtitle:'按 expectedRevision 创建或更新世界线模板（title / initial）。',badge:'worldline_manage',fields:[
        {kind:'input',key:'templateId',label:'模板 ID',placeholder:'例如 tpl.opening'},
        {kind:'input',key:'expectedRevision',label:'期望 revision（创建填 0）',placeholder:'0'},
        {kind:'input',key:'templateJson',label:'模板 JSON',long:true,value:'{"title":"开局模板","initial":{"actors":{},"factions":{},"spaces":{},"noa":{},"clocks":{},"schedules":{}}}'}
      ],actions:[{label:'保存模板',variant:'primary',onClick:guard(async ctx=>{
        const tpl=parseTemplate(ctx.templateJson);
        const rev=Number(ctx.expectedRevision);
        if(!Number.isSafeInteger(rev)||rev<0)throw Error('expectedRevision 必须为非负整数');
        const r=await call(app,'worldline_manage',{campaignId:scope.campaignId,op:'saveTemplate',templateId:ctx.templateId,expectedRevision:rev,template:{...tpl,templateId:ctx.templateId}});
        if(alive.current){setError('');setNotice('模板已保存 · r'+String(r.revision));await loadModule('settings');}
      })}]});
    }
    if(module==='storage'&&d?.kind==='storage'){
      const st=d.status??{},r2=st.r2??{},counts=st.counts??{};
      blocks.push({type:'fallback',value:{权威:st.authority??'—',冻结:st.frozen?'是':'否',Head版本:String(st.head?.version??'—'),D1文档:String(counts.noa_v3_doc??0),历史事件:String(counts.noa_v3_event??0),事务回执:String(counts.noa_v3_tx??0),RNG记录:String(counts.noa_v3_rng??0),归档分片:String(counts.noa_v3_archive_chunk??0),R2配置:r2.configured?'已配置':'未配置',R2资产:String(r2.assetCount??0),R2摘要通过:String(r2.verified??0),R2缺失:String(r2.missing??0)}});
      const catalog=d.catalog??[];
      const archiveId=storageResult?.archiveId??'ar-admin-full-'+String(scope.campaignId);
      const campaignId=storageResult?.campaignId??scope.campaignId;
      blocks.push({type:'form',icon:'⛃',title:'受保护归档导出',subtitle:'仅所有者管理 API；服务端分页、流式下载与断点续传，SHA-256 完整性校验，不新增 MCP 工具。',badge:'/api/admin',fields:[
        {kind:'input',key:'archiveId',label:'归档 ID',value:archiveId},
        {kind:'select',key:'scope',label:'导出范围',options:[{label:'全量存档',value:'full'},{label:'单 Campaign 存档',value:'campaign'}],value:storageResult?.scope??'campaign'},
        {kind:'select',key:'campaignId',label:'Campaign',options:catalog.length?catalog.map(c=>({label:String(c.title??c.id),value:String(c.id)})):[{label:String(campaignId),value:String(campaignId)}],value:campaignId},
        {kind:'input',key:'page',label:'续传页码（留空物化/读取首页）',placeholder:'0'}
      ],actions:[
        {label:'物化归档',variant:'primary',onClick:guard(async ctx=>{
          const action=ctx.scope==='full'?'backup':'export';
          const args={action,archiveId:ctx.archiveId,...(ctx.scope==='campaign'?{campaignId:ctx.campaignId}:{})};
          const r=await adminApi(args);
          if(alive.current){setStorageResult({...r,archiveId:ctx.archiveId,campaignId:ctx.campaignId,scope:ctx.scope});setError('');setNotice('归档已物化 · '+shortDigest(r.sha256)+' · '+String(r.pages)+' 页');await loadModule('storage');}
        })},
        {label:'分页下载 / 断点续传',variant:'default',onClick:guard(async ctx=>{
          const action=ctx.scope==='full'?'backup':'export';
          const page=String(ctx.page??'').trim();
          const args={action,archiveId:ctx.archiveId,materialize:false,...(ctx.scope==='campaign'?{campaignId:ctx.campaignId}:{}),...(page!==''?{page:Number(page)}:{})};
          const r=await adminApi(args);
          if(alive.current){setStorageResult({...r,archiveId:ctx.archiveId,campaignId:ctx.campaignId,scope:ctx.scope});setError('');setNotice('分页 '+(r.page??0)+'/'+String(Math.max(0,(r.pages??1)-1))+' · 页摘要 '+shortDigest(r.pageHash));}
        })},
        {label:'校验归档完整性',variant:'default',onClick:guard(async ctx=>{
          const r=await adminApi({action:'archive_verify',archiveId:ctx.archiveId});
          if(alive.current){setStorageResult(x=>({...(x??{}),archiveId:ctx.archiveId,verify:r}));setError('');setNotice(r.valid?'完整性校验通过 · SHA-256 '+shortDigest(r.sha256):'完整性校验失败');}
        })}
      ]});
      if(storageResult){
        const v=storageResult.verify;
        blocks.push(ui.cardWith({icon:'✓',title:'归档结果 · '+String(storageResult.archiveId),subtitle:'SHA-256 '+String(storageResult.sha256??v?.sha256??'—')+' · 字节 '+String(storageResult.bytes??v?.bytes??'—'),badge:storageResult.done?'已完成':(v?.valid?'已校验':'分页'),tone:'silver',blocks:[
          {type:'fallback',value:{页数:String(storageResult.pages??'—'),当前页:String(storageResult.page??'—'),下一页:String(storageResult.nextCursor??'—'),完整性:String(v?.valid??storageResult.integrity?.valid??'—'),范围:String(storageResult.scope??'—'),Campaign:String(storageResult.campaignId??'—')}},
          ui.row([
            ui.button('流式下载（Range 可续传）',()=>{
              const a=document.createElement('a');a.href='/api/admin/backup?archiveId='+encodeURIComponent(storageResult.archiveId);a.rel='noopener';a.download=storageResult.archiveId+'.json';a.click();
            },{variant:'borderless'}),
            ...(storageResult.nextCursor!==null&&storageResult.nextCursor!==undefined?[ui.button('继续下一页',()=>guard(async()=>{
              const action=storageResult.scope==='full'?'backup':'export';
              const r=await adminApi({action,archiveId:storageResult.archiveId,materialize:false,page:storageResult.nextCursor,...(storageResult.scope==='campaign'?{campaignId:storageResult.campaignId}:{})});
              if(alive.current){setStorageResult({...r,archiveId:storageResult.archiveId,campaignId:storageResult.campaignId,scope:storageResult.scope});setNotice('续传页 '+r.page+' · '+shortDigest(r.pageHash));}
            })(),{variant:'default'})]:[])
          ])
        ]}));
      }
    }
    if(module==='assets'&&d?.kind==='assets'){
      const versions=d.versions??[];
      const total=versions.length,active=(d.active??[]).length;
      blocks.push({type:'fallback',value:{资产命名空间:'NOA_ASSETS 私有桶 · a2ui/<owner>/<campaign>/<digest>.json',模板版本总数:String(total),已激活页面:String(active),摘要策略:'内容寻址不可变 · 读取时校验摘要',删除策略:'不可变资产不提供删除，历史版本保留'}});
      for(const v of versions.slice(0,40)){
        blocks.push(ui.cardWith({icon:'▣',title:String(v.label??v.surface??v.assetId),subtitle:String(v.surface??'')+' · v'+String(v.version??'—')+' · 摘要 '+shortDigest(v.digest),badge:v.active?'激活中':'历史',tone:v.active?'violet':'silver',blocks:[
          {type:'row',blocks:[ui.button('校验摘要',guard(async()=>{
            const read=await manage('readA2ui',{assetId:v.assetId,surface:v.surface,version:v.version});
            const digest=read?.asset?.digest??v.digest;
            if(digest===v.digest&&read?.template){setError('');setNotice('R2 回读与摘要校验通过 · '+String(v.surface)+' v'+v.version+' · '+shortDigest(digest));}
            else{setNotice('');setError('摘要校验失败：回读 '+shortDigest(digest)+' 与登记 '+shortDigest(v.digest)+' 不一致');}
          }),{variant:'default'}),ui.button('读取模板',guard(async()=>{
            const read=await manage('readA2ui',{assetId:v.assetId,surface:v.surface,version:v.version});
            if(alive.current)setData(x=>({...x,readback:{label:String(v.label??v.surface),version:v.version,digest:read?.asset?.digest??v.digest,components:(read?.template?.components??[]).length}}));
          }),{variant:'borderless'})]}
        ]}));
      }
      if(d.readback)blocks.push(ui.cardWith({icon:'⌘',title:'R2 回读结果 · '+d.readback.label,badge:'v'+d.readback.version,tone:'silver',blocks:[{type:'fallback',value:{摘要:d.readback.digest,组件数:String(d.readback.components)}}]}));
      if(!versions.length)blocks.push({type:'empty',title:'尚无 A2UI 资产',detail:'在「A2UI 注册」发布模板后会写入私有资产桶。',glyph:'▣'});
    }
    if(module==='a2ui'&&d?.kind==='a2ui'){
      const versions=d.versions??[],active=d.active??[];
      const surfaces=[...new Set(versions.map(v=>v.surface))];
      if(!surfaces.length)blocks.push({type:'empty',title:'尚无 A2UI 模板',detail:'使用下方模板工作台校验、预览并发布第一个版本。',glyph:'✦'});
      for(const surface of surfaces){
        const list=versions.filter(v=>v.surface===surface).sort((x,y)=>Number(y.version)-Number(x.version));
        const cur=active.find(a=>a.surface===surface)??list.find(v=>v.active)??null;
        const kids=[];
        if(cur){
          kids.push(ui.text('激活版本 v'+cur.version+' · '+String(cur.label??surface)+' · 摘要 '+shortDigest(cur.digest)));
          if(cur.director)kids.push(ui.text('导演提示：'+String(cur.director)));
          const row=[];
          row.push(ui.button('停用 '+surface,()=>askConfirm('停用模板 '+surface,'停用后该 surface 的页面不可用，直到重新激活。',guard(async()=>{
            await manage('deactivateA2ui',{surface,expectedDigest:cur.digest});
            if(alive.current){setError('');setNotice('已停用 '+surface);await loadModule('a2ui');}
          })),{variant:'borderless'}));
          kids.push(ui.row(row));
        }
        for(const v of list){
          const isActive=cur&&cur.version===v.version;
          const row=[];
          if(!isActive){
            row.push(ui.button('激活 v'+v.version,()=>askConfirm('激活 '+surface+' v'+v.version,'激活版本 v'+v.version+'；激活指针将指向该不可变版本。',guard(async()=>{
              await manage('activateA2ui',{assetId:v.assetId,surface,version:v.version,expectedDigest:cur?.digest??null});
              if(alive.current){setError('');setNotice('已激活 '+surface+' v'+v.version);await loadModule('a2ui');}
            })),{variant:'default'}));
            if(cur&&Number(v.version)<Number(cur.version))row.push(ui.button('回退到 v'+v.version,()=>askConfirm('回退 '+surface+' 到 v'+v.version,'按 expectedDigest 将激活指针回退到历史版本 v'+v.version+'。',guard(async()=>{
              await manage('rollbackA2ui',{surface,expectedDigest:cur.digest,version:v.version});
              if(alive.current){setError('');setNotice('已回退到 '+surface+' v'+v.version);await loadModule('a2ui');}
            })),{variant:'default'}));
          }
          if(!row.length)row.push(ui.badge('当前激活','violet'));
          kids.push(ui.cardWith({icon:'·',title:'v'+v.version+' · '+String(v.label??v.assetId??surface),subtitle:'摘要 '+shortDigest(v.digest)+' · 挂载 '+String((v.mounts??[]).map(m=>MOUNT_LABEL[m]??m).join(' / ')||'—'),tone:isActive?'violet':'silver',blocks:[ui.row(row)]}));
        }
        blocks.push(ui.cardWith({icon:'✦',title:'页面 '+surface,subtitle:cur?'当前激活 v'+cur.version:'未激活',badge:cur?'已激活':'未激活',tone:cur?'violet':'silver',blocks:kids}));
      }
      if(active.length){
        blocks.push({type:'section',title:'挂载验证',subtitle:'同一激活模板在 内嵌 / 页面 / 抽屉 / 弹窗 中的真实渲染',blocks:[{type:'grid',columns:1,blocks:templateBlocks(ui,active,{openTemplate:runtime.openTemplate,drafts,remember:ctx=>setDrafts(d=>({...d,...ctx}))})}]});
      }
      blocks.push({type:'form',icon:'⌘',title:'模板工作台',subtitle:'模板 JSON（开发者编写区）；校验、预览不写入，发布写入不可变 R2 版本且不自动激活。',badge:'a2ui/v1',fields:[
        {kind:'input',key:'templateJson',label:'模板 JSON',long:true,value:drafts.templateJson}
      ],actions:[
        {label:'校验模板',variant:'default',onClick:guard(handleValidate)},
        {label:'渲染预览',variant:'default',onClick:guard(handlePreview)},
        {label:'发布不可变版本',variant:'primary',onClick:guard(handlePublish)}
      ]});
      if(preview)blocks.push(ui.cardWith({icon:'◉',title:'实时渲染预览',subtitle:'预览模式不提交事务',badge:'PREVIEW',tone:'silver',blocks:[ui.text('以下卡片由当前模板的 A2UI 组件树按示例数据渲染。')]}));
    }
    if(module==='actions'&&d?.kind==='actions'){
      const items=d.items??[];
      if(!items.length)blocks.push({type:'empty',title:'尚未登记 Action',detail:'V5 Action 通过 saveAction 保存启用。',glyph:'⚡'});
      for(const it of items.slice(0,30)){
        const row=[
          ui.button('读取配置',guard(async()=>{
            const r=await call(app,'action_manage',{campaignId:scope.campaignId,op:'readAction',actionId:it.actionId});
            if(alive.current)setActionDetail({actionId:it.actionId,data:r});
          }),{variant:'default'}),
          ui.button('Program / Config',guard(async()=>{
            const cat=await adminApi({action:'export_actions'});
            const r=await adminApi({action:'export_actions',campaignId:scope.campaignId,anchor:cat.anchor});
            const items=Array.isArray(r.items)?r.items:[];
            if(alive.current)setActionDetail({actionId:it.actionId,programConfig:items.filter(x=>String(x.key??'').includes(it.actionId)||String(x.value?.actionId??'')===it.actionId||String(x.value?.programId??'')===it.actionId),exportMeta:{anchor:cat.anchor,totalCounts:cat.totalCounts,truncated:r.truncated}});
          }),{variant:'default'}),
          ui.button(it.enabled?'停用 '+it.actionId:'启用 '+it.actionId,()=>askConfirm((it.enabled?'停用 ':'启用 ')+it.actionId,'将通过 Action 管理切换启用状态（按当前定义 revision 校验）。',guard(async()=>{
            await call(app,'action_manage',{campaignId:scope.campaignId,op:it.enabled?'disableAction':'enableAction',actionId:it.actionId,expectedRevision:it.revision});
            if(alive.current){setError('');setNotice((it.enabled?'已停用 ':'已启用 ')+it.actionId);await loadModule('actions');}
          })),{variant:'borderless'})
        ];
        blocks.push(ui.cardWith({icon:'⚡',title:String(it.actionId),subtitle:'定义 revision '+String(it.revision??'—')+' · 页面 '+String(it.surface??'未绑定'),badge:it.enabled?'启用中':'已停用',tone:it.enabled?'success':'silver',blocks:[ui.row(row)]}));
      }
      blocks.push({type:'row',blocks:[ui.button('读取近期事务回执',guard(async()=>{
        const r=await call(app,'event_receipt',{...scope,limit:10});
        if(alive.current)setReceipts(r);
      }),{variant:'borderless'})]});
      if(receipts){
        const list=Array.isArray(receipts.items)?receipts.items:[];
        blocks.push(ui.cardWith({icon:'⛁',title:'事务回执（有界 10 条）',subtitle:'游标 '+String(receipts.nextCursor??'结束'),badge:'event_receipt',tone:'silver',blocks:[
          {type:'table',caption:'事务回执',columns:['回执 ID','操作','版本'],rows:list.map(x=>[String(x.id??x.receiptId??'—'),String(x.op??x.receipt?.op??'—'),String(x.appliedRevision??x.revision??'—')])},
          ...(receipts.nextCursor!==undefined&&receipts.nextCursor!==null?[ui.button('下一页回执',guard(async()=>{
            const r=await call(app,'event_receipt',{...scope,limit:10,cursor:receipts.nextCursor});
            if(alive.current)setReceipts(r);
          }),{variant:'default'})]:[])
        ]}));
      }
      if(actionDetail)blocks.push(ui.cardWith({icon:'▤',title:'Action 详情 · '+actionDetail.actionId,
        subtitle:actionDetail.programConfig?'Program / Config 受控导出（每页 16 条）':'配置与启用状态',blocks:[
        {type:'fallback',value:humanize(actionDetail.programConfig?{导出锚点:actionDetail.exportMeta?.anchor,截断:actionDetail.exportMeta?.truncated,条目:actionDetail.programConfig}:actionDetail.data?.record??actionDetail.data??{})}
      ]}));
    }
    if(module==='director'&&d?.kind==='director'){
      const active=d.active??[],match=d.prev??null;
      blocks.push({type:'form',icon:'◎',title:'导演规则匹配',subtitle:'按场景、意图、关键词、角色与预算匹配副本级模板；只返回模板 ID、调用参数与使用条件。',fields:[
        {kind:'input',key:'scene',label:'场景',placeholder:'例如 星港',value:drafts.scene??''},
        {kind:'input',key:'intent',label:'意图',placeholder:'例如 查看人物',value:drafts.intent??''},
        {kind:'input',key:'text',label:'用户文本',placeholder:'例如 展示这个角色的档案',value:drafts.text??''},
        {kind:'select',key:'role',label:'角色',options:[{label:'所有者',value:'owner'},{label:'GM',value:'gm'},{label:'玩家',value:'player'}],value:drafts.role??'owner'},
        {kind:'input',key:'budget',label:'上下文预算（可选）',placeholder:'256–8192',value:drafts.budget??''},
        {kind:'input',key:'limit',label:'返回数量（可选）',placeholder:'1–8',value:drafts.limit??''}
      ],actions:[{label:'匹配模板',variant:'primary',onClick:guard(async ctx=>{
        remembered({scene:ctx.scene, intent:ctx.intent, text:ctx.text, role:ctx.role, budget:ctx.budget, limit:ctx.limit});
        const args={campaignId:scope.campaignId};
        for(const k of ['scene','intent','text','role'])if(typeof ctx[k]==='string'&&ctx[k].trim())args[k]=ctx[k].trim();
        if(String(ctx.budget??'').trim()){const n=Number(ctx.budget);if(!Number.isInteger(n)||n<256||n>8192)throw Error('上下文预算须为 256–8192 的整数');args.budget=n;}
        if(String(ctx.limit??'').trim()){const n=Number(ctx.limit);if(!Number.isInteger(n)||n<1||n>8)throw Error('返回数量须为 1–8 的整数');args.limit=n;}
        const r=await call(app,'director_query',args);
        if(alive.current){setError('');setData(x=>({...x,prev:r}));setNotice('匹配完成 · 命中 '+(r.items??[]).length+' 个模板');}
      })}]});
      if(match){
        blocks.push({type:'fallback',value:{命中:String((match.items??[]).length),候选:String(match.considered??'—'),未匹配:String(match.unmatched??'—'),拒绝:String(match.denied??'—'),截断:match.truncated?'是':'否',预算:String(match.budget??'—'),角色:String(match.role??'—')}});
        if(!(match.items??[]).length)blocks.push({type:'empty',title:'没有命中的模板',detail:'调整场景、意图、关键词或角色后重试。',glyph:'◎'});
        for(const it of match.items??[]){
          const callSpec=it.call??{};
          const mounts=Array.isArray(callSpec.mounts)?callSpec.mounts:(Array.isArray(it.mounts)?it.mounts:[]);
          const callParams=callSpec.params??callSpec.arguments?.params??it.callParams;
          const when=it.useWhen&&typeof it.useWhen==='object'
            ?[it.useWhen.scenes?.length?'场景：'+it.useWhen.scenes.join('/'):'',it.useWhen.intents?.length?'意图：'+it.useWhen.intents.join('/'):'',it.useWhen.keywords?.length?'关键词：'+it.useWhen.keywords.join('/'):''].filter(Boolean).join('；')
            :String(it.when??it.director??'—');
          blocks.push(ui.cardWith({icon:'◎',title:String(it.label??it.surface??it.id??it.templateId??'模板'),subtitle:'模板 ID：'+String(it.surface??it.id??it.templateId??'—')+' · v'+String(it.version??'—'),badge:'v'+String(it.version??'—'),tone:'violet',blocks:[
            {type:'fallback',value:{调用参数:callParams?Object.keys(callParams).join('、'):(it.parameter?('记录参数 '+it.parameter):'无'),可用挂载:mounts.map(m=>MOUNT_LABEL[m]??m).join(' / ')||'—',使用条件:when||'—'}}
          ]}));
        }
      }
      if(active.length){
        blocks.push({type:'section',title:'导演规则索引',subtitle:'已激活模板的规则（场景 / 意图 / 关键词 / 角色 / 优先级 / 预算）',blocks:active.map(t=>{
          const r=t.rule??{};
          return ui.cardWith({icon:'▤',title:String(t.label??t.surface),subtitle:'模板 ID：'+String(t.surface)+' · v'+String(t.version??'—'),tone:'silver',blocks:[{type:'fallback',value:{场景:(r.scenes??[]).join('、')||'不限',意图:(r.intents??[]).join('、')||'不限',关键词:(r.keywords??[]).join('、')||'不限',角色:(r.roles??[]).join('、')||'不限',优先级:String(r.priority??'默认'),上下文预算:String(r.budget??'默认')}}]});
        })});
      }else blocks.push({type:'empty',title:'尚无导演规则',detail:'激活 A2UI 模板后，其副本级导演规则会出现在索引中。',glyph:'◎'});
    }
    if(module==='data'&&d?.kind==='data'){
      const b=d.boot??{};
      blocks.push({type:'fallback',value:{世界:String(b.campaignId??scope.campaignId),世界线:String(b.worldlineId??scope.worldlineId),状态版本:String(b.revision??'—'),记忆版本:String(b.memoryRevision??'—'),随机游标:String(b.rngCursor??'—'),视角:String(b.viewer??'—'),摘要:String(b.note??'')}});
      const recent=Array.isArray(b.resume?.recent)?b.resume.recent:[];
      blocks.push({type:'section',title:'最近回执',blocks:recent.length?[{type:'table',caption:'最近回执',columns:['Action','版本','时间'],rows:recent.map(r=>[String(r.actionId??r.title??'—'),'R'+String(r.revision??'—'),String(r.at??'—')])}]:[{type:'empty',title:'暂无回执',detail:'尚未记录 Action 提交。',glyph:'⛁'}]});
      const sched=Array.isArray(b.pendingSchedules)?b.pendingSchedules:[];
      blocks.push({type:'section',title:'待处理排期',blocks:sched.length?[{type:'table',caption:'待处理排期',columns:['标识','状态','到期'],rows:sched.map(s=>[String(s.id),String(s.status),String(s.dueAt??'—')])}]:[{type:'empty',title:'暂无排期',detail:'没有待处理的排期记录。',glyph:'◷'}]});
      blocks.push({type:'row',blocks:[ui.button('刷新数据摘要',runModuleAction(()=>{}),{variant:'borderless'})]});
    }
    if(module==='diag'){
      const health=diag;
      blocks.push({type:'section',title:'系统诊断',blocks:[
        {type:'fallback',value:{
          服务状态:health?.worker??'未知',数据库:health?.database??'未知',MCP协议:String(health?.mcpProtocol??'未知'),工具数量:String(health?.tools??'—'),存储状态:String(health?.vault??'未知'),发布版本:String(health?.release??'—'),检查时间:String(health?.checkedAt??'—')
        }}
      ]});
      blocks.push({type:'row',blocks:[ui.button('重新诊断',runModuleAction(()=>{}),{variant:'borderless'})]});
    }
    if(devMode&&d)blocks.push({type:'devJson',title:'开发者视图 · 当前管理模块原始数据',value:d});
    blocks.push({type:'form',icon:'⌘',title:'显示选项',subtitle:'原始 JSON 仅在明确的开发者模式中展示。',badge:devMode?'开发者模式':'业务模式',fields:[
      {kind:'switch',key:'devMode',label:'开发者模式（显示原始 JSON）',value:devMode}
    ],actions:[{label:'应用显示模式',variant:'borderless',include:['devMode'],onClick:ctx=>{setDevMode(ctx.devMode===true);}}]});
    return renderViewModel({template:'admin.center',blocks},ui);
  });

  const activeList=data?.kind==='a2ui'?(data.active??[]):[];
  return <section aria-label="管理" className="noa-stack">
    {error&&<Alert tone="danger" role="alert">{error}</Alert>}
    {notice&&<Alert tone="success" role="status">{notice}</Alert>}
    <Boundary><Surface {...view}/></Boundary>
    {preview&&<section className="noa-stack" aria-label="模板预览">
      <div className="noa-section-head"><h2>实时渲染预览</h2><small>PREVIEW · 不提交事务</small></div>
      <article aria-label="模板预览"><RegisteredSurface app={app} layout={preview} preview/></article>
    </section>}
    {module==='a2ui'&&activeList.length>0&&<MountedInstances app={app} runtime={runtime}/>}
    <OverlayHost app={app} overlay={runtime.overlay} onClose={runtime.closeOverlay}/>
  </section>;
}

// ---------------------------------------------------------------------------
// Standalone Web shell: four visible tabs (世界｜诺娅｜图书馆｜管理). The
// reserved 跑团 tab stays hidden with no placeholder. World/worldline switch
// lives at the top; bottom navigation owns routing.
// ---------------------------------------------------------------------------
export const tabs=Object.freeze([
  {id:'world',label:'世界',icon:'◈',enabled:true},
  {id:'play',label:'跑团',icon:'⚄',enabled:false},
  {id:'noa',label:'诺娅',icon:'✦',enabled:true},
  {id:'library',label:'图书馆',icon:'▤',enabled:true},
  {id:'admin',label:'管理',icon:'⚙',enabled:true}
]);
const webApp={callServerTool:async input=>{
  const headers={'content-type':'application/json','accept':'application/json'};
  let token=null;
  // Independent deployments use a per-tab bearer token kept in sessionStorage
  // by the access gate; the Sites deployment has none and keeps cookie auth.
  try{token=sessionStorage.getItem('noa.token');}catch{/* storage unavailable */}
  if(token)headers.authorization='Bearer '+token;
  const response=await fetch('/api/tools',{method:'POST',credentials:'same-origin',headers,body:JSON.stringify(input)});
  if(response.status===401&&token){try{sessionStorage.removeItem('noa.token');}catch{/* ignore */}throw Error('访问令牌已失效，请重新打开页面登录');}
  if(!response.ok)throw Error(response.status===401?'会话已失效，请重新登录':response.status===403?'需要所有者权限':'请求失败 HTTP '+response.status);
  return {structuredContent:await response.json()};
}};

function McpThemeFrame({children,className=''}){
  const {preference,resolved}=useTheme();
  const ref=useRef(null);
  useEffect(()=>{applyTheme(ref.current,resolved);},[resolved]);
  return <div
    ref={ref}
    className={cn('noa-mcp','noa-theme-'+resolved,'a2ui-'+resolved,className)}
    data-theme={resolved}
    data-theme-pref={preference}
    data-noa-theme-root="mcp"
  >
    {children}
    <Toaster/>
  </div>;
}

// MCP App frame: the shared ThemeProvider follows the explicit preference
// (`starlight` | `daybreak` | `system`), then the MCP Host theme pushed via
// the App SDK `hostContext`, then the OS colour scheme.
function McpFrame({children,className='',hostTheme=''}){
  return <ThemeProvider hostTheme={hostTheme}>
    <McpThemeFrame className={className}>{children}</McpThemeFrame>
  </ThemeProvider>;
}

function mcpResultData(result){
  if(result?.isError){
    const s=result?.structuredContent;
    const text=String(s?.message??result?.content?.find?.(x=>x?.type==='text')?.text??'工具调用失败');
    const code=typeof s?.code==='string'?s.code:'';
    const err=Error(text);err.code=code;
    // A coded error is a business rejection from the authority. An uncoded
    // transport-style failure (fetch/bridge) is a host communication failure.
    err.businessRejected=Boolean(code)||!/fetch|network|Failed to fetch|load failed|timeout|宿主|bridge|connect|ERR_/i.test(text);
    return {error:err};
  }
  const structured=result?.structuredContent;
  if(structured&&typeof structured==='object'){
    if(structured.ok===false){const err=Error(structured.message??structured.code??'请求失败');err.code=typeof structured.code==='string'?structured.code:'';err.businessRejected=true;return {error:err};}
    if(structured.data!==undefined)return {data:structured.data};
    if(structured.builtin||structured.asset)return {data:structured};
  }
  const text=result?.content?.find?.(x=>x?.type==='text')?.text;
  if(typeof text==='string'&&text){try{const parsed=JSON.parse(text);if(parsed?.ok===false){const err=Error(parsed.message??parsed.code??'请求失败');err.code=typeof parsed.code==='string'?parsed.code:'';err.businessRejected=true;return {error:err};}return {data:parsed?.data??parsed};}catch{return {error:Error('无法解析 MCP 工具结果')};}}
  return {data:null};
}

// MCP App host runtime for the shared A2UI renderer. This is the same
// React/A2UI renderer used by Web; only the transport (official MCP Apps App
// SDK bridge) and host adaptations (theme, size, display) differ. It never
// executes legacy HTML/JS assets.
function McpAppHost({app,bind}){
  const [phase,setPhase]=useState('booting');
  const [view,setView]=useState(null);
  const [history,setHistory]=useState(null);
  const [failure,setFailure]=useState(null);
  const [hostTheme,setHostTheme]=useState('');
  const [displayMode,setDisplayMode]=useState('inline');
  const bodyRef=useRef(null);
  const lastSize=useRef({width:0,height:0});
  useEffect(()=>{
    const ingest=result=>{
      const parsed=mcpResultData(result);
      if(parsed.error){setView(null);setHistory(null);setFailure({...uiFailureState(parsed.error),detail:parsed.error.message,code:parsed.error.code});setPhase('error');return;}
      const data=parsed.data;
      if(!data){setView(null);setHistory(null);setFailure({title:'没有可显示的内容',detail:'工具结果为空'});setPhase('empty');return;}
      if(data.builtin==='a2ui'||data.builtin==='v5'){setFailure(null);setHistory(null);setView(data);setPhase('ready');return;}
      if(data.receiptId!==undefined&&data.asset&&(data.viewData||data.project))
        {setView(null);setFailure(null);setHistory(data);setPhase('history');return;}
      setView(null);setHistory(null);setFailure({title:'无 A2UI 视图',detail:'该工具结果不包含可渲染的 A2UI 页面'});setPhase('empty');
    };
    const onHostContext=ctx=>{
      const theme=ctx?.theme==='light'?'light':ctx?.theme==='dark'?'dark':'';
      if(theme)setHostTheme(theme);
      if(typeof ctx?.displayMode==='string')setDisplayMode(ctx.displayMode);
    };
    bind((type,payload)=>{
      if(type==='result')ingest(payload);
      else if(type==='host')onHostContext(payload);
    });
    try{const initial=typeof app?.getHostContext==='function'?app.getHostContext():null;if(initial)onHostContext(initial);}catch{/* host context is optional */}
    return ()=>{bind(null);};
  },[app]);
  useEffect(()=>{
    const el=bodyRef.current;
    if(!el||typeof app?.sendSizeChanged!=='function'||typeof ResizeObserver!=='function')return;
    let frame=0,timer=0;
    const report=()=>{
      const height=Math.max(1,Math.ceil(el.getBoundingClientRect().height));
      const width=Math.max(1,Math.ceil(el.getBoundingClientRect().width));
      if(lastSize.current.width===width&&lastSize.current.height===height)return;
      lastSize.current={width,height};
      try{app.sendSizeChanged({width,height});}catch{/* host may not support resizing */}
    };
    const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(report);};
    const observer=new ResizeObserver(schedule);
    observer.observe(el);schedule();
    return ()=>{observer.disconnect();cancelAnimationFrame(frame);clearTimeout(timer);};
  },[phase,view,history,app]);
  let body=null;
  if(phase==='booting')body=<p role="status" className="noa-muted">正在接收 A2UI 视图…</p>;
  else if(phase==='ready'&&view)body=<section aria-label="世界" className="noa-stack" data-noa-mcp-instance="true">{view.builtin==='a2ui'?<RegisteredSurface app={app} layout={view}/>:<WorldPage app={app} scope={{campaignId:view.campaignId,worldlineId:view.worldlineId}} data={view} title={view.label??''}/>}</section>;
  else if(phase==='history')body=<HistoryReceiptView data={history??{}}/>;
  else if(phase==='error'||phase==='empty')body=<Alert tone="danger" role="alert" data-noa-error={failure?.kind??'empty'} title={failure?.title??'读取失败'}>{failure?.detail?<p>{failure.detail}</p>:null}</Alert>;
  return <McpFrame hostTheme={hostTheme} className={'noa-mcp-host a2ui-display-'+displayMode}>
    <div ref={bodyRef} className="noa-mcp-body" data-noa-mcp-phase={phase} data-noa-display-mode={displayMode}>{body}</div>
  </McpFrame>;
}

export function showMcpFallback(root,message){
  try{
    if(!root)return;
    root.setAttribute('data-noa-mcp-phase','fallback');
    const p=document.createElement('p');
    p.setAttribute('role','alert');p.className='noa-mcp-fallback';
    p.textContent='A2UI 宿主加载失败：'+String(message??'未知错误');
    root.replaceChildren(p);
  }catch{/* document unavailable */}
}

/**
 * Entry point used by the independent A2UI MCP App Resource
 * (ui://noa/a2ui/v1.html). Binds handlers synchronously, mounts the shared
 * renderer and then performs the official App SDK handshake. Any handshake or
 * initialisation error is surfaced in-page instead of a blank frame.
 */
export async function bootMcpApp(app, root, options){
  if(!app||typeof app.connect!=='function')throw Error('MCP App SDK 不可用');
  const queue=[];
  let sink=null;
  const dispatch=(type,payload)=>{if(sink)sink(type,payload);else queue.push([type,payload]);};
  try{app.ontoolinput=(params)=>dispatch('input',params);}catch{/* optional */}
  try{app.ontoolresult=(result)=>dispatch('result',result);}catch{/* required handler failed: surface below */}
  try{app.onhostcontextchanged=(ctx)=>dispatch('host',ctx);}catch{/* optional */}
  let mounted=false;
  try{
    mount(root,<McpAppHost app={app} bind={fn=>{sink=fn;if(fn){for(const [t,p] of queue.splice(0))fn(t,p);}}}/>);
    mounted=true;
  }catch(error){
    showMcpFallback(root,error?.message??error);
    throw error;
  }
  try{
    await app.connect();
  }catch(error){
    const message=String(error?.message??error);
    // The React tree may still be mounted if the fallback DOM was replaced.
    try{if(mounted){unmount(root);showMcpFallback(root,message);}}catch{/* ignore */}
    throw error;
  }
  return {root,unmount(){if(mounted){unmount(root);}}};
}

export function renderV5Builtin(app,data,root){
  const element=data?.builtin==='a2ui'
    ?<McpFrame><RegisteredSurface app={app} layout={data}/></McpFrame>
    :<McpFrame><section aria-label="世界" className="noa-stack"><WorldPage app={app} scope={{campaignId:data?.campaignId,worldlineId:data?.worldlineId}} data={data} title={data?.label??''}/></section></McpFrame>;
  mount(root,element);
}

const SCOPE_KEY='noa.scope';
function readStoredScope(){
  try{
    const raw=localStorage.getItem(SCOPE_KEY);if(!raw)return null;
    const s=JSON.parse(raw);
    return s&&typeof s.campaignId==='string'&&typeof s.worldlineId==='string'?{campaignId:s.campaignId,worldlineId:s.worldlineId}:null;
  }catch{return null;}
}
function storeScope(scope){
  try{if(scope?.campaignId&&scope?.worldlineId)localStorage.setItem(SCOPE_KEY,JSON.stringify({campaignId:scope.campaignId,worldlineId:scope.worldlineId}));}catch{/* storage unavailable */}
}

// `/ui` is the unified component preview route (not a fifth business tab: the
// four visible tabs 世界｜诺娅｜图书馆｜管理 stay unchanged).
function routeId(){
  if(location.pathname==='/ui')return 'ui';
  return tabs.find(t=>t.enabled&&location.pathname==='/'+t.id)?.id??'world';
}

function WebHost({app}){
  // An embedding host may expose its theme on the document root; `system`
  // preference follows it (then the OS colour scheme).
  const hostTheme=typeof document!=='undefined'?(document.documentElement.dataset.theme??''):'';
  return <ThemeProvider hostTheme={hostTheme}><WebShell app={app}/></ThemeProvider>;
}

function WebShell({app}){
  const {preference:pref, resolved}=useTheme();
  const [tab,setTab]=useState(routeId);
  const [list,setList]=useState([]);
  const [scope,setScope]=useState({});
  const [data,setData]=useState(null);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [compat,setCompat]=useState(null);
  const rootRef=useRef(null);
  useEffect(()=>{applyTheme(rootRef.current,resolved);},[resolved]);
  useEffect(()=>{
    let active=true;
    call(app,'worldline_manage',{op:'listCampaigns'}).then(r=>{
      if(!active)return;
      const campaigns=Array.isArray(r.campaigns)?r.campaigns:[];
      setList(campaigns);
      // Restore an explicitly chosen compatible world first. The app never
      // silently switches away from it, never initialises and never migrates.
      const stored=readStoredScope();
      if(stored){
        const chosen=campaigns.find(x=>x.id===stored.campaignId);
        if(chosen&&Array.isArray(chosen.worldlines)&&chosen.worldlines.includes(stored.worldlineId)){
          setScope({campaignId:chosen.id,worldlineId:stored.worldlineId});
          return;
        }
        setNotice('上次明确选择的世界（'+stored.campaignId+' / '+stored.worldlineId+'）在当前存档列表中不可用，已显示当前存档；不会自动初始化、迁移或改写任何存档。');
      }
      const c=campaigns.find(x=>x.id===r.active?.campaignId)??campaigns[0];
      if(c)setScope({campaignId:c.id,worldlineId:Array.isArray(c.worldlines)&&c.worldlines.includes(r.active?.worldlineId)?r.active.worldlineId:c.worldlines?.[0]});
    }).catch(e=>{if(active)setError(errText(e));});
    const pop=()=>setTab(routeId());
    addEventListener('popstate',pop);
    return()=>{active=false;removeEventListener('popstate',pop);};
  },[]);
  const selected=list.find(x=>x.id===scope.campaignId);
  const v5State=selected&&selected.v5ByWorldline?selected.v5ByWorldline[scope.worldlineId]:undefined;
  useEffect(()=>{
    let active=true;setData(null);setError('');setCompat(null);
    if(!(scope.campaignId&&scope.worldlineId))return;
    if(v5State===false){setCompat({code:'v5_required',campaignId:scope.campaignId,worldlineId:scope.worldlineId});return;}
    call(app,'ui_view',{...scope,surface:'v5'}).then(r=>{
      if(active&&r.campaignId===scope.campaignId&&r.worldlineId===scope.worldlineId)setData(r);
    }).catch(e=>{
      if(!active)return;
      if(e?.code==='v5_required')setCompat({code:'v5_required',campaignId:scope.campaignId,worldlineId:scope.worldlineId});
      else setError(errText(e));
    });
    return()=>{active=false;};
  },[scope.campaignId,scope.worldlineId,v5State]);
  function selectTab(id){
    if(tabs.some(t=>t.id===id&&t.enabled)){history.pushState(null,'','/'+id);setTab(id);}
  }
  function chooseScope(next){
    if(!next?.campaignId||!next?.worldlineId)return;
    storeScope(next);setNotice('');setCompat(null);setScope({campaignId:next.campaignId,worldlineId:next.worldlineId});
  }
  const scopeKey=scope.campaignId+'/'+scope.worldlineId;
  const validData=!!data&&data?.campaignId===scope.campaignId&&data?.worldlineId===scope.worldlineId;
  const themeClass=['noa-theme-'+resolved,'a2ui-'+resolved];
  if(tab==='ui'){
    return <div ref={rootRef} className={cn('noa-preview',themeClass)} data-theme={resolved} data-theme-pref={pref} data-noa-theme-root="preview">
      <UiPreview onExit={()=>selectTab('world')}/>
      <Toaster/>
    </div>;
  }
  const waiting=<Alert tone="info">等待世界状态…</Alert>;
  return <div ref={rootRef} className={cn('noa-shell',themeClass)} data-theme={resolved} data-theme-pref={pref} data-noa-theme-root="shell">
    <header className="noa-top">
      <div className="noa-brand">
        <span className="noa-brand-mark" aria-hidden="true"><GlyphIcon glyph="✦" size={18}/></span>
        <span className="noa-brand-text"><b>NOA</b><small>阿卡夏图书馆</small></span>
      </div>
      <div className="noa-top-actions">
        <ThemeSegmented/>
      </div>
    </header>
    {(tab==='world'||tab==='library'||tab==='admin')&&<div className="noa-scope" data-noa-scope={scopeKey} data-noa-v5={v5State===true?'enabled':v5State===false?'disabled':'unknown'}>
      <label>世界<Select value={scope.campaignId??''} onChange={e=>{const c=list.find(x=>x.id===e.target.value);if(c)chooseScope({campaignId:c.id,worldlineId:c.worldlines[0]});}}>
        {!list.length&&<option value="">等待世界列表</option>}{list.map(c=><option key={c.id} value={c.id}>{c.title??c.id}</option>)}</Select></label>
      <label>世界线<Select value={scope.worldlineId??''} onChange={e=>chooseScope({campaignId:scope.campaignId,worldlineId:e.target.value})}>{selected?.worldlines.map(w=><option key={w}>{w}</option>)}</Select></label>
    </div>}
    <main className="noa-main">
      {error&&<Alert tone="danger" role="alert">{error}</Alert>}
      {notice&&<Alert tone="info" role="status" data-noa-scope-notice="true">{notice}</Alert>}
      {compat&&(tab==='world'||tab==='library')&&<Alert tone="info" role="status" data-noa-compat="v5_required" title="当前世界线尚未启用 V5 / A2UI">
        <p>世界 {compat.campaignId} · 世界线 {compat.worldlineId} 仍处于旧模式。系统不会自动初始化或切换存档；请在上方「世界 / 世界线」选择已启用 V5 的存档，或在管理页确认该存档的启用状态。</p>
      </Alert>}
      {tab==='world'&&(validData?<WorldPage key={scopeKey} app={app} data={data} scope={{campaignId:scope.campaignId,worldlineId:scope.worldlineId}} title={selected?.title}/>:compat?null:waiting)}
      {tab==='library'&&(validData?<LibraryPage key={scopeKey} app={app} data={data} scope={{campaignId:scope.campaignId,worldlineId:scope.worldlineId}}/>:compat?null:waiting)}
      {tab==='noa'&&<NoaPage app={app}/>}
      {tab==='admin'&&(scope.campaignId?<AdminPage key={scopeKey} app={app} scope={{campaignId:scope.campaignId,worldlineId:scope.worldlineId}}/>:<Alert tone="info">等待世界列表…</Alert>)}
    </main>
    <nav className="noa-nav" aria-label="底部导航">{tabs.filter(t=>t.enabled).map(t=><button key={t.id} type="button" aria-current={tab===t.id?'page':undefined} onClick={()=>selectTab(t.id)}><span className="noa-nav-ico" aria-hidden="true"><GlyphIcon glyph={t.icon} size={20}/></span>{t.label}</button>)}</nav>
    <Toaster/>
  </div>;
}
export function renderWebShell(root,app=webApp){mount(root,<WebHost app={app}/>);}
