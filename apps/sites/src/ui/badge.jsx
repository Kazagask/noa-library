import React from 'react';
import {cn} from './utils.js';

const TONES=Object.freeze({
  default:'border-line-strong bg-card text-muted',
  neutral:'border-line-strong bg-card text-muted',
  violet:'border-primary/55 bg-primary/12 text-primary',
  silver:'border-line-strong bg-card-2 text-silver',
  success:'border-success/50 bg-success/12 text-success',
  warning:'border-warning/50 bg-warning/12 text-warning',
  danger:'border-danger/50 bg-danger/12 text-danger',
  info:'border-info/50 bg-info/12 text-info',
  gold:'border-gold/50 bg-gold/12 text-gold'
});

export function Badge({tone='default',className,icon,children,...props}){
  return <span className={cn('inline-flex min-h-6 items-center gap-1.5 whitespace-nowrap rounded-pill border px-2.5 py-0.5 text-[11.5px] font-semibold leading-[1.45] tracking-[.04em]',TONES[tone]??TONES.default,className)} {...props}>
    {icon?<span className="inline-flex shrink-0" aria-hidden="true">{icon}</span>:null}
    {children}
  </span>;
}
