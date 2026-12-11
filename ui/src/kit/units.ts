// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A length in the three units the design always shows together: meters,
// feet and lights ("3 m · 10 ft · 180 lights"). The unit a thing is set in
// comes first in a line of words, so a band, set in lights, reads
// "66 lights · 1.1 m · 3 ft 7 in". Pure, so node --test runs it.

export type Unit = 'm' | 'ft' | 'lights';

export const UNITS: readonly Unit[] = ['m', 'ft', 'lights'];

/**
 * HOME_UNIT is the unit lengths and speeds read in first on the phone and at
 * the desk (FX1, D15: feet, for a house in the US). This is the one place to
 * change it: speedWords, spokenSpeed, a length's words and its unit switch's
 * first choice all follow it. Stored values stay in meters.
 */
export const HOME_UNIT: Unit = 'ft';

/** UNITS_SHOWN is the unit switch's order: the home unit first. */
export const UNITS_SHOWN: readonly Unit[] = [HOME_UNIT, ...UNITS.filter((u) => u !== HOME_UNIT)];

/** UNIT_LABEL is a unit's name on the unit switch: a unit, never a value (FX1, D15). */
export const UNIT_LABEL: Record<Unit, string> = { m: 'm', ft: 'ft', lights: 'lights' };

const FT = 0.3048;

/** meters says a length in meters: centimeters under one meter, one decimal under ten, whole meters after. */
export function meters(m: number): string {
  if (m < 1) return `${Math.round(m * 100)} cm`;
  const v = m < 10 ? Math.round(m * 10) / 10 : Math.round(m);
  return `${v} m`;
}

/** feet says a length in feet: inches under a foot, feet and inches under six feet, whole feet after (3 m is "10 ft"). */
export function feet(m: number): string {
  const inches = Math.round(m / FT * 12);
  if (inches < 12) return `${inches} in`;
  const ft = Math.floor(inches / 12);
  const rest = inches % 12;
  if (ft >= 6) return `${Math.round(m / FT)} ft`;
  return rest ? `${ft} ft ${rest} in` : `${ft} ft`;
}

/**
 * homeFigure and homeLength say a length measured along a path (a distance, a range's end, a lap, a gap) in the
 * home unit with one decimal ("84.3 ft", or "25.7 m" were the home unit meters), the start, exactly 0, as "0 ft";
 * homeFigure without the unit, for the first end of a range ("84.3 to 106.3 ft"). Stored values stay in meters
 * (WP16, through HOME_UNIT as every length is, FX1 D15).
 */
export function homeFigure(m: number): string {
  const v = HOME_UNIT === 'ft' ? m / FT : m;
  if (Math.abs(v) < 0.05) return '0';
  return (Math.round(v * 10) / 10).toFixed(1);
}
export function homeLength(m: number): string {
  return `${homeFigure(m)} ${HOME_UNIT === 'ft' ? 'ft' : 'm'}`;
}
/** homeWhole is a length in the home unit, whole ("12 ft"): a histogram's share of a path. */
export function homeWhole(m: number): string {
  return `${Math.round(HOME_UNIT === 'ft' ? m / FT : m).toLocaleString('en-US')} ${HOME_UNIT === 'ft' ? 'ft' : 'm'}`;
}

/** lights says a count of lights: "1 light", "180 lights". */
export function lights(n: number): string {
  const v = Math.round(n);
  return `${v.toLocaleString('en-US')} ${v === 1 ? 'light' : 'lights'}`;
}

/** inUnits gives a length in meters in all three units, at a strip's lights per meter. */
export function inUnits(m: number, perMeter: number): Record<Unit, string> {
  return { m: meters(m), ft: feet(m), lights: lights(m * perMeter) };
}

/**
 * inUnit says a length in exactly the unit a switch names (FX1b, P26): feet
 * in feet ("0.3 ft", "12 ft"), meters in meters ("0.25 m"), lights in
 * lights; never inches beside a switch that says ft.
 */
export function inUnit(m: number, perMeter: number, unit: Unit): string {
  const n = (x: number, d: number) => (Math.round(x * 10 ** d) / 10 ** d).toLocaleString('en-US');
  if (unit === 'ft') return `${n(m / FT, m / FT < 10 ? 1 : 0)} ft`;
  if (unit === 'm') return `${n(m, m < 1 ? 2 : m < 10 ? 1 : 0)} m`;
  return lights(m * perMeter);
}

/** others says a length in the two units not chosen, for the smaller line under the chosen one (FX1b, P27). */
export function others(m: number, perMeter: number, unit: Unit): string {
  const all = inUnits(m, perMeter);
  return UNITS_SHOWN.filter((u) => u !== unit).map((u) => all[u]).join(' · ');
}

/** line says a length in all three, the unit it is set in first, joined with middle dots. */
export function line(m: number, perMeter: number, first: Unit): string {
  const all = inUnits(m, perMeter);
  return [first, ...UNITS.filter((u) => u !== first)].map((u) => all[u]).join(' · ');
}

/** parse reads a number typed in a unit and gives meters, or null when it is not a number above zero. */
export function parse(typed: string, unit: Unit, perMeter: number): number | null {
  const n = Number(typed.trim().replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0) return null;
  if (unit === 'm') return n;
  if (unit === 'ft') return n * FT;
  return n / perMeter;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** spoken says a length as a person would, for assistive technology: "3 meters, 10 feet, 180 lights". */
export function spoken(m: number, perMeter: number, first: Unit = 'm'): string {
  const said: Record<Unit, string> = {
    m: m < 1 ? plural(Math.round(m * 100), 'centimeter', 'centimeters') : plural(m < 10 ? Math.round(m * 10) / 10 : Math.round(m), 'meter', 'meters'),
    ft: (() => {
      const inches = Math.round((m / FT) * 12);
      if (inches < 12) return plural(inches, 'inch', 'inches');
      const ft = Math.floor(inches / 12);
      if (ft >= 6) return plural(Math.round(m / FT), 'foot', 'feet');
      const rest = inches % 12;
      return rest ? `${plural(ft, 'foot', 'feet')} ${plural(rest, 'inch', 'inches')}` : plural(ft, 'foot', 'feet');
    })(),
    lights: lights(m * perMeter),
  };
  return [first, ...UNITS.filter((u) => u !== first)].map((u) => said[u]).join(', ');
}

/**
 * sig keeps a number to two significant digits, so a slow speed is never
 * rounded to zero and a fast one carries no false precision (FX1, D1).
 */
export function sig(n: number, digits = 2): number {
  if (n === 0 || !Number.isFinite(n)) return 0;
  const k = 10 ** (digits - 1 - Math.floor(Math.log10(Math.abs(n))));
  return Math.round(n * k) / k;
}

const IN = 0.0254;

/**
 * speedWords says how fast, in the units the phone uses (FX1, D15: feet
 * for a house in the US): "Stopped", "0.42 ft/s", "16 ft/s", or, for a
 * crawl slower than a twentieth of a foot a second, "1 in every 12 s".
 * The one place a speed is put in words: the direction is the caller's.
 * Stored values stay in meters; this is only how they read.
 */
export function speedWords(mps: number): string {
  const v = Math.abs(mps);
  if (v === 0) return 'Stopped';
  if (HOME_UNIT === 'm') return v >= 0.01 ? `${sig(v).toLocaleString('en-US')} m/s` : `1 cm every ${Math.max(2, Math.round(0.01 / v)).toLocaleString('en-US')} s`;
  const fps = v / FT;
  if (fps >= 0.05) return `${sig(fps).toLocaleString('en-US')} ft/s`;
  return `1 in every ${Math.max(2, Math.round(IN / v)).toLocaleString('en-US')} s`;
}

/** spokenSpeed says a speed as a person would, with its direction: "0.42 feet a second, forward", "1 inch every 12 seconds, forward", or "Stopped". */
export function spokenSpeed(v: number, toward: readonly [string, string]): string {
  if (v === 0) return 'Stopped';
  const a = Math.abs(v);
  const fps = a / FT;
  const way = v < 0 ? toward[0] : toward[1];
  if (HOME_UNIT === 'm') {
    if (a >= 0.01) {
      const n = sig(a);
      return `${n.toLocaleString('en-US')} ${n === 1 ? 'meter' : 'meters'} a second, ${way}`;
    }
    return `1 centimeter every ${Math.max(2, Math.round(0.01 / a)).toLocaleString('en-US')} seconds, ${way}`;
  }
  if (fps >= 0.05) {
    const n = sig(fps);
    return `${n.toLocaleString('en-US')} ${n === 1 ? 'foot' : 'feet'} a second, ${way}`;
  }
  return `1 inch every ${Math.max(2, Math.round(IN / a)).toLocaleString('en-US')} seconds, ${way}`;
}

/** seedOf reads a typed seed: a whole number from 0 to 65535, written in up to five digits; anything else is none yet. */
export function seedOf(typed: string): number | null {
  const t = typed.trim();
  if (!/^\d{1,5}$/.test(t)) return null;
  const v = Number(t);
  return v <= 65535 ? v : null;
}

/** UNIT_WORD names a unit in a sentence: "Type it in feet". */
export const UNIT_WORD: Record<Unit, string> = { m: 'meters', ft: 'feet', lights: 'lights' };

/** typedDecimal says whether a length typed in a unit takes a decimal point: meters and feet do, lights are whole (the phone's keyboard for it). */
export function typedDecimal(unit: Unit): boolean {
  return unit !== 'lights';
}

/** readLength reads a length typed in a unit, within its least and most (meters): the length in meters, or what is wrong, in that unit's words. */
export function readLength(typed: string, unit: Unit, perMeter: number, min: number, max: number): { value: number } | { error: string } {
  const m = parse(typed, unit, perMeter);
  if (m === null) return { error: `Type a length in ${UNIT_WORD[unit]}` };
  if (m < min || m > max) return { error: `Between ${inUnits(min, perMeter)[unit]} and ${inUnits(max, perMeter)[unit]}` };
  return { value: m };
}

/** readWhole reads a stepper's typed number: a whole number within its least and most, or what is wrong. */
export function readWhole(typed: string, min: number, max: number): { value: number } | { error: string } {
  const t = typed.trim();
  const n = Number(t);
  if (!/^\d+$/.test(t)) return { error: 'Type a whole number' };
  if (n < min || n > max) return { error: Number.isFinite(max) ? `From ${min} to ${max}` : `${min} or more` };
  return { value: n };
}

/**
 * stepLimits is a stepper's state at its value: each button off at its
 * limit, and the one line under it, which says why the stepper or a
 * button is off (the stepper's own reason first, then the limit's).
 */
export function stepLimits(value: number, min: number, max: number, reason: string | null, minReason?: string, maxReason?: string): { atMin: boolean; atMax: boolean; lessWhy: string | null; moreWhy: string | null; line: string | null } {
  const atMin = value <= min;
  const atMax = value >= max;
  return {
    atMin,
    atMax,
    lessWhy: atMin ? (minReason ?? 'At the least') : null,
    moreWhy: atMax ? (maxReason ?? 'At the most') : null,
    line: reason ?? (atMin ? (minReason ?? null) : atMax ? (maxReason ?? null) : null),
  };
}

// The range controls' sums (Slider, BrightnessStrip).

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
