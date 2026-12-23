// Business ViewModel → A2UI component tree conversion.
//
// Pages describe what should be shown (blocks: hero, section, card, form,
// timeline, grid, fallback …). This module owns the single deterministic
// mapping from those blocks to A2UI v1 components: official basic components
// where they exist and NOA catalog extensions otherwise. Runtime templates
// still arrive as A2UI components directly (RegisteredSurface). Unknown
// structured data is rendered by `fallback` in business language (cards,
// key/value rows, lists) — raw JSON is only allowed through `devJson`, which
// pages expose exclusively behind an explicit developer-mode switch.
import {NOA_CATALOG_ID} from './a2ui-catalog.js';

const CAT=NOA_CATALOG_ID;
const str=v=>v===undefined||v===null?'':String(v);
const isObj=v=>!!v&&typeof v==='object'&&!Array.isArray(v);

export function createUi(model={}){
  const components=[];const handlers=new Map();let seq=0;
  const draft=isObj(model.draft)?{...model.draft}:{};
  const full={...model,draft};
  const nid=p=>p+'_'+(++seq);
  const add=c=>{components.push(c);return c.id;};
  const ui={
    components,handlers,model:full,
    draftValue(key,fallback){
      if(!Object.hasOwn(full.draft,key))full.draft[key]=fallback;
      return full.draft[key];
    },
    event(handler,context){
      const name='evt_'+(++seq);
      handlers.set(name,handler);
      return {name,context:isObj(context)?context:{}};
    },
    text(text,{variant}={}){
      return add({id:nid('txt'),component:'Text',text:str(text),...(variant?{variant}:{})});
    },
    heading(text,size='section'){
      return add({id:nid('hd'),component:'Heading','@catalogId':CAT,text:str(text),size});
    },
    md(text){
      return add({id:nid('md'),component:'RichMarkdown','@catalogId':CAT,text:str(text)});
    },
    badge(text,tone='violet'){
      return add({id:nid('bg'),component:'Badge','@catalogId':CAT,text:str(text),...(tone?{tone}:{})});
    },
    avatar(name,size='m'){
      return add({id:nid('av'),component:'Avatar','@catalogId':CAT,name:str(name),size});
    },
    hero(o={}){
      return add({id:nid('hero'),component:'Hero','@catalogId':CAT,title:str(o.title),
        ...(o.eyebrow?{eyebrow:str(o.eyebrow)}:{}),...(o.subtitle?{subtitle:str(o.subtitle)}:{}),
        ...(o.art?{art:str(o.art)}:{}),...(o.artAlt?{artAlt:str(o.artAlt)}:{}),...(o.tone?{tone:o.tone}:{})});
    },
    svg(markup,description){
      return add({id:nid('svg'),component:'Svg','@catalogId':CAT,markup:str(markup),...(description?{description:str(description)}:{})});
    },
    progress(label,value){
      return add({id:nid('pg'),component:'Progress','@catalogId':CAT,label:str(label),value:Math.max(0,Math.min(100,Number(value)||0))});
    },
    chart(label,values){
      return add({id:nid('ch'),component:'Chart','@catalogId':CAT,label:str(label),values:values??[]});
    },
    itemGrid({label,columns,items}){
      return add({id:nid('ig'),component:'ItemGrid','@catalogId':CAT,label:str(label),columns:columns??2,items:items??[]});
    },
    timeline({label,items}){
      return add({id:nid('tl'),component:'Timeline','@catalogId':CAT,label:str(label),items:(items??[]).map((it,i)=>({
        id:str(it.id??('t'+i)),title:str(it.title),...(it.detail?{detail:str(it.detail)}:{}),...(it.time?{time:str(it.time)}:{}),...(it.tone?{tone:it.tone}:{})
      }))});
    },
    table({caption,columns,rows}){
      return add({id:nid('tb'),component:'Table','@catalogId':CAT,...(caption?{caption:str(caption)}:{}),columns:(columns??[]).map(str),rows:(rows??[]).map(r=>(r??[]).map(str))});
    },
    accordion(items){
      return add({id:nid('ac'),component:'Accordion','@catalogId':CAT,items:(items??[]).map((it,i)=>({id:str(it.id??('a'+i)),title:str(it.title),text:str(it.text)}))});
    },
    empty(title,detail,glyph){
      return add({id:nid('em'),component:'EmptyState','@catalogId':CAT,title:str(title),...(detail?{detail:str(detail)}:{}),...(glyph?{glyph:str(glyph)}:{})});
    },
    errorState(title,detail){
      return add({id:nid('er'),component:'ErrorState','@catalogId':CAT,title:str(title),...(detail?{detail:str(detail)}:{})});
    },
    loading(label){
      return add({id:nid('ld'),component:'Loading','@catalogId':CAT,...(label?{label:str(label)}:{})});
    },
    skeleton(lines){
      return add({id:nid('sk'),component:'Skeleton','@catalogId':CAT,lines});
    },
    divider(){
      return add({id:nid('dv'),component:'Divider'});
    },
    button(label,handler,{variant='default',context,disabled=false}={}){
      if(disabled){
        // A capability that is not connected yet is shown as plain text plus
        // its honest status badge — never as a fake clickable control.
        return ui.row([ui.text(label),ui.badge('待接入','warning')]);
      }
      const labelId=add({id:nid('bl'),component:'Text',text:str(label)});
      return add({id:nid('bt'),component:'Button',child:labelId,variant,action:{event:ui.event(handler,context)}});
    },
    row(children){return add({id:nid('rw'),component:'Row',children:[...children]});},
    column(children){return add({id:nid('cl'),component:'Column',children:[...children]});},
    grid(columns,children){return add({id:nid('gr'),component:'Grid','@catalogId':CAT,columns,children:[...children]});},
    card(children){const inner=children.length===1?children[0]:ui.column(children);return add({id:nid('cd'),component:'Card',child:inner});},
    cardWith({icon,title,subtitle,badge,tone,blocks=[]}){
      const kids=[];
      if(title){
        kids.push(add({id:nid('ch'),component:'CardHeader','@catalogId':CAT,title:str(title),
          ...(subtitle?{subtitle:str(subtitle)}:{}),...(badge?{badge:str(badge)}:{}),...(icon?{icon:str(icon)}:{}),...(tone?{tone}:{})}));
      }
      for(const b of blocks){const id=b&&typeof b==='object'&&typeof b.type==='string'?renderBlock(b,ui):b;if(id)kids.push(id);}
      const inner=kids.length===1?kids[0]:ui.column(kids);
      return add({id:nid('cd'),component:'Card',child:inner});
    },
    input({key,label,placeholder,long=false,value}){
      const path='/draft/'+key;
      const initial=value!==undefined?value:(full.draft[key]??'');
      full.draft[key]=ui.draftValue(key,initial);
      return add({id:nid('tf'),component:'TextField',label:str(label),value:{'@path':path},
        ...(placeholder?{placeholder:str(placeholder)}:{}),variant:long?'longText':'shortText'});
    },
    switchCtl({key,label,value}){
      const path='/draft/'+key;
      full.draft[key]=ui.draftValue(key,value===true);
      return add({id:nid('sw'),component:'Switch','@catalogId':CAT,label:str(label),value:{'@path':path}});
    },
    selectCtl({key,label,options,value}){
      const path='/draft/'+key;
      const list=(options??[]).map(o=>({label:str(o.label),value:str(o.value)}));
      const fallback=value!==undefined?value:(list[0]?.value??'');
      full.draft[key]=ui.draftValue(key,fallback);
      return add({id:nid('se'),component:'Select','@catalogId':CAT,label:str(label),options:list,value:{'@path':path}});
    },
    radioCtl({key,label,options,value}){
      const path='/draft/'+key;
      const list=(options??[]).map(o=>({label:str(o.label),value:str(o.value)}));
      const fallback=value!==undefined?(Array.isArray(value)?value.map(String):[String(value)]):(list.length?[list[0].value]:[]);
      full.draft[key]=ui.draftValue(key,fallback);
      if(!Array.isArray(full.draft[key]))full.draft[key]=[String(full.draft[key])];
      return add({id:nid('rd'),component:'Radio','@catalogId':CAT,label:str(label),options:list,value:{'@path':path}});
    },
    finish(rootIds){
      const root='root';
      const column={id:root,component:'Column',children:[...rootIds]};
      const index=components.findIndex(c=>c.id===root);
      if(index>=0)components[index]=column;else components.push(column);
      return {components,handlers,model:full,root};
    }
  };
  return ui;
}

// Render declarative blocks to A2UI node ids. Blocks are plain data; page
// specific composites are supplied as `(ui) => id` functions.
export function renderBlocks(blocks,ui){
  const ids=[];
  for(const block of blocks??[]){
    if(!block)continue;
    if(typeof block==='string'){ids.push(block);continue;}
    if(typeof block==='function'){const id=block(ui);if(id)ids.push(id);continue;}
    const id=renderBlock(block,ui);
    if(id)ids.push(id);
  }
  return ids;
}

function renderBlock(b,ui){
  switch(b.type){
    case 'hero':return ui.hero(b);
    case 'heading':return ui.heading(b.text,b.size);
    case 'text':return ui.text(b.text,b.opts);
    case 'md':return ui.md(b.text);
    case 'badge':return ui.badge(b.text,b.tone);
    case 'divider':return ui.divider();
    case 'svg':return ui.svg(b.markup,b.description);
    case 'progress':return ui.progress(b.label,b.value);
    case 'chart':return ui.chart(b.label,b.values);
    case 'itemGrid':return ui.itemGrid(b);
    case 'timeline':return ui.timeline(b);
    case 'table':return ui.table(b);
    case 'accordion':return ui.accordion(b.items);
    case 'empty':return ui.empty(b.title,b.detail,b.glyph);
    case 'error':return ui.errorState(b.title,b.detail);
    case 'loading':return ui.loading(b.label);
    case 'skeleton':return ui.skeleton(b.lines);
    case 'row':return ui.row(renderBlocks(b.blocks,ui));
    case 'column':return ui.column(renderBlocks(b.blocks,ui));
    case 'grid':return ui.grid(b.columns??2,renderBlocks(b.blocks,ui));
    case 'list':{
      const ids=renderBlocks(b.blocks,ui);
      return ui.column(ids);
    }
    case 'card':return ui.cardWith({...b,blocks:renderBlocks(b.blocks,ui)});
    case 'section':{
      const kids=[];
      if(b.title)kids.push(ui.heading(b.title,b.size??'section'));
      if(b.subtitle)kids.push(ui.text(b.subtitle));
      const inner=renderBlocks(b.blocks,ui);
      if(b.columns&&b.columns>1)kids.push(ui.grid(b.columns,inner));
      else kids.push(...inner);
      if(!kids.length)return null;
      return ui.column(kids);
    }
    case 'actions':{
      const buttons=(b.buttons??[]).map(btn=>{
        if(typeof btn==='string')return btn;
        if(typeof btn==='function')return btn(ui);
        return ui.button(btn.label,btn.onClick,{variant:btn.variant,context:btn.context,disabled:btn.disabled});
      }).filter(Boolean);
      return buttons.length?ui.row(buttons):null;
    }
    case 'form':return renderForm(b,ui);
    case 'fallback':return renderFallback(b.value,ui,0);
    case 'devJson':{
      const text=typeof b.value==='string'?b.value:JSON.stringify(b.value,null,2);
      const code=ui.md('```json\n'+text+'\n```');
      return ui.cardWith({icon:'⌘',title:b.title??'开发者视图',badge:'DEV',tone:'silver',blocks:[ui.text(b.detail??'仅开发者模式可见；业务界面不展示原始 JSON。'),code]});
    }
    default:return null;
  }
}

function renderForm(b,ui){
  const kids=[];const fields=b.fields??[];
  for(const f of fields){
    if(f.kind==='input')kids.push(ui.input(f));
    else if(f.kind==='switch')kids.push(ui.switchCtl(f));
    else if(f.kind==='select')kids.push(ui.selectCtl(f));
    else if(f.kind==='radio')kids.push(ui.radioCtl(f));
  }
  const buttons=(b.actions??[]).map(a=>{
    const keys=a.include??fields.map(f=>f.key);
    const context={};
    for(const key of keys)context[key]={'@path':'/draft/'+key};
    const variant=a.variant??'primary';
    return ui.button(a.label,ctx=>a.onClick(ctx),{variant,context});
  });
  if(buttons.length)kids.push(ui.row(buttons));
  return ui.cardWith({...b,blocks:kids});
}

// Generic structured fallback: unknown read payloads become labelled cards,
// key/value rows and lists. Never JSON, never an empty blank panel.
export function renderFallback(value,ui,depth=0){
  if(value===null||value===undefined||value==='')return ui.empty('暂无内容','该视图尚未返回可用数据。');
  if(typeof value==='string')return ui.md(value);
  if(typeof value==='number'||typeof value==='boolean')return ui.text(String(value));
  if(Array.isArray(value)){
    if(!value.length)return ui.empty('暂无记录','这里还没有可展示的条目。');
    if(value.every(v=>v===null||typeof v!=='object')){
      return ui.md(value.map(v=>'- '+String(v)).join('\n'));
    }
    if(depth>=3)return ui.text('共 '+value.length+' 项');
    const blocks=value.slice(0,24).map((item,i)=>renderFallback(item,ui,depth+1));
    return ui.column(blocks);
  }
  if(isObj(value)){
    if(depth>=3){
      return ui.table({columns:['字段','内容'],rows:Object.entries(value).slice(0,20).map(([k,v])=>[k,scalar(v)])});
    }
    const rows=[];const complex=[];
    for(const [key,val] of Object.entries(value)){
      if(val===undefined)continue;
      if(val===null||typeof val!=='object'){
        rows.push([labelOf(key),scalar(val)]);
      }else if(Array.isArray(val)&&val.every(x=>x===null||typeof x!=='object')){
        if(val.length)rows.push([labelOf(key),val.map(scalar).join('、')]);
      }else{
        complex.push({key,val});
      }
    }
    const blocks=[];
    if(rows.length)blocks.push(ui.table({caption:'基础信息',columns:['字段','内容'],rows}));
    for(const {key,val} of complex.slice(0,10)){
      const inner=Array.isArray(val)
        ?(val.length?ui.itemGrid({label:labelOf(key),columns:2,items:val.slice(0,12).map((it,i)=>({id:'f'+i,label:labelOf(it&&typeof it==='object'?(it.name??it.id??it.title??('第 '+(i+1)+' 项')):('第 '+(i+1)+' 项')),detail:it&&typeof it==='object'?scalar(Object.values(it).find(x=>typeof x==='string')??''):scalar(it)}))}):ui.empty('暂无'+labelOf(key)))
        :renderFallback(val,ui,depth+1);
      blocks.push(ui.cardWith({title:labelOf(key),blocks:[inner]}));
    }
    if(!blocks.length)return ui.empty('暂无字段','该记录尚未包含可展示字段。');
    return ui.column(blocks);
  }
  return ui.text(String(value));
}

function scalar(v){
  if(v===null||v===undefined)return '—';
  if(typeof v==='boolean')return v?'是':'否';
  if(typeof v==='object')return Array.isArray(v)?('共 '+v.length+' 项'):'结构化对象';
  return String(v).slice(0,400);
}

const LABELS={
  id:'标识',name:'名称',title:'标题',summary:'概要',description:'描述',detail:'详情',status:'状态',type:'类型',kind:'类别',
  at:'时间',time:'时间',now:'当前',unit:'单位',clockId:'时钟',dueAt:'到期',role:'角色',tone:'色调',labels:'标签',
  note:'备注',revision:'版本',createdAt:'创建时间',updatedAt:'更新时间',actorId:'角色标识',ownerRef:'归属',spaceId:'空间',
  treasury:'国库',gold:'金币',location:'位置',equipment:'装备',weapon:'武器',tags:'标签',aliases:'别名',visibility:'可见性',
  personaId:'人格标识',personaRevision:'人格版本',memoryRevision:'记忆版本',rngCursor:'随机游标',campaignId:'世界标识',
  worldlineId:'世界线标识',mode:'模式',readOnly:'只读',committed:'已提交',complete:'完整',truncated:'已截断',found:'找到'
};
const labelOf=key=>LABELS[key]??String(key);

// Built-in page templates: a small registry of named block layouts. Pages may
// pass a built-in template id plus data, or explicit blocks. Unknown names
// degrade to the generic structured fallback rather than an empty page.
export const BUILTIN_TEMPLATES=Object.freeze({
  'world.overview':blocks=>blocks,
  'noa.home':blocks=>blocks,
  'library.reader':blocks=>blocks,
  'admin.center':blocks=>blocks,
  'history.receipt':blocks=>blocks
});
export function renderViewModel(vm,ui){
  if(!vm)return [];
  const builtin=vm.template?BUILTIN_TEMPLATES[vm.template]:null;
  if(vm.template&&!builtin)return [renderFallback(vm.data,ui,0)];
  const blocks=builtin?builtin(vm.blocks??[],vm):(vm.blocks??[]);
  const ids=renderBlocks(blocks,ui);
  if(!ids.length&&vm.data!==undefined)ids.push(renderFallback(vm.data,ui,0));
  return ids;
}
