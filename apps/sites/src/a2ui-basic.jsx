// Official A2UI basic catalog (v1) rendered with the NOA UI Kit.
//
// The protocol, catalog id, component schemas, functions, theme schema and
// document options are inherited unchanged from the official basic catalog.
// Only the component render implementations are replaced: every basic
// component is expressed with the shared NOA UI Kit (Tailwind tokens + Radix
// primitives + Lucide icons), so the model keeps declaring pure component
// semantics and never emits CSS.
import React from 'react';
import {createComponentImplementation} from '@a2ui/react';
import {basicCatalog} from '@a2ui/web_core/catalogs/basic/v1';
import {
  TextApi, ImageApi, IconApi, VideoApi, AudioPlayerApi, RowApi, ColumnApi, ListApi,
  CardApi, TabsApi, ModalApi, DividerApi, ButtonApi, TextFieldApi, CheckBoxApi,
  ChoicePickerApi, SliderApi, DateTimeInputApi
} from '@a2ui/web_core/catalogs/basic/v1';
import {
  CircleUser, Plus, ArrowLeft, ArrowRight, Paperclip, Calendar, Phone, Camera, Check, X,
  Trash2, Download, Pencil, CalendarDays, CircleAlert, FastForward, Heart, HeartOff, Folder,
  CircleHelp, House, Info, MapPin, Lock, LockOpen, Mail, Menu, EllipsisVertical, Ellipsis,
  BellOff, Bell, Pause, CreditCard, User, Image as ImageIcon, Play, Printer, RefreshCw, Rewind,
  Search, Send, Settings, Share2, ShoppingCart, SkipForward, SkipBack, Star, StarHalf, StarOff,
  Square, Upload, Eye, EyeOff, Volume1, VolumeX, Volume2, TriangleAlert
} from 'lucide-react';
import {
  cn, Button, Field, Input, Textarea, Checkbox, RadioGroup, Slider, Dialog,
  Tabs, TabsList, TabsTrigger, TabsContent, GlyphIcon
} from './ui/index.js';

// A2UI child references resolve to an id string or {id, basePath} for
// collection templates; buildChild accepts (id, basePath).
export function renderToken(buildChild, token){
  if(typeof token==='string')return buildChild(token);
  if(token&&typeof token==='object'&&typeof token.id==='string')return buildChild(token.id, token.basePath);
  return null;
}
export function renderChildren(buildChild, children){
  const tokens=children===undefined||children===null?[]:(Array.isArray(children)?children:[children]);
  return tokens.map(t=>renderToken(buildChild, t));
}
const weightStyle=weight=>{const w=Number(weight);return Number.isFinite(w)&&w>0?{flexGrow:w, flexBasis:0}:undefined;};
const safeUrl=u=>typeof u==='string'&&(/^(https?:|blob:|\/(?!\/)|\.\/|data:(image|video|audio)\/)/i.test(u.trim()));
const safePoster=u=>typeof u==='string'&&(/^(https?:|blob:|\/(?!\/)|\.\/|data:image\/)/i.test(u.trim()));

// ---- Material icon names of the basic catalog → Lucide -----------------------
const MATERIAL_ICONS=Object.freeze({
  accountCircle:CircleUser, add:Plus, arrowBack:ArrowLeft, arrowForward:ArrowRight,
  attachFile:Paperclip, calendarToday:Calendar, call:Phone, camera:Camera, check:Check,
  close:X, delete:Trash2, download:Download, edit:Pencil, event:CalendarDays, error:CircleAlert,
  fastForward:FastForward, favorite:Heart, favoriteOff:HeartOff, folder:Folder, help:CircleHelp,
  home:House, info:Info, locationOn:MapPin, lock:Lock, lockOpen:LockOpen, mail:Mail, menu:Menu,
  moreVert:EllipsisVertical, moreHoriz:Ellipsis, notificationsOff:BellOff, notifications:Bell,
  pause:Pause, payment:CreditCard, person:User, phone:Phone, photo:ImageIcon, play:Play,
  print:Printer, refresh:RefreshCw, rewind:Rewind, search:Search, send:Send, settings:Settings,
  share:Share2, shoppingCart:ShoppingCart, skipNext:SkipForward, skipPrevious:SkipBack, star:Star,
  starHalf:StarHalf, starOff:StarOff, stop:Square, upload:Upload, visibility:Eye,
  visibilityOff:EyeOff, volumeDown:Volume1, volumeMute:VolumeX, volumeOff:VolumeX, volumeUp:Volume2,
  warning:TriangleAlert
});
const SVG_PATH=/^[MmLlHhVvCcSsQqTtAaZz0-9.,+\-\s]{1,4096}$/;

function BasicText({text, variant='body', weight}){
  const caption=variant==='caption';
  return <span
    data-a2ui-text=""
    className={cn('block min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]', caption?'text-xs leading-relaxed tracking-[.04em] opacity-75':'text-[14.5px] leading-relaxed')}
    style={weightStyle(weight)}
  >{text===undefined||text===null?'':String(text)}</span>;
}

const IMAGE_VARIANT=Object.freeze({
  icon:'h-9 w-9 rounded-btn',
  avatar:'h-10 w-10 rounded-pill',
  smallFeature:'h-36 w-full rounded-card',
  mediumFeature:'h-52 w-full rounded-card',
  largeFeature:'h-72 w-full rounded-card',
  header:'h-44 w-full rounded-card'
});
function BasicImage({url, description, fit='fill', variant='mediumFeature', weight}){
  if(!safeUrl(url))return null;
  return <img
    src={String(url)}
    alt={description?String(description):''}
    loading="lazy"
    decoding="async"
    className={cn('block max-w-full border border-line bg-surface-2 object-cover', IMAGE_VARIANT[variant]??IMAGE_VARIANT.mediumFeature)}
    style={{objectFit:['contain','cover','fill','none','scaleDown'].includes(fit)?fit:'fill', ...(weightStyle(weight)??{})}}
  />;
}

function BasicIcon({name, weight}){
  const style=weightStyle(weight);
  const wrap=child=><span className="inline-flex h-6 w-6 shrink-0 items-center justify-center text-current" style={style} aria-hidden="true">{child}</span>;
  if(typeof name==='string'){
    const C=MATERIAL_ICONS[name];
    if(C)return wrap(<C className="h-5 w-5" strokeWidth={1.8} aria-hidden="true"/>);
    // Unknown names degrade to the legacy glyph map instead of raw text.
    return wrap(<GlyphIcon glyph={name} size={18}/>);
  }
  if(name&&typeof name==='object'&&typeof name.svgPath==='string'&&SVG_PATH.test(name.svgPath)){
    return wrap(<svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden="true"><path d={name.svgPath}/></svg>);
  }
  return wrap(<GlyphIcon glyph="✦" size={18}/>);
}

function BasicVideo({url, posterUrl, weight}){
  if(!safeUrl(url))return null;
  return <video
    controls
    preload="metadata"
    src={String(url)}
    poster={safePoster(posterUrl)?String(posterUrl):undefined}
    className="block w-full max-w-full rounded-card border border-line bg-surface-2"
    style={weightStyle(weight)}
  />;
}

function BasicAudioPlayer({url, description, weight}){
  if(!safeUrl(url))return null;
  return <div className="grid min-w-0 gap-1.5" style={weightStyle(weight)}>
    <audio controls preload="metadata" src={String(url)} aria-label={description?String(description):undefined} className="w-full"/>
    {description?<span className="text-xs leading-relaxed text-muted">{String(description)}</span>:null}
  </div>;
}

const ROW_JUSTIFY=Object.freeze({start:'justify-start', center:'justify-center', end:'justify-end', spaceBetween:'justify-between', spaceAround:'justify-around', spaceEvenly:'justify-evenly', stretch:'justify-start'});
const ALIGN=Object.freeze({start:'items-start', center:'items-center', end:'items-end', stretch:'items-stretch'});
const COLUMN_JUSTIFY=Object.freeze({start:'justify-start', center:'justify-center', end:'justify-end', spaceBetween:'justify-between', spaceAround:'justify-around', spaceEvenly:'justify-evenly', stretch:'justify-start'});

function BasicRow({children, justify='start', align='stretch', weight, buildChild}){
  return <div
    data-a2ui-row=""
    className={cn('flex min-w-0 flex-wrap gap-2', ROW_JUSTIFY[justify]??'justify-start', ALIGN[align]??'items-stretch')}
    style={weightStyle(weight)}
  >{renderChildren(buildChild, children)}</div>;
}

function BasicColumn({children, justify='start', align='stretch', weight, buildChild}){
  return <div
    data-a2ui-column=""
    className={cn('flex min-w-0 flex-col gap-3', COLUMN_JUSTIFY[justify]??'justify-start', ALIGN[align]??'items-stretch')}
    style={weightStyle(weight)}
  >{renderChildren(buildChild, children)}</div>;
}

function BasicList({children, direction='vertical', align='stretch', weight, buildChild}){
  const horizontal=direction==='horizontal';
  return <div
    data-a2ui-list=""
    className={cn('flex min-w-0 gap-2', horizontal?'flex-row overflow-x-auto pb-1':'flex-col', ALIGN[align]??'items-stretch')}
    style={weightStyle(weight)}
  >{renderChildren(buildChild, children)}</div>;
}

function BasicCard({child, weight, buildChild}){
  return <div
    data-a2ui-card=""
    className="min-w-0 rounded-card border border-line bg-card p-4 text-fg shadow-soft"
    style={weightStyle(weight)}
  >{renderToken(buildChild, child)}</div>;
}

function BasicTabs({tabs, weight, buildChild}){
  const list=Array.isArray(tabs)?tabs:[];
  if(!list.length)return null;
  return <Tabs defaultValue="tab-0" className="min-w-0" style={weightStyle(weight)}>
    <TabsList aria-label="标签页">
      {list.map((t, i)=><TabsTrigger key={i} value={'tab-'+i}>{t&&t.title!==undefined&&t.title!==null?String(t.title):''}</TabsTrigger>)}
    </TabsList>
    {list.map((t, i)=><TabsContent key={i} value={'tab-'+i}>{renderToken(buildChild, t?.child)}</TabsContent>)}
  </Tabs>;
}

function BasicModal({trigger, content, weight, buildChild}){
  const [open, setOpen]=React.useState(false);
  return <div data-a2ui-modal="" className="contents" style={weightStyle(weight)} onClick={()=>{if(!open)setOpen(true);}}>
    {renderToken(buildChild, trigger)}
    {open?<Dialog open={open} onClose={()=>setOpen(false)} label="对话框" closeLabel="关闭" bodyClassName="a2ui-modal-body">
      {renderToken(buildChild, content)}
    </Dialog>:null}
  </div>;
}

function BasicDivider({axis='horizontal', weight}){
  if(axis==='vertical')return <span role="separator" aria-orientation="vertical" className="mx-1 inline-block w-px self-stretch bg-line" style={weightStyle(weight)}/>;
  return <hr role="separator" className="m-0 h-px w-full border-0 bg-line" style={weightStyle(weight)}/>;
}

function BasicButton({child, variant='default', action, weight, buildChild}){
  const v=variant==='primary'?'primary':variant==='borderless'?'borderless':'default';
  const run=()=>{
    try{
      const r=action?.();
      if(r&&typeof r.catch==='function')r.catch(e=>console.error(e));
    }catch(e){console.error(e);}
  };
  return <Button
    variant={v}
    size="md"
    className="max-w-full whitespace-normal leading-snug"
    style={weightStyle(weight)}
    onClick={run}
  >{renderToken(buildChild, child)}</Button>;
}

function BasicTextField({label, value, placeholder, variant='shortText', weight, setValue}){
  const text=value===undefined||value===null?'':String(value);
  const common={value:text, placeholder:placeholder?String(placeholder):undefined, onChange:e=>setValue?.(e.target.value)};
  let control;
  if(variant==='longText')control=<Textarea {...common} rows={4}/>;
  else if(variant==='number')control=<Input {...common} type="number" inputMode="decimal"/>;
  else if(variant==='obscured')control=<Input {...common} type="password" autoComplete="off"/>;
  else control=<Input {...common} type="text"/>;
  return <Field label={label?String(label):undefined} className="min-w-0" style={weightStyle(weight)}>{control}</Field>;
}

function BasicCheckBox({label, value, weight, setValue}){
  return <div className="min-w-0" style={weightStyle(weight)}>
    <Checkbox label={label?String(label):undefined} ariaLabel={label?String(label):'复选框'} checked={value===true} onCheckedChange={v=>setValue?.(v===true)}/>
  </div>;
}

function BasicChoicePicker({label, variant='mutuallyExclusive', options, value, displayStyle='checkbox', filterable=false, weight, setValue}){
  const opts=Array.isArray(options)?options:[];
  const selected=(Array.isArray(value)?value:(value===undefined||value===null?[]:[value])).map(String);
  const single=variant!=='multipleSelection';
  const [query, setQuery]=React.useState('');
  const needle=query.trim().toLowerCase();
  const shown=filterable&&needle?opts.filter(o=>String(o?.label??o?.value??'').toLowerCase().includes(needle)):opts;
  const toggle=v=>{
    const s=String(v);
    if(single){setValue?.([s]);return;}
    const set=new Set(selected);
    if(set.has(s))set.delete(s);else set.add(s);
    setValue?.([...set]);
  };
  return <div role="group" aria-label={label?String(label):undefined} className="grid min-w-0 gap-2" style={weightStyle(weight)}>
    {label?<span className="text-xs font-medium tracking-[.06em] text-faint">{String(label)}</span>:null}
    {filterable?<div className="relative min-w-0">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" aria-hidden="true"/>
      <Input value={query} onChange={e=>setQuery(e.target.value)} placeholder="筛选选项" aria-label="筛选选项" className="pl-9"/>
    </div>:null}
    {displayStyle==='chips'
      ? <div className="flex min-w-0 flex-wrap gap-2">
        {shown.map(o=>{
          const val=String(o?.value??'');
          const on=selected.includes(val);
          return <Button
            key={val}
            size="sm"
            variant={on?'primary':'default'}
            role={single?'radio':undefined}
            aria-checked={single?on:undefined}
            aria-pressed={single?undefined:on}
            onClick={()=>toggle(val)}
          >{String(o?.label??o?.value??'')}</Button>;
        })}
      </div>
      : single
        ? <RadioGroup
          value={selected[0]??''}
          onValueChange={v=>setValue?.([String(v)])}
          options={shown.map(o=>({label:String(o?.label??o?.value??''), value:String(o?.value??'')}))}
        />
        : <div className="grid min-w-0 gap-1">
          {shown.map(o=>{
            const val=String(o?.value??'');
            return <Checkbox key={val} label={String(o?.label??o?.value??'')} checked={selected.includes(val)} onCheckedChange={()=>toggle(val)}/>;
          })}
        </div>}
  </div>;
}

function BasicSlider({label, min=0, max, value, steps, weight, setValue}){
  const lo=Number.isFinite(Number(min))?Number(min):0;
  const hi=Number.isFinite(Number(max))?Number(max):100;
  const val=Number.isFinite(Number(value))?Number(value):lo;
  const n=Number(steps);
  const step=Number.isFinite(n)&&n>1?(hi-lo)/(n-1):1;
  return <div className="min-w-0" style={weightStyle(weight)}>
    <Slider value={val} min={lo} max={hi} step={step} label={label?String(label):undefined} onValueChange={v=>setValue?.(v)}/>
  </div>;
}

function BasicDateTimeInput({value, enableDate=false, enableTime=false, min, max, label, weight, setValue}){
  const raw=value===undefined||value===null?'':String(value);
  const dateOnly=!!enableDate&&!enableTime;
  const timeOnly=!enableDate&&!!enableTime;
  let type='datetime-local', shown='';
  if(dateOnly){type='date'; shown=/^\d{4}-\d{2}-\d{2}/.test(raw)?raw.slice(0,10):'';}
  else if(timeOnly){
    type='time';
    const m=/T(\d{2}:\d{2})/.exec(raw);
    shown=m?m[1]:(/^\d{2}:\d{2}/.test(raw)?raw.slice(0,5):'');
  }else shown=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw)?raw.slice(0,16):'';
  const change=e=>{
    const v=e.target.value;
    if(!v){setValue?.('');return;}
    if(dateOnly||timeOnly){setValue?.(v);return;}
    const d=new Date(v);
    setValue?.(Number.isNaN(d.getTime())?v:d.toISOString());
  };
  return <Field label={label?String(label):undefined} className="min-w-0" style={weightStyle(weight)}>
    <Input type={type} value={shown} min={min?String(min):undefined} max={max?String(max):undefined} onChange={change}/>
  </Field>;
}

const render=({api, component:Component})=>createComponentImplementation(api, ({props, buildChild})=><Component {...props} buildChild={buildChild}/>);
const BASIC_REACT_IMPLS=Object.freeze([
  {api:TextApi, component:BasicText},
  {api:ImageApi, component:BasicImage},
  {api:IconApi, component:BasicIcon},
  {api:VideoApi, component:BasicVideo},
  {api:AudioPlayerApi, component:BasicAudioPlayer},
  {api:RowApi, component:BasicRow},
  {api:ColumnApi, component:BasicColumn},
  {api:ListApi, component:BasicList},
  {api:CardApi, component:BasicCard},
  {api:TabsApi, component:BasicTabs},
  {api:ModalApi, component:BasicModal},
  {api:DividerApi, component:BasicDivider},
  {api:ButtonApi, component:BasicButton},
  {api:TextFieldApi, component:BasicTextField},
  {api:CheckBoxApi, component:BasicCheckBox},
  {api:ChoicePickerApi, component:BasicChoicePicker},
  {api:SliderApi, component:BasicSlider},
  {api:DateTimeInputApi, component:BasicDateTimeInput}
]);

// Same catalog id, protocol version, component schemas, functions, theme
// schema and document options; only the render implementations are NOA's.
export const basicReactCatalog=basicCatalog.copyWith({components:BASIC_REACT_IMPLS.map(render)});
