import React from 'react';
import {Switch as RadixSwitch} from 'radix-ui';
import {cn} from './utils.js';

/**
 * Switch built on Radix (role="switch", aria-checked). The whole 48x44px
 * control is clickable; the track is 48x28 with a 20px thumb.
 */
export const Switch=React.forwardRef(function Switch({className,checked,defaultChecked,onCheckedChange,disabled,label,description,id,hideLabel=false,labelClassName,...props},ref){
  const auto=React.useId();
  const cid=id??auto;
  const name=label?String(label):undefined;
  return <div className={cn('flex min-h-11 min-w-0 items-center justify-between gap-3',className)}>
    {label&&!hideLabel?<label htmlFor={cid} className={cn('min-w-0 cursor-pointer select-none text-sm leading-snug text-fg',labelClassName)}>
      {label}
      {description?<span className="mt-0.5 block text-xs leading-relaxed text-muted">{description}</span>:null}
    </label>:null}
    <RadixSwitch.Root
      ref={ref}
      id={cid}
      checked={checked}
      defaultChecked={defaultChecked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      aria-label={hideLabel?name:props['aria-label']}
      className="group relative inline-flex h-11 w-12 shrink-0 cursor-pointer items-center justify-center rounded-pill disabled:cursor-not-allowed disabled:opacity-45"
      {...props}
    >
      <span aria-hidden="true" className="pointer-events-none block h-7 w-12 rounded-pill border border-line-strong bg-surface-3 transition-colors duration-150 group-data-[state=checked]:border-primary group-data-[state=checked]:bg-primary-strong"/>
      <RadixSwitch.Thumb className="pointer-events-none absolute left-1 top-1/2 block h-5 w-5 -translate-y-1/2 rounded-pill bg-silver shadow-soft transition-transform duration-150 data-[state=checked]:translate-x-5 data-[state=checked]:bg-on-primary"/>
    </RadixSwitch.Root>
  </div>;
});
Switch.displayName='Switch';
