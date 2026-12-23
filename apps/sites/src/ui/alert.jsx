import React from 'react';
import {Info, CircleCheck, TriangleAlert, CircleX} from 'lucide-react';
import {cn} from './utils.js';

const TONES=Object.freeze({
  info:{Icon:Info,cls:'border-info/45 bg-info/10'},
  success:{Icon:CircleCheck,cls:'border-success/50 bg-success/10'},
  warning:{Icon:TriangleAlert,cls:'border-warning/50 bg-warning/10'},
  danger:{Icon:CircleX,cls:'border-danger/55 bg-danger/10'}
});

/** Inline status/alert banner with semantic tone; danger/warning announce assertively. */
export function Alert({tone='info',title,children,className,role,icon,action,...props}){
  const t=TONES[tone]??TONES.info;
  const Icon=icon??t.Icon;
  const roleProp=role??((tone==='danger'||tone==='warning')?'alert':'status');
  return <div role={roleProp} className={cn('flex min-w-0 items-start gap-2.5 rounded-card border px-3.5 py-3 text-[13px] leading-relaxed text-fg',t.cls,className)} {...props}>
    <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true"/>
    <div className="min-w-0 flex-1">
      {title?<strong className="mb-0.5 block text-sm font-semibold text-fg">{title}</strong>:null}
      {children!==undefined&&children!==null?<div className="min-w-0 [&_p]:m-0 [&_p+p]:mt-1">{children}</div>:null}
    </div>
    {action?<div className="shrink-0">{action}</div>:null}
  </div>;
}
