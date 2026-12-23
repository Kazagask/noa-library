// NOA A2UI catalog (core/v1) render implementations, expressed with the shared
// NOA UI Kit and semantic design tokens. No component here hardcodes a theme
// colour: every surface (A2UI Renderer, MCP App, NOA pages, admin console,
// component preview) resolves the same CSS variables.
import React from 'react';
import {createComponentImplementation} from '@a2ui/react';
import {renderMarkdown} from '@a2ui/markdown-it';
import {
  SvgApi,ProgressApi,ChartApi,MarkdownApi,GridApi,OrderApi,BadgeApi,AvatarApi,AccordionApi,
  SwitchApi,SelectApi,RadioApi,TableApi,TimelineApi,HeadingApi,HeroApi,LoadingApi,SkeletonApi,
  EmptyStateApi,ErrorStateApi,GridLayoutApi,CardHeaderApi,coreCatalog
} from './a2ui-catalog.js';
import {
  cn, GlyphIcon, IconButton, Checkbox, Switch as SwitchControl, RadioGroup, Select as SelectControl,
  Badge as BadgeUi, Alert
} from './ui/index.js';
import {ArrowUp, ArrowDown, GripVertical, ChevronDown, LoaderCircle} from 'lucide-react';
import {renderChildren} from './a2ui-basic.jsx';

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
  }catch(e){return <Alert tone="danger" role="alert">SVG 已拒绝：{e.message}</Alert>;}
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
        if(tag==='input')return <Checkbox key={++key} ariaLabel="任务项" checked={n.hasAttribute('checked')} disabled className="mr-1 inline-flex min-h-0 align-middle"/>;
        const children=Array.from(n.childNodes).map(node);
        return React.createElement(markdownTags.has(tag)?tag:'span',{key:++key},...children);
      }
      if(live)setContent(Array.from(body.childNodes).map(node));
    }).catch(()=>{if(live)setContent(String(text??''));});
    return()=>{live=false;};
  },[text]);
  return <div className="noa-markdown">{content??String(text??'')}</div>;
}

const TONE={violet:'violet',silver:'silver',success:'success',warning:'warning',danger:'danger',gold:'gold',info:'info'};
const toneOf=t=>TONE[t]??'violet';

// Sorting is a local display draft (buttons + pointer drag). No server event
// or authoritative state mutation is dispatched by this component.
function LocalOrder({label,items}){
  const list=Array.isArray(items)?items:[];
  const [order,setOrder]=React.useState(list);
  const [dragIndex,setDragIndex]=React.useState(null);
  const dragging=React.useRef(null);
  React.useEffect(()=>{setOrder(list);},[items]);
  function move(from,to){setOrder(xs=>{if(from<0||to<0||from>=xs.length||to>=xs.length||from===to)return xs;const next=xs.slice();next.splice(to,0,next.splice(from,1)[0]);return next;});}
  return <section aria-label={label} className="grid min-w-0 gap-2">
    <p className="noa-order-label">{label}<span> · 仅本地排序，不写入存档</span></p>
    <ol className="m-0 grid list-none gap-2 p-0">
      {order.map((item,i)=>
        <li key={item.id}
          className={cn('flex min-h-11 min-w-0 items-center gap-2 rounded-btn border border-line bg-card-2 px-2.5 py-2 transition-[border-color,opacity] duration-150', dragIndex===i&&'border-primary/60 opacity-70')}
          draggable
          onDragStart={()=>{dragging.current=i;setDragIndex(i);}}
          onDragOver={e=>e.preventDefault()}
          onDrop={e=>{e.preventDefault();if(dragging.current!==null)move(dragging.current,i);dragging.current=null;setDragIndex(null);}}
          onDragEnd={()=>{dragging.current=null;setDragIndex(null);}}>
          <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-faint" aria-hidden="true"/>
          <span className="grid min-w-0 flex-1 gap-0.5">
            <strong className="truncate text-sm font-medium text-fg">{item.label}</strong>
            {item.detail?<small className="truncate text-xs text-muted">{item.detail}</small>:null}
          </span>
          <span className="flex shrink-0 items-center gap-1">
            <IconButton label={item.label+' 上移'} variant="default" disabled={i===0} onClick={()=>move(i,i-1)}><ArrowUp className="h-4 w-4" aria-hidden="true"/></IconButton>
            <IconButton label={item.label+' 下移'} variant="default" disabled={i===order.length-1} onClick={()=>move(i,i+1)}><ArrowDown className="h-4 w-4" aria-hidden="true"/></IconButton>
          </span>
        </li>)}
    </ol>
  </section>;
}

function ItemGrid({label,columns,items}){
  const list=Array.isArray(items)?items:[];
  const cols=Math.max(1,Math.min(6,Math.round(Number(columns)||2)));
  return <section aria-label={label} className="grid min-w-0 gap-2">
    <h3 className="noa-section-label">{label}</h3>
    <div className="grid min-w-0 gap-2" style={{gridTemplateColumns:'repeat('+cols+',minmax(0,1fr))'}}>
      {list.map(item=><div key={item.id} className="grid min-w-0 content-start gap-1 rounded-card border border-line bg-card-2 p-3">
        <div className="flex min-w-0 items-start justify-between gap-2">
          <strong className="min-w-0 break-words text-sm font-semibold leading-snug text-fg">{item.label}</strong>
          {item.badge?<BadgeUi tone={toneOf(item.tone||'silver')}>{item.badge}</BadgeUi>:null}
        </div>
        {item.detail?<small className="text-xs leading-relaxed text-muted">{item.detail}</small>:null}
      </div>)}
    </div>
  </section>;
}

function Badge({text,tone}){
  return <BadgeUi tone={toneOf(tone||'violet')}>{text}</BadgeUi>;
}

function Avatar({name,src,size}){
  const safe=/^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(String(src||''))?src:null;
  const cls=cn('grid shrink-0 place-items-center overflow-hidden rounded-pill border border-line-strong bg-card-3 font-display font-bold text-silver',
    size==='s'?'h-8 w-8 text-xs':size==='l'?'h-14 w-14 text-lg':'h-11 w-11 text-base');
  if(safe)return <span className={cls} role="img" aria-label={String(name||'头像')}><img src={safe} alt="" className="h-full w-full object-cover"/></span>;
  return <span className={cls} role="img" aria-label={String(name||'未命名')}>{String(name||'?').trim().slice(0,1)}</span>;
}

function Accordion({items}){
  const list=Array.isArray(items)?items:[];
  return <div className="grid min-w-0 gap-2">
    {list.map((it,i)=><details key={it.id} className="group min-w-0 rounded-card border border-line bg-card-2 open:bg-card" open={i===0}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-card px-3.5 py-2.5 text-sm font-medium text-fg [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 truncate">{it.title}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted transition-transform duration-150 group-open:rotate-180" aria-hidden="true"/>
      </summary>
      <div className="border-t border-line px-3.5 py-3"><SafeMarkdown text={it.text}/></div>
    </details>)}
  </div>;
}

function Switch({label,value,disabled,setValue}){
  const checked=value===true;
  return <SwitchControl
    label={label}
    checked={checked}
    disabled={!!disabled}
    onCheckedChange={v=>{if(!disabled)setValue?.(v===true);}}
  />;
}

function Select({label,options,value,disabled,setValue}){
  const list=Array.isArray(options)?options:[];
  const current=Array.isArray(value)?String(value[0]??''):String(value??'');
  const known=list.some(o=>String(o.value)===current);
  return <label className="grid min-w-0 gap-1.5">
    <span className="text-xs font-medium tracking-[.06em] text-faint">{label}</span>
    <SelectControl value={current} disabled={!!disabled} onChange={e=>setValue?.([e.target.value])}>
      {!known?<option value={current}>{current||'请选择'}</option>:null}
      {list.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}
    </SelectControl>
  </label>;
}

function ChoiceGroup({label,options,value,disabled,setValue}){
  const list=Array.isArray(options)?options:[];
  const selected=Array.isArray(value)?String(value[0]??''):String(value??'');
  return <div className="grid min-w-0 gap-1.5">
    <span className="text-xs font-medium tracking-[.06em] text-faint">{label}</span>
    <RadioGroup
      label={label}
      value={selected}
      disabled={!!disabled}
      onValueChange={v=>setValue?.([String(v)])}
      options={list.map(o=>({label:String(o.label),value:String(o.value)}))}
    />
  </div>;
}

function Table({caption,columns,rows}){
  const cols=Array.isArray(columns)?columns:[];
  const body=Array.isArray(rows)?rows:[];
  return <div className="min-w-0 overflow-x-auto rounded-card border border-line bg-card">
    <table className="noa-table w-full border-collapse text-left text-[13px]">
      {caption?<caption className="px-3 pt-3 pb-2 text-left text-xs font-semibold tracking-[.04em] text-muted">{caption}</caption>:null}
      {cols.length?<thead className="bg-card-2"><tr>{cols.map((c,i)=><th key={i} scope="col" className="whitespace-nowrap border-b border-line px-3 py-2 font-semibold text-muted">{c}</th>)}</tr></thead>:null}
      <tbody>{body.map((row,ri)=><tr key={ri} className="border-b border-line last:border-b-0">{(Array.isArray(row)?row:[]).map((cell,ci)=>ci===0
        ?<th key={ci} scope="row" className="whitespace-nowrap px-3 py-2 text-left font-medium text-fg">{cell}</th>
        :<td key={ci} className="px-3 py-2 align-top text-muted">{cell}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}

function Timeline({label,items}){
  const list=Array.isArray(items)?items:[];
  return <section className="grid min-w-0 gap-2" aria-label={label||'时间线'}>
    {label?<h3 className="noa-section-label">{label}</h3>:null}
    <ol className="m-0 grid list-none gap-2.5 border-l-2 border-line pl-3.5">
      {list.map(it=><li key={it.id} className="grid min-w-0 gap-0.5">
        {it.time?<time className="text-xs text-faint">{it.time}</time>:null}
        <strong className="text-sm font-semibold text-fg">{it.title}</strong>
        {it.detail?<p className="m-0 text-[13px] leading-relaxed text-muted">{it.detail}</p>:null}
      </li>)}
    </ol>
  </section>;
}

function Heading({text,size}){
  const body=text===undefined||text===null?'':String(text);
  const kind=size||'section';
  if(kind==='display')return <h1 className="m-0 font-display text-[26px] font-bold leading-tight tracking-[.04em] text-silver">{body}</h1>;
  if(kind==='title')return <h2 className="m-0 font-display text-[20px] font-bold leading-snug tracking-[.04em] text-silver">{body}</h2>;
  if(kind==='eyebrow')return <p className="m-0 text-[11px] font-semibold uppercase tracking-[.18em] text-primary">{body}</p>;
  return <h3 className="m-0 font-display text-base font-bold leading-snug tracking-[.05em] text-silver">{body}</h3>;
}

function Hero({eyebrow,title,subtitle,art,artAlt,tone}){
  const kind=tone==='dawn'?'dawn':tone==='silver'?'silver':'violet';
  return <section className={'noa-hero tone-'+kind+(art?' has-art':'')}>
    {art?<div className="noa-hero-art" aria-hidden="true"><SafeSvg markup={art} description={artAlt||'立绘装饰'}/></div>:null}
    <div className="grid min-w-0 gap-1.5">
      {eyebrow?<p className="m-0 text-[11px] font-semibold uppercase tracking-[.18em] text-primary">{eyebrow}</p>:null}
      <h1 className="m-0 font-display text-[26px] font-bold leading-tight tracking-[.04em] text-silver">{title}</h1>
      {subtitle?<p className="m-0 text-[13.5px] leading-relaxed text-muted">{subtitle}</p>:null}
    </div>
  </section>;
}

function Loading({label}){
  return <div className="flex min-h-11 items-center gap-2.5 text-[13px] text-muted" role="status">
    <LoaderCircle className="h-4 w-4 shrink-0 animate-spin text-primary" aria-hidden="true"/>
    <span>{label||'载入中…'}</span>
  </div>;
}

function Skeleton({lines}){
  const n=Math.max(1,Math.min(12,Math.round(Number(lines)||3)));
  return <div className="noa-skel" aria-hidden="true">{Array.from({length:n}).map((_,i)=><i key={i} style={{width:i===n-1?'62%':'100%'}}/>)}</div>;
}

function EmptyState({title,detail,glyph}){
  return <div className="grid justify-items-center gap-1.5 rounded-card border border-dashed border-line-strong bg-card px-4 py-7 text-center">
    <span className="grid h-11 w-11 place-items-center rounded-pill bg-card-3 text-primary" aria-hidden="true"><GlyphIcon glyph={glyph||'✦'} size={20}/></span>
    <strong className="font-display text-[15px] font-semibold tracking-[.04em] text-fg">{title}</strong>
    {detail?<p className="m-0 max-w-sm text-[13px] leading-relaxed text-muted">{detail}</p>:null}
  </div>;
}

function ErrorState({title,detail}){
  return <Alert tone="danger" role="alert" title={title}>{detail?<p>{detail}</p>:null}</Alert>;
}

function Progress({value,label}){
  const n=Math.max(0,Math.min(100,Math.round(Number(value)||0)));
  return <div className="grid min-w-0 gap-1.5" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={n} aria-label={label}>
    <div className="flex items-baseline justify-between gap-2 text-xs"><span className="font-medium text-muted">{label}</span><span className="font-mono text-faint">{n}%</span></div>
    <div className="h-2 w-full overflow-hidden rounded-pill bg-surface-3"><span className="noa-progress-fill" style={{width:n+'%'}}/></div>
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
  return <figure className="m-0 grid min-w-0 gap-1.5 rounded-card border border-line bg-card-2 p-3 text-primary">
    <figcaption className="text-xs font-medium text-muted">{label}</figcaption>
    <svg viewBox="0 0 320 120" role="img" aria-label={label+' 折线图'} className="block h-auto w-full">
      <defs><linearGradient id={gid} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="currentColor" stopOpacity="0.38"/><stop offset="1" stopColor="currentColor" stopOpacity="0"/></linearGradient></defs>
      {area?<polygon points={area} fill={'url(#'+gid+')'} stroke="none"/>:null}
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/>
      {pts.map((p,i)=><circle key={i} cx={p[0]} cy={p[1]} r="2.6" fill="currentColor"/>)}
    </svg>
    <div className="flex justify-between text-[11px] text-faint"><span>最小值 {min}</span><span>最大值 {max}</span></div>
  </figure>;
}

function Grid({columns,children,buildChild}){
  const cols=Math.max(1,Math.min(4,Math.round(Number(columns)||2)));
  return <div className="grid min-w-0 gap-2" style={{gridTemplateColumns:'repeat('+cols+',minmax(0,1fr))'}}>{renderChildren(buildChild,children)}</div>;
}

function CardHeader({title,subtitle,badge,tone,icon}){
  return <header className="flex min-w-0 items-center gap-3">
    {icon?<span className={cn('grid h-10 w-10 shrink-0 place-items-center rounded-btn bg-card-3', tone==='danger'?'text-danger':tone==='warning'?'text-warning':tone==='success'?'text-success':'text-primary')} aria-hidden="true"><GlyphIcon glyph={icon} size={18}/></span>:null}
    <div className="grid min-w-0 flex-1 gap-0.5">
      <strong className="truncate font-display text-[15px] font-semibold leading-snug tracking-[.03em] text-fg">{title}</strong>
      {subtitle?<small className="text-xs leading-relaxed text-muted">{subtitle}</small>:null}
    </div>
    {badge?<BadgeUi tone="silver">{badge}</BadgeUi>:null}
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
