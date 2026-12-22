// Restricted first registration slice. Layouts are static read-only templates;
// event bindings and arbitrary remote media are deliberately not accepted yet.
import {MessageProcessor} from '@a2ui/web_core';
import {basicCatalog,coreCatalog,NOA_CATALOG_ID} from './a2ui-catalog.js';
import {hashText,stableStringify} from '../../../packages/core/shared.ts';
export const A2UI_FORMAT='a2ui/v1';
const componentsAllowed=new Set(['Text','Column','Row','Card','Divider','List','Tabs','Svg','Progress','Chart','RichMarkdown']);
const mountsAllowed=new Set(['inline','page','drawer','modal']);
const validId=x=>typeof x==='string'&&/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(x);

export function templateFailure(t){
  if(!t||typeof t!=='object'||Array.isArray(t)||Object.keys(t).some(k=>!['assetId','surface','version','label','director','mounts','components','query'].includes(k)))return '模板字段无效';
  if(!validId(t.assetId)||!validId(t.surface)||t.surface==='v5'||t.surface.length>32||!Number.isSafeInteger(t.version)||t.version<1||t.version>1000000)return '模板标识无效';
  if(typeof t.label!=='string'||!t.label.trim()||t.label.length>100||typeof t.director!=='string'||t.director.length>500)return '模板标签或导演规则无效';
  if(!Array.isArray(t.mounts)||!t.mounts.length||t.mounts.some(x=>!mountsAllowed.has(x))||new Set(t.mounts).size!==t.mounts.length)return '挂载方式无效';
  if(!t.query||Object.keys(t.query).some(k=>!['section','id'].includes(k))||!['actors','factions','spaces','clocks','schedules'].includes(t.query.section)||!validId(t.query.id))return '只支持固定权威记录查询';
  if(!Array.isArray(t.components)||!t.components.length||t.components.length>128||t.components.some(c=>!c||!componentsAllowed.has(c.component)))return '只读组件不受支持';
  // No expression/function execution, dynamic template expansion or script/media.
  const pending=[t.components];let nodes=0;
  while(pending.length){
    const n=pending.pop();if(++nodes>4096)return '模板结构过大';
    if(n&&typeof n==='object'){
      for(const [k,v] of Object.entries(n)){
        if(['__proto__','constructor','prototype','@metadata','functionCall','@functionCall','action','template'].includes(k))return '模板含未允许的指令';
        if(k==='@catalogId'&&v!==NOA_CATALOG_ID)return 'Catalog 不受支持';
        if(k==='markup'&&(typeof v!=='string'||/<!DOCTYPE|<!ENTITY|<\s*(script|foreignObject|iframe|image|use|style|a)\b|\son[a-z]+\s*=|javascript:|data:/i.test(v)))return 'SVG 含不安全内容';
        if(k==='@path'&& (typeof v!=='string'||!/^\/card(?:\/[a-zA-Z0-9_.~-]+)*$/.test(v)||v.split('/').some(p=>['__proto__','constructor','prototype'].includes(p))))return '绑定路径必须指向权威 card';
        pending.push(v);
      }
    } else if(typeof n==='string'&&n.length>8192)return '字符串过长';
  }
  if(new TextEncoder().encode(stableStringify(t)).length>65536)return '模板超过 64 KiB';
  let processor;
  try{
    processor=new MessageProcessor([basicCatalog,coreCatalog()]);
    processor.processMessages(templateMessage(t.components,{card:{}}));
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
