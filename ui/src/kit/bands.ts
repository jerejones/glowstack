// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A list of colors or bands (the design's Bands): one repeat of a
// pattern, left to right, each band a color and a width in lights. What
// each action does, as the design says it:
//
//   - A handle moves the edge between two bands: this band grows and its
//     neighbor shrinks by the same number of lights, never below 1. The
//     repeat's length does not change. The pattern repeats, so the first
//     band's left edge is shared with the last band.
//   - The stepper changes this band only, so the repeat gets longer or
//     shorter. At 1 light the minus is disabled.
//   - Move left and Move right (and dragging the middle of the band) move
//     it past its neighbors, and wrap at the ends.
//   - Remove is disabled on the last band left. Add puts one after the
//     open band, in its color and of its width, or with none open after
//     the last, 6 lights wide in the last band's color. 12 is the most.
//
// Reading and writing the engine's form: a band's width is a length
// ("12 px", "0.5 m", "25 cm physical"); the editor works in lights, and
// writes back in the form the first band came in. Pure, so node --test
// runs it.

import { led, DARK } from './ledColor.ts';
import { readLength, writeLength, type LengthValue } from './quantity.ts';

export interface Band {
  color: string;
  /** Lights, at least 1. */
  width: number;
  /**
   * The engine's entry this band was read from, and its width in lights as
   * read: writing it back changes only what was edited (review 1, M4).
   * Every operation carries both with the band; a band made here has none.
   */
  raw?: Readonly<Record<string, unknown>> | undefined;
  read?: number | undefined;
}

export const MOST_BANDS = 12;
export const NEW_BAND_WIDTH = 6;

export const WORDS = {
  oneLeast: 'A band is at least 1 light',
  needsOne: 'A pattern needs one band',
  most: `${MOST_BANDS} bands is the most`,
};

export const total = (bands: readonly Band[]): number => bands.reduce((n, b) => n + b.width, 0);

/**
 * moveEdge moves the edge on one side of band `i` by `delta` lights
 * (positive is to the right): the band on the edge's left grows by
 * delta and the one on its right shrinks by it, neither below 1. `side`
 * says which edge of band i: "right" is between i and i+1, "left"
 * between i-1 and i (the first band's left edge is the last band's
 * right). The repeat's length never changes.
 */
export function moveEdge(bands: readonly Band[], i: number, side: 'left' | 'right', delta: number): Band[] {
  const n = bands.length;
  if (n < 2) return [...bands];
  const leftOf = side === 'right' ? i : (i - 1 + n) % n;
  const rightOf = (leftOf + 1) % n;
  const a = bands[leftOf] as Band;
  const b = bands[rightOf] as Band;
  const d = Math.max(1 - a.width, Math.min(b.width - 1, Math.round(delta)));
  const out = [...bands];
  out[leftOf] = { ...a, width: a.width + d };
  out[rightOf] = { ...b, width: b.width - d };
  return out;
}

/** setWidth sets one band's width, at least 1: the repeat follows. */
export function setWidth(bands: readonly Band[], i: number, width: number): Band[] {
  return bands.map((b, j) => (j === i ? { ...b, width: Math.max(1, Math.round(width)) } : b));
}

export function setColor(bands: readonly Band[], i: number, color: string): Band[] {
  return bands.map((b, j) => (j === i ? { ...b, color } : b));
}

/** move moves band i one place left (-1) or right (+1), wrapping at the ends; it gives the bands and where the band is now. */
export function move(bands: readonly Band[], i: number, dir: -1 | 1): { bands: Band[]; at: number } {
  const n = bands.length;
  if (n < 2) return { bands: [...bands], at: i };
  const to = (i + dir + n) % n;
  // Wrapping takes the band from one end to the other; the rest keep their order.
  if ((dir === 1 && i === n - 1) || (dir === -1 && i === 0)) return moveTo(bands, i, to);
  const out = [...bands];
  [out[i], out[to]] = [out[to] as Band, out[i] as Band];
  return { bands: out, at: to };
}

/** moveTo takes band `from` out and puts it at `to` (a drag of the band's middle). */
export function moveTo(bands: readonly Band[], from: number, to: number): { bands: Band[]; at: number } {
  const out = [...bands];
  const [b] = out.splice(from, 1);
  const at = Math.max(0, Math.min(out.length, to));
  out.splice(at, 0, b as Band);
  return { bands: out, at };
}

/** remove takes band i out; the last band left stays (Remove is disabled with WORDS.needsOne). */
export function remove(bands: readonly Band[], i: number): { bands: Band[]; open: number | null } {
  if (bands.length <= 1) return { bands: [...bands], open: i };
  const out = bands.filter((_, j) => j !== i);
  return { bands: out, open: Math.min(i, out.length - 1) };
}

/** add puts a band after the open one, like it; with none open, after the last, 6 wide in its color. It gives the bands and the new band's place. */
export function add(bands: readonly Band[], open: number | null): { bands: Band[]; at: number } {
  if (bands.length >= MOST_BANDS) return { bands: [...bands], at: open ?? bands.length - 1 };
  const out = [...bands];
  if (open === null || !bands[open]) {
    const last = bands[bands.length - 1];
    out.push({ color: last?.color ?? led(255, 255, 255), width: NEW_BAND_WIDTH });
    return { bands: out, at: out.length - 1 };
  }
  const b = bands[open] as Band;
  out.splice(open + 1, 0, { ...b });
  return { bands: out, at: open + 1 };
}

/** The form the engine's widths are written in: the first band's. */
export type WidthForm = Pick<LengthValue, 'px' | 'measure'>;

/**
 * readBands reads the engine's bands ([{color, width}]) as lights, at the
 * look's lights per meter, each band keeping the entry it came from, and
 * the form a band made here is written in (the first band's). A band whose
 * width cannot be read is 1 light; null when it is not a list.
 */
export function readBands(raw: unknown, perMeter: number): { bands: Band[]; form: WidthForm } | null {
  if (!Array.isArray(raw)) return null;
  let form: WidthForm | null = null;
  const bands = raw.map((e): Band => {
    const o = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>;
    const l = readLength(o['width'], perMeter);
    if (l && !form) form = { px: l.px, measure: l.measure };
    const width = Math.max(1, Math.round((l?.meters ?? 0) * perMeter));
    return { color: typeof o['color'] === 'string' ? o['color'] : DARK, width, raw: o, read: width };
  });
  return { bands, form: form ?? { px: true, measure: '' } };
}

/**
 * writeBands writes bands as the engine reads them. A band read from the
 * engine is its own entry with only what was edited changed: its color, or
 * its width, written in that band's own unit and mark. A band made here is
 * written in the form given.
 */
export function writeBands(bands: readonly Band[], perMeter: number, form: WidthForm): Record<string, unknown>[] {
  return bands.map((b) => {
    if (!b.raw) return { color: b.color, width: writeLength(b.width / perMeter, perMeter, form) };
    const out: Record<string, unknown> = { ...b.raw };
    if (b.color !== b.raw['color']) out['color'] = b.color;
    if (b.width !== b.read) {
      const own = readLength(b.raw['width'], perMeter);
      out['width'] = writeLength(b.width / perMeter, perMeter, own ? { px: own.px, measure: own.measure } : form);
    }
    return out;
  });
}

/** A list of colors with no widths is drawn as bands of one light each. */
export const fromColors = (raw: unknown): Band[] | null => (Array.isArray(raw) && raw.every((c) => typeof c === 'string') ? raw.map((c) => ({ color: c as string, width: 1 })) : null);
