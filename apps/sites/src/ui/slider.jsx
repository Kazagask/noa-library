import React from 'react';
import {Slider as RadixSlider} from 'radix-ui';
import {cn} from './utils.js';

/**
 * Slider built on Radix. The root row is 44px tall so the draggable thumb has
 * a comfortable touch target; track and range use semantic tokens only.
 */
export function Slider({value=0,min=0,max=100,step=1,onValueChange,disabled=false,label,id,className,showValue=true,...props}){
  const auto=React.useId();
  const sid=id??auto;
  const lo=Number.isFinite(Number(min))?Number(min):0;
  const hi=Number.isFinite(Number(max))&&Number(max)>lo?Number(max):lo+100;
  const n=Number(value);
  const clamped=Math.min(hi,Math.max(lo,Number.isFinite(n)?n:lo));
  return <div className={cn('grid min-w-0 gap-1.5',className)}>
    {(label||showValue)&&<div className="flex items-baseline justify-between gap-2">
      {label?<label htmlFor={sid} className="text-xs font-medium tracking-[.06em] text-faint">{label}</label>:<span/>}
      {showValue?<output htmlFor={sid} className="font-mono text-xs text-muted">{clamped}</output>:null}
    </div>}
    <RadixSlider.Root
      className="relative flex h-11 w-full touch-none select-none items-center data-[disabled]:opacity-45"
      value={[clamped]}
      min={lo}
      max={hi}
      step={step}
      disabled={disabled}
      onValueChange={v=>onValueChange?.(Array.isArray(v)?v[0]:v)}
    >
      <RadixSlider.Track className="relative h-2 grow overflow-hidden rounded-pill bg-surface-3">
        <RadixSlider.Range className="absolute h-full rounded-pill bg-primary-strong"/>
      </RadixSlider.Track>
      <RadixSlider.Thumb
        id={sid}
        aria-label={label?String(label):'数值'}
        className="block h-5 w-5 rounded-pill border-2 border-primary-strong bg-silver shadow-soft transition-transform duration-150 hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary active:scale-95"
        {...props}
      />
    </RadixSlider.Root>
  </div>;
}
