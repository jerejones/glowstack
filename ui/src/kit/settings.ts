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
// e2e/settings.test.mjs). Two settings share one row: a look's (or a
// part's) blend and opacity are its See-through list.
//
// The names here are the design's words for the engine's settings; a
// setting with no entry is named from its own name ("spill_tail" is
// "Spill tail") and its doc line says what it does.

import type { Setting } from '../api/types.gen.ts';
import { readAngle, readDensity, readDuration, readFraction, readLength, readNumber, readRate, readSpeed, type LengthValue } from './quantity.ts';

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

/** The design's names for the engine's settings, by the setting's own name (the last part of a part's). */
const LABELS: Readonly<Record<string, string>> = {
  color: 'Color',
  colors: 'Colors',
  background: 'Between the lights',
  accent: 'Second color',
  bands: 'Bands',
  palette: 'Palette',
  speed: 'Speed',
  span: 'Palette repeats every',
  edge: 'Edges',
  density: 'Sparkles',
  lifetime: 'Each one stays lit for',
  decay: 'Then fades over',
  seed: 'Seed',
  width: 'Width',
  spacing: 'From one to the next',
  tail: 'Tail',
  spill_tail: 'Tail on a spill, times',
  overlay: 'Leaves gaps',
  scale: 'Size',
  evolve: 'Changes in place',
  space: 'Spreads',
  period: 'One breath takes',
  min: 'Lowest',
  max: 'Highest',
  centers: 'Where bursts start',
  scatter: 'Scatter',
  rate: 'Bursts',
  life: 'Each burst lasts',
  glow: 'Glow inside',
  mode: 'Kind',
  level: 'Level',
  origin_x: 'Center, across',
  origin_y: 'Center, deep',
  origin_z: 'Center, up',
  phase: 'Phase',
  length: 'Lasts',
  loop: 'Plays again at the end',
  at: 'Starts at',
  for: 'Plays for',
  reverse: 'Runs the other way',
  // every look's
  mapping: 'Travel',
  offset: 'Shifted along by',
  brightness: 'Brightness',
  white: 'White LED',
  smooth: 'Smooth when slow',
  fade_in: 'Fades in over',
  fade_out: 'Fades out over',
};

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
};

/** A show's own settings; with them, a pattern whose settings have parts is a show, not a pattern of parts. */
const LOOK_WIDE = new Set(['brightness', 'opacity', 'blend', 'mapping', 'offset', 'reverse', 'white', 'smooth', 'fade_in', 'fade_out']);

/** humanize names a setting from its own name: "spill_tail" is "Spill tail", "act-01-ground" is "Act 01 ground". */
export function humanize(id: string): string {
  const t = id.replace(/[_-]+/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** labelFor is a setting's name in words (the last part of a part's setting). */
export function labelFor(name: string): string {
  const last = name.slice(name.lastIndexOf('.') + 1);
  return LABELS[last] ?? humanize(last);
}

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
  const says = s.doc && !/^(the color|none)$/i.test(s.doc) ? s.doc.charAt(0).toUpperCase() + s.doc.slice(1) : undefined;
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
  | { kind: 'unreadable'; raw: unknown };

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
    case 'color':
    case 'enum':
    case 'palette':
      return typeof raw === 'string' ? { kind: 'text', value: raw } : { kind: 'unreadable', raw };
    case 'mapping':
      return typeof raw === 'string' ? { kind: 'text', value: raw } : { kind: 'unreadable', raw };
    case 'colors':
    case 'list':
      return Array.isArray(raw) ? { kind: 'list', value: raw } : { kind: 'unreadable', raw };
  }
  return { kind: 'unreadable', raw };
}
