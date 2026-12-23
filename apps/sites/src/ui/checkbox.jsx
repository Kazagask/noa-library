import React from 'react';
import {Checkbox as RadixCheckbox} from 'radix-ui';
import {Check, Minus} from 'lucide-react';
import {cn} from './utils.js';

/**
 * Checkbox built on Radix. The visible box is 20px; an invisible `::after`
 * hit area expands the interactive target to 44x44px on touch screens.
 */
export const Checkbox=React.forwardRef(function Checkbox({className,checked,defaultChecked,onCheckedChange,disabled,indeterminate=false,invalid=false,label,description,id,ariaLabel,...props},ref){
  const auto=React.useId();
  const cid=id??auto;
  return <div className={cn('flex min-h-11 min-w-0 items-center gap-3',className)}>
    <RadixCheckbox.Root
      ref={ref}
      id={cid}
      checked={indeterminate?'indeterminate':checked}
      defaultChecked={defaultChecked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      aria-label={ariaLabel??(label?String(label):undefined)}
      aria-invalid={invalid||undefined}
      className="peer relative grid h-5 w-5 shrink-0 place-items-center rounded-[6px] border border-line-strong bg-surface-2 text-on-primary transition-colors duration-150 after:absolute after:-inset-3 after:content-[''] hover:border-primary data-[state=checked]:border-primary-strong data-[state=checked]:bg-primary-strong data-[state=indeterminate]:border-primary-strong data-[state=indeterminate]:bg-primary-strong disabled:cursor-not-allowed disabled:opacity-45 aria-invalid:border-danger"
      {...props}
    >
      <RadixCheckbox.Indicator className="grid place-items-center text-on-primary">
        {indeterminate?<Minus className="h-3.5 w-3.5" strokeWidth={3} aria-hidden="true"/>:<Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden="true"/>}
      </RadixCheckbox.Indicator>
    </RadixCheckbox.Root>
    {label?<label htmlFor={cid} className="min-w-0 cursor-pointer select-none text-sm leading-snug text-fg">
      {label}
      {description?<span className="mt-0.5 block text-xs leading-relaxed text-muted">{description}</span>:null}
    </label>:null}
  </div>;
});
Checkbox.displayName='Checkbox';
