import React from 'react';
import {createComponentImplementation} from '@a2ui/react';
import {renderMarkdown} from '@a2ui/markdown-it';
import {SvgApi,ProgressApi,ChartApi,MarkdownApi,coreCatalog} from './a2ui-catalog.js';

const tags=new Set(['svg','g','defs','path','circle','ellipse','rect','line','polyline','polygon','text','tspan','linearGradient','radialGradient','stop','title','desc']);
const attrs=new Set(['viewBox','width','height','x','y','x1','x2','y1','y2','cx','cy','r','rx','ry','fx','fy','d','points','fill','stroke','stroke-width','stroke-linecap','stroke-linejoin','stroke-dasharray','fill-opacity','stroke-opacity','opacity','transform','font-size','font-weight','text-anchor','letter-spacing','offset','stop-color','stop-opacity','gradientUnits','gradientTransform','id','xmlns']);
const camel=k=>k.replace(/-([a-z])/g,(_,a)=>a.toUpperCase());
export function SafeSvg({markup,description}){
  const prefix=React.useId().replace(/[^a-zA-Z0-9_-]/g,'')+'_';
  try{
    if(markup.length>32768||/<!DOCTYPE|<!ENTITY/i.test(markup))throw Error('SVG 文档声明不允许');
    const doc=new DOMParser().parseFromString(markup,'image/svg+xml');
    if(doc.documentElement.localName!=='svg'||doc.querySelector('parsererror'))throw Error('SVG 格式错误');
    let count=0;
    function node(e,depth=0){
      if(++count>512||depth>30||e.namespaceURI!=='http://www.w3.org/2000/svg'||!tags.has(e.localName))throw Error('SVG 节点不允许');
      const p={key:count};
      for(const attr of e.attributes){
        const {name,value}=attr;
        if(!attrs.has(name)||value.length>8192||/[<>]/.test(value)||/javascript:|https?:|data:/i.test(value)&&name!=='xmlns')throw Error('SVG 属性不允许');
        if(name==='xmlns')continue;
        if(name==='id'){if(!/^[A-Za-z][\w-]*$/.test(value))throw Error('SVG 标识无效');p.id=prefix+value;continue;}
        if(/url\s*\(/i.test(value)){
          const m=/^url\(#([A-Za-z][\w-]*)\)$/.exec(value);
          if(!m||!['fill','stroke'].includes(name))throw Error('SVG 仅允许本地渐变引用');
          p[camel(name)]='url(#'+prefix+m[1]+')';
        }else p[camel(name)]=value;
      }
      if(depth===0){p.role='img';p['aria-label']=description||'SVG 绘图';p.style={maxWidth:'100%',height:'auto'};}
      return React.createElement(e.localName,p,...Array.from(e.childNodes).map(c=>c.nodeType===1?node(c,depth+1):c.nodeType===3?c.textContent:null));
    }
    return node(doc.documentElement);
  }catch(e){return <p role="alert">SVG 已拒绝：{e.message}</p>;}
}
// Explicit Markdown allows prose and A2UI controls in one Surface. Keep
// authoritative Text literal, remove remote resources and all HTML attributes.
const markdownTags=new Set(['p','br','hr','em','strong','s','h1','h2','h3','h4','h5','h6','ul','ol','li','blockquote','pre','code','table','thead','tbody','tr','th','td']);
function SafeMarkdown({text}){
  const [content,setContent]=React.useState(null);
  React.useEffect(()=>{
    let live=true;setContent(null);
    renderMarkdown(text).then(html=>{
      const inert=document.createElement('template');inert.innerHTML=html;const body=inert.content;
      let key=0;
      function node(n){
        if(n.nodeType===3)return n.textContent;
        if(n.nodeType!==1)return null;
        const tag=n.localName;
        if(tag==='img')return n.getAttribute('alt')||'';
        const children=Array.from(n.childNodes).map(node);
        return React.createElement(markdownTags.has(tag)?tag:'span',{key:++key},...children);
      }
      if(live)setContent(Array.from(body.childNodes).map(node));
    }).catch(()=>{if(live)setContent(text);});
    return()=>{live=false;};
  },[text]);
  return <div style={{overflowWrap:'anywhere'}}>{content??text}</div>;
}
export const browserCore=coreCatalog([
  createComponentImplementation(MarkdownApi,({props})=><SafeMarkdown {...props}/>),
  createComponentImplementation(SvgApi,({props})=><SafeSvg {...props}/>),
  createComponentImplementation(ProgressApi,({props})=><div><label>{props.label} · {props.value}% <progress max={100} value={props.value}/></label></div>),
  createComponentImplementation(ChartApi,({props})=>{
    const v=props.values,max=Math.max(...v),min=Math.min(...v),span=max-min||1;
    const points=v.map((n,i)=>[10+i*300/Math.max(1,v.length-1),110-(n-min)*100/span].join(',')).join(' ');
    return <figure style={{margin:0}}><figcaption>{props.label}</figcaption><svg viewBox="0 0 320 120" role="img" aria-label={props.label}><polyline points={points} fill="none" stroke="currentColor" strokeWidth="2"/></svg><small>{min} – {max}</small></figure>;
  })
]);
