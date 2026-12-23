import React, {useEffect, useImperativeHandle, useRef} from 'react';
import {X} from 'lucide-react';
import {cn} from './utils.js';
import {IconButton} from './button.jsx';

/**
 * Dialog / mobile Drawer built on the native <dialog> element (focus trap,
 * Esc handling and top-layer backdrop come from the platform). Both surfaces
 * use the 24px dialog radius; the drawer is bottom-anchored on mobile.
 * Rendered DOM keeps `dialog.noa-overlay.modal` / `dialog.noa-overlay.drawer`.
 */
export const Dialog=React.forwardRef(function Dialog({
  open=true,
  variant='dialog',
  title,
  description,
  label,
  onOpenChange,
  onClose,
  showClose=true,
  closeLabel='关闭',
  dismissible=true,
  footer,
  className,
  bodyClassName,
  children
},ref){
  const inner=useRef(null);
  useImperativeHandle(ref,()=>inner.current,[]);
  useEffect(()=>{
    const d=inner.current;
    if(!d)return;
    if(open&&!d.open){try{d.showModal();}catch{/* already open or unsupported */}}
    if(!open&&d.open)d.close();
  },[open]);
  if(!open)return null;
  const drawer=variant==='drawer';
  const close=()=>{
    const d=inner.current;
    if(d?.open)d.close();
    else{onOpenChange?.(false);onClose?.();}
  };
  const handleClose=()=>{onOpenChange?.(false);onClose?.();};
  return <dialog
    ref={inner}
    className={cn('noa-overlay',drawer?'drawer':'modal',className)}
    aria-label={label??(typeof title==='string'?title:undefined)}
    onClose={handleClose}
    onClick={e=>{if(dismissible&&e.target===e.currentTarget)close();}}
  >
    {drawer?<div aria-hidden="true" className="mx-auto mb-3 h-1 w-10 rounded-pill bg-line-strong"/>:null}
    {(title||showClose)&&<div className="mb-4 flex items-start justify-between gap-3">
      <div className="grid min-w-0 gap-0.5">
        {title?<h2 className="m-0 font-display text-base font-bold leading-snug tracking-[.04em] text-fg">{title}</h2>:null}
        {description?<p className="m-0 text-xs leading-relaxed text-muted">{description}</p>:null}
      </div>
      {showClose?<IconButton label={closeLabel} variant="default" onClick={close}><X className="h-4 w-4" aria-hidden="true"/></IconButton>:null}
    </div>}
    <div className={cn('min-w-0',bodyClassName)}>{children}</div>
    {footer?<div className="mt-4 flex flex-wrap justify-end gap-2">{footer}</div>:null}
  </dialog>;
});
Dialog.displayName='Dialog';
