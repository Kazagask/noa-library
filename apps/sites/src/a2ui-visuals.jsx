import React from 'react';
import {createComponentImplementation} from '@a2ui/react';
import {renderMarkdown} from '@a2ui/markdown-it';
import {
  SvgApi,ProgressApi,ChartApi,MarkdownApi,GridApi,OrderApi,BadgeApi,AvatarApi,AccordionApi,
  SwitchApi,SelectApi,RadioApi,TableApi,TimelineApi,HeadingApi,HeroApi,LoadingApi,SkeletonApi,
  EmptyStateApi,ErrorStateApi,GridLayoutApi,CardHeaderApi,coreCatalog
} from './a2ui-catalog.js';

const tags=new Set(['svg','g','defs','path','circle','ellipse','rect','line','polyline','polygon','text','tspan','linearGradient','radialGradient','stop','title','desc']);
const attrs=new Set(['viewBox','width','height','x','y','x1','x2','y1','y2','cx','cy','r','rx','ry','fx','fy','d','points','fill','stroke','stroke-width','stroke-linecap','stroke-linejoin','stroke-dasharray','fill-opacity','stroke-opacity','opacity','transform','font-size','font-weight','text-anchor','letter-spacing','offset','stop-color','stop-opacity','gradientUnits','gradientTransform','id','xmlns']);
const camel=k=>k.replace(/-([a-z])/g,(_,a)=>a.toUpperCase());

// Free-hand SVG is a first-class capability. Only a strict allowlist of
// drawing elements/attributes is rendered; scripts, links, remote refs and
// embedded documents are rejected and reported in the business UI language.
export function SafeSvg({markup,description}){
  const prefix=React.useId().replace(/[^a-zA-Z0-9_-]/g,'')+'_';
  try{
    if(typeof markup!=='string'||markup.length>32768||/<!DOCTYPE|<!ENTITY/i.test(markup))throw Error('SVG 文档声明不允许');
    const doc=new DOMParser().parseFromString(markup,'image/svg+xml');
    if(doc.documentElement.localName!=='svg'||doc.querySelector('parsererror'))throw Error('SVG 格式错误');
    let count=0;
    function node(e,depth=0){
      if(++count>1600||depth>36||e.namespaceURI!=='http://www.w3.org/2000/svg'||!tags.has(e.localName))throw Error('SVG 节点不允许');
      const p={key:count};
      for(const attr of e.attributes){
        const {name,value}=attr;
        if(!attrs.has(name)||value.length>8192||/[<>]/.test(value)||(/javascript:|https?:|data:/i.test(value)&&name!=='xmlns'))throw Error('SVG 属性不允许');
        if(name==='xmlns')continue;
        if(name==='id'){if(!/^[A-Za-z][\w-]*$/.test(value))throw Error('SVG 标识无效');p.id=prefix+value;continue;}
        if(/url\s*\(/i.test(value)){
          const m=/^url\(#([A-Za-z][\w-]*)\)$/.exec(value);
          if(!m||!['fill','stroke'].includes(name))throw Error('SVG 仅允许本地渐变引用');
          p[camel(name)]='url(#'+prefix+m[1]+')';
        }else p[camel(name)]=value;
      }
      if(depth===0){p.role='img';p['aria-label']=description||'SVG 绘图';p.style={maxWidth:'100%',height:'auto',display:'block'};}
      return React.createElement(e.localName,p,...Array.from(e.childNodes).map(c=>c.nodeType===1?node(c,depth+1):c.nodeType===3?c.textContent:null));
    }
    return node(doc.documentElement);
  }catch(e){return <p role="alert" className="noa-alert is-danger">SVG 已拒绝：{e.message}</p>;}
}

// Explicit Markdown allows prose and A2UI controls in one Surface. Keep
// trusted Text literal, strip remote resources and all HTML attributes.
const markdownTags=new Set(['p','br','hr','em','strong','s','del','h1','h2','h3','h4','h5','h6','ul','ol','li','blockquote','pre','code','table','thead','tbody','tr','th','td','input']);
function SafeMarkdown({text}){
  const [content,setContent]=React.useState(null);
  React.useEffect(()=>{
    let live=true;setContent(null);
    renderMarkdown(String(text??'')).then(html=>{
      const inert=document.createElement('template');inert.innerHTML=html;const body=inert.content;
      let key=0;
      function node(n){
        if(n.nodeType===3)return n.textContent;
        if(n.nodeType!==1)return null;
        const tag=n.localName;
        if(tag==='img')return n.getAttribute('alt')||'';
        if(tag==='input')return <input key={++key} type="checkbox" disabled readOnly checked={n.hasAttribute('checked')} aria-label="任务项"/>;
        const children=Array.from(n.childNodes).map(node);
        return React.createElement(markdownTags.has(tag)?tag:'span',{key:++key},...children);
      }
      if(live)setContent(Array.from(body.childNodes).map(node));
    }).catch(()=>{if(live)setContent(String(text??''));});
    return()=>{live=false;};
  },[text]);
  return <div className="noa-markdown">{content??String(text??'')}</div>;
}

// Sorting is a local display draft (buttons + pointer drag). No server event
// or authoritative state mutation is dispatched by this component.
function LocalOrder({label,items}){
  const list=Array.isArray(items)?items:[];
  const [order,setOrder]=React.useState(list);
  const [dragIndex,setDragIndex]=React.useState(null);
  const dragging=React.useRef(null);
  React.useEffect(()=>{setOrder(list);},[items]);
  function move(from,to){setOrder(xs=>{if(from<0||to<0||from>=xs.length||to>=xs.length||from===to)return xs;const next=xs.slice();next.splice(to,0,next.splice(from,1)[0]);return next;});}
  return <section aria-label={label} className="noa-order">
    <p className="noa-order-label">{label}<span> · 仅本地排序，不写入存档</span></p>
    <ol>{order.map((item,i)=>
      <li key={item.id} className={dragIndex===i?'dragging':undefined} draggable
        onDragStart={()=>{dragging.current=i;setDragIndex(i);}}
        onDragOver={e=>e.preventDefault()}
        onDrop={e=>{e.preventDefault();if(dragging.current!==null)move(dragging.current,i);dragging.current=null;setDragIndex(null);}}
        onDragEnd={()=>{dragging.current=null;setDragIndex(null);}}>
        <b className="noa-order-handle" aria-hidden="true">⋮⋮</b>
        <span className="noa-order-text">{item.label}{item.detail?<small>{item.detail}</small>:null}</span>
        <span className="noa-order-actions">
          <button type="button" className="noa-order-btn" aria-label={item.label+' 上移'} disabled={i===0} onClick={()=>move(i,i-1)}>↑</button>
          <button type="button" className="noa-order-btn" aria-label={item.label+' 下移'} disabled={i===order.length-1} onClick={()=>move(i,i+1)}>↓</button>
        </span>
      </li>)}
    </ol>
  </section>;
}

function ItemGrid({label,columns,items}){
  const list=Array.isArray(items)?items:[];
  const cols=Math.max(1,Math.min(6,Math.round(Number(columns)||2)));
  return <section aria-label={label} className="noa-item-section">
    <h3 className="noa-section-label">{label}</h3>
    <div className="noa-item-grid" style={{'--noa-cols':String(cols)}}>
      {list.map(item=><div key={item.id} className="noa-item">
        <div className="noa-item-top"><strong>{item.label}</strong>{item.badge?<span className={'noa-badge tone-'+(item.tone||'silver')}>{item.badge}</span>:null}</div>
        {item.detail?<small>{item.detail}</small>:null}
      </div>)}
    </div>
  </section>;
}

function Badge({text,tone}){
  return <span className={'noa-badge tone-'+(tone||'violet')}>{text}</span>;
}

function Avatar({name,src,size}){
  const safe=/^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(String(src||''))?src:null;
  const cls='noa-avatar size-'+(size||'m');
  if(safe)return <span className={cls} role="img" aria-label={String(name||'头像')}><img src={safe} alt=""/></span>;
  return <span className={cls} role="img" aria-label={String(name||'未命名')}>{String(name||'?').trim().slice(0,1)}</span>;
}

function Accordion({items}){
  const list=Array.isArray(items)?items:[];
  return <div className="noa-accordion">
    {list.map((it,i)=><details key={it.id} className="noa-accordion-item" open={i===0}>
      <summary>{it.title}</summary>
      <div className="noa-accordion-body"><SafeMarkdown text={it.text}/></div>
    </details>)}
  </div>;
}

function Switch({label,value,disabled,setValue}){
  const checked=value===true;
  return <button type="button" role="switch" aria-checked={checked} className={'noa-switch'+(checked?' is-on':'')} disabled={!!disabled} onClick={()=>{if(!disabled)setValue?.(!checked);}}>
    <span className="noa-switch-label">{label}</span>
    <span className="noa-switch-track" aria-hidden="true"/>
  </button>;
}

function Select({label,options,value,disabled,setValue}){
  const list=Array.isArray(options)?options:[];
  const current=Array.isArray(value)?String(value[0]??''):String(value??'');
  const known=list.some(o=>String(o.value)===current);
  return <label className="noa-field">
    <span className="noa-choice-label">{label}</span>
    <select className="noa-select" disabled={!!disabled} value={current} onChange={e=>setValue?.([e.target.value])}>
      {!known?<option value={current}>{current||'请选择'}</option>:null}
      {list.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  </label>;
}

function ChoiceGroup({label,options,value,disabled,setValue}){
  const list=Array.isArray(options)?options:[];
  const selected=new Set((Array.isArray(value)?value:[]).map(String));
  return <div className="noa-choice" role="radiogroup" aria-label={label}>
    <span className="noa-choice-label">{label}</span>
    <div className="noa-choice-options">
      {list.map(o=>{
        const on=selected.has(String(o.value));
        return <button key={o.value} type="button" role="radio" aria-checked={on} aria-pressed={on} className="noa-choice-btn" disabled={!!disabled} onClick={()=>setValue?.([String(o.value)])}>{o.label}</button>;
      })}
    </div>
  </div>;
}

function Table({caption,columns,rows}){
  const cols=Array.isArray(columns)?columns:[];
  const body=Array.isArray(rows)?rows:[];
  return <div className="noa-table-wrap">
    <table className="noa-table">
      {caption?<caption>{caption}</caption>:null}
      {cols.length?<thead><tr>{cols.map((c,i)=><th key={i} scope="col">{c}</th>)}</tr></thead>:null}
      <tbody>{body.map((row,ri)=><tr key={ri}>{(Array.isArray(row)?row:[]).map((cell,ci)=>ci===0?<th key={ci} scope="row">{cell}</th>:<td key={ci}>{cell}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}

function Timeline({label,items}){
  const list=Array.isArray(items)?items:[];
  return <section className="noa-timeline-section" aria-label={label||'时间线'}>
    {label?<h3 className="noa-section-label">{label}</h3>:null}
    <ol className="noa-timeline">{list.map(it=><li key={it.id}>
      {it.time?<time>{it.time}</time>:null}
      <strong>{it.title}</strong>
      {it.detail?<p>{it.detail}</p>:null}
    </li>)}</ol>
  </section>;
}

function Heading({text,size}){
  const kind=size||'section';
  const cls='noa-heading is-'+kind;
  if(kind==='display')return <h1 className={cls}>{text}</h1>;
  if(kind==='title')return <h2 className={cls}>{text}</h2>;
  if(kind==='eyebrow')return <p className={cls}>{text}</p>;
  return <h3 className={cls}>{text}</h3>;
}

function Hero({eyebrow,title,subtitle,art,artAlt,tone}){
  const kind=tone||'violet';
  return <section className={'noa-hero tone-'+kind+(art?' has-art':'')}>
    {art?<div className="noa-hero-art" aria-hidden="true"><SafeSvg markup={art} description={artAlt||'立绘装饰'}/></div>:null}
    <div className="noa-hero-body">
      {eyebrow?<p className="noa-hero-eyebrow">{eyebrow}</p>:null}
      <h1 className="noa-hero-title">{title}</h1>
      {subtitle?<p className="noa-hero-sub">{subtitle}</p>:null}
    </div>
  </section>;
}

function Loading({label}){
  return <div className="noa-loader" role="status"><span className="noa-spinner" aria-hidden="true"/><span>{label||'载入中…'}</span></div>;
}

function Skeleton({lines}){
  const n=Math.max(1,Math.min(12,Math.round(Number(lines)||3)));
  return <div className="noa-skel" aria-hidden="true">{Array.from({length:n}).map((_,i)=><i key={i} style={{width:i===n-1?'62%':'100%'}}/>)}</div>;
}

function EmptyState({title,detail,glyph}){
  return <div className="noa-empty">
    <span className="noa-empty-glyph" aria-hidden="true">{glyph||'✦'}</span>
    <strong>{title}</strong>
    {detail?<p>{detail}</p>:null}
  </div>;
}

function ErrorState({title,detail}){
  return <div className="noa-error-state" role="alert"><strong>{title}</strong>{detail?<p>{detail}</p>:null}</div>;
}

function Progress({value,label}){
  const n=Math.max(0,Math.min(100,Math.round(Number(value)||0)));
  return <div className="noa-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={n} aria-label={label}>
    <div className="noa-progress-head"><span>{label}</span><span className="noa-progress-value">{n}%</span></div>
    <div className="noa-progress-track"><span className="noa-progress-fill" style={{width:n+'%'}}/></div>
  </div>;
}

function Chart({values,label}){
  const gid='g'+React.useId().replace(/[^a-zA-Z0-9_-]/g,'');
  const nums=(Array.isArray(values)?values:[]).map(Number).filter(Number.isFinite);
  const v=nums.length?nums:[0];
  const max=Math.max(...v),min=Math.min(...v),span=max-min||1;
  const step=v.length>1?300/(v.length-1):0;
  const pts=v.map((n,i)=>[10+i*step,110-(n-min)*100/span]);
  const points=pts.map(p=>p.join(',')).join(' ');
  const area=pts.length?`10,112 ${points} ${pts[pts.length-1][0]},112`:'';
  return <figure className="noa-chart">
    <figcaption>{label}</figcaption>
    <svg viewBox="0 0 320 120" role="img" aria-label={label+' 折线图'}>
      <defs><linearGradient id={gid} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="currentColor" stopOpacity="0.38"/><stop offset="1" stopColor="currentColor" stopOpacity="0"/></linearGradient></defs>
      {area?<polygon points={area} fill={'url(#'+gid+')'} stroke="none"/>:null}
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/>
      {pts.map((p,i)=><circle key={i} cx={p[0]} cy={p[1]} r="2.6" fill="currentColor"/>)}
    </svg>
    <div className="noa-chart-range"><span>最小值 {min}</span><span>最大值 {max}</span></div>
  </figure>;
}

// A2UI child references resolve to an id string or {id, basePath} for
// collection templates; buildChild accepts (id, basePath).
function renderChildren(buildChild,children){
  const tokens=children===undefined||children===null?[]:(Array.isArray(children)?children:[children]);
  return tokens.map(t=>{
    if(typeof t==='string')return buildChild(t);
    if(t&&typeof t==='object'&&typeof t.id==='string')return buildChild(t.id,t.basePath);
    return null;
  });
}

function Grid({columns,children,buildChild}){
  const cols=Math.max(1,Math.min(4,Math.round(Number(columns)||2)));
  return <div className="noa-grid" style={{'--noa-cols':String(cols)}}>{renderChildren(buildChild,children)}</div>;
}

function CardHeader({title,subtitle,badge,tone,icon}){
  return <header className="noa-card-head">
    {icon?<span className={'noa-card-head-ico tone-'+(tone||'violet')} aria-hidden="true">{icon}</span>:null}
    <div className="noa-card-head-text">
      <strong>{title}</strong>
      {subtitle?<small>{subtitle}</small>:null}
    </div>
    {badge?<span className="noa-badge tone-silver">{badge}</span>:null}
  </header>;
}

export const browserCore=coreCatalog([
  createComponentImplementation(GridLayoutApi,({props,buildChild})=><Grid {...props} buildChild={buildChild}/>),
  createComponentImplementation(GridApi,({props})=><ItemGrid {...props}/>),
  createComponentImplementation(OrderApi,({props})=><LocalOrder {...props}/>),
  createComponentImplementation(MarkdownApi,({props})=><SafeMarkdown {...props}/>),
  createComponentImplementation(SvgApi,({props})=><SafeSvg {...props}/>),
  createComponentImplementation(ProgressApi,({props})=><Progress {...props}/>),
  createComponentImplementation(ChartApi,({props})=><Chart {...props}/>),
  createComponentImplementation(BadgeApi,({props})=><Badge {...props}/>),
  createComponentImplementation(AvatarApi,({props})=><Avatar {...props}/>),
  createComponentImplementation(AccordionApi,({props})=><Accordion {...props}/>),
  createComponentImplementation(SwitchApi,({props})=><Switch {...props}/>),
  createComponentImplementation(SelectApi,({props})=><Select {...props}/>),
  createComponentImplementation(RadioApi,({props})=><ChoiceGroup {...props}/>),
  createComponentImplementation(TableApi,({props})=><Table {...props}/>),
  createComponentImplementation(TimelineApi,({props})=><Timeline {...props}/>),
  createComponentImplementation(HeadingApi,({props})=><Heading {...props}/>),
  createComponentImplementation(HeroApi,({props})=><Hero {...props}/>),
  createComponentImplementation(LoadingApi,({props})=><Loading {...props}/>),
  createComponentImplementation(SkeletonApi,({props})=><Skeleton {...props}/>),
  createComponentImplementation(EmptyStateApi,({props})=><EmptyState {...props}/>),
  createComponentImplementation(ErrorStateApi,({props})=><ErrorState {...props}/>),
  createComponentImplementation(CardHeaderApi,({props})=><CardHeader {...props}/>)
]);
