/**
 * Readability guard: every text colour of src/app/globals.css reaches WCAG AA (4.5:1) on every
 * ground it is used on, in the light theme (default) and the dark one, and no screen uses text
 * smaller than 12 px or a fixed colour that only suits one theme.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { THEME_BOOT } from '@/lib/themeBoot';

const SRC = fileURLToPath(new URL('../../src', import.meta.url));
const css = readFileSync(join(SRC, 'app/globals.css'), 'utf8');

function tokens(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const body = css.slice(start, css.indexOf('\n}', start));
  return Object.fromEntries([...body.matchAll(/--color-([a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

type Rgb = [number, number, number];
function parse(v: string): { rgb: Rgb; a: number } {
  const hex = /^#([0-9a-f]{6})$/i.exec(v);
  if (hex) return { rgb: [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)) as Rgb, a: 1 };
  const m = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/.exec(v);
  if (!m) throw new Error(`Unreadable colour ${v}`);
  return { rgb: [Number(m[1]), Number(m[2]), Number(m[3])], a: Number(m[4]) };
}
const on = (v: string, ground: Rgb): Rgb => {
  const { rgb, a } = parse(v);
  return rgb.map((c, i) => c * a + ground[i] * (1 - a)) as Rgb;
};
const lum = (c: Rgb) => {
  const [r, g, b] = c.map((x) => (x / 255 <= 0.03928 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe.each([
  ['light (default)', '@theme'],
  ['dark', ":root[data-theme='dark']"],
])('text contrast, %s', (_name, selector) => {
  const t = tokens(selector);
  const rgb = (k: string) => parse(t[k]).rgb;

  it.each(['ink', 'ink-2', 'muted', 'faint'])('%s reads on every ground', (text) => {
    for (const ground of ['canvas', 'surface', 'raised', 'sunken', 'field']) expect(ratio(rgb(text), rgb(ground)), `${text} on ${ground}`).toBeGreaterThanOrEqual(4.5);
  });

  it('sidebar text reads on the sidebar and on its active row', () => {
    for (const text of ['sidebar-ink', 'sidebar-muted']) for (const ground of ['sidebar', 'sidebar-2']) expect(ratio(rgb(text), rgb(ground)), `${text} on ${ground}`).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['accent', 'ok', 'wait', 'alert', 'info', 'na'])('%s reads as text, on its tint, and under button text', (k) => {
    for (const ground of ['canvas', 'surface']) {
      expect(ratio(rgb(k), rgb(ground)), `${k} on ${ground}`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(rgb(k), on(t[`${k}-soft`], rgb(ground))), `${k} on ${k}-soft over ${ground}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(ratio(rgb('on-solid'), rgb(k)), `on-solid on ${k}`).toBeGreaterThanOrEqual(4.5);
  });

  it('the gradient carries its button text at both ends', () => {
    for (const k of ['accent', 'accent-2']) expect(ratio(rgb('on-solid'), rgb(k)), k).toBeGreaterThanOrEqual(4.5);
  });
});

describe('screens', () => {
  const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx'));

  it('use no text under 12 px and no fixed background or text colour', () => {
    const bad: string[] = [];
    for (const f of files) {
      const code = readFileSync(join(SRC, f), 'utf8');
      for (const m of code.matchAll(/text-\[([\d.]+)px\]/g)) if (Number(m[1]) < 12) bad.push(`${f}: ${m[0]}`);
      for (const m of code.matchAll(/\b(?:bg|text)-\[#[0-9a-f]{3,8}\]/gi)) bad.push(`${f}: ${m[0]}`);
    }
    expect(bad).toEqual([]);
  });

  it('open in the light theme unless dark was chosen', () => {
    const run = (saved: string | null) => {
      const set: string[] = [];
      new Function('localStorage', 'document', THEME_BOOT)({ getItem: () => saved }, { documentElement: { setAttribute: (_: string, v: string) => set.push(v) } });
      return set;
    };
    expect(run(null)).toEqual([]);
    expect(run('light')).toEqual([]);
    expect(run('dark')).toEqual(['dark']);
  });
});
