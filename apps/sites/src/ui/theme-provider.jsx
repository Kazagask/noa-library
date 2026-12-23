import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {ThemeContext} from './theme-context.js';
import {TooltipProvider} from './tooltip.jsx';
import {normalizePreference, readStoredTheme, resolveThemeWith, storeTheme} from '../a2ui-theme.js';

function detectSystemScheme(){
  try{
    if(typeof matchMedia==='function')return matchMedia('(prefers-color-scheme: light)').matches?'light':'dark';
  }catch{/* non-DOM hosts */}
  return 'dark';
}

/**
 * Shared Theme Provider for the A2UI Renderer, the MCP App, the NOA web shell
 * and the component preview. It owns the preference (starlight / daybreak /
 * system), resolves host/system themes at runtime and persists only the theme
 * preference under `noa.theme` — completely isolated from world saves.
 */
export function ThemeProvider({children,preference:prefProp,defaultPreference,onPreferenceChange,hostTheme=''}){
  const [stored,setStored]=useState(()=>normalizePreference(defaultPreference??readStoredTheme()));
  const [systemScheme,setSystemScheme]=useState(detectSystemScheme);
  useEffect(()=>{
    if(typeof matchMedia!=='function')return;
    let mq;
    try{mq=matchMedia('(prefers-color-scheme: light)');}catch{return;}
    const onChange=()=>setSystemScheme(mq.matches?'light':'dark');
    onChange();
    mq.addEventListener?.('change',onChange);
    return()=>mq.removeEventListener?.('change',onChange);
  },[]);
  const preference=prefProp!==undefined?normalizePreference(prefProp):stored;
  const host=hostTheme==='light'||hostTheme==='dark'?hostTheme:'';
  const resolved=resolveThemeWith(preference,host,systemScheme);
  const setPreference=useCallback(next=>{
    const p=normalizePreference(next);
    setStored(p);
    storeTheme(p);
    onPreferenceChange?.(p);
  },[onPreferenceChange]);
  const value=useMemo(()=>({preference,resolved,hostTheme:host,systemScheme,setPreference}),[preference,resolved,host,systemScheme,setPreference]);
  return <ThemeContext.Provider value={value}>
    <TooltipProvider>{children}</TooltipProvider>
  </ThemeContext.Provider>;
}
