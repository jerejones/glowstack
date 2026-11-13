// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The engine's quantities, read and written as it reads and writes them
// (internal/units/quantity.go, internal/render/params.go): "0.5 m",
// "20 px", "3 ft", "1 px/8s", "250 ms", "2 /s", "0.5 /m/s", "90 deg",
// "50%". A value is read into plain units (meters, meters a second,
// seconds, events a second, events per meter a second, degrees, 0 to 1),
// and written back in the form it came in where that matters: a length
// set in lights stays in lights ("18 px"), and a length marked flow or
// physical keeps its mark. Pure, so node --test runs it.
//
// `perMeter` is the look's lights per meter, which a length in lights
// ("px") needs to be said in meters.

const LENGTH: Record<string, number> = { m: 1, cm: 0.01, mm: 0.001, ft: 0.3048, in: 0.0254 };
const TIME: Record<string, number> = { ms: 0.001, s: 1, min: 60, h: 3600 };

/** num reads a decimal or a fraction ("1/60"), or gives null. */
function num(s: string): number | null {
  const t = s.trim();
  if (t === '') return null;
  const [a, b, ...rest] = t.split('/');
  if (rest.length) return null;
  const n = Number(a?.trim());
  if (b === undefined) return Number.isFinite(n) && /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t) ? n : null;
  const d = Number(b.trim());
  return Number.isFinite(n) && Number.isFinite(d) && d !== 0 ? n / d : null;
}

/** split cuts "1/60 m" or "20px" or "2 /s" into its number and its unit, as units.splitNumber does. */
export function split(s: string): { num: string; unit: string } {
  const t = s.trim();
  for (let i = 0; i < t.length; i++) {
    const c = t[i] as string;
    if (/[a-zA-Z°%]/.test(c)) {
      const exp = (c === 'e' || c === 'E') && i > 0 && /[\d.]/.test(t[i - 1] as string) && /^[-+]?\d/.test(t.slice(i + 1));
      if (exp) continue;
      return fixSlash(t.slice(0, i).trim(), t.slice(i).trim());
    }
    if (c === ' ') {
      const rest = t.slice(i).trim();
      if (rest !== '' && !/[\d.]/.test(rest[0] as string)) return fixSlash(t.slice(0, i).trim(), rest);
    }
  }
  return { num: t, unit: '' };
}

/** fixSlash moves a slash the number ends with ("2/" of "2/s") to the front of the unit. */
function fixSlash(n: string, unit: string): { num: string; unit: string } {
  return n.endsWith('/') ? { num: n.slice(0, -1).trim(), unit: n.slice(-1) + unit } : { num: n, unit };
}

/** per reads a time unit with an optional count ("8s", "min") as seconds, or null. */
function per(s: string): number | null {
  const { num: n, unit } = split(s);
  const k = n === '' ? 1 : num(n);
  const f = TIME[unit];
  return k !== null && k > 0 && f !== undefined ? k * f : null;
}

/** A length, and the form it was written in. */
export interface LengthValue {
  meters: number;
  /** It was set in lights. */
  px: boolean;
  /** Its mark, kept when it is written back. */
  measure: '' | 'flow' | 'physical';
}

/** readLength reads a length ("0.5 m", "20 px", "25 cm physical", 0, {value, measure}), or gives null. */
export function readLength(x: unknown, perMeter: number): LengthValue | null {
  let measure: LengthValue['measure'] = '';
  let v = x;
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = v as { value?: unknown; measure?: unknown };
    if (o.measure === 'flow' || o.measure === 'physical') measure = o.measure;
    v = o.value;
  }
  if (typeof v === 'number') return v === 0 ? { meters: 0, px: false, measure } : null;
  if (typeof v !== 'string') return null;
  let s = v.trim();
  for (const m of ['flow', 'physical'] as const) {
    if (s.endsWith(' ' + m)) {
      s = s.slice(0, -m.length - 1);
      measure = m;
    }
  }
  const { num: n, unit } = split(s);
  const k = num(n);
  if (k === null) return null;
  if (unit === 'px') return { meters: k / perMeter, px: true, measure };
  if (unit === '' && k === 0) return { meters: 0, px: false, measure };
  const f = LENGTH[unit];
  return f === undefined ? null : { meters: k * f, px: false, measure };
}

/** round keeps a number short: up to `places` decimals, no trailing zeros. */
export function round(n: number, places = 3): number {
  const k = 10 ** places;
  return Math.round(n * k) / k;
}

/** writeLength writes a length in the form it came in: lights stay lights (whole), meters stay meters; its mark is kept. */
export function writeLength(meters: number, perMeter: number, like: Pick<LengthValue, 'px' | 'measure'> = { px: false, measure: '' }): string {
  const body = like.px ? `${Math.max(0, Math.round(meters * perMeter))} px` : `${round(meters)} m`;
  return like.measure ? `${body} ${like.measure}` : body;
}

/** readSpeed reads a speed as meters a second ("0.02 m/s", "1 px/8s", "-3 ft/min", 0), or null. */
export function readSpeed(x: unknown, perMeter: number): number | null {
  if (typeof x === 'number') return x === 0 ? 0 : null;
  if (typeof x !== 'string') return null;
  const { num: n, unit } = split(x);
  const k = num(n);
  if (k === null) return null;
  if (unit === '' && k === 0) return 0;
  const cut = unit.indexOf('/');
  if (cut < 0) return null;
  const t = per(unit.slice(cut + 1));
  const lu = unit.slice(0, cut).trim();
  if (t === null) return null;
  if (lu === 'px') return k / t / perMeter;
  const f = LENGTH[lu];
  return f === undefined ? null : (k * f) / t;
}

export const writeSpeed = (mps: number): string => `${round(mps)} m/s`;

/** readDuration reads a duration as seconds ("250 ms", "5 s", "2 min", "1m30s", 0), or null. */
export function readDuration(x: unknown): number | null {
  if (typeof x === 'number') return x === 0 ? 0 : null;
  if (typeof x !== 'string') return null;
  const { num: n, unit } = split(x);
  const k = num(n);
  if (k !== null) {
    if (unit === '' && k === 0) return 0;
    const f = TIME[unit];
    if (f !== undefined) return k >= 0 ? k * f : null;
  }
  // Go's own form, which the engine also takes: "1h30m", "1.5s", "300ms".
  const go = x.replace(/\s+/g, '');
  if (!/^(\d+(\.\d+)?(h|m|s|ms|us|µs|ns))+$/.test(go)) return null;
  let total = 0;
  for (const m of go.matchAll(/(\d+(?:\.\d+)?)(h|ms|m|s|us|µs|ns)/g)) {
    const unitSec: Record<string, number> = { h: 3600, m: 60, s: 1, ms: 1e-3, us: 1e-6, µs: 1e-6, ns: 1e-9 };
    total += Number(m[1]) * (unitSec[m[2] as string] as number);
  }
  return total;
}

/** writeDuration writes seconds as the engine does: milliseconds under a second, else seconds. */
export function writeDuration(sec: number): string {
  if (sec <= 0) return '0 s';
  if (sec < 1) return `${Math.round(sec * 1000)} ms`;
  return `${round(sec, 2)} s`;
}

/** readRate reads events a second ("2 /s", "30 /min", 0), or null. */
export function readRate(x: unknown): number | null {
  if (typeof x === 'number') return x === 0 ? 0 : null;
  if (typeof x !== 'string') return null;
  const { num: n, unit } = split(x);
  const k = num(n);
  if (k === null) return null;
  if (unit === '' && k === 0) return 0;
  if (!unit.startsWith('/')) return null;
  const t = per(unit.slice(1));
  return t === null ? null : k / t;
}

export const writeRate = (perSec: number): string => `${round(perSec)} /s`;

/** readDensity reads events per meter a second ("0.5 /m/s", "1 /px/s", 0), or null. */
export function readDensity(x: unknown, perMeter: number): number | null {
  if (typeof x === 'number') return x === 0 ? 0 : null;
  if (typeof x !== 'string') return null;
  const { num: n, unit } = split(x);
  const k = num(n);
  if (k === null) return null;
  if (unit === '' && k === 0) return 0;
  const parts = unit.split('/');
  if (parts.length !== 3 || parts[0] !== '') return null;
  const t = per(parts[2] as string);
  const lu = (parts[1] as string).trim();
  if (t === null) return null;
  if (lu === 'px') return (k / t) * perMeter;
  const f = LENGTH[lu];
  return f === undefined ? null : k / f / t;
}

export const writeDensity = (d: number): string => `${round(d)} /m/s`;

/** readAngle reads degrees ("90 deg", "90°", "0.5 turn", "1.2 rad", a bare number), or null. */
export function readAngle(x: unknown): number | null {
  if (typeof x === 'number') return x;
  if (typeof x !== 'string') return null;
  const { num: n, unit } = split(x);
  const k = num(n);
  if (k === null) return null;
  if (unit === 'deg' || unit === '°') return k;
  if (unit === 'rad') return (k * 180) / Math.PI;
  if (unit === 'turn') return k * 360;
  return unit === '' && k === 0 ? 0 : null;
}

export const writeAngle = (deg: number): string => `${round(deg, 1)} deg`;

/** readFraction reads 0 to 1 (a number, "0.4" or "40%"), or null. */
export function readFraction(x: unknown): number | null {
  let v: number | null = null;
  if (typeof x === 'number') v = x;
  else if (typeof x === 'string') {
    const { num: n, unit } = split(x);
    const k = num(n);
    if (k !== null && unit === '%') v = k / 100;
    else if (k !== null && unit === '') v = k;
  }
  return v !== null && v >= 0 && v <= 1 ? v : null;
}

/** readNumber reads a plain number (or one written as a string), or null. */
export function readNumber(x: unknown): number | null {
  if (typeof x === 'number') return Number.isFinite(x) ? x : null;
  if (typeof x === 'string') return num(x);
  return null;
}
