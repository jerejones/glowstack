// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Colors as numbers, and WCAG 2 contrast between them. Pure functions,
// used by the token specimen in the page and by the token tests and
// style rules in ui/tools.

/** An sRGB color with alpha, each channel 0 to 255, alpha 0 to 1. */
export interface RGBA {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** parseColor reads #rgb, #rgba, #rrggbb, #rrggbbaa, rgb() and rgba(), or returns null. */
export function parseColor(value: string): RGBA | null {
  const v = value.trim().toLowerCase();
  let m = /^#([0-9a-f]{3,8})$/.exec(v);
  if (m?.[1] && [3, 4, 6, 8].includes(m[1].length)) {
    const h = m[1].length <= 4 ? [...m[1]].map((c) => c + c).join('') : m[1];
    const n = (k: number) => parseInt(h.slice(k, k + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 };
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*(?:[,/]\s*([\d.]+)(%?))?\s*\)$/.exec(v);
  if (m?.[1] && m[2] && m[3]) {
    const a = m[4] === undefined ? 1 : Number(m[4]) / (m[5] ? 100 : 1);
    return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a };
  }
  if (v === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  return null;
}

/** over composites a color over an opaque background. */
export function over(top: RGBA, under: RGBA): RGBA {
  const mix = (t: number, u: number) => t * top.a + u * (1 - top.a);
  return { r: mix(top.r, under.r), g: mix(top.g, under.g), b: mix(top.b, under.b), a: 1 };
}

/** luminance is WCAG 2's relative luminance of an opaque color. */
export function luminance(c: RGBA): number {
  const lin = (x: number) => {
    const s = x / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}

/** contrast is WCAG 2's contrast ratio between two opaque colors. */
export function contrast(a: RGBA, b: RGBA): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * cssColor writes a color that comes from data (a look's own colors, a
 * swatch, a thumbnail's dots) as CSS. It is the one place outside
 * tokens.css that writes a color function (ui/tools/style.ts). Pass the
 * result to a stylesheet through a custom property:
 *
 *   <span className={s.swatch} style={{ '--swatch': cssColor(r, g, b) }} />
 *   .swatch { background: var(--swatch); }
 *
 * Channels are 0 to 255 and are rounded and clamped; alpha is 0 to 1.
 */
export function cssColor(r: number, g: number, b: number, a = 1): string {
  const ch = (x: number) => Math.min(255, Math.max(0, Math.round(x)));
  const alpha = Math.min(1, Math.max(0, a));
  return alpha === 1 ? `rgb(${ch(r)} ${ch(g)} ${ch(b)})` : `rgb(${ch(r)} ${ch(g)} ${ch(b)} / ${alpha})`;
}
