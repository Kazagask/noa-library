// Declarative A2UI templates (a2ui/v1): server-side strict validation and
// content-addressed storage. Templates only bind to authoritative card data,
// local draft, call params and read-only meta; no expression, function, script
// or arbitrary tool execution is accepted.
import {MessageProcessor,Catalog,isValidUax31Identifier} from '@a2ui/web_core';
import {coreCatalog,NOA_CATALOG_ID} from './a2ui-catalog.js';
import {DIRECTOR_ROLES,normalizeRule} from './a2ui-director.js';
// Pinned SDK's generated API schemas are DOM-free; importing the full basic
// catalog would evaluate Lit HTMLElement in workerd and prevent startup.
import {BASIC_COMPONENTS,BASIC_CATALOG_DOCUMENT_OPTIONS} from '../node_modules/@a2ui/web_core/src/catalogs/basic/v1/components/basic_components.js';
const basicCatalog=new Catalog(BASIC_CATALOG_DOCUMENT_OPTIONS.schemaId,'1.0',BASIC_COMPONENTS,[],BASIC_CATALOG_DOCUMENT_OPTIONS);
import {hashText,stableStringify} from '../../../packages/core/shared.ts';
export const A2UI_FORMAT='a2ui/v1';
export const A2UI_OFFICIAL_COMPONENTS=Object.freeze(['Text','Column','Row','Card','Divider','List','Tabs','Modal','CheckBox','ChoicePicker','Slider','DateTimeInput','TextField','Image','Icon','Button','Video','AudioPlayer']);
export const A2UI_NOA_COMPONENTS=Object.freeze(['Svg','Progress','Chart','RichMarkdown','ItemGrid','LocalOrder','Badge','Avatar','Accordion','Switch','Select','Radio','Table','Timeline','Heading','Hero','Loading','Skeleton','EmptyState','ErrorState','Grid','CardHeader']);
const componentsAllowed=new Set([...A2UI_OFFICIAL_COMPONENTS,...A2UI_NOA_COMPONENTS]);
const mountsAllowed=new Set(['inline','page','drawer','modal']);
const validId=x=>typeof x==='string'&&/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(x);
const validParameter=x=>typeof x==='string'&&/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(x)&&!['constructor','prototype','__proto__'].includes(x);
const BINDING=/^\/(card|draft|params|meta)(?:\/[^/\u0000]+)*$/;
const DRAFT_BINDING=/^\/draft\/[a-zA-Z][a-zA-Z0-9_]*$/;
const UNSAFE_SVG=/<!DOCTYPE|<!ENTITY|<\s*(script|foreignObject|iframe|image|use|style|a)\b|\son[a-z]+\s*=|javascript:|data:/i;
const SAFE_MEDIA=/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const SAFE_MEDIA_URL=/^data:(image\/(png|jpeg|webp|gif)|video\/(mp4|webm)|audio\/(mpeg|mp4|ogg|wav));base64,[A-Za-z0-9+/=]+$/;

const ruleFailure=rule=>{
  if(rule===undefined)return null;
  if(!rule||typeof rule!=='object'||Array.isArray(rule))return '导演规则必须为对象';
  if(Object.keys(rule).some(k=>!['scenes','intents','keywords','roles','priority','budget'].includes(k)))return '导演规则字段无效';
  for(const key of ['scenes','intents','keywords']){
    const value=rule[key];
    if(value===undefined)continue;
    if(!Array.isArray(value)||value.length>12||value.some(x=>typeof x!=='string'||!x.trim()||x.length>48))return '导演规则 '+key+' 无效';
  }
  if(rule.roles!==undefined&&(!Array.isArray(rule.roles)||!rule.roles.length||rule.roles.some(r=>!DIRECTOR_ROLES.includes(r))))return '导演规则角色无效';
  if(rule.priority!==undefined&&(!Number.isInteger(rule.priority)||rule.priority<0||rule.priority>100))return '导演规则优先级须为 0–100 整数';
  if(rule.budget!==undefined&&(!Number.isInteger(rule.budget)||rule.budget<256||rule.budget>8192))return '导演规则上下文预算须为 256–8192';
  return null;
};

// Resolve only a record selector; no dynamic tool, scope, section or query expression.
export function resolveTemplateQuery(t,params){
  if(params!==undefined&&(!params||typeof params!=='object'||Array.isArray(params)))return null;
  const p=params??{},keys=Object.keys(p);
  if(t.query.idParameter){
    if(keys.length!==1||keys[0]!==t.query.idParameter||!validId(p[keys[0]]))return null;
    return {section:t.query.section,id:p[keys[0]]};
  }
  return keys.length?null:{section:t.query.section,id:t.query.id};
}
export function templateFailure(t){
  if(!t||typeof t!=='object'||Array.isArray(t)||Object.keys(t).some(k=>!['assetId','surface','version','label','director','rule','mounts','components','query','draft','actionBindings'].includes(k)))return '模板字段无效';
  if(!validId(t.assetId)||!validId(t.surface)||t.surface==='v5'||t.surface.length>32||!Number.isSafeInteger(t.version)||t.version<1||t.version>1000000)return '模板标识无效';
  if(typeof t.label!=='string'||!t.label.trim()||t.label.length>100||typeof t.director!=='string'||t.director.length>500)return '模板标签或导演规则无效';
  const ruleError=ruleFailure(t.rule);if(ruleError)return ruleError;
  if(!Array.isArray(t.mounts)||!t.mounts.length||t.mounts.some(x=>!mountsAllowed.has(x))||new Set(t.mounts).size!==t.mounts.length)return '挂载方式无效';
  if(!t.query||typeof t.query!=='object'||Array.isArray(t.query)||Object.keys(t.query).some(k=>!['section','id','idParameter'].includes(k))||!['actors','factions','spaces','clocks','schedules','noa'].includes(t.query.section))return '只支持权威记录查询';
  if(Object.hasOwn(t.query,'id')===Object.hasOwn(t.query,'idParameter')||
     (Object.hasOwn(t.query,'id')?!validId(t.query.id):!validParameter(t.query.idParameter)))return '查询必须指定固定 ID 或单个记录 ID 参数';
  if(t.query.section==='noa'&&(Object.hasOwn(t.query,'idParameter')||(Object.hasOwn(t.query,'id')&&t.query.id!=='noa')))return 'noa 分区为单例，只能查询 noa';
  if(!Array.isArray(t.components)||!t.components.length||t.components.length>128||t.components.some(c=>!c||typeof c!=='object'||!componentsAllowed.has(c.component)))return '组件类型不受支持';
  if(t.draft!==undefined&&(!t.draft||typeof t.draft!=='object'||Array.isArray(t.draft)||new TextEncoder().encode(stableStringify(t.draft)).length>4096||Object.keys(t.draft).some(k=>!validParameter(k))))return '本地草稿必须为至多 4 KiB 的扁平对象';
  const bindings=t.actionBindings??{};
  if(!bindings||typeof bindings!=='object'||Array.isArray(bindings)||Object.keys(bindings).length>16||Object.entries(bindings).some(([k,v])=>!validParameter(k)||!validId(v)))return 'Action 绑定无效';
  const buttonEvents=new Set();
  for(const c of t.components)if(c.component==='Button'){
    const a=c.action,e=a?.event;
    if(!a||Object.keys(a).length!==1||!e||Object.keys(e).some(k=>!['name','context'].includes(k))||!Object.hasOwn(bindings,e.name)||!e.context||typeof e.context!=='object'||Array.isArray(e.context))return '按钮必须使用声明的 Action 事件';
    if(Object.keys(e.context).length>16||Object.keys(e.context).some(k=>!validParameter(k)))return 'Action 事件参数无效';
    for(const value of Object.values(e.context)){
      if(value!==null&&typeof value==='object'&&(!Object.hasOwn(value,'@path')||Object.keys(value).length!==1||typeof value['@path']!=='string'||!DRAFT_BINDING.test(value['@path'])||!Object.hasOwn(t.draft??{},value['@path'].slice(7))))return 'Action 参数仅允许常量或本地草稿字段';
    }
    buttonEvents.add(e.name);
  }
  if(Object.keys(bindings).some(k=>!buttonEvents.has(k)))return 'Action 绑定必须由按钮引用';
  const writable=new Set(['TextField','CheckBox','ChoicePicker','Slider','DateTimeInput','Switch','Select','Radio']);
  for(const c of t.components){
    if(writable.has(c.component)&&(!c.value||typeof c.value!=='object'||Object.keys(c.value).length!==1||typeof c.value['@path']!=='string'||!DRAFT_BINDING.test(c.value['@path'])||!Object.hasOwn(t.draft??{},c.value['@path'].slice(7))))return '输入组件仅可绑定已声明本地 draft 字段';
  }
  const ids=new Set();
  for(const component of t.components){
    if(!validId(component.id)||!isValidUax31Identifier(component.id)||ids.has(component.id))return '组件 ID 不合法或重复';
    ids.add(component.id);
  }
  if(!ids.has('root'))return '缺少 root 组件';
  const nodesById=new Map(t.components.map(c=>[c.id,c])),visited=new Set();
  function visit(id,depth){
    if(typeof id!=='string'||depth>24||visited.has(id)||!nodesById.has(id))return false;
    visited.add(id);const c=nodesById.get(id);let children=[];
    if(['Row','Column','List','Grid'].includes(c.component))children=c.children;
    else if(c.component==='Card'||c.component==='Button')children=[c.child];
    else if(c.component==='Modal')children=[c.trigger,c.content];
    else if(c.component==='Tabs')children=Array.isArray(c.tabs)?c.tabs.map(tab=>tab?.child):null;
    if(children&&typeof children==='object'&&!Array.isArray(children)&&typeof children.componentId==='string')children=children.componentId;
    return Array.isArray(children)&&children.every(id=>visit(id,depth+1));
  }
  if(!visit('root',0)||visited.size!==t.components.length)return '组件树存在循环、重复引用、缺失节点或不可达节点';
  // No expression/function execution, dynamic template expansion or script/media.
  const pending=[t.components,t.draft];let nodes=0;
  while(pending.length){
    const n=pending.pop();if(++nodes>8192)return '模板结构过大';
    if(n&&typeof n==='object'){
      for(const [k,v] of Object.entries(n)){
        if(['__proto__','constructor','prototype','@metadata','functionCall','@functionCall','@call','template'].includes(k)||(k==='action'&&!(n.component==='Button'&&t.components.includes(n))))return '模板含未允许的指令';
        if(k==='@catalogId'&&v!==NOA_CATALOG_ID)return 'Catalog 不受支持';
        if((k==='markup'||k==='art')&&(typeof v!=='string'||UNSAFE_SVG.test(v)))return 'SVG 含不安全内容';
        if(k==='src'&&typeof v==='string'&&v&&!SAFE_MEDIA.test(v))return '图片仅允许内联位图数据';
        if(k==='url'&&typeof v==='string'&&v&&!SAFE_MEDIA_URL.test(v))return '媒体地址仅允许内联数据';
        if(k==='@path'&&(typeof v!=='string'||!BINDING.test(v)||v.split('/').some(p=>['__proto__','constructor','prototype'].includes(p))))return '绑定路径必须指向 card、draft、params 或 meta';
        pending.push(v);
      }
    } else if(typeof n==='string'&&n.length>(n.includes('<svg')?32768:8192))return '字符串过长';
  }
  if(new TextEncoder().encode(stableStringify(t)).length>65536)return '模板超过 64 KiB';
  let processor;
  try{
    processor=new MessageProcessor([basicCatalog,coreCatalog()]);
    processor.processMessages(templateMessage(t.components,{card:{},draft:t.draft??{},params:{},meta:{}}));
  }catch(e){return 'A2UI 布局校验失败：'+String(e.message??e).slice(0,300);}
  finally{processor?.dispose();}
  return null;
}
export const templateMessage=(components,dataModel,surfaceId='noa')=>({version:'1.0',createSurface:{surfaceId,catalogId:basicCatalog.id,components,dataModel}});
export function templateObject(owner,campaignId,t){
  const text=stableStringify(t),digest=hashText(text);
  return {text,digest,key:'a2ui/'+hashText(owner)+'/'+hashText(campaignId)+'/'+digest+'.json'};
}
export async function storeTemplate(bucket,object){
  if(!bucket)throw Error('NOA_ASSETS R2 未配置');
  await bucket.put(object.key,object.text,{httpMetadata:{contentType:'application/json'}});
  return await readTemplate(bucket,object.key,object.digest);
}
export async function readTemplate(bucket,key,digest){
  if(!bucket)throw Error('NOA_ASSETS R2 未配置');
  const stored=await bucket.get(key);if(!stored)throw Error('A2UI 对象缺失');
  const text=await stored.text();
  if(hashText(text)!==digest)throw Error('A2UI 对象摘要不匹配');
  return JSON.parse(text);
}
export const templateRule=rule=>normalizeRule(rule);
