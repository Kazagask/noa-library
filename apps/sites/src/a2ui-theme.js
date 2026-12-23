// NOA Design System — dual themes on one semantic token contract.
//   Starlight（星夜）: 星夜紫 × 银白  -> resolved mode 'dark'
//   Daybreak （晨曦）: 月白 × 薰衣草紫 -> resolved mode 'light'
//   System   （系统）: follow OS (prefers-color-scheme) or the MCP Host theme
// The compiled Tailwind CSS (src/ui/generated-styles.js, produced by
// scripts/build-css.mjs) is the single style source for the Web shell, the
// MCP App, the A2UI renderer and the preview page. Theme preference is stored
// only under `noa.theme` in localStorage and is never part of a world save.
import {NOA_UI_CSS} from './ui/generated-styles.js';

export const NOA_THEME_KEY='noa.theme';

export const THEME_PREFERENCES=Object.freeze(['starlight','daybreak','system']);

export const THEME_OPTIONS=Object.freeze([
  Object.freeze({id:'starlight',mode:'dark',label:'星夜',english:'Starlight',hint:'星夜紫 × 银白'}),
  Object.freeze({id:'daybreak',mode:'light',label:'晨曦',english:'Daybreak',hint:'月白 × 薰衣草紫'}),
  Object.freeze({id:'system',mode:null,label:'系统',english:'System',hint:'跟随系统或 MCP Host'})
]);

/** Maps current and legacy preference values onto the canonical preference id. */
export function normalizePreference(value){
  if(value==='starlight'||value==='dark')return 'starlight';
  if(value==='daybreak'||value==='light')return 'daybreak';
  return 'system';
}

export function themeOption(preference){
  const id=normalizePreference(preference);
  return THEME_OPTIONS.find(o=>o.id===id)??THEME_OPTIONS[2];
}

export function preferenceLabel(preference){return themeOption(preference).label;}

/** Fixed mode for an explicit theme preference; `null` when the preference follows the host/system. */
export function resolveThemeMode(preference){
  const p=normalizePreference(preference);
  return p==='starlight'?'dark':p==='daybreak'?'light':null;
}

/** Resolves a concrete visual mode ('light' | 'dark') from preference, MCP host theme and OS scheme. */
export function resolveTheme(preference,hostTheme){
  const fixed=resolveThemeMode(preference);
  if(fixed)return fixed;
  if(hostTheme==='light'||hostTheme==='dark')return hostTheme;
  if(typeof matchMedia==='function'&&matchMedia('(prefers-color-scheme: light)').matches)return 'light';
  return 'dark';
}

/** Pure variant used by ThemeProvider with an already-detected system scheme. */
export function resolveThemeWith(preference,hostTheme,systemScheme){
  const fixed=resolveThemeMode(preference);
  if(fixed)return fixed;
  if(hostTheme==='light'||hostTheme==='dark')return hostTheme;
  return systemScheme==='light'?'light':'dark';
}

/** Reads the theme preference. Legacy stored values 'light'/'dark' migrate transparently. */
export function readStoredTheme(){
  try{
    const raw=globalThis.localStorage?.getItem(NOA_THEME_KEY);
    if(raw===null||raw===undefined||raw==='')return 'system';
    return normalizePreference(raw);
  }catch{return 'system';}
}

/** Persists only the theme preference (`starlight` | `daybreak` | `system`). Returns the canonical value. */
export function storeTheme(preference){
  const canonical=normalizePreference(preference);
  try{globalThis.localStorage?.setItem(NOA_THEME_KEY,canonical);}catch{/* storage is optional */}
  return canonical;
}

export const NOA_THEME_CSS=NOA_UI_CSS;

let injected=false;
export function injectNoaTheme(doc=globalThis.document){
  if(injected||!doc?.head)return;
  if(doc.getElementById?.('noa-theme')){injected=true;return;}
  const style=doc.createElement('style');
  style.id='noa-theme';
  style.textContent=NOA_THEME_CSS;
  doc.head.appendChild(style);
  injected=true;
}

/**
 * Applies the resolved NOA theme classes and mirrors them onto the official
 * A2UI theme hooks (`a2ui-light` / `a2ui-dark`). Accepts a resolved mode
 * ('light' | 'dark') or a theme id ('starlight' | 'daybreak').
 */
export function applyTheme(root,theme){
  if(!root)return 'dark';
  const mode=theme==='light'||theme==='daybreak'?'light':'dark';
  const cl=root.classList;
  if(cl){cl.remove('noa-theme-light','noa-theme-dark','a2ui-light','a2ui-dark');cl.add('noa-theme-'+mode,'a2ui-'+mode);}
  try{root.dataset.theme=mode;}catch{/* non-DOM hosts */}
  try{
    // Once a NOA surface is themed it paints its own background, so release
    // the pre-paint boot backdrop set by the HTML templates.
    const de=globalThis.document?.documentElement;
    if(de?.style){de.style.setProperty('color-scheme',mode);de.style.removeProperty('background');}
  }catch{/* non-DOM hosts */}
  return mode;
}

/** Visible theme scope class for a resolved mode. */
export function themeScopeClass(mode){return mode==='light'?'noa-theme-light':'noa-theme-dark';}
