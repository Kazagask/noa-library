import React from 'react';
import {Tooltip as RadixTooltip} from 'radix-ui';
import {cn} from './utils.js';
import {useTheme} from './theme-context.js';

export function TooltipProvider({children,delayDuration=220}){
  return <RadixTooltip.Provider delayDuration={delayDuration} skipDelayDuration={120}>{children}</RadixTooltip.Provider>;
}

/**
 * Radix Tooltip with a portalled surface. The portal carries the active theme
 * scope so token colours stay correct even outside the shell DOM subtree.
 */
export function Tooltip({content,children,side='top',align='center',className,sideOffset=6,delayDuration}){
  const {resolved}=useTheme();
  if(!content)return children;
  return <RadixTooltip.Root delayDuration={delayDuration}>
    <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
    <RadixTooltip.Portal>
      <RadixTooltip.Content
        side={side}
        align={align}
        sideOffset={sideOffset}
        collisionPadding={8}
        className={cn('noa-theme-root z-[80] max-w-[min(18rem,80vw)] rounded-btn border border-line-strong bg-surface-2 px-2.5 py-1.5 text-xs leading-relaxed text-fg shadow-soft animate-fade-in',resolved==='light'?'noa-theme-light':'noa-theme-dark',className)}
      >
        {content}
        <RadixTooltip.Arrow className="fill-[var(--noa-line-strong)]" width={10} height={5}/>
      </RadixTooltip.Content>
    </RadixTooltip.Portal>
  </RadixTooltip.Root>;
}
