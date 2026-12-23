import React from 'react';
import {Moon, Sunrise, Monitor} from 'lucide-react';
import {cn} from './utils.js';
import {useTheme} from './theme-context.js';
import {THEME_OPTIONS} from '../a2ui-theme.js';

const ICONS={starlight:Moon, daybreak:Sunrise, system:Monitor};

/**
 * Three-state theme control (星夜 / 晨曦 / 系统). Every option is a 44x44px
 * target with aria-pressed; the current resolved mode is exposed in the label
 * so assistive tech can tell what "系统" currently resolves to.
 */
export function ThemeSegmented({className,showLabels=false}){
  const {preference,resolved,setPreference}=useTheme();
  return <div role="group" aria-label="外观主题" className={cn('inline-flex shrink-0 items-center gap-1 rounded-btn border border-line bg-card-2 p-1',className)}>
    {THEME_OPTIONS.map(opt=>{
      const Icon=ICONS[opt.id];
      const active=preference===opt.id;
      const name='主题 · '+opt.label+(opt.id==='system'?'（跟随系统，当前'+(resolved==='dark'?'星夜':'晨曦')+'）':'');
      return <button
        key={opt.id}
        type="button"
        data-theme-option={opt.id}
        aria-pressed={active}
        aria-label={name}
        title={opt.label+' · '+opt.hint}
        onClick={()=>setPreference(opt.id)}
        className={cn(
          'inline-flex h-11 min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-[10px] border border-transparent px-0 text-muted transition-[background-color,color,border-color,transform] duration-150 hover:text-fg active:scale-95',
          showLabels?'min-w-11 px-3 text-xs font-medium':'w-11',
          active&&'border-line-strong bg-card-3 text-primary shadow-soft'
        )}
      >
        <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true"/>
        {showLabels?<span>{opt.label}</span>:null}
      </button>;
    })}
  </div>;
}
