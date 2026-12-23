import React from 'react';
import {cn} from './utils.js';
import {Badge} from './badge.jsx';

/** Card container: 16px radius, semantic surface, subtle border and shadow. */
export const Card=React.forwardRef(function Card({className,as:As='div',...props},ref){
  return <As ref={ref} className={cn('min-w-0 rounded-card border border-line bg-card text-fg shadow-soft',className)} {...props}/>;
});
Card.displayName='Card';

export function CardHeader({icon,title,subtitle,badge,badgeTone='silver',action,className,...props}){
  return <div className={cn('flex min-w-0 items-center gap-3',className)} {...props}>
    {icon?<span className="grid h-10 w-10 shrink-0 place-items-center rounded-btn bg-card-3 text-primary" aria-hidden="true">{icon}</span>:null}
    <div className="grid min-w-0 flex-1 gap-0.5">
      {title?<strong className="block truncate font-display text-[15px] font-semibold leading-snug tracking-[.03em] text-fg">{title}</strong>:null}
      {subtitle?<span className="block text-xs leading-relaxed text-muted">{subtitle}</span>:null}
    </div>
    {badge?<Badge tone={badgeTone}>{badge}</Badge>:null}
    {action??null}
  </div>;
}

export function CardTitle({className,...props}){return <h3 className={cn('m-0 font-display text-base font-bold leading-snug tracking-[.04em] text-silver',className)} {...props}/>;}
export function CardDescription({className,...props}){return <p className={cn('m-0 text-xs leading-relaxed text-muted',className)} {...props}/>;}
export function CardContent({className,...props}){return <div className={cn('min-w-0',className)} {...props}/>;}
export function CardFooter({className,...props}){return <div className={cn('flex flex-wrap items-center gap-2',className)} {...props}/>;}
