// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A color as the lights make it: red, green and blue, and an amount of
// the white LED (the W). The engine writes it "#rrggbb" or "#rrggbb/ww"
// (internal/units/color.go); a color with no W leaves the white LED to the
// look's White LED setting, so 0% warm white is written with none.
//
// Also here: where a color sits on the wheel (around is the hue, from red
// at the top going clockwise; toward the middle is paler; there is no
// brightness, which belongs to the look), and the rule that names a color
// in words (docs/design.md, "Naming a color"). Pure, so node --test runs it.

export type RGB = readonly [number, number, number];

export interface LedColor {
  rgb: RGB;
  /** The white LED, 0 to 255; null when the color leaves it to the look. */
  w: number | null;
}

const hex2 = (n: number) => Math.min(255, Math.max(0, Math.round(n))).toString(16).padStart(2, '0');

/** parseLed reads "#rrggbb", "#rgb", "#rrggbb/ww" or "#rrggbbww", or gives null. */
export function parseLed(s: unknown): LedColor | null {
  if (typeof s !== 'string') return null;
  const t = s.trim().toLowerCase();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(t);
  const m = short ? null : /^#([0-9a-f]{6})(?:\/([0-9a-f]{2})|([0-9a-f]{2}))?$/.exec(t);
  if (!short && !m) return null;
  const h = short ? short.slice(1).map((c) => c + c).join('') : (m?.[1] as string);
  const w = m?.[2] ?? m?.[3];
  return { rgb: [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)], w: w === undefined ? null : parseInt(w, 16) };
}

/** formatLed writes a color as the engine reads it; a W of 0 or none is left out. */
export function formatLed(c: LedColor): string {
  const base = '#' + c.rgb.map(hex2).join('');
  return c.w ? `${base}/${hex2(c.w)}` : base;
}

/**
 * led writes a color the engine reads from its channels: led(255, 96, 0)
 * is "#ff6000", led(0, 0, 0, 255) the white LED alone. Source writes a
 * light's color this way, never as a hex string, which the style rules
 * keep for tokens.css (ui/tools/style.ts).
 */
export function led(r: number, g: number, b: number, w: number | null = null): string {
  return formatLed({ rgb: [r, g, b], w });
}

/** A light with nothing on: the engine's dark. */
export const DARK = led(0, 0, 0);

/** The warm ivory a screen draws for the white LED (it can only approximate it). */
export const WARM: RGB = [255, 217, 168];

/**
 * onScreen is the color a screen draws for a light: its red, green and
 * blue, with the white LED's warm ivory added by its amount.
 */
export function onScreen(c: LedColor): RGB {
  const k = (c.w ?? 0) / 255;
  return [0, 1, 2].map((i) => Math.min(255, (c.rgb[i] as number) + WARM[i]! * k)) as unknown as RGB;
}

/** warmPercent is the white LED's amount in whole percent. */
export function warmPercent(c: LedColor): number {
  return Math.round(((c.w ?? 0) / 255) * 100);
}

/** withWarm sets the white LED's amount in percent; 0 leaves it to the look. */
export function withWarm(c: LedColor, pct: number): LedColor {
  const p = Math.min(100, Math.max(0, pct));
  return { rgb: c.rgb, w: p === 0 ? null : Math.round((p / 100) * 255) };
}

/** A point on the wheel: hue in degrees clockwise from red at the top, and how strong the color is (1 at the rim, 0 white in the middle). */
export interface WheelPoint {
  hue: number;
  sat: number;
}

/** fromWheel gives the color at a point on the wheel, at full value. */
export function fromWheel(p: WheelPoint): RGB {
  const h = (((p.hue % 360) + 360) % 360) / 60;
  const s = Math.min(1, Math.max(0, p.sat));
  const f = h - Math.floor(h);
  const q = 1 - s * f;
  const t = 1 - s * (1 - f);
  const lo = 1 - s;
  const sector = [
    [1, t, lo],
    [q, 1, lo],
    [lo, 1, t],
    [lo, q, 1],
    [t, lo, 1],
    [1, lo, q],
  ][Math.floor(h) % 6] as [number, number, number];
  return sector.map((x) => Math.round(x * 255)) as unknown as RGB;
}

/** hsv gives a color's hue (degrees), strength (0 to 1) and value (0 to 1). */
export function hsv(rgb: RGB): { hue: number; sat: number; val: number } {
  const [r, g, b] = rgb.map((x) => x / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let hue = 0;
  if (d > 0) {
    if (max === r) hue = 60 * (((g - b) / d) % 6);
    else if (max === g) hue = 60 * ((b - r) / d + 2);
    else hue = 60 * ((r - g) / d + 4);
  }
  return { hue: (hue + 360) % 360, sat: max === 0 ? 0 : d / max, val: max };
}

/** toWheel is where a color sits on the wheel (its brightness dropped). */
export function toWheel(rgb: RGB): WheelPoint {
  const { hue, sat } = hsv(rgb);
  return { hue, sat };
}

/**
 * The hue names, each from the degree it starts at, going around from red.
 * Twelve, the way a person names a light from across the street.
 */
const HUES: readonly [number, string][] = [
  [0, 'red'],
  [12, 'orange'],
  [35, 'amber'],
  [48, 'yellow'],
  [68, 'lime'],
  [90, 'green'],
  [150, 'teal'],
  [172, 'cyan'],
  [195, 'sky blue'],
  [215, 'blue'],
  [250, 'purple'],
  [285, 'magenta'],
  [320, 'pink'],
  [345, 'red'],
];

/** hueName names a hue in degrees. */
export function hueName(hue: number): string {
  const h = ((hue % 360) + 360) % 360;
  let name = 'red';
  for (const [from, n] of HUES) if (h >= from) name = n;
  return name;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * colorName names the red, green and blue of a color, by this rule:
 *
 *   - no light at all is "Dark"; equal red, green and blue is "White"
 *     (or "Gray" when it is dim)
 *   - otherwise the hue's name (hueName), then how strong it is:
 *     80% and over is the name alone ("Orange"), 45% to 80% is
 *     "Orange, a little pale", 12% to 45% is "Pale orange", and under 12%
 *     is "White"
 *   - a color under 35% of full value is "Dark …" ("Dark red")
 *
 * The white LED is said apart (colorWords).
 */
export function colorName(rgb: RGB): string {
  const { hue, sat, val } = hsv(rgb);
  if (val < 0.04) return 'Dark';
  if (sat < 0.12) return val < 0.35 ? 'Gray' : 'White';
  const n = hueName(hue);
  const strong = sat >= 0.8 ? cap(n) : sat >= 0.45 ? `${cap(n)}, a little pale` : `Pale ${n}`;
  return val < 0.35 ? `Dark ${strong.charAt(0).toLowerCase()}${strong.slice(1)}` : strong;
}

/** A swatch's color and its name: a color that matches one is called by it. */
export interface Named {
  value: string;
  name: string;
}

/** same says whether two written colors are the same light. */
export function sameColor(a: string, b: string): boolean {
  const x = parseLed(a);
  const y = parseLed(b);
  return !!x && !!y && formatLed(x) === formatLed(y);
}

/**
 * colorWords says a color in words, as the color sheet writes it: the
 * name of its red, green and blue (or a swatch's name for a color that
 * is one), then the white LED: "Red + 10% warm white". A color that is
 * only the white LED is "Warm white", or "60% warm white".
 */
export function colorWords(c: LedColor, swatches: readonly Named[] = []): string {
  const written = formatLed(c);
  const sw = swatches.find((s) => sameColor(s.value, written));
  if (sw) return sw.name;
  const pct = warmPercent(c);
  const dark = c.rgb.every((x) => x === 0);
  if (dark) return pct === 0 ? 'Dark' : pct === 100 ? 'Warm white' : `${pct}% warm white`;
  const name = colorName(c.rgb);
  return pct === 0 ? name : `${name} + ${pct}% warm white`;
}

/** usesWhite says whether a color uses the white LED: the W. */
export function usesWhite(c: LedColor): boolean {
  return (c.w ?? 0) > 0;
}
