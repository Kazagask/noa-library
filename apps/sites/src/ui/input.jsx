import React from 'react';
import {CircleAlert} from 'lucide-react';
import {cn} from './utils.js';

// Shared control geometry: 12px radius, 44px minimum height, semantic tokens.
export const controlClass='w-full min-h-11 rounded-field border border-line-strong bg-surface-2 px-3.5 py-2.5 text-sm text-fg placeholder:text-faint transition-[border-color,background-color] duration-150 hover:border-primary/60 focus-visible:border-primary disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger aria-invalid:focus-visible:outline-danger';

export function Field({label,id,htmlFor,hint,error,required,className,children,...rest}){
  const auto=React.useId();
  const childId=React.isValidElement(children)?children.props.id:undefined;
  const controlId=htmlFor??id??childId??auto;
  const errorId=controlId+'-error';
  const child=React.isValidElement(children)?React.cloneElement(children,{
    id:controlId,
    'aria-invalid':error?true:children.props['aria-invalid'],
    'aria-describedby':error?errorId:children.props['aria-describedby']
  }):children;
  return <div className={cn('grid min-w-0 gap-1.5',className)} {...rest}>
    {label?<label htmlFor={controlId} className="text-xs font-medium tracking-[.06em] text-faint">
      {label}{required?<span className="ml-0.5 text-danger" aria-hidden="true">*</span>:null}
    </label>:null}
    {child}
    {error?<p id={errorId} role="alert" className="flex items-start gap-1.5 text-xs leading-relaxed text-danger">
      <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true"/><span>{error}</span>
    </p>:hint?<p className="text-xs leading-relaxed text-faint">{hint}</p>:null}
  </div>;
}

export const Input=React.forwardRef(function Input({className,invalid,type='text',...props},ref){
  return <input ref={ref} type={type} aria-invalid={invalid||props['aria-invalid']||undefined} className={cn(controlClass,className)} {...props}/>;
});
Input.displayName='Input';

export const Textarea=React.forwardRef(function Textarea({className,invalid,rows=4,...props},ref){
  return <textarea ref={ref} rows={rows} aria-invalid={invalid||props['aria-invalid']||undefined} className={cn(controlClass,'min-h-24 resize-y leading-relaxed',className)} {...props}/>;
});
Textarea.displayName='Textarea';
