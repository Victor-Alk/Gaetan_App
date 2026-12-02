'use client';
/**
 * Dark ("Nuit", the default) or light ("Jour") theme, kept in this browser. The choice is applied
 * before the first paint by the small script in layout.tsx, so the page never flashes.
 */
import { useCallback, useEffect, useState } from 'react';
import { THEME_KEY, type Theme } from './themeBoot';

export type { Theme };

function current(): Theme {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

export function useTheme(): { theme: Theme; setTheme: (t: Theme) => void } {
  const [theme, set] = useState<Theme>('dark');
  useEffect(() => set(current()), []);
  const setTheme = useCallback((t: Theme) => {
    if (t === 'light') document.documentElement.setAttribute('data-theme', 'light');
    else document.documentElement.removeAttribute('data-theme');
    try {
      localStorage.setItem(THEME_KEY, t);
    } catch {
      // storage blocked: the choice lasts for this page only
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'light' ? '#f3f5f8' : '#070b13');
    set(t);
  }, []);
  return { theme, setTheme };
}
