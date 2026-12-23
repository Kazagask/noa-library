import React, {useEffect, useState} from 'react';
import {Info, CircleCheck, TriangleAlert, CircleX, X} from 'lucide-react';
import {cn} from './utils.js';

let toasts=[];
let seq=0;
const listeners=new Set();
function emit(){for(const l of listeners)l(toasts);}

const TONE={
  info:{Icon:Info,cls:'border-info/50'},
  success:{Icon:CircleCheck,cls:'border-success/50'},
  warning:{Icon:TriangleAlert,cls:'border-warning/50'},
  danger:{Icon:CircleX,cls:'border-danger/50'}
};

/** Imperative toast API: `toast({title, description, tone, duration})`. */
export function toast(input){
  const t=typeof input==='string'?{title:input}:{...input};
  if(!t.title&&!t.description)return null;
  const item={id:'toast-'+(++seq),tone:'info',duration:4200,...t};
  toasts=[...toasts,item].slice(-4);
  emit();
  if(item.duration>0){setTimeout(()=>dismissToast(item.id),item.duration);}
  return item.id;
}
export function dismissToast(id){
  const next=toasts.filter(t=>t.id!==id);
  if(next.length===toasts.length)return;
  toasts=next;emit();
}

/** Fixed, polite live region; rendered inside the ThemeProvider DOM so it inherits tokens. */
export function Toaster({className}){
  const [items,setItems]=useState(toasts);
  useEffect(()=>{listeners.add(setItems);setItems(toasts);return()=>{listeners.delete(setItems);};},[]);
  return <div aria-live="polite" aria-atomic="false" className={cn('pointer-events-none fixed inset-x-0 bottom-0 z-[90] flex flex-col items-center gap-2 px-4 pb-[calc(88px+env(safe-area-inset-bottom))] sm:pb-4',className)}>
    {items.map(t=>{
      const tone=TONE[t.tone]??TONE.info;
      const Icon=tone.Icon;
      return <div key={t.id} role="status" data-tone={t.tone??'info'} className={cn('pointer-events-auto flex w-full max-w-sm animate-toast-in items-start gap-3 rounded-card border bg-surface-2 px-3.5 py-3 text-sm text-fg shadow-hero',tone.cls)}>
        <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true"/>
        <div className="min-w-0 flex-1">
          {t.title?<p className="m-0 font-semibold leading-snug">{t.title}</p>:null}
          {t.description?<p className="m-0 mt-0.5 text-xs leading-relaxed text-muted">{t.description}</p>:null}
        </div>
        <button type="button" aria-label="关闭通知" onClick={()=>dismissToast(t.id)} className="-m-1.5 grid h-11 w-11 shrink-0 place-items-center rounded-btn text-muted transition-colors hover:text-fg">
          <X className="h-4 w-4" aria-hidden="true"/>
        </button>
      </div>;
    })}
  </div>;
}
