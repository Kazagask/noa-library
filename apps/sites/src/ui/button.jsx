import React from 'react';
import {cva} from 'class-variance-authority';
import {LoaderCircle} from 'lucide-react';
import {cn} from './utils.js';

// Every button variant uses the 12px button radius and a >=44px touch target.
// Hover, pressed, focus, loading, disabled and invalid states are part of the
// single variant definition so no caller re-implements them.
export const buttonVariants=cva(
  'relative inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-btn border text-center font-semibold tracking-[.02em] transition-[background-color,border-color,color,box-shadow,transform,filter] duration-150 ease-out active:scale-[.97] disabled:pointer-events-none disabled:opacity-45 aria-disabled:pointer-events-none aria-disabled:opacity-45 aria-busy:cursor-progress aria-invalid:border-danger',
  {
    variants:{
      variant:{
        primary:'border-transparent bg-primary-strong text-on-primary shadow-glow hover:brightness-110 active:brightness-95',
        default:'border-line bg-card-2 text-fg hover:border-line-strong hover:bg-card-3 active:brightness-95',
        outline:'border-line-strong bg-transparent text-fg hover:bg-card-2 active:brightness-95',
        borderless:'border-transparent bg-transparent text-primary hover:bg-primary/10 active:brightness-95',
        ghost:'border-transparent bg-transparent text-muted hover:bg-card-2 hover:text-fg',
        danger:'border-transparent bg-danger text-canvas hover:brightness-110 active:brightness-95',
        success:'border-transparent bg-success text-canvas hover:brightness-110 active:brightness-95'
      },
      size:{
        sm:'min-h-11 px-3.5 py-2 text-xs',
        md:'min-h-11 px-4 py-2.5 text-sm',
        lg:'min-h-12 px-5 py-3 text-[15px]',
        icon:'h-11 w-11 min-h-11 min-w-11 p-0'
      }
    },
    defaultVariants:{variant:'default',size:'md'}
  }
);

export const Button=React.forwardRef(function Button({className,variant,size,type='button',loading=false,disabled=false,icon,iconRight,children,...props},ref){
  return <button
    ref={ref}
    type={type}
    className={cn(buttonVariants({variant,size}),className)}
    disabled={disabled||loading}
    aria-busy={loading||undefined}
    {...props}
  >
    {loading?<LoaderCircle className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true"/>:icon??null}
    {children}
    {iconRight??null}
  </button>;
});
Button.displayName='Button';

/** Square 44x44 icon-only button; the glyph is decorative, `label` is the accessible name. */
export const IconButton=React.forwardRef(function IconButton({label,icon,children,variant='ghost',className,loading=false,disabled=false,...props},ref){
  return <button
    ref={ref}
    type="button"
    aria-label={label}
    title={label}
    className={cn(buttonVariants({variant,size:'icon'}),'shrink-0',className)}
    disabled={disabled||loading}
    aria-busy={loading||undefined}
    {...props}
  >
    {loading?<LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true"/>:icon??children}
  </button>;
});
IconButton.displayName='IconButton';
