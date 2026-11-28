// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The stack along the bottom of the studio (d-studio): one column per
// place of the house, grouped by zone, one row per look, newest on top,
// and the result row at the bottom. Pure, so node --test runs it
// (stack.test.ts); studio/Stack.tsx draws what this returns.
//
// Columns come from the site document (plan 3.2): one division of the
// house, each zone listing its own. A place that reaches across zones is
// drawn under each zone that lists it. A site with no zones has columns
// and no zone headings. A look's cell per column is the server's (the
// house topic's `cells` and `covered`, by the document's columns); a look
// being tried on has its cells worked out here from its lights, since it
// is on no house.
//
// A cell is one of:
//   lit       the look is on the place and shows there
//   covered   a newer look covers it there: faded
//   hatched   the place is not wired yet: the look cannot light there
//   ghost     a look being tried on, on a place not wired yet: drawn faintly,
//             "shown as it will look" (only the try-on; looks on the house
//             keep their hatching)
//   gap       inside the bar, a place the look is not on: a thin line
//   empty     outside the bar
// and `part` when the look holds only some of the column's lights. A
// see-through look's cells are a thin band (`sheer`).
//
// While something is being tried on, the try-on's new looks sit above the
// house's under their own heading, an edit of a look that is on shows in
// its own row (in place: putting it on does not change its order), and
// the result row is "After you put it on": what covers what once it is
// on, worked out from the rows' places (structure, not light). Without a
// try-on, what covers what is the house's own measure (`covered`).

import type { Column, HouseLook, Site, StripState, TryOn, TryOnLook, Where } from '../api/types.gen.ts';
import { placeLine } from '../app/placeLine.ts';
import { timeLeft } from '../app/tonight.ts';
import { clock } from '../words.ts';
import { rowOf } from '../kit/seeThrough.ts';
import { changing } from '../app/tryEdit.ts';
import { onScreen, parseLed, type RGB as LedRGB } from '../kit/ledColor.ts';

/** A column of the stack: a place, under its zone. */
export interface Col {
  /** Unique among the columns ("zone/place"): a place across zones has a column under each. */
  key: string;
  place: string;
  name: string;
  zone: string | null;
  /** The column's index in the site document's columns: what a look's cells are counted by. */
  at: number;
  strips: readonly number[];
  /** The first column of its zone (a little room before it). */
  first: boolean;
  /** No strip of it can light: it is hatched. */
  unwired: boolean;
}

export interface ZoneHead {
  id: string;
  /** The zone's own place: what choosing the zone's name chooses. */
  place: string;
  name: string;
  /** The columns it spans. */
  from: number;
  span: number;
}

export type Mark = 'lit' | 'covered' | 'hatched' | 'ghost' | 'gap' | 'empty';

export interface Cell {
  mark: Mark;
  part: boolean;
}

/** What a row's picture shows: a saved look's sprite, or a raw pattern's. */
export type Picture = { look: string } | { pattern: string };

export interface Row {
  /** The look's id on the house, or the try-on item for a new look. */
  key: string;
  /** The look on the house it is (an edit is in place in its own row); null for a new look being tried on. */
  id: string | null;
  name: string;
  picture: Picture;
  /** The one color it is drawn in, when it has no saved picture (a quick light: ownColor), else null. */
  color: string | null;
  percent: number;
  /** Where it is, the stack's way (commas). */
  place: string;
  /** Where it is, as the server gives it (the edit's while one waits): what working the row changes (row.ts). */
  where: Where;
  /** "· 9 min left", when it takes itself off. */
  until: string | null;
  sheer: boolean;
  section: 'try' | 'house';
  /** An edit waiting, from the try-on: this row's look will change. */
  edit: TryOnLook | null;
  /** While an edit waits: the look's brightness and place as the house has them (percent and place above are the edit's); else null (FX2b, SB4). */
  house: { percent: number; place: string } | null;
  cells: Cell[];
}

export interface ResultCell {
  mark: 'lit' | 'hatched' | 'ghost' | 'empty';
  /** The row that shows there. */
  row: string | null;
  picture: Picture | null;
}

/** The marks the stack's key names, in its order, each only when some cell shows it ('dimmed': a place put out at 0%, S8, which the stack adds from the dimmers). */
export type KeyMark = 'covered' | 'level' | 'notWired' | 'tryingOn' | 'gap' | 'dimmed';
/** The key's order (the design's): a reserved place is drawn where its mark will be, so its coming moves no other entry (T-main). */
export const KEY_ORDER: readonly KeyMark[] = ['covered', 'level', 'notWired', 'tryingOn', 'gap', 'dimmed'];

export interface Model {
  cols: Col[];
  zones: ZoneHead[];
  rows: Row[];
  result: ResultCell[];
  key: KeyMark[];
  /** Something is being tried on: the try-on's heading and "After you put it on". */
  trying: boolean;
}

type Range = readonly [number, number];

/** columnsOf lists the stack's columns: each zone's, in the document's order, then any column in no zone. */
export function columnsOf(site: Pick<Site, 'columns' | 'zones' | 'strips'>, strips?: readonly StripState[] | null): { cols: Col[]; zones: ZoneHead[] } {
  const all = site.columns ?? [];
  const index = new Map(all.map((c, i) => [c.place, i]));
  const condition = new Map((strips ?? []).map((s) => [s.id, s.condition]));
  const unwired = (c: Column) => {
    const ids = c.strips ?? [];
    if (ids.length === 0) return false;
    return ids.every((i) => {
      const s = site.strips?.[i];
      return (condition.get(s?.id ?? '') ?? s?.condition ?? 'working') !== 'working';
    });
  };
  const cols: Col[] = [];
  const zones: ZoneHead[] = [];
  const seen = new Set<string>();
  for (const z of site.zones ?? []) {
    const list = z.columns ?? [];
    if (list.length === 0) continue;
    zones.push({ id: z.id, place: z.place, name: z.name, from: cols.length, span: list.length });
    list.forEach((c, i) => {
      const at = index.get(c.place) ?? -1;
      seen.add(c.place);
      // The document's column for its cells and strips; the zone's own may list only its part.
      const doc = all[at] ?? c;
      cols.push({ key: `${z.id}/${c.place}`, place: c.place, name: c.name, zone: z.id, at, strips: doc.strips ?? [], first: i === 0 && cols.length > 0, unwired: unwired(doc) });
    });
  }
  // A strip in no zone is a column of the house's alone (and a site with no zones has only these).
  all.forEach((c, at) => {
    if (seen.has(c.place)) return;
    cols.push({ key: c.place, place: c.place, name: c.name, zone: null, at, strips: c.strips ?? [], first: cols.length > 0 && cols[cols.length - 1]?.zone !== null, unwired: unwired(c) });
  });
  return { cols, zones };
}

/** columnRanges is each document column's lights, as inclusive ranges from its strips. */
export function columnRanges(site: Pick<Site, 'columns' | 'strips'>): Range[][] {
  return (site.columns ?? []).map((c) =>
    (c.strips ?? []).flatMap((i) => {
      const s = site.strips?.[i];
      return s && s.last >= s.first ? [[s.first, s.last] as const] : [];
    }),
  );
}

/** overlap counts the lights two lists of inclusive ranges share. */
function overlap(a: readonly Range[], b: readonly Range[]): number {
  let n = 0;
  for (const [a0, a1] of a) for (const [b0, b1] of b) n += Math.max(0, Math.min(a1, b1) - Math.max(a0, b0) + 1);
  return n;
}

/** cellsOf works out a look's cell per document column from its lights: what the server does for a look on the house. */
export function cellsOf(spans: readonly (readonly [number, number])[] | null, ranges: readonly Range[][]): ('on' | 'part' | 'off')[] {
  return ranges.map((r) => {
    const size = r.reduce((n, [lo, hi]) => n + hi - lo + 1, 0);
    const n = overlap(spans ?? [], r);
    return n === 0 ? 'off' : n >= size ? 'on' : 'part';
  });
}

/** percentOf is a brightness as a whole percent. */
const percentOf = (b: number) => Math.round(b * 100);

/**
 * seenThrough is a try-on's See-through as the server reads it, the engine's
 * from the try-on's own settings (TryOnLook.see_through): the settings panel
 * reads the same (Panel.tsx), never the look on the house it changes (review
 * 1, M3). Not inspected (null), it is read from its values with gaps unknown.
 */
export function seenThrough(l: Pick<TryOnLook, 'see_through' | 'values'>): boolean {
  return l.see_through ? l.see_through.mode !== 'off' : sheerOf(l.values, null);
}

/** sheerOf says whether a look rides over what is under it (its See-through is not Off). */
export function sheerOf(values: Readonly<Record<string, unknown>> | null | undefined, gaps: boolean | null): boolean {
  const blend = typeof values?.blend === 'string' ? (values.blend as string) : 'replace';
  const opacity = typeof values?.opacity === 'number' ? (values.opacity as number) : 1;
  return rowOf(blend, opacity, { leavesGaps: gaps }) !== 'off';
}

/**
 * minutesLeft is "9 min left" for a look that takes itself off, from now: the phone's one function (tonight.ts
 * timeLeft), so a ten-minute look never starts at "11 min left" (S14: the stack rounded up, on a clock up to half a
 * minute old). now is the server's time (serverClock.ts), at most ten seconds old (Studio.tsx).
 */
export function minutesLeft(until: string | null, now: number): string | null {
  if (!until || !(Date.parse(until) - now > 0)) return null;
  return timeLeft(until, now, (ms) => clock(ms));
}

export interface Inputs {
  site: Pick<Site, 'columns' | 'zones' | 'strips' | 'places'>;
  strips?: readonly StripState[] | null | undefined;
  /** The looks on the house, top first. */
  house: readonly HouseLook[];
  /** This screen's try-on, or null. */
  tryon: TryOn | null;
  now: number;
}

interface Built {
  key: string;
  id: string | null;
  name: string;
  picture: Picture;
  color: string | null;
  percent: number;
  where: Where;
  until: string | null;
  sheer: boolean;
  section: 'try' | 'house';
  edit: TryOnLook | null;
  /** The house's own, while an edit waits. */
  house: { percent: number; where: Where } | null;
  cells: readonly ('on' | 'part' | 'off')[];
  covered: readonly ('none' | 'part' | 'all' | 'unknown')[] | null;
}

const pictureOf = (look: string, pattern: string): Picture => (look ? { look } : { pattern });

/**
 * ownColor is the one color a look with no saved picture is drawn in (S46): a quick light ("White") carries its color
 * in its values, and its pattern's picture is of the pattern's default (amber), not of the look. Null for the rest.
 */
export function ownColor(l: Pick<TryOnLook, 'look' | 'values'>): string | null {
  const c = l.look ? null : l.values?.color;
  return typeof c === 'string' && c !== '' ? c : null;
}

/**
 * ownColors is the one way a look with no saved picture is drawn (S46; FX2b, SB29): its own color as the screen shows
 * it, white LED and all, or null for a look with a saved picture (its sprite draws it). The stack's swatches and the
 * settings panel's chip and Brightness bar use it, so a quick white light is never drawn in another look's colors.
 */
export function ownColors(l: Pick<TryOnLook, 'look' | 'values'>): LedRGB[] | null {
  return colorsOfOwn(ownColor(l));
}

/** colorsOfOwn is a look's own color (Row.color, ownColor's) as the screen draws it, or null. */
export function colorsOfOwn(color: string | null): LedRGB[] | null {
  const c = color ? parseLed(color) : null;
  return c ? [onScreen(c)] : null;
}

/** model builds the stack: columns, rows (the try-on's, then the house's), the result row and the key. */
export function model(i: Inputs): Model {
  const { cols, zones } = columnsOf(i.site, i.strips);
  const ranges = columnRanges(i.site);
  // What waits to be put on: the try-on's looks, less one that is gone (tryEdit.ts).
  const tryLooks = changing(i.tryon?.looks);
  const trying = tryLooks.length > 0;
  const edits = new Map(tryLooks.filter((l) => l.edit).map((l) => [l.edit as string, l]));

  const built: Built[] = [];
  // The try-on's new looks first, under their own heading: they go on top, the first added lowest.
  for (const l of [...tryLooks].reverse()) {
    if (l.edit) continue;
    built.push({
      key: l.item,
      id: null,
      name: l.name,
      picture: pictureOf(l.look, l.pattern),
      color: ownColor(l),
      percent: percentOf(l.brightness),
      where: l.place,
      until: null,
      sheer: seenThrough(l),
      section: 'try',
      edit: null,
      house: null,
      cells: cellsOf(l.place.spans, ranges),
      covered: null,
    });
  }
  for (const h of i.house) {
    const e = edits.get(h.id) ?? null;
    built.push({
      key: h.id,
      id: h.id,
      name: h.name,
      picture: pictureOf(h.look, h.pattern),
      color: ownColor(h),
      percent: percentOf(e ? e.brightness : h.brightness),
      where: e ? e.place : h.place,
      until: minutesLeft(h.until, i.now),
      sheer: e ? seenThrough(e) : h.see_through.mode !== 'off',
      section: 'house',
      edit: e,
      house: e ? { percent: percentOf(h.brightness), where: h.place } : null,
      cells: e ? cellsOf(e.place.spans, ranges) : (h.cells ?? cellsOf(h.place.spans, ranges)),
      covered: e ? null : h.covered,
    });
  }

  const tried = (b: Built) => b.section === 'try' || b.edit !== null;
  const rows: Row[] = built.map((b, ri) => {
    const raw = cols.map((c) => (c.at >= 0 ? (b.cells[c.at] ?? 'off') : 'off'));
    const on = raw.map((x) => x !== 'off');
    const first = on.indexOf(true);
    const last = on.lastIndexOf(true);
    const cells: Cell[] = cols.map((c, ci) => {
      const x = raw[ci] ?? 'off';
      if (x === 'off') return { mark: first >= 0 && ci > first && ci < last ? 'gap' : 'empty', part: false };
      const part = x === 'part';
      if (c.unwired) return { mark: trying && tried(b) ? 'ghost' : 'hatched', part };
      // What covers it: with a try-on, the rows above it by their places; without, the house's own measure.
      let covered: boolean;
      if (trying || b.covered === null) {
        covered = built.slice(0, ri).some((a) => !a.sheer && (a.cells[c.at] ?? 'off') === 'on');
      } else {
        covered = b.covered[c.at] === 'all';
      }
      return { mark: covered ? 'covered' : 'lit', part };
    });
    return {
      key: b.key,
      id: b.id,
      name: b.name,
      picture: b.picture,
      color: b.color,
      percent: b.percent,
      place: placeLine(b.where, { places: i.site.places, joiner: 'commas' }),
      where: b.where,
      until: b.until,
      sheer: b.sheer,
      section: b.section,
      edit: b.edit,
      house: b.house ? { percent: b.house.percent, place: placeLine(b.house.where, { places: i.site.places, joiner: 'commas' }) } : null,
      cells,
    };
  });

  const result: ResultCell[] = cols.map((c, ci) => {
    // The top look that shows at the place; a see-through one rides over
    // what is under it, so it shows there only when nothing else is.
    const shows = (ri: number) => ['lit', 'ghost', 'hatched'].includes(rows[ri]?.cells[ci]?.mark ?? '');
    let top = built.findIndex((b, ri) => !b.sheer && shows(ri));
    if (top < 0) top = built.findIndex((_b, ri) => shows(ri));
    if (top < 0) return { mark: 'empty', row: null, picture: null };
    const b = built[top] as Built;
    const mark = c.unwired ? (trying && tried(b) ? 'ghost' : 'hatched') : 'lit';
    return { mark, row: b.key, picture: b.picture };
  });

  const marks = new Set<Mark>(rows.flatMap((r) => r.cells.map((x) => x.mark)));
  for (const r of result) marks.add(r.mark);
  const key: KeyMark[] = [];
  if (marks.has('covered')) key.push('covered');
  // A look below its full level, drawn on a cell (SB28): the level's own mark, named only when one is on the screen.
  if (rows.some((r) => r.percent < 100 && r.cells.some((x) => cellForm(x.mark, r.percent).level !== null))) key.push('level');
  if (marks.has('hatched')) key.push('notWired');
  if (trying) key.push('tryingOn');
  if (marks.has('gap')) key.push('gap');
  return { cols, zones, rows, result, key, trying };
}

/** columnOfStrip finds the first stack column holding a strip (by its index in the document), or -1. */
export function columnOfStrip(cols: readonly Col[], strip: number): number {
  return cols.findIndex((c) => c.strips.includes(strip));
}

/**
 * pillCounts says how many places lie beyond each edge of the columns'
 * scroller: a column counts as beyond when less than half of it shows.
 * lefts are the columns' left edges and width their width, in the
 * scroller's content; [from, to) is what shows.
 */
export function pillCounts(lefts: readonly number[], width: number, from: number, to: number): { before: number; after: number } {
  let before = 0;
  let after = 0;
  for (const l of lefts) {
    if (l + width / 2 <= from) before++;
    else if (l + width / 2 > to) after++;
  }
  return { before, after };
}

/**
 * nextZoneStart is where "N more" scrolls the columns to, so one press
 * moves one zone along: going on, the next zone's start comes to the left
 * edge (null: there is none, so to the end); going back, the start of the
 * zone before the one at the edge.
 */
export function nextZoneStart(zoneLefts: readonly number[], from: number, side: 'before' | 'after'): number | null {
  if (side === 'after') return zoneLefts.find((l) => l > from + 1) ?? null;
  const back = zoneLefts.filter((l) => l < from - 1);
  return back.length ? (back[back.length - 1] as number) : 0;
}

/**
 * placeFor is where a look dropped on a strip goes: the smallest named
 * place that holds all of the strip (the first rung of its ladder that is
 * not the strip itself), else the strip's own place; null for no strip.
 */
export function placeFor(site: Pick<Site, 'strips'>, strip: number | null): string | null {
  if (strip === null) return null;
  const s = site.strips?.[strip];
  if (!s) return null;
  return s.ladder?.find((r) => !r.strip)?.place ?? s.place ?? null;
}

export interface TryLineWords {
  /** A look on every place of the house: the one case "everything" is said of (S9). */
  overAll: (name: string) => string;
  /** A look on part of the house, and what is on there now that it goes on top of. */
  over: (name: string, place: string, under: readonly string[]) => string;
  /** A look on part of the house where nothing is on now. */
  alone: (name: string, place: string) => string;
  /** Looks already on that change in their place. */
  change: (names: string) => string;
}

/**
 * tryLine is the stack's heading while something is being tried on (S9): for each new look, the place it will go on
 * and what is on there now that it goes on top of, by name; "everything" only of a look on every place; then the
 * looks already on that will change in their place. From the rows' bars (structure, not light, as the result row
 * is): a look on the house is under a new look where their bars share a column.
 */
export function tryLine(rows: readonly Row[], w: TryLineWords): string {
  const inBar = (c: Cell) => c.mark !== 'empty' && c.mark !== 'gap';
  const house = rows.filter((r) => r.section === 'house');
  const parts: string[] = [];
  for (const t of rows.filter((r) => r.section === 'try')) {
    if (t.cells.length > 0 && t.cells.every(inBar)) {
      parts.push(w.overAll(t.name));
      continue;
    }
    const under = house.filter((h) => h.cells.some((c, i) => inBar(c) && t.cells[i] !== undefined && inBar(t.cells[i] as Cell))).map((h) => h.name);
    parts.push(under.length > 0 ? w.over(t.name, t.place, under) : w.alone(t.name, t.place));
  }
  const edits = rows.filter((r) => r.edit !== null && r.section === 'house').map((r) => r.name);
  if (edits.length > 0) parts.push(w.change(edits.join(', ')));
  return parts.join(' ');
}

/** What the dimmers are, for the stack: the whole house's level, and each zone's by its id. */
export interface DimmerLevels {
  house: { level: number };
  zones: readonly { zone: string; name: string; level: number }[] | null;
}

/** outputOf is the share of a look's light a column puts out: the whole house's dimmer times its zone's (S8). */
export function outputOf(col: Pick<Col, 'zone'>, d: DimmerLevels | null | undefined): number {
  if (!d) return 1;
  const zone = col.zone ? (d.zones ?? []).find((z) => z.zone === col.zone) : undefined;
  return d.house.level * (zone ? zone.level : 1);
}

/** What a row's cell is drawn with, besides its colors (FX2b, SB28). */
export interface CellForm {
  /** Faded: a newer look covers it (the design's covered cell). */
  faded: boolean;
  /** The key's dotted mark on it: covered, told by its form and not by how dark it is. */
  dotted: boolean;
  /** Its look's level, 0 to 1, drawn as a bar along its foot when below full; null at full, or where nothing is drawn. */
  level: number | null;
}

/**
 * cellForm is how a row's cell is drawn (SB28): a covered cell is faded with the key's dotted mark; a look below its
 * full level (a look's own brightness) keeps its level in the swatch's colors and gains a bar along the cell's foot as
 * long as that level. So a look at half under a low house dimmer is never read as hidden: hidden is dotted, dimmed is
 * barred. A covered cell at half has both. Nothing is drawn on an empty cell, a gap or a cell not wired.
 */
export function cellForm(mark: Mark, percent: number): CellForm {
  const drawn = mark === 'lit' || mark === 'covered' || mark === 'ghost';
  const covered = mark === 'covered';
  return { faded: covered, dotted: covered, level: drawn && percent < 100 ? Math.max(0, percent) / 100 : null };
}

/** SWATCH_FLOOR is the least a swatch is drawn at, so a look at 1% can still be told from another (S22). */
export const SWATCH_FLOOR = 0.3;

/**
 * swatchLevel is how strongly a swatch is drawn for a light level from 0 to 1 (S8, S22): in proportion above the
 * floor, so a look at half reads darker than one at full and either can still be told by its colors. 0 is drawn by
 * the dark mark, never by this.
 */
export function swatchLevel(level: number): number {
  const l = Math.max(0, Math.min(1, level));
  return SWATCH_FLOOR + (1 - SWATCH_FLOOR) * l;
}

/**
 * dimmersSay is the Dimmers button's words (S8): the whole house's level, and, when a zone's dimmer is at 0% or
 * lower than the whole house's, that zone by name ("Street off", "Street 40%"), or how many.
 */
export function dimmersSay(d: DimmerLevels | null | undefined, pct: (level: number) => string): string {
  const house = d?.house.level ?? 1;
  const zones = d?.zones ?? [];
  const off = zones.filter((z) => z.level <= 0);
  const low = zones.filter((z) => z.level > 0 && z.level < house);
  const parts = [`Dimmers · ${pct(house)}`];
  if (off.length === 1) parts.push(`${(off[0] as (typeof zones)[number]).name} off`);
  else if (off.length > 1) parts.push(`${off.length} zones off`);
  if (low.length === 1) parts.push(`${(low[0] as (typeof zones)[number]).name} ${pct((low[0] as (typeof zones)[number]).level)}`);
  else if (low.length > 1) parts.push(`${low.length} zones lower`);
  return parts.join(' · ');
}

/**
 * whyLine is a row's line when its look has lights that do not show (S1), whether or not the row is chosen: the
 * server's reason in its own words, with "Why?" to the light path beside it. A look that shows nothing for a cause
 * the app can fix (a dimmer, power, a controller) has its amber reason; one on places not wired yet says so plainly;
 * one that shows in part, some of its lights unable to light, says what stops them. A look covered by a newer look
 * has none: the stack draws that, cell by cell.
 */
export function whyLine(l: Pick<HouseLook, 'showing' | 'not_showing' | 'cant_light'>, w: { notShowing: (why: string) => string; notWired: string; partDark: (why: string, known: boolean) => string }): { words: string; tone: 'warn' | 'plain' } | null {
  const ns = l.not_showing;
  // Some of its lights cannot light (FX2 review 1, S-F1): a look that shows in part has its line too, from cant_light,
  // as the phone's Tonight says it (tonight.ts partDark): what stops them, and that part stays dark, or that what
  // part shows is not known.
  if (!ns) return l.cant_light ? { words: w.partDark(l.cant_light.text, l.cant_light.step === 'strips'), tone: 'warn' } : null;
  if (ns.step === 'look' && ns.cause === 'covered') return null;
  if (ns.step === 'strips' && ns.cause === 'not_wired') return { words: w.notWired, tone: 'plain' };
  return { words: w.notShowing(ns.text), tone: 'warn' };
}

/**
 * cutName is a place's name as its column can show it (S12): whole when it fits; else its start and its last word
 * whole, joined by "…" ("Front d… lane"), so two names that differ only at the end stay apart; else, when even the
 * last word with a start does not fit, as much of its start as fits, then "…". Never cut inside the last word.
 * fits says whether a text fits the column's lines.
 */
export function cutName(name: string, fits: (text: string) => boolean): string {
  if (fits(name)) return name;
  // Read whole first (FX2b, SB10): a word too wide for the column is broken with a hyphen at the place nearest its
  // middle that fits (a soft hyphen: drawn only where the line breaks), so a one-word name takes the empty lines above
  // it, and a short two-word name keeps its first word, before anything is cut.
  const whole = hyphenated(name, fits);
  if (whole !== null) return whole;
  const words = name.trim().split(/\s+/);
  const last = words.length > 1 ? (words[words.length - 1] as string) : '';
  const head = last ? name.slice(0, name.length - last.length).trimEnd() : name;
  const longest = (make: (k: number) => string, max: number): number => {
    let lo = 0;
    let hi = max;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (fits(make(mid))) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  if (last) {
    const withLast = (k: number) => `${head.slice(0, k).trimEnd()}… ${last}`;
    const k = longest(withLast, head.length - 1);
    if (k > 0 && fits(withLast(k))) return withLast(k);
  }
  const end = (k: number) => `${name.slice(0, k).trimEnd()}…`;
  return end(longest(end, name.length - 1));
}

/** A soft hyphen: a place a word may break, drawn as a hyphen only where it does. */
export const SHY = '\u00AD';

/**
 * hyphenated is a name with each word that does not fit the column alone broken by a soft hyphen at the place nearest
 * its middle where both halves do (at least 3 letters each side), when the name then fits; null when it does not.
 */
function hyphenated(name: string, fits: (text: string) => boolean): string | null {
  const words = name.trim().split(/\s+/);
  let changed = false;
  const out = words.map((w) => {
    if (w.length < 6 || fits(w)) return w;
    const ks = [...Array(w.length - 5).keys()].map((i) => i + 3).sort((a, b) => Math.abs(a - w.length / 2) - Math.abs(b - w.length / 2));
    for (const k of ks) {
      const broken = `${w.slice(0, k)}${SHY}${w.slice(k)}`;
      if (fits(broken)) {
        changed = true;
        return broken;
      }
    }
    return w;
  });
  const t = out.join(' ');
  return changed && fits(t) ? t : null;
}

/**
 * onWords is what Looks says of a saved look that is on the house (S38): "On the house now" when any of it shows,
 * or, when a newer look covers it everywhere, that it is on and hidden, under which look. Null when it is not on.
 */
export function onWords(on: readonly Pick<HouseLook, 'showing' | 'hidden_by'>[], w: { on: string; hidden: (under: string) => string }): string | null {
  if (on.length === 0) return null;
  if (on.some((l) => l.showing !== 'hidden')) return w.on;
  const under = on.flatMap((l) => l.hidden_by ?? []).map((x) => x.name);
  return w.hidden([...new Set(under)].join(' and '));
}

/**
 * mostOf is the look that shows on more than half of the house's places, or null (FX2b, SB23; review 1, M5): of the
 * result row's places with any light (not empty), those where the look drawn on top is lit there (not "not wired yet",
 * not a ghost), its place's dimmers above 0 (`dark` false), and the look itself known to show (its showing "all" or
 * "part", the server's word). A look counts only with strictly more than half of those places and no tie; nothing is
 * claimed of a look whose showing is not known, or that shows nowhere.
 */
export function mostOf(
  rows: readonly (Pick<Row, 'key' | 'name'> & { showing?: string | null })[],
  result: readonly (Pick<ResultCell, 'row' | 'mark'> & { dark?: boolean })[],
): string | null {
  const places = result.filter((c) => c.mark !== 'empty').length;
  if (places === 0) return null;
  const shows = new Map(rows.map((r) => [r.key, r.showing === 'all' || r.showing === 'part']));
  const n = new Map<string, number>();
  for (const c of result) if (c.row !== null && c.mark === 'lit' && !c.dark && shows.get(c.row)) n.set(c.row, (n.get(c.row) ?? 0) + 1);
  const sorted = [...n.entries()].sort((a, b) => b[1] - a[1]);
  const [top, next] = sorted;
  if (!top || top[1] * 2 <= places || (next && next[1] === top[1])) return null;
  return rows.find((r) => r.key === top[0])?.name ?? null;
}

/** A row's box in the rows' window's own coordinates, and whether it is one of the looks that are on (not a heading). */
export interface RowBox {
  top: number;
  bottom: number;
}

/**
 * hiddenRows counts the rows that are not wholly in the rows' window, by the edge they left (FX2d, SC3): a row cut at
 * the top edge or wholly above it is "above", one cut at the foot or wholly below it "below". Every row is either whole
 * in the window or counted at one edge, and the two counts add up to the rows not whole. A rounding's half pixel is in.
 */
export function hiddenRows(rows: readonly RowBox[], win: RowBox): { above: number; below: number } {
  let above = 0;
  let below = 0;
  for (const r of rows) {
    if (r.top >= win.top - 0.5 && r.bottom <= win.bottom + 0.5) continue;
    // Not whole: by where its middle is, against the window's middle, so a row taller than the window is counted once.
    if ((r.top + r.bottom) / 2 < (win.top + win.bottom) / 2) above++;
    else below++;
  }
  return { above, below };
}

/**
 * keyOnOneLine is what the stack's key draws on the title's one row (a column open beside the stack: T-main, the
 * orchestrator's decision): its marks, in their order, for as many as fit whole, and, where they do not all fit, "N
 * more" after them, which opens the whole key, so every mark the stack draws is named. Then, while a row is chosen,
 * as many of the reserved places (marks a first change can bring, unseen until they show) as fit after the marks,
 * when every mark is drawn. By the widths and the room alone: marks and reserved are the entries' widths, more the
 * widest "N more" control's, gap the room between entries. Where not even "N more" fits (ownRow), the key takes a row
 * of its own under the title and draws every mark and reserved place: a mark with no name anywhere, or a control over
 * the heading, is content that cannot be read. keyRow below first gives it the room of the Dimmers button's words.
 */
export function keyOnOneLine(marks: readonly number[], reserved: readonly number[], more: number, room: number, gap: number): { marks: number; reserved: number; ownRow: boolean } {
  const span = (ws: readonly number[]) => ws.reduce((n, w) => n + w, 0) + gap * Math.max(0, ws.length - 1);
  const fits = (w: number) => w <= room + 0.5;
  if (fits(span(marks))) {
    let r = 0;
    while (r < reserved.length && fits(span([...marks, ...reserved.slice(0, r + 1)]))) r++;
    return { marks: marks.length, reserved: r, ownRow: false };
  }
  if (!fits(more)) return { marks: marks.length, reserved: reserved.length, ownRow: true };
  let n = 0;
  while (n < marks.length - 1 && fits(span(marks.slice(0, n + 1)) + gap + more)) n++;
  return { marks: n, reserved: 0, ownRow: false };
}

/**
 * keyRow is keyOnOneLine with the Dimmers button beside it (T-main review 1, M1): room is the title's row beside its
 * heading with no Dimmers button, and saying the button's widths saying its words, then fewer: all of them ("Dimmers ·
 * 0% · 5 zones off"), its first two ("Dimmers · 0%"), its level alone beside its dimmer icon ("0%"); its whole words
 * are always its spoken name. The first that leaves "N more" room is drawn (words, its index); only where even the
 * last leaves none does the key take a row of its own. By the widths alone, so the same at rest and with a row chosen,
 * and the title's row keeps its one line wherever it can (a row of its own left the rows' window no row at 900 px).
 */
export function keyRow(marks: readonly number[], reserved: readonly number[], more: number, room: number, saying: readonly number[], gap: number): { marks: number; reserved: number; ownRow: boolean; words: number } {
  let fit = keyOnOneLine(marks, reserved, more, room - (saying[0] ?? 0) - gap, gap);
  let words = 0;
  while (fit.ownRow && words < saying.length - 1) {
    words++;
    fit = keyOnOneLine(marks, reserved, more, room - (saying[words] ?? 0) - gap, gap);
  }
  return { ...fit, words };
}
