import React from 'react';
import {
  Sparkles, Gem, Box, Zap, CircleDot, Database, Plus, Star, Diamond, Clock, Crosshair, BookOpen,
  Command, Target, TriangleAlert, Mail, FileText, Pencil, Search, Dices, Settings, Dot, X,
  ArrowUp, ArrowDown, GripVertical, Moon, Sunrise, Monitor
} from 'lucide-react';
import {cn} from './utils.js';

// Legacy glyph characters used in A2UI ViewModels map 1:1 onto Lucide icons so
// every surface speaks the same icon language without changing catalog data.
const GLYPHS=Object.freeze({
  '✦':Sparkles,
  '◈':Gem,
  '▣':Box,
  '⚡':Zap,
  '◎':CircleDot,
  '⛁':Database,
  '✚':Plus,
  '✧':Star,
  '❖':Diamond,
  '◷':Clock,
  '⌖':Crosshair,
  '▤':BookOpen,
  '⌘':Command,
  '◉':Target,
  '⚠':TriangleAlert,
  '✉':Mail,
  '▥':FileText,
  '✎':Pencil,
  '⌕':Search,
  '⚄':Dices,
  '⚙':Settings,
  '·':Dot,
  '✕':X,
  '↑':ArrowUp,
  '↓':ArrowDown,
  '⋮⋮':GripVertical,
  '☾':Moon,
  '☀':Sunrise,
  '🖥':Monitor
});

export function GlyphIcon({glyph, name, size=18, strokeWidth=1.8, className='', label}){
  const key=glyph??name;
  const C=typeof key==='string'?GLYPHS[key]:undefined;
  const a11y=label?{role:'img','aria-label':String(label)}:{'aria-hidden':'true'};
  if(!C)return <span className={cn('inline-flex items-center justify-center leading-none',className)} {...a11y}>{key??''}</span>;
  return <C size={size} strokeWidth={strokeWidth} className={cn('shrink-0',className)} {...a11y}/>;
}
