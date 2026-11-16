// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The command bar's rules besides reading (D4), pure so node --test runs
// them (bar.test.ts): the site's names as the reader takes them, the list
// for the word the caret is in, names fixed by Tab that follow an edit,
// the reading's sentence, what Enter will send, and the 0% line.
//
// Nothing here sends anything: the bar's try-on is the studio's
// (decision 30; barTry.ts, useBarTry.ts), and Take off, Dim and Undo are
// one command at Enter (studio/actions.ts, runCommand).

import type { Dimmers, HouseLook, LibraryLook, RaisedDimmer, Site } from '../api/types.gen.ts';
import { fit, read, type Kind, type LookName, type Names, type OnLook, type PlaceName, type Pin, type Reading, type Result } from './reader.ts';
import { forOf, onlyOf, type Choice } from './choice.ts';

/** The quick lights, read as looks: sent as quick_light (White or Dark on a place, on top of everything). */
export const QUICK: readonly LookName[] = [
  { id: 'quick:white', name: 'White', quick: 'white' },
  { id: 'quick:dark', name: 'Dark', quick: 'dark' },
];

/** namesOf is what the reader reads from: the library and the quick lights, the places in the list's order, the looks on the house. */
export function namesOf(site: Pick<Site, 'places' | 'groups' | 'zones' | 'everything'> & { strips?: Site['strips'] }, library: readonly Pick<LibraryLook, 'id' | 'name' | 'favorite' | 'show'>[], house: readonly (Pick<HouseLook, 'id' | 'name'> & { spans?: readonly (readonly [number, number])[] | null })[], chosenSet: Choice, setName: string | null = null, setSpans: readonly (readonly [number, number])[] = []): Names {
  const chosen = onlyOf(chosenSet);
  const zones = new Map((site.zones ?? []).map((z) => [z.place, z.id]));
  const groups = new Set((site.groups ?? []).map((g) => g.id));
  const places: PlaceName[] = [];
  for (const p of site.places ?? []) {
    const kind = p.id === site.everything || p.everything ? 'everything' : zones.has(p.id) ? 'zone' : groups.has(p.id) ? 'group' : 'place';
    const dimmer = kind === 'everything' ? '' : zones.get(p.id);
    places.push({ id: p.id, name: p.name, kind, ...(dimmer !== undefined ? { dimmer } : {}), spans: p.spans, lights: p.lights });
  }
  // A group the places list does not carry is still a place (O3).
  for (const g of site.groups ?? []) {
    if (!places.some((p) => p.id === g.id)) places.push({ id: g.id, name: g.name, kind: 'group', spans: g.spans, lights: g.lights });
  }
  const looks: LookName[] = library.filter((l) => !l.show).map((l) => ({ id: l.id, name: l.name, favorite: l.favorite }));
  // A library look of the same name as a quick light is the library's.
  for (const q of QUICK) if (!looks.some((l) => l.name.toLowerCase() === q.name.toLowerCase())) looks.push(q);
  const on: OnLook[] = house.map((l) => ({ id: l.id, name: l.name, spans: l.spans ?? null }));
  // A strip's own place, chosen on the house (D5): the reading names it, though it cannot be typed.
  const strip = chosen && !places.some((p) => p.id === chosen) ? site.strips?.find((x) => x.place === chosen) : undefined;
  // A set Shift and a click built (FX7): what a look put on with no place typed goes on, whole, though it cannot be typed.
  const set = chosenSet && !chosen ? chosenSet : null;
  const chosenPlace: PlaceName | null = set
    ? { id: forOf(set) as string, name: setName ?? (forOf(set) as string), kind: 'place', spans: setSpans, lights: setSpans.reduce((n, [a, b]) => n + b - a + 1, 0), set }
    : strip
      ? { id: strip.place, name: strip.name, kind: 'place', spans: [[strip.first, strip.last]], lights: strip.lights }
      : null;
  return { looks, places, on, chosen: set ? (chosenPlace?.id ?? null) : chosen, chosenPlace };
}

// ---- the caret's word and its list ----

/** wordAt is the word the caret is in or just after, or null (after a space, or nothing typed). */
export function wordAt(text: string, caret: number): { start: number; end: number } | null {
  const isWord = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
  if (!isWord(text[caret - 1]) && !isWord(text[caret])) return null;
  let s = caret;
  while (s > 0 && isWord(text[s - 1])) s--;
  let e = caret;
  while (e < text.length && isWord(text[e])) e++;
  return { start: s, end: e };
}

/** An item of the bar's list: a name the caret's piece may be. */
export interface Item {
  kind: Kind;
  id: string;
  name: string;
}

export interface List {
  /** The span the item replaces when written in by Tab or a click. */
  start: number;
  end: number;
  looks: Item[];
  places: Item[];
  /** What the caret's words were, for the list's title ("Places starting with “c”"). */
  typed: string;
}

/**
 * listFor is the list under the reading: every name the caret's piece can
 * be. Places only once another piece is the look (or after "on"), looks
 * only once another is the place; after "take off", the looks that are on,
 * in the stack's order. Looks: favorites, then A to Z. Places: the list's
 * order. Empty when the caret is in no word.
 */
export function listFor(text: string, caret: number, names: Names, result: Result): List | null {
  const w = wordAt(text, caret);
  if (!w) return null;
  const reading = 'reading' in result ? result.reading : null;
  const others = result.kind === 'ambiguous' ? result.others : reading ? [reading] : [];
  // The caret's piece in a reading, else the caret's word alone.
  let span = { start: w.start, end: w.end };
  let read = false;
  for (const r of others) {
    const p = r.pieces.find((x) => x.start <= w.start && x.end >= w.end);
    if (p) {
      span = { start: p.start, end: p.end };
      read = true;
      break;
    }
  }
  // A word the reading took as something else (a time, a level, a small word): no names for it.
  if (!read && result.kind !== 'invalid' && result.kind !== 'ambiguous') return null;
  if (result.kind === 'ambiguous' && result.start <= w.start && result.end >= w.end) span = { start: result.start, end: result.end };
  const typedWords = text.slice(span.start, span.end).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const act = reading?.act ?? actOf(text);
  if (act === 'undo') return null;
  const otherPieces = (reading?.pieces ?? []).filter((p) => !(p.start === span.start && p.end === span.end));
  const before = text.slice(0, span.start).toLowerCase().trimEnd();
  const afterOn = /(^|\s)on$/.test(before) && !/^put\s+on$/.test(before);
  const placesOnly = act === 'dim' || afterOn || otherPieces.some((p) => p.kind !== 'place');
  const looksOnly = !placesOnly && otherPieces.some((p) => p.kind === 'place');
  const fits = (name: string) => fit(typedWords, name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)).fits;
  let looks: Item[] = [];
  if (!placesOnly) {
    if (act === 'takeOff') looks = names.on.filter((l) => fits(l.name)).map((l) => ({ kind: 'on', id: l.id, name: l.name }));
    else
      looks = names.looks
        .filter((l) => fits(l.name))
        .sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite) || a.name.localeCompare(b.name))
        .map((l) => ({ kind: 'look', id: l.id, name: l.name }));
  }
  const places: Item[] = looksOnly ? [] : names.places.filter((p) => fits(p.name) || (p.kind === 'everything' && typedWords.join(' ') === 'house')).map((p) => ({ kind: 'place', id: p.id, name: p.name }));
  if (looks.length === 0 && places.length === 0) return null;
  return { ...span, looks, places, typed: text.slice(span.start, span.end) };
}

/** chosenIn is the list's item the reading took at that span, or null. */
export function chosenIn(list: List, result: Result): Item | null {
  if (!('reading' in result)) return null;
  const p = result.reading.pieces.find((x) => x.start === list.start && x.end === list.end);
  if (!p) return null;
  return [...list.looks, ...list.places].find((i) => i.kind === p.kind && i.id === p.id) ?? null;
}

/** actOf is the act the first words name, as the reader takes it. */
export function actOf(text: string): Reading['act'] {
  const w = text.toLowerCase().trim().split(/\s+/);
  if (w[0] === 'take' && w[1] === 'off') return 'takeOff';
  if (w[0] === 'dim') return 'dim';
  if (w[0] === 'undo') return 'undo';
  if (w[0] === 'why') return 'why';
  if (w[0] === 'take' && w.slice(2).includes('off')) return 'takeOff';
  return 'put';
}

/**
 * writeIn is what Tab or a click on a row does: the item's name replaces
 * the span, followed by one space, and is pinned there. Pins after the
 * span move with it.
 */
export function writeIn(text: string, pins: readonly Pin[], span: { start: number; end: number }, item: Item): { text: string; pins: Pin[]; caret: number } {
  const after = text.slice(span.end);
  const glue = after.startsWith(' ') ? '' : ' ';
  const next = text.slice(0, span.start) + item.name + glue + after;
  const delta = item.name.length - (span.end - span.start);
  const kept = pins.filter((p) => p.end <= span.start || p.start >= span.end).map((p) => (p.start >= span.end ? { ...p, start: p.start + delta + glue.length, end: p.end + delta + glue.length } : p));
  const pin: Pin = { start: span.start, end: span.start + item.name.length, kind: item.kind, id: item.id };
  return { text: next, pins: [...kept, pin].sort((a, b) => a.start - b.start), caret: span.start + item.name.length + 1 };
}

/**
 * movePins keeps the pins an edit did not touch: those before it stay,
 * those after it move by what it added or took away, and one it reached
 * into is dropped (its words are read again).
 */
export function movePins(before: string, after: string, pins: readonly Pin[]): Pin[] {
  let p = 0;
  while (p < before.length && p < after.length && before[p] === after[p]) p++;
  let s = 0;
  while (s < before.length - p && s < after.length - p && before[before.length - 1 - s] === after[after.length - 1 - s]) s++;
  const editEnd = before.length - s; // the edit replaced before[p, editEnd)
  const delta = after.length - before.length;
  const inserted = after.slice(p, after.length - s);
  const word = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
  const out: Pin[] = [];
  for (const pin of pins) {
    const into = p < pin.end && editEnd > pin.start;
    // Letters typed against a name's edge join it, so it is read again.
    const glued = (p === pin.end && word(inserted[0])) || (editEnd === pin.start && word(inserted[inserted.length - 1]));
    if (into || glued) continue;
    out.push(pin.start >= editEnd ? { ...pin, start: pin.start + delta, end: pin.end + delta } : pin);
  }
  return out;
}

/** pinEndingAt is the pin whose name ends at the caret: Backspace there removes the whole name. */
export function pinEndingAt(pins: readonly Pin[], caret: number): Pin | null {
  return pins.find((p) => p.end === caret) ?? null;
}

// ---- what the reading says, and what Enter sends ----

/** A part of the reading's sentence: plain words, or a part the reading named (strong). */
export interface Part {
  text: string;
  strong?: boolean;
  /** The look not yet named: a quiet gap. */
  gap?: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** clockWords says a time of day the way the bar was given it back: "10 pm", "10:30 pm", "midnight". */
export function clockWords(h: number, m: number): string {
  if (h === 0 && m === 0) return 'midnight';
  if (h === 12 && m === 0) return 'noon';
  const ap = h < 12 ? 'am' : 'pm';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m ? `:${pad(m)}` : ''} ${ap}`;
}

/** timeWordsOf is the reading's time: "for 10 minutes", "for 2 hours", "until 10 pm", or "until I take it off". */
export function timeWordsOf(t: Reading['time']): string {
  if (!t) return 'until I take it off';
  if ('for' in t) return `for ${t.for} ${t.unit === 'h' ? (t.for === 1 ? 'hour' : 'hours') : t.for === 1 ? 'minute' : 'minutes'}`;
  return `until ${clockWords(t.until.h, t.until.m)}`;
}

/** sentence is "The bar reads": the whole action, each named part strong. */
export function sentence(r: Reading): Part[] {
  const s = (text: string): Part => ({ text, strong: true });
  const t = (text: string): Part => ({ text });
  switch (r.act) {
    case 'put': {
      const out: Part[] = [t('Put '), r.look ? s(r.look.name) : { text: '…', gap: true }, t(' on '), s(r.place?.name ?? '')];
      if (r.placeFrom === 'chosen') out.push(t(', the chosen place,'));
      out.push(t(' '), s(timeWordsOf(r.time)));
      if (r.level !== null) out.push(t(', at '), s(`${r.level}%`));
      return out;
    }
    case 'takeOff':
      return r.place && r.place.kind !== 'everything' ? [t('Take '), s(r.on?.name ?? ''), t(' off '), s(r.place.name)] : [t('Take '), s(r.on?.name ?? ''), t(' off')];
    case 'dim':
      // A part not typed yet is a gap, never a value nobody typed (FX2d, SC21: "dim" alone is not a dimming to 0%).
      return [t('Dim '), r.place ? s(r.place.kind === 'everything' ? 'the whole house' : r.place.name) : { text: '…', gap: true }, t(' to '), r.level !== null ? s(`${r.level}%`) : { text: '…', gap: true }];
    case 'undo':
      return [t('Undo')];
    case 'why':
      return [t('Why is '), r.on || r.place ? s(r.on?.name ?? r.place?.name ?? '') : { text: '…', gap: true }, t(' dark?')];
  }
}

/** untilOf is the next moment at that time of day, from now: today if still ahead, else tomorrow. */
export function untilOf(h: number, m: number, now: Date): Date {
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1);
  return d;
}

/** What Enter sends for a resolved reading of an act that is not a look to put on: the command and its arguments. */
export type Send = { name: 'look.take_off'; look: string; place: string | null } | { name: 'dimmer.set'; zone: string; level: number } | { name: 'undo' };

/** sendOf is the one command such a reading sends at the press; null for a look to put on (decision 30: the ordinary Put on). */
export function sendOf(r: Reading): Send | null {
  switch (r.act) {
    case 'put':
      return null;
    case 'takeOff':
      return { name: 'look.take_off', look: r.on?.id ?? '', place: r.place && r.place.kind !== 'everything' ? r.place.id : null };
    case 'dim':
      return { name: 'dimmer.set', zone: r.place?.dimmer ?? '', level: (r.level ?? 0) / 100 };
    case 'undo':
      return { name: 'undo' };
    case 'why':
      return null; // it opens the light path: a screen, not a command (whyOf)
  }
}

/** whyOf is what a "why" reading opens (S1): the light path of the look on the house, else of the place. */
export function whyOf(r: Reading): { kind: 'look'; id: string } | { kind: 'place'; id: string } | null {
  if (r.act !== 'why') return null;
  if (r.on) return { kind: 'look', id: r.on.id };
  if (r.place) return { kind: 'place', id: r.place.id };
  return null;
}

/** buttonWords is what the bar's button says: the whole act (D4: "Enter does what the panel's button says"). */
export function buttonWords(r: Reading, undoText: string | null): string {
  switch (r.act) {
    case 'put':
      return 'Put on the house';
    case 'takeOff':
      return r.place && r.place.kind !== 'everything' ? `Take ${r.on?.name} off ${r.place.name}` : `Take off ${r.on?.name}`;
    case 'dim':
      return `Dim ${r.place?.kind === 'everything' ? 'the whole house' : r.place?.name} to ${r.level}%`;
    case 'undo':
      return undoText ? `Undo: ${undoText}` : 'Nothing to undo';
    case 'why':
      return `Why is ${r.on?.name ?? r.place?.name ?? ''} dark?`;
  }
}

// ---- what it goes on top of, and the 0% line ----

type Spans = readonly (readonly [number, number])[] | null | undefined;
const overlaps = (a: Spans, b: Spans) => !!a && !!b && a.some(([s, e]) => b.some(([s2, e2]) => s <= e2 && s2 <= e));

/** onTop is the looks on the house that light any of the place, top first: what a put-on goes on top of. */
export function onTop(place: Spans, house: readonly { name: string; spans?: Spans }[]): string[] {
  return house.filter((l) => overlaps(place, l.spans)).map((l) => l.name);
}

/**
 * darkFor is the dimmers at 0% that keep the place dark: the whole house's,
 * and each zone's whose lights it shares. Raised, each is set to 100%:
 * the raise says what it sets (decision 20).
 */
export function darkFor(place: PlaceName | null, dimmers: Dimmers | null | undefined, places: readonly PlaceName[]): RaisedDimmer[] {
  if (!place || !dimmers) return [];
  const out: RaisedDimmer[] = [];
  if (dimmers.house.level === 0) out.push({ zone: '', name: 'The whole house', from: 0, to: 1 });
  for (const z of dimmers.zones ?? []) {
    if (z.level !== 0) continue;
    const zp = places.find((p) => p.kind === 'zone' && p.dimmer === z.zone);
    if (zp && overlaps(place.spans, zp.spans)) out.push({ zone: z.zone, name: z.name, from: 0, to: 1 });
  }
  return out;
}

// ---- the bar as a whole ----

export interface Model {
  /** What the bar does: the reading of what was typed, with the highlight's name if the arrows moved it. */
  result: Result;
  list: List | null;
  /** The list's rows, looks then places. */
  items: Item[];
  /** The highlighted row, or -1. */
  hi: number;
}

const same = (a: Item | null | undefined, b: Item | null | undefined) => !!a && !!b && a.kind === b.kind && a.id === b.id;

/**
 * barModel is what the bar shows. The list is for the word the caret is in;
 * when the reading asks, it is the candidates, the first highlighted. Up
 * and Down move the highlight: on a reading that is not asking, the
 * reading takes the highlighted name, shown in full before Enter can run
 * it; on one that asks, the highlighted candidate is shown, and only Tab,
 * a click or one more word settles it (decision 4).
 */
export function barModel(bar: { text: string; pins: readonly Pin[]; caret: number; pick: number | null }, names: Names): Model {
  const base = read(bar.text, names, bar.pins);
  let list: List | null;
  if (base.kind === 'ambiguous') {
    const as = (p: { kind: Kind; id: string; name: string }): Item => ({ kind: p.kind, id: p.id, name: p.name });
    list = { start: base.start, end: base.end, looks: base.candidates.filter((c) => c.kind !== 'place').map(as), places: base.candidates.filter((c) => c.kind === 'place').map(as), typed: bar.text.slice(base.start, base.end) };
  } else list = listFor(bar.text, bar.caret, names, base);
  const items = list ? [...list.looks, ...list.places] : [];
  if (!list || items.length === 0) return { result: base, list: null, items: [], hi: -1 };
  const own = base.kind === 'ambiguous' ? items[0] : chosenIn(list, base);
  const def = Math.max(0, items.findIndex((i) => same(i, own)));
  const hi = bar.pick === null ? def : Math.min(Math.max(0, bar.pick), items.length - 1);
  const item = items[hi] as Item;
  if (bar.pick === null || same(item, own)) {
    if (base.kind === 'ambiguous') return { result: { ...base, reading: base.others.find((r) => r.pieces.some((p) => same(p, item))) ?? base.reading }, list, items, hi };
    return { result: base, list, items, hi };
  }
  const pinned = read(bar.text, names, [...bar.pins.filter((p) => p.end <= list.start || p.start >= list.end), { start: list.start, end: list.end, kind: item.kind, id: item.id }]);
  if (base.kind === 'ambiguous') {
    // Shown, not settled: the question stands.
    return { result: 'reading' in pinned ? { ...base, reading: pinned.reading } : base, list, items, hi };
  }
  return { result: pinned, list, items, hi };
}

/**
 * placeShows is what a place's row in the bar's list draws (the design's "the dots of what is showing there now,
 * hatched when it is not wired yet"), from the stack's columns and its result row as the house is now: the look that
 * shows on the first of the place's columns that shows one, or hatched when every column of it is not wired yet, or
 * nothing when nothing is on it.
 */
export function placeShows<P>(strips: readonly number[], cols: readonly { strips: readonly number[]; unwired: boolean }[], result: readonly { mark: string; picture: P | null }[]): { picture: P | null; hatched: boolean } {
  const mine = new Set(strips);
  const at = cols.map((c, i) => (c.strips.some((s) => mine.has(s)) ? i : -1)).filter((i) => i >= 0);
  if (at.length === 0) return { picture: null, hatched: false };
  for (const i of at) {
    const r = result[i];
    if (r && (r.mark === 'lit' || r.mark === 'ghost') && r.picture !== null) return { picture: r.picture, hatched: false };
  }
  return { picture: null, hatched: at.every((i) => cols[i]?.unwired) };
}

/**
 * hintFor is the command bar's hint for the room its field has (FX2d, SC4): the long one, with its example, where it
 * fits whole; else the design's short one. A hint is never cut.
 */
export function hintFor(room: number, longWidth: number, long: string, short: string): string {
  return longWidth <= room ? long : short;
}
