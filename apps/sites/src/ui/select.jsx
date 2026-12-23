import React from 'react';
import {ChevronDown} from 'lucide-react';
import {cn} from './utils.js';

const selectClass='noa-select w-full min-h-11 appearance-none rounded-field border border-line-strong bg-surface-2 py-2 pl-3.5 pr-9 text-sm text-fg transition-[border-color,background-color] duration-150 hover:border-primary/60 focus-visible:border-primary disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger';

/**
 * Native <select> wrapped with the NOA field styling and a Lucide chevron.
 * Keeping the native element preserves mobile pickers, keyboard behaviour and
 * form/automation compatibility (`.noa-select`, `.noa-scope select`).
 */
export const Select=React.forwardRef(function Select({className,selectClassName,options,placeholder,value,defaultValue,onChange,onValueChange,disabled,invalid,children,...props},ref){
  const handle=e=>{onChange?.(e);onValueChange?.(e.target.value);};
  const controlled=value!==undefined||onChange!==undefined||onValueChange!==undefined;
  return <span className={cn('relative block w-full min-w-0',className)}>
    <select
      ref={ref}
      className={cn(selectClass,selectClassName)}
      {...(controlled?{value}:{defaultValue})}
      onChange={handle}
      disabled={disabled}
      aria-invalid={invalid||undefined}
      {...props}
    >
      {placeholder?<option value="" disabled>{placeholder}</option>:null}
      {options?options.map(o=><option key={String(o.value)} value={o.value}>{o.label??o.value}</option>):children}
    </select>
    <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true"/>
  </span>;
});
Select.displayName='Select';
