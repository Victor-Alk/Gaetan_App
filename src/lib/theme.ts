'use client';
/**
 * Light ("Jour", the default) or dark ("Nuit") theme, kept in this browser. The choice is applied
 * before the first paint by the small script in layout.tsx, so the page never flashes.
 */
import { useCallback, useEffect, useState } from 'react';
import { THEME_KEY, type Theme } from './themeBoot';

export type { Theme };

function current(): Theme {
  if (typeof document === 'undefined') return 'light';
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

export function useTheme(): { theme: Theme; setTheme: (t: Theme) => void } {
  const [theme, set] = useState<Theme>('light');
  useEffect(() => set(current()), []);
  const setTheme = useCallback((t: Theme) => {
    if (t === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
    else document.documentElement.removeAttribute('data-theme');
    try {
      localStorage.setItem(THEME_KEY, t);
    } catch {
      // storage blocked: the choice lasts for this page only
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'dark' ? '#141d2e' : '#f4f6f9');
    set(t);
  }, []);
  return { theme, setTheme };
}
