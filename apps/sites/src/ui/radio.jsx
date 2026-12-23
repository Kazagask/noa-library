import React from 'react';
import {RadioGroup as RadixRadioGroup} from 'radix-ui';
import {cn} from './utils.js';

/**
 * Radio group built on Radix. Each item is a 44px row whose visible circle is
 * 20px; an invisible `::after` hit area expands the touch target to 44x44px.
 * `RadioGroup.Item` keeps role="radio" + aria-checked semantics.
 */
export function RadioGroup({value,onValueChange,disabled,className,label,options,children,...props}){
  return <RadixRadioGroup.Root
    value={value}
    onValueChange={onValueChange}
    disabled={disabled}
    aria-label={label?String(label):undefined}
    className={cn('grid min-w-0 gap-1',className)}
    {...props}
  >
    {children??options?.map(o=><RadioOption key={String(o.value)} value={String(o.value)} label={o.label} disabled={disabled}/>)}
  </RadixRadioGroup.Root>;
}

export const RadioOption=React.forwardRef(function RadioOption({value,label,disabled,className,id,...props},ref){
  const auto=React.useId();
  const rid=id??auto;
  return <div className={cn('flex min-h-11 min-w-0 items-center gap-3',className)}>
    <RadixRadioGroup.Item
      ref={ref}
      id={rid}
      value={String(value)}
      disabled={disabled}
      className="relative grid h-5 w-5 shrink-0 place-items-center rounded-pill border border-line-strong bg-surface-2 text-on-primary transition-colors duration-150 after:absolute after:-inset-3 after:content-[''] hover:border-primary data-[state=checked]:border-primary-strong data-[state=checked]:bg-primary-strong disabled:cursor-not-allowed disabled:opacity-45"
      {...props}
    >
      <RadixRadioGroup.Indicator className="grid place-items-center">
        <span className="block h-2.5 w-2.5 rounded-pill bg-on-primary" aria-hidden="true"/>
      </RadixRadioGroup.Indicator>
    </RadixRadioGroup.Item>
    {label?<label htmlFor={rid} className="min-w-0 cursor-pointer select-none text-sm leading-snug text-fg">{label}</label>:null}
  </div>;
});
RadioOption.displayName='RadioOption';
