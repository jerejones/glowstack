// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Eyes up (slice P6b), as data: which of a look's settings is its speed,
// and what a drag anywhere on the screen does. Up and down is brightness;
// left and right is speed. A drag moves one of the two, chosen by the way
// it first moves, so a finger that drifts sideways while dimming does not
// change the speed too. Pure, so node --test runs it (eyesup.test.ts).
//
// "Speed" is the look's main rate, whatever its pattern calls it (E2b, as
// landed: every look that has one gets it here):
//
//   speed   a speed in meters a second, either way: right is forward, and
//           a drag goes through zero to backward with no step
//   up      a rate (a show's rate, Noise's evolve, Burst's rate): right is more
//   down    a duration (Breathe's period, Sparkle's decay): right is shorter,
//           so right is still faster
//
// Sparkle's decay and Burst's rate decide when random events happen, so
// they go to the house when the drag ends (releaseOnly, review 1 of WP5);
// every other one goes as it moves.

import type { Setting } from '../api/types.gen.ts';
import type { Adapter, Effect } from '../kit/press.ts';
import { read, releaseOnly, rowFor, scale, speedAt, speedPos, speedScale, type Row } from '../kit/settings.ts';
import { speedWords } from '../kit/units.ts';
import { round, writeDuration, writeRate, writeSpeed } from '../kit/quantity.ts';

export type RateKind = 'speed' | 'up' | 'down';

export interface MainRate {
  key: string;
  kind: RateKind;
  /** It goes to the house when the drag ends, not as it moves. */
  release: boolean;
  row: Row;
}

const UP = new Set(['rate', 'evolve']);
const DOWN = new Set(['period', 'decay']);

function kindOf(s: Setting): RateKind | null {
  if (s.type === 'speed') return 'speed';
  const last = s.name.slice(s.name.lastIndexOf('.') + 1);
  if (UP.has(last) && (s.type === 'rate' || s.type === 'number')) return 'up';
  if (DOWN.has(last) && s.type === 'duration') return 'down';
  return null;
}

const depth = (name: string) => name.split('.').length;

/**
 * mainRate is the setting Eyes up's left and right change: the first of
 * the look's main settings that is a rate of some kind, else its pattern's
 * own speed (or a part's, the shallowest first), else its rate, evolve,
 * period or decay. Null for a look with none (a still color).
 */
export function mainRate(main: readonly string[] | null | undefined, schema: readonly Setting[]): MainRate | null {
  const byName = new Map(schema.map((s) => [s.name, s]));
  const pick = (s: Setting | undefined): MainRate | null => {
    if (!s) return null;
    const kind = kindOf(s);
    if (!kind) return null;
    const row = rowFor(s);
    return { key: s.name, kind, release: releaseOnly(row, schema), row };
  };
  for (const name of main ?? []) {
    const r = pick(byName.get(name));
    if (r) return r;
  }
  // The common settings (fades) are never a rate. The shallowest first (a show's own rate before
  // a cue's speed), and at one depth a speed first (Burst's speed before its rate).
  const rank = (x: Setting) => depth(x.name) * 2 + (x.type === 'speed' ? 0 : 1);
  const own = [...schema].filter((x) => kindOf(x)).sort((a, b) => rank(a) - rank(b));
  return pick(own[0]);
}

/**
 * rateValue reads the rate's value now, in its unit (m/s, each second,
 * seconds), at the look's lights per meter: a speed set in lights ("1 px/8s")
 * is meters a second only through it, as Adjust reads it (FX1, D1).
 */
export function rateValue(r: MainRate, values: Readonly<Record<string, unknown>>, schema: readonly Setting[], perMeter: number): number | null {
  const v = read(r.row, values, schema, perMeter);
  return v.kind === 'number' ? v.value : null;
}

/** writeRateValue writes a value in its unit as the engine takes it ("0.6 m/s", "2 s", "1.5 /s"). */
export function writeRateValue(r: MainRate, x: number): unknown {
  if (r.kind === 'speed') return writeSpeed(x);
  if (r.row.measure === 'duration') return writeDuration(x);
  if (r.row.measure === 'rate') return writeRate(x);
  return round(x, 3);
}

/** The bounds a drag keeps to: a speed's either way (E2b's ±25 m/s, a firework's ±250), else the slider's own. */
export function rateBounds(r: MainRate, start: number): { min: number; max: number } {
  if (r.kind === 'speed') {
    const cap = Math.abs(start) > 25 ? 250 : 25;
    return { min: -cap, max: cap };
  }
  const s = scale(r.row, start);
  // A duration that reaches 0 jumps (Breathe's period at 0 is full on): never to 0.
  const min = r.kind === 'down' ? Math.max(s.min, 0.05) : Math.max(s.min, 0);
  return { min, max: Math.max(s.max, min) };
}

/**
 * rateAt is the value a horizontal drag gives: `frac` is how far the
 * finger has gone across the screen since the drag began (-1 to 1, right
 * positive). A speed moves along the speed slider's curve, half of it for the whole width, so a
 * small speed is set finely and a large one can still reach the end; it
 * goes through zero. A rate or duration is scaled: four times for a whole
 * width, which never reaches zero.
 */
export function rateAt(r: MainRate, start: number, frac: number): number {
  const { min, max } = rateBounds(r, start);
  const clamp = (x: number) => Math.min(max, Math.max(min, x));
  if (r.kind === 'speed') {
    // Along the speed slider's curve, for the span the drag began with: a whole width is half the slider (Stopped to an end)
    // and a slow look moves slowly at first, as on Adjust (FX1, D1).
    const span = speedScale(start).max;
    return clamp(speedAt(Math.min(1, Math.max(-1, speedPos(start, span) + frac)), span));
  }
  const from = start > 0 ? start : r.kind === 'up' ? Math.max(min, 0.1) : Math.max(min, 1);
  const k = 4 ** frac;
  const x = clamp(r.kind === 'up' ? from * k : from / k);
  return round(x, x < 1 ? 3 : 2);
}

/** brightnessAt is the percent a vertical drag gives: the whole height is the whole range; up is brighter. */
export function brightnessAt(start: number, upFrac: number): number {
  return Math.round(Math.min(100, Math.max(0, start + upFrac * 100)));
}

/** Which way a drag goes, decided once it has moved this far (px), and then kept. */
export const DECIDE_PX = 10;

/** axisOf decides a drag's axis from how far it has moved, or null while it is still too short to say. */
export function axisOf(dx: number, dy: number): 'x' | 'y' | null {
  if (Math.hypot(dx, dy) < DECIDE_PX) return null;
  return Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
}

/** A key's step: brightness by 5 points; a speed by a tenth of its slider's span, a rate by a quarter more or less. */
export function stepRate(r: MainRate, start: number, dir: 1 | -1): number {
  if (r.kind === 'speed') return rateAt(r, start, dir * 0.1);
  return rateAt(r, start, dir * 0.16);
}

/** rateWords says the rate as the screen shows it: "0.6 m/s", "2 s", "1.5 each second". */
export function rateWords(r: MainRate, x: number): string {
  if (r.kind === 'speed') return speedWords(x);
  return scale(r.row, x).words(x);
}

/** rateLine is the line under it: which way right is. */
export function rateLine(r: MainRate, x: number): string {
  if (r.kind === 'speed') return x < 0 ? 'Moving backward. Right is forward' : 'Right is forward';
  return 'Right is faster';
}

/**
 * problemLine is what Eyes up's large line says in place of its
 * instructions (WP6 review 1, S1): the brightness's refusal, unconfirmed
 * or restart, else the rate's; null when every change took.
 */
export function problemLine(errors: Readonly<Record<string, string>>, rateKey: string | null): string | null {
  return errors.brightness ?? (rateKey === null ? undefined : errors[rateKey]) ?? null;
}

/** What Eyes up's surface gives its adapter, read when the press begins: its size, the values it starts from, and its speed, if any. */
export interface EyesCtx {
  start: () => { w: number; h: number; bright: number; rate: number | null; meta: MainRate | null };
}

/** A drag on the surface, in its press: where it began, the values then, and its axis once decided. */
export interface EyesDrag {
  x: number;
  y: number;
  w: number;
  h: number;
  bright: number;
  rate: number | null;
  meta: MainRate | null;
  axis: 'x' | 'y' | null;
}

/**
 * eyesAdapter is Eyes up's surface as the press's adapter (press.ts, decision 29): one press feeds two
 * settings, brightness (0, up and down) and speed (1, side to side), chosen once the drag has gone far
 * enough to say which (axisOf); both end with the press, before the axis is decided as much as after.
 * A drag that is decided captures the pointer and is no arrow's press ('dragged', drawn by the screen).
 */
export const eyesAdapter: Adapter<EyesDrag, EyesCtx> = {
  down(d, ctx) {
    if (d.button > 0) return null;
    const s = ctx.start();
    return [{ x: d.x, y: d.y, w: Math.max(1, s.w), h: Math.max(1, s.h), bright: s.bright, rate: s.rate, meta: s.meta, axis: null }, []];
  },
  on(g, e) {
    if (e.type === 'touchmove') return [g, []];
    const end = e.type === 'up';
    const dx = e.x - g.x;
    const dy = e.y - g.y;
    const out: Effect[] = [];
    let s = g;
    if (!s.axis) {
      const axis = axisOf(dx, dy);
      if (axis) {
        s = { ...s, axis };
        out.push({ do: 'capture' }, { do: 'view', view: 'dragged' });
      }
    }
    if (s.axis === 'y') out.push({ do: 'give', to: 0, value: brightnessAt(s.bright, -dy / s.h), end });
    else if (s.axis === 'x' && s.meta && s.rate !== null) out.push({ do: 'give', to: 1, value: rateAt(s.meta, s.rate, dx / s.w), end });
    return [s, out];
  },
};
