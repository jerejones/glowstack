// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The generated settings screen, as data: a pattern's settings (the site
// document's schema) become rows, each with the one control for its kind
// (the design's table under "Adjusting a look that is on"), in sections:
// the look's own settings under its name, a part of a pattern made of
// parts under the part's name, and the settings every look has under
// "Every look". Pure, so node --test runs it; SettingsColumn.tsx draws it.
//
// Every setting has a row: a test walks the catalog and checks that each
// setting of every pattern is covered by exactly one (settings.test.ts and
// catalog.test.ts). Two settings share one row: a look's (or a
// part's) blend and opacity are its See-through list.
//
// The names here are the design's words for the engine's settings; a
// setting with no entry is named from its own name ("spill_tail" is
// "Spill tail") and its doc line says what it does.

import type { Setting } from '../api/types.gen.ts';
import { humanize, labelFor } from './labels.ts';
import { sig } from './units.ts';
import { readAngle, readDensity, readDuration, readFraction, readLength, readNumber, readRate, readSpeed, round, type LengthValue } from './quantity.ts';

/** The control a row draws. */
export type Kind =
  | 'color' //       a swatch row that opens Color
  | 'colors' //      a list of colors: a row that opens the bands screen, with no widths
  | 'bands' //       a list of {color, width}: a row that opens Bands
  | 'list' //        any other list of parts (a firework's centers): a row that opens the list
  | 'palette' //     a row with the palette's strip and name, opening the palette list
  | 'travel' //      the travel a look moves along: a row opening the list of travels
  | 'seeThrough' //  blend and opacity: a row opening the See-through list
  | 'brightness' //  the look's brightness: the brightness strip
  | 'length' //      a slider and three units
  | 'speed' //       the signed slider
  | 'slider' //      duration, rate, density, fraction, number: a slider with the unit in words
  | 'angle' //       the dial
  | 'switch' //      on or off
  | 'segments' //    one of up to four
  | 'choices' //     one of more than four: a row that opens the list
  | 'seed'; //       the number and Shuffle

/** What a slider row measures, for its words and its range. */
export type Measure = 'duration' | 'rate' | 'density' | 'fraction' | 'number' | 'int';

export interface Row {
  /** The row's key: the setting's name, or a part's prefix and "see-through". */
  key: string;
  kind: Kind;
  label: string;
  /** One line under it, from the setting's doc, where the label alone does not say. */
  says?: string | undefined;
  /** The settings this row sets. */
  covers: readonly string[];
  setting: Setting;
  /** A slider's measure. */
  measure?: Measure | undefined;
  /** Choices, for segments and choices: the engine's value and the words. */
  options?: readonly { id: string; label: string; says?: string | undefined }[] | undefined;
}

export interface Section {
  /** The section's title: the look's name, a part's, or "Every look". */
  title: string;
  /** The prefix its rows' settings share ("" for the look's own and for every look's). */
  prefix: string;
  rows: Row[];
}

/** Words for an enum's values, where the engine's own word is not one a person would use. */
const OPTION_WORDS: Readonly<Record<string, Readonly<Record<string, { label: string; says?: string }>>>> = {
  white: {
    explicit: { label: 'As set', says: 'As set: the white LED lights only where a color uses it.' },
    accurate: { label: 'Accurate', says: 'Accurate: the white LED takes over the white part of each color.' },
    brighter: { label: 'Brighter', says: 'Brighter: the white LED adds to the white part of each color.' },
    none: { label: 'Off', says: 'Off: the white LED stays dark.' },
  },
  edge: { hard: { label: 'Hard' }, soft: { label: 'Soft' } },
  space: { u: { label: 'Along the lights' }, xy: { label: 'Across the house' } },
  order: { shuffled: { label: 'Shuffled' }, repeat: { label: 'In order' } },
  swap_style: {
    mix: { label: 'Mix' },
    pass: { label: 'Passing' },
    tag: { label: 'Tag' },
    shuffle: { label: '3-bulb' },
  },
  swap_cue: {
    halo: { label: 'Halo' },
    crouch: { label: 'Crouch' },
    wink: { label: 'Wink' },
    bright: { label: 'Bright' },
  },
};

/** A show's own settings; with them, a pattern whose settings have parts is a show, not a pattern of parts. */
const LOOK_WIDE = new Set(['brightness', 'opacity', 'blend', 'mapping', 'offset', 'reverse', 'white', 'smooth', 'fade_in', 'fade_out']);

export { humanize, labelFor };

/** optionsFor gives an enum's choices in words. */
export function optionsFor(name: string, values: readonly string[]): { id: string; label: string; says?: string | undefined }[] {
  const last = name.slice(name.lastIndexOf('.') + 1);
  const words = OPTION_WORDS[last];
  return values.map((v) => ({ id: v, label: words?.[v]?.label ?? humanize(v), says: words?.[v]?.says }));
}

const BANDS_FIELDS = (s: Setting) => {
  const f = (s.fields ?? []).map((x) => `${x.name}:${x.type}`).sort();
  return f.length === 2 && f[0] === 'color:color' && f[1] === 'width:length';
};

/** rowFor gives the one row for a setting (blend and opacity are handled by rows()). */
export function rowFor(s: Setting): Row {
  const label = labelFor(s.name);
  // Every look's settings are named in words that say it; their docs are the engine's.
  const says = s.doc && !LOOK_WIDE.has(s.name) && !/^(the color|none)$/i.test(s.doc) ? s.doc.charAt(0).toUpperCase() + s.doc.slice(1) : undefined;
  const base = { key: s.name, label, says, covers: [s.name], setting: s };
  const last = s.name.slice(s.name.lastIndexOf('.') + 1);
  switch (s.type) {
    case 'color':
      return { ...base, kind: 'color' };
    case 'colors':
      return { ...base, kind: 'colors' };
    case 'list':
      return { ...base, kind: BANDS_FIELDS(s) ? 'bands' : 'list' };
    case 'palette':
      return { ...base, kind: 'palette' };
    case 'mapping':
      return { ...base, kind: 'travel' };
    case 'length':
      return { ...base, kind: 'length' };
    case 'speed':
      return { ...base, kind: 'speed' };
    case 'angle':
      return { ...base, kind: 'angle' };
    case 'bool':
      return { ...base, kind: 'switch' };
    case 'seed':
      return { ...base, kind: 'seed' };
    case 'enum': {
      const options = optionsFor(s.name, s.enum ?? []);
      return { ...base, kind: options.length <= 4 ? 'segments' : 'choices', options };
    }
    case 'fraction':
      if (last === 'brightness') return { ...base, kind: 'brightness' };
      return { ...base, kind: 'slider', measure: 'fraction' };
    case 'duration':
    case 'rate':
    case 'density':
    case 'number':
    case 'int':
      return { ...base, kind: 'slider', measure: s.type };
  }
  // A type this screen does not know yet still gets a row the person can read: its name and value.
  return { ...base, kind: 'slider', measure: 'number' };
}

/** seeThroughRow is the one row for a look's (or a part's) blend and opacity. */
function seeThroughRow(prefix: string, blend: Setting): Row {
  return { key: prefix + 'see-through', kind: 'seeThrough', label: 'See-through', covers: [prefix + 'blend', prefix + 'opacity'], setting: blend };
}

/** rowsOf makes the rows of settings that share a prefix, folding blend and opacity into See-through. */
function rowsOf(prefix: string, list: readonly Setting[]): Row[] {
  const blend = list.find((s) => s.name === prefix + 'blend' && s.type === 'enum');
  const opacity = list.find((s) => s.name === prefix + 'opacity');
  const out: Row[] = [];
  for (const s of list) {
    if (blend && opacity && (s === blend || s === opacity)) {
      if (s === blend) out.push(seeThroughRow(prefix, blend));
      continue;
    }
    out.push(rowFor(s));
  }
  return out;
}

/**
 * sections lays out a pattern's settings: its own (ungrouped) settings
 * under `title`, each part's under the part's name (a part is the prefix
 * before the last dot: "gradient.palette" is Gradient's palette, a show's
 * "act-1.dusk.color" is "Act 1 · Dusk"'s color), then the settings every
 * look has under "Every look". `exclude` leaves out settings another
 * screen shows (Adjust's).
 */
export function sections(title: string, own: readonly Setting[], common: readonly Setting[], exclude: ReadonlySet<string> = new Set()): Section[] {
  const keep = (s: Setting) => !exclude.has(s.name);
  const byPrefix = new Map<string, Setting[]>([['', []]]); // the look's own come first
  for (const s of own.filter(keep)) {
    const cut = s.name.lastIndexOf('.');
    const prefix = cut < 0 ? '' : s.name.slice(0, cut + 1);
    const list = byPrefix.get(prefix) ?? [];
    list.push(s);
    byPrefix.set(prefix, list);
  }
  const out: Section[] = [];
  for (const [prefix, list] of byPrefix) {
    const rows = rowsOf(prefix, list);
    if (rows.length === 0) continue;
    const name = prefix === '' ? title : prefix.slice(0, -1).split('.').map(humanize).join(' · ');
    out.push({ title: name, prefix, rows });
  }
  const every = rowsOf('', common.filter(keep));
  if (every.length) out.push({ title: 'Every look', prefix: '', rows: every });
  return out;
}

/** covered lists every setting name the sections set, each once per row that sets it. */
export function covered(list: readonly Section[]): string[] {
  return list.flatMap((s) => s.rows.flatMap((r) => r.covers));
}

/** isLookWide says whether a setting is one every look has. */
export const isLookWide = (name: string): boolean => LOOK_WIDE.has(name);

/** What a row's value reads as: a number in plain units, or the engine's own form for the rest. */
export type Read =
  | { kind: 'number'; value: number; unset?: boolean }
  | { kind: 'length'; value: LengthValue; unset?: boolean }
  | { kind: 'text'; value: string }
  | { kind: 'bool'; value: boolean }
  | { kind: 'list'; value: readonly unknown[] }
  | { kind: 'seeThrough'; blend: string; opacity: number }
  /** A palette that is the look's own, as stops (its exact entries, never rewritten unless another palette is chosen). */
  | { kind: 'stops'; stops: { at: number; color: string }[] }
  | { kind: 'unreadable'; raw: unknown };

/** The name a look's own palette goes by: it has none of its own. */
export const OWN_PALETTE = "This look's own colors";

/**
 * readStops reads a palette written as its stops, as the engine takes them
 * (internal/palette's Parse): a list of [position 0 to 1, "#rrggbb"], at
 * least one. Anything else is null.
 */
export function readStops(raw: unknown): { at: number; color: string }[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out: { at: number; color: string }[] = [];
  for (const s of raw) {
    if (!Array.isArray(s) || s.length !== 2) return null;
    const [at, color] = s as [unknown, unknown];
    if (typeof at !== 'number' || at < 0 || at > 1 || typeof color !== 'string') return null;
    out.push({ at, color });
  }
  return out;
}

/** valueOf is a setting's value: the look's own, else the pattern's default. */
export function valueOf(name: string, values: Readonly<Record<string, unknown>>, schema: readonly Setting[]): unknown {
  if (Object.hasOwn(values, name) && values[name] !== null && values[name] !== undefined) return values[name];
  return schema.find((s) => s.name === name)?.default;
}

/**
 * read reads a row's value from a look's settings (its own over its
 * pattern's defaults). A value the screen cannot read is "unreadable",
 * and the row then says what it holds and offers to set it afresh.
 */
export function read(row: Row, values: Readonly<Record<string, unknown>>, schema: readonly Setting[], perMeter: number): Read {
  const raw = valueOf(row.key, values, schema);
  const s = row.setting;
  const num = (v: number | null): Read => (v === null ? { kind: 'unreadable', raw } : { kind: 'number', value: v });
  if (row.kind === 'seeThrough') {
    const prefix = row.key.slice(0, -'see-through'.length);
    const blend = valueOf(prefix + 'blend', values, schema);
    const opacity = readFraction(valueOf(prefix + 'opacity', values, schema) ?? 1);
    return typeof blend === 'string' && opacity !== null ? { kind: 'seeThrough', blend, opacity } : { kind: 'unreadable', raw: blend };
  }
  if (raw === undefined || raw === '') {
    // No value and no default (a fade the site sets): the slider stands at its least, saying so.
    if (s.type === 'length') return { kind: 'length', value: { meters: 0, px: false, measure: '' }, unset: true };
    if (['duration', 'rate', 'density', 'fraction', 'number', 'int', 'speed', 'angle'].includes(s.type)) return { kind: 'number', value: 0, unset: true };
    if (s.type === 'mapping') return { kind: 'text', value: '' };
  }
  switch (s.type) {
    case 'length': {
      const l = readLength(raw, perMeter);
      return l ? { kind: 'length', value: l } : { kind: 'unreadable', raw };
    }
    case 'speed':
      return num(readSpeed(raw, perMeter));
    case 'duration':
      return num(readDuration(raw));
    case 'rate':
      return num(readRate(raw));
    case 'density':
      return num(readDensity(raw, perMeter));
    case 'fraction':
      return num(readFraction(raw));
    case 'angle':
      return num(readAngle(raw));
    case 'number':
    case 'int':
    case 'seed':
      return num(readNumber(raw));
    case 'bool':
      return typeof raw === 'boolean' ? { kind: 'bool', value: raw } : { kind: 'unreadable', raw };
    case 'palette': {
      if (typeof raw === 'string') return { kind: 'text', value: raw };
      const stops = readStops(raw);
      return stops ? { kind: 'stops', stops } : { kind: 'unreadable', raw };
    }
    case 'color':
    case 'enum':
      return typeof raw === 'string' ? { kind: 'text', value: raw } : { kind: 'unreadable', raw };
    case 'mapping':
      return typeof raw === 'string' ? { kind: 'text', value: raw } : { kind: 'unreadable', raw };
    case 'colors':
    case 'list':
      return Array.isArray(raw) ? { kind: 'list', value: raw } : { kind: 'unreadable', raw };
  }
  return { kind: 'unreadable', raw };
}

/** A slider's range and its words: the setting's own limits where it has them, else ones that fit the kind and the value. */
export interface Scale {
  min: number;
  max: number;
  step: number;
  /** The value as shown ("2 seconds", "6 per meter, each second"). */
  words: (v: number) => string;
  /** As a person would say it, where the shown words do not. */
  spoken?: (v: number) => string;
}

/** The most a slider offers, by measure, however large the value now: its setting's own bounds. */
const MOST: Readonly<Record<string, number>> = { duration: 3600, rate: 20, density: 100, number: 1000, int: 1000 };

const nice = (n: number) => {
  const p = 10 ** Math.floor(Math.log10(n));
  for (const k of [1, 2, 5, 10]) if (k * p >= n) return k * p;
  return 10 * p;
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** shortOf keeps a value to `places` decimals, but never rounds one that is not zero to zero (FX1, D1): 0.004 stays 0.004. */
export const shortOf = (v: number, places: number): number => (v !== 0 && round(v, places) === 0 ? sig(v) : round(v, places));

/** seconds says a duration: "250 ms", "2 seconds", "1 min 30 s". */
export function seconds(s: number): string {
  if (s <= 0) return '0 seconds';
  if (s < 1) return `${Math.max(1, Math.round(s * 1000))} ms`;
  if (s < 60) return plural(round(s, 1), 'second', 'seconds');
  const m = Math.floor(s / 60);
  const r = Math.round(s - m * 60);
  return r ? `${m} min ${r} s` : plural(m, 'minute', 'minutes');
}

/** perSecond says a rate: "2 each second", "1 every 4 seconds". */
export function perSecond(r: number): string {
  if (r <= 0) return 'None';
  if (r >= 1) return `${round(r, 1)} each second`;
  return `1 every ${seconds(1 / r)}`;
}

/** Each slider's least and most where the setting gives none: by its name, else by its kind. */
const RANGES: Readonly<Record<string, readonly [number, number]>> = {
  fade_in: [0, 30],
  fade_out: [0, 30],
  lifetime: [0, 2],
  decay: [0, 5],
  period: [0.5, 30],
  life: [0.2, 10],
  evolve: [0, 2],
  density: [0, 30],
  swaps: [0, 1],
  swap_cue_time: [0, 2],
  at: [0, 600],
  for: [0, 600],
  length: [1, 1800],
};

/** scale gives a slider row its range and words, from the setting and its value now. */
export function scale(row: Row, value: number): Scale {
  const s = row.setting;
  const last = row.key.slice(row.key.lastIndexOf('.') + 1);
  const fixed = RANGES[last];
  const most = MOST[row.measure ?? 'number'] ?? 1000;
  const fit = (lo: number, least: number) => ({ min: s.min ?? fixed?.[0] ?? lo, max: s.max ?? fixed?.[1] ?? Math.min(most, nice(Math.max(least, Math.abs(value) * 2))) });
  switch (row.measure) {
    case 'duration': {
      const r = fit(0, 10);
      return { ...r, step: r.max <= 2 ? 0.01 : r.max <= 30 ? 0.1 : 1, words: seconds };
    }
    case 'rate': {
      const r = fit(0, 4);
      return { ...r, step: r.max <= 5 ? 0.05 : 0.5, words: last === 'rate' && row.label === 'Bursts' ? perSecond : (v) => `${shortOf(v, 2)} each second` };
    }
    case 'density': {
      const r = fit(0, 20);
      return { ...r, step: 0.1, words: (v) => `${shortOf(v, 1)} per meter, each second` };
    }
    case 'fraction': {
      const min = Math.max(0, (s.min ?? 0) * 100);
      const max = Math.min(100, (s.max ?? 1) * 100);
      return { min, max, step: 1, words: (v) => `${Math.round(v)}%`, spoken: (v) => `${Math.round(v)} percent` };
    }
    case 'int': {
      const r = fit(0, 10);
      return { ...r, step: 1, words: (v) => String(Math.round(v)) };
    }
    default: {
      const signed = value < 0 || (s.min !== undefined && s.min < 0);
      const r = fit(signed ? -Math.min(most, nice(Math.max(1, Math.abs(value) * 2))) : 0, 4);
      return { ...r, step: r.max - r.min <= 4 ? 0.01 : 0.1, words: (v) => String(shortOf(v, 2)) };
    }
  }
}

/**
 * speedScale is a speed slider's range: either way, at least 1 m/s and
 * twice the speed now, never past 25 m/s, or 250 for a speed already past
 * 25 (a firework's): what the engine keeps continuous (E2b).
 */
export function speedScale(value: number): { max: number; step: number } {
  const cap = Math.abs(value) > 25 ? 250 : 25;
  const max = Math.min(cap, nice(Math.max(1, Math.abs(value) * 2)));
  return { max, step: max <= 2 ? 0.01 : max <= 20 ? 0.1 : 1 };
}

/**
 * speedPos and speedAt are the speed slider's curve (FX1, D1): a position
 * from -1 to 1 is a speed of the span times its cube, so a slow look
 * stands visibly off Stopped (a light every 8 seconds sits an eighth of
 * the way out, not on the zero mark) while the ends still reach the span.
 * The thumb, the words and the spoken value all come from the one speed.
 */
export const speedPos = (mps: number, span: number): number => Math.cbrt(mps / span);

/** speedAt is the speed at a position, kept to two significant digits; the middle stays Stopped. */
export function speedAt(pos: number, span: number): number {
  if (Math.abs(pos) < 0.01) return 0;
  return sig(span * pos ** 3);
}

/** A speed slider's step, as a position: 100 either way. */
export const SPEED_STEP = 0.01;

/** lengthScale is a length slider's range in meters. */
export function lengthScale(row: Row, meters: number): { min: number; max: number } {
  const last = row.key.slice(row.key.lastIndexOf('.') + 1);
  const fixed: Record<string, [number, number]> = { tail: [0, 10], width: [0.1, 5], spacing: [0.1, 20], span: [0.1, 30], scale: [0.1, 20], offset: [0, 20], scatter: [0, 10] };
  const [min, max] = fixed[last] ?? [0, 10];
  return { min, max: Math.min(100, Math.max(max, nice(meters * 1.5))) };
}

/**
 * steady is the scale a slider uses (review 1, M1). During a gesture it is
 * the one the gesture began with, whatever the value does, so a finger
 * held still gives one value and a small movement a small change. Between
 * gestures it is kept while the value is inside it, and is worked out
 * afresh only for a value from elsewhere that is outside it.
 */
export function steady(prev: { min: number; max: number } | null, fresh: { min: number; max: number }, value: number, active: boolean): { min: number; max: number } {
  if (!prev) return fresh;
  if (active) return prev;
  return value >= prev.min && value <= prev.max ? prev : fresh;
}

/**
 * releaseOnly says whether a setting goes to the house only when a drag
 * ends: one that decides when random events happen, so each step of a drag
 * would redraw them all (E2b: Sparkle's decay, Burst's rate; review 1, M7).
 * Known by the setting's name and its part's siblings: a sparkle's decay
 * sits beside its density, a burst's rate beside its life.
 */
export function releaseOnly(row: Row, schema: readonly Setting[]): boolean {
  const cut = row.key.lastIndexOf('.');
  const prefix = row.key.slice(0, cut + 1);
  const last = row.key.slice(cut + 1);
  const has = (n: string) => schema.some((s) => s.name === prefix + n);
  return (last === 'decay' && has('density')) || (last === 'rate' && row.setting.type === 'rate' && has('life'));
}
