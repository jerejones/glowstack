// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The arithmetic of a slider, kept apart so node --test runs it: where a
// value sits along the track, and what part of the track a signed slider
// (speed) fills, from its zero mark to the thumb.

/** fraction is where a value sits between min and max, from 0 to 1, clamped. */
export function fraction(value: number, min: number, max: number): number {
  if (!(max > min) || !Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, (value - min) / (max - min)));
}

/**
 * filled is the part of the track to fill, as two fractions: from the
 * start to the thumb, or, when the slider is signed, from its zero to the
 * thumb on whichever side the thumb is.
 */
export function filled(value: number, min: number, max: number, signed: boolean): { lo: number; hi: number; zero: number } {
  const at = fraction(value, min, max);
  if (!signed) return { lo: 0, hi: at, zero: 0 };
  const zero = fraction(0, min, max);
  return { lo: Math.min(zero, at), hi: Math.max(zero, at), zero };
}

/** snap rounds a value to its step, from min, and keeps it in range. */
export function snap(value: number, min: number, max: number, step: number): number {
  const v = step > 0 ? min + Math.round((value - min) / step) * step : value;
  // a step like 0.1 leaves 0.30000000000000004; keep the step's own decimals
  const places = step > 0 && !Number.isInteger(step) ? (String(step).split('.')[1]?.length ?? 0) : 0;
  return Math.min(max, Math.max(min, Number(v.toFixed(places))));
}

/**
 * valueAt is the value under a point on a slider: x and the input's left
 * edge and width in page pixels, its end padding and its thumb's size. The
 * thumb's center runs from pad + thumb/2 to width − pad − thumb/2, so a
 * point there is the slider's least or most value; beyond, it is clamped.
 */
export function valueAt(x: number, box: { left: number; width: number; pad: number; thumb: number }, min: number, max: number, step: number): number {
  const run = box.width - 2 * box.pad - box.thumb;
  const f = run > 0 ? (x - box.left - box.pad - box.thumb / 2) / run : 0;
  return snap(min + Math.min(1, Math.max(0, f)) * (max - min), min, max, step);
}

/**
 * spokenPercent says a brightness as a person would: "60 percent", and while the power supply holds the lights
 * back, "60 percent, held back by the power supply", with what the house shows when that is known (shows: "shows
 * 48%", the power topic's figure).
 */
export function spokenPercent(pct: number, limited = false, shows?: string): string {
  return limited ? `${pct} percent, held back by the power supply${shows ? `: ${shows}` : ''}` : `${pct} percent`;
}

/**
 * shiftStep is a brightness strip's Shift and an arrow (the design's desk keys, D3a): a tenth of its range, down for
 * Left and Down, up for Right and Up, clamped; null for any other key (a plain arrow is the native input's own step).
 */
export function shiftStep(key: { key: string; shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean }, value: number, min: number, max: number): number | null {
  if (!key.shiftKey || key.ctrlKey || key.altKey || key.metaKey) return null;
  const dir = key.key === 'ArrowRight' || key.key === 'ArrowUp' ? 1 : key.key === 'ArrowLeft' || key.key === 'ArrowDown' ? -1 : 0;
  if (!dir) return null;
  return Math.min(max, Math.max(min, value + (dir * (max - min)) / 10));
}
