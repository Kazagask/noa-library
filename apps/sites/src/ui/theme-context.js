import {createContext, useContext} from 'react';

export const ThemeContext=createContext({
  preference:'system',
  resolved:'dark',
  hostTheme:'',
  setPreference:()=>{}
});

export function useTheme(){return useContext(ThemeContext);}
