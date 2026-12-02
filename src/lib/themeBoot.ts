/** Light (default) / dark theme: storage key and the inline script that applies it before the first paint. */
export type Theme = 'dark' | 'light';
export const THEME_KEY = 'tradedesk.theme';

/** Runs inline in <head> (layout.tsx): must stay dependency-free. */
export const THEME_BOOT = `(function(){try{var t=localStorage.getItem('${THEME_KEY}');if(t==='dark'){document.documentElement.setAttribute('data-theme','dark');}}catch(e){}})();`;
