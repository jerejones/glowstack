// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Working a row of the stack (D3a; d-stack-menu, the design's "Working a
// row"): a look is one bar across the columns, with gaps where it is not
// on a place between two it is on. Pure, so node --test runs it
// (row.test.ts). studio/Stack.tsx draws it; studio/barEnd.ts is the
// handles' adapter.
//
//   - The chosen place moves along the bar (Left and Right in a chosen
//     row): over the places the look is on and the gaps between them; with
//     no place chosen the first Right chooses the leftmost and the first
//     Left the rightmost; from a place outside the bar, the nearest place
//     of the bar on that side.
//   - Each handle moves one end of the bar a column at a time, never past
//     the other end. Pulling outward adds the places it passes, pushing
//     inward takes them away, and an end never rests on a gap: pushed in
//     past the last place of a part, it goes to the next place the look is
//     on. The edit is read from the bar as it was when the edit began: the
//     old bar with that end moved, the old gaps inside what remains kept;
//     so a handle moved in and back changes nothing.
//   - The menu is about the chosen row and the chosen place: "Take off
//     here" on a place the look is on (not its only one), "Take off on
//     Zone" on a zone or group it is partly on, "Put back here" then "Take
//     off" on a gap, and "Take off" alone otherwise. Its lines say where the
//     look stays and what shows there instead.

import { placeLine } from '../app/placeLine.ts';
import type { HouseLook, Site, TryOnLook } from '../api/types.gen.ts';
import type { Col, Row } from './stack.ts';
import { lightsOf, meets, setOf, within, without, withPlace, whereOf, type Lookup, type PlaceSet, type Range } from '../app/placeSet.ts';

/** The columns a row's bar is on (a cell that is lit, covered, not wired or tried, whole or part). */
export function barOf(row: Pick<Row, 'cells'>): boolean[] {
  return row.cells.map((c) => c.mark !== 'empty' && c.mark !== 'gap');
}

/** span is the bar's first and last column, or null for a bar on none of the columns. */
export function span(on: readonly boolean[]): { first: number; last: number } | null {
  const first = on.indexOf(true);
  return first < 0 ? null : { first, last: on.lastIndexOf(true) };
}

export type End = 'left' | 'right';

/** stops are where a handle may rest: anywhere outward of its end, and on the places of the bar inward, never on a gap or past the other end. */
export function stops(on: readonly boolean[], end: End): number[] {
  const s = span(on);
  if (!s) return [];
  const out: number[] = [];
  if (end === 'left') {
    for (let i = 0; i <= s.last; i++) if (i <= s.first || on[i]) out.push(i);
  } else {
    for (let i = s.first; i < on.length; i++) if (i >= s.last || on[i]) out.push(i);
  }
  return out;
}

/** snap is the stop a handle rests on for a column under the pointer: on a gap inward it goes on to the next place the look is on. */
export function snap(list: readonly number[], at: number, end: End): number | null {
  if (list.length === 0) return null;
  if (list.includes(at)) return at;
  const lo = list[0] as number;
  const hi = list[list.length - 1] as number;
  if (at < lo) return lo;
  if (at > hi) return hi;
  return end === 'left' ? (list.find((i) => i > at) ?? hi) : ([...list].reverse().find((i) => i < at) ?? lo);
}

/** stepEnd is a handle's next stop from where it rests, one key's step (dir -1 is Left), or null at the last. */
export function stepEnd(list: readonly number[], at: number, dir: -1 | 1): number | null {
  const i = list.indexOf(at);
  if (i < 0) return null;
  return list[i + dir] ?? null;
}

/** moved is the bar with one end at a column: the old bar with that end moved, its gaps inside what remains kept. */
export function moved(on: readonly boolean[], end: End, at: number): boolean[] {
  const s = span(on);
  if (!s) return [...on];
  return on.map((x, i) => {
    if (end === 'left') return i < at ? false : i < s.first ? true : x;
    return i > at ? false : i > s.last ? true : x;
  });
}

/**
 * endSet is the place set of a bar with one end moved to a column, made
 * from the set it had: each place the move takes off goes, each it puts
 * on comes, a place still on in another of its columns stays. Null when
 * the move changes nothing or the set cannot say it exactly (placeSet.ts).
 */
export function endSet(set: PlaceSet, cols: readonly Pick<Col, 'place'>[], on: readonly boolean[], end: End, at: number, look: Lookup): PlaceSet | null {
  const next = moved(on, end, at);
  const nowOn = new Set(cols.filter((_c, i) => next[i]).map((c) => c.place));
  const wasOn = new Set(cols.filter((_c, i) => on[i]).map((c) => c.place));
  let out: PlaceSet | null = set;
  let changed = false;
  for (const p of wasOn) {
    if (nowOn.has(p) || !out) continue;
    out = without(out, p, look);
    changed = true;
  }
  for (const p of nowOn) {
    if (wasOn.has(p) || !out) continue;
    out = withPlace(out, p, look);
    changed = true;
  }
  return changed ? out : null;
}

/** startOf is where a handle rests on a bar: its end's column. */
export function startOf(on: readonly boolean[], end: End): number | null {
  const s = span(on);
  return s ? (end === 'left' ? s.first : s.last) : null;
}

/**
 * placeStep is the chosen place after Left (-1) or Right (1) in a chosen
 * row: the column it goes to, along the bar's places and gaps. chosen is
 * the columns the chosen place covers ([] for none). Null: nowhere to go.
 */
export function placeStep(on: readonly boolean[], chosen: readonly number[], dir: -1 | 1): number | null {
  const s = span(on);
  if (!s) return null;
  if (chosen.length === 0) return dir > 0 ? s.first : s.last;
  const from = dir > 0 ? Math.max(...chosen) : Math.min(...chosen);
  const next = from + dir;
  if (dir > 0) return next > s.last ? null : Math.max(next, s.first);
  return next < s.first ? null : Math.min(next, s.last);
}

/** columnsOf are the columns a place covers: those whose lights are all inside it. */
export function columnsOf(place: string, cols: readonly Pick<Col, 'place'>[], look: Lookup): number[] {
  const p = look.spans(place);
  if (!p) return [];
  return columnsIn(p, cols, look);
}

/** columnsIn are the columns whose lights are all inside the given lights (a chosen set's: FX7). */
export function columnsIn(p: readonly Range[], cols: readonly Pick<Col, 'place'>[], look: Lookup): number[] {
  return cols.flatMap((c, i) => (within(look.spans(c.place) ?? [[0, -1]], p) && (look.spans(c.place) ?? []).length > 0 ? [i] : []));
}

export type MenuID = 'takeOffHere' | 'takeOffOn' | 'putBack' | 'takeOff' | 'onePlace' | 'why';

export interface MenuItem {
  id: MenuID;
  label: string;
  says: string;
  /** For "Take off here" and "Take off on": the place it is taken off; for "Put back here", the set it puts on. */
  place?: string;
  set?: PlaceSet;
}

export interface RowMenu {
  /** Its first line: what it is about, "Ember sweep on Shed north". */
  title: string;
  items: MenuItem[];
}

/**
 * What the menu needs to know about what else is on a place, from the facts and never from the stack's drawing: the
 * stack draws an edit waiting in its house row, so a row's cells mix the house with this screen's changes (WP9
 * review 2, M1). house is the house's looks as the server has them, top first, each on its house place; waiting is
 * this screen's private work, each on the place it would have: a new look, or a change to a look on the house.
 */
export interface Around {
  house: readonly { id: string; name: string; spans: readonly Range[] }[];
  waiting: readonly { name: string; edit: string | null; spans: readonly Range[] }[];
}

/** aroundOf reads Around from the house topic's looks (top first) and this screen's try-on looks (none gone). */
export function aroundOf(house: readonly Pick<HouseLook, 'id' | 'name' | 'place'>[], mine: readonly Pick<TryOnLook, 'name' | 'edit' | 'place' | 'gone'>[]): Around {
  return {
    house: house.map((l) => ({ id: l.id, name: l.name, spans: l.place.spans ?? [] })),
    waiting: mine.filter((l) => !l.gone).map((l) => ({ name: l.name, edit: l.edit ?? null, spans: l.place.spans ?? [] })),
  };
}

/**
 * onHere is what else is on a place's lights (decision 20: what is so, never what a removal will light): the first
 * look under this one on the house, by the house's own places and order (a look this screen has moved away is still
 * under it on the house until that change is put on), and the changes waiting on this screen that are on it there,
 * a change to a look on the house included, never this row's own. It says nothing of what shows: a dimmer at 0%, or a
 * look above, can leave a look on a place dark, and only the light path says what is lit.
 */
export function onHere(around: Around, look: string, here: readonly Range[]): { under: string | null; waiting: { name: string; edit: boolean }[] } {
  const at = around.house.findIndex((l) => l.id === look);
  const under = at < 0 ? null : (around.house.slice(at + 1).find((l) => meets(l.spans, here))?.name ?? null);
  const waiting = around.waiting.filter((w) => w.edit !== look && meets(w.spans, here)).map((w) => ({ name: w.name, edit: w.edit !== null }));
  return { under, waiting };
}

/**
 * onePlaceLabel is the label of every item of a row's menu that acts on one place (FX2b, SB1): it names that place, so
 * the bare word "here" is never the whole of an item that changes the house, however the menu was opened (a cell's
 * right-click, the row's button, the menu key) and whichever place the screen chose earlier.
 */
export function onePlaceLabel(kind: 'takeOff' | 'putBack', place: string): string {
  return kind === 'takeOff' ? `Take off on ${place}` : `Put back on ${place}`;
}

const SAY = {
  takeOff: 'Take off',
  stays: (where: string) => `It stays on ${where}.`,
  under: (name: string) => `Under it on the house here: ${name}.`,
  noneUnder: 'No other look on the house is under it here.',
  waiting: (items: readonly { name: string; edit: boolean }[]) => `Waiting on this screen here, not on the house: ${items.map((w) => (w.edit ? `a change to ${w.name}` : w.name)).join(', ')}.`,
  from: (where: string) => `From ${where}. The house changes now.`,
  /** A take-off acts at once, not tried first (FX2b, SB20): its second line says so. */
  now: 'The house changes now.',
  putBackSays: 'Tried on this screen first: Enter puts it on the house.',
  about: (look: string, place: string) => `${look} on ${place}`,
  onePlace: 'Take off on one place…',
  onePlaceSays: 'Choose the place: it stays on the rest.',
  chooseOne: (look: string) => `Take ${look} off one place`,
  why: 'Why is it dark?',
  whySays: 'The light path, from the look to the lights.',
};

/**
 * rowMenu is the menu of a chosen row about a chosen place (or none): its
 * title and its items, each with its second line. set is the row's place
 * as the house has it (the edit's, when one is waiting, for "Put back
 * here"); house is the look's place on the house, which Take off acts on.
 */
export function rowMenu(a: {
  name: string;
  rowKey: string;
  /** The look on the house the row is (its id): what is under it is read from the house's order. */
  id: string;
  /** The look's place on the house, which Take off and Take off here act on. */
  house: PlaceSet;
  /** The bar as drawn (an edit waiting draws the edit's), and its set. */
  on: readonly boolean[];
  drawn: PlaceSet;
  cols: readonly Pick<Col, 'place'>[];
  /** The chosen place, or null. */
  place: string | null;
  look: Lookup;
  around: Around;
  site: Pick<Site, 'places'>;
  /** The second step of "Take off on one place…" (S16): the look's places, each its own Take off. */
  onePlace?: boolean;
}): RowMenu {
  const line = (set: PlaceSet, joiner: 'and' | 'commas' = 'and') => placeLine(whereOf(set, a.look), { places: a.site.places, joiner });
  const takeOff: MenuItem = { id: 'takeOff', label: SAY.takeOff, says: SAY.from(line(a.house)) };
  // The light path is a press away from every row's menu (S1); it says so when the look is lit.
  const why: MenuItem = { id: 'why', label: SAY.why, says: SAY.whySays };
  // The look's places, by column, each it can be taken off leaving the rest (S16).
  const ones = (): MenuItem[] => {
    const lights = lightsOf(a.house, a.look);
    const seen = new Set<string>();
    const out: MenuItem[] = [];
    a.cols.forEach((c, i) => {
      if (!a.on[i] || seen.has(c.place)) return;
      seen.add(c.place);
      const here = a.look.spans(c.place);
      if (!here || !meets(lights, here) || within(lights, here)) return;
      const left = without(a.house, c.place, a.look);
      if (left) out.push({ id: 'takeOffHere', label: onePlaceLabel('takeOff', a.look.name(c.place)), says: `${SAY.stays(line(left))} ${SAY.now}`, place: c.place });
    });
    return out;
  };
  if (a.onePlace) return { title: SAY.chooseOne(a.name), items: ones() };
  const p = a.place;
  const ps = p ? a.look.spans(p) : null;
  // No place chosen: the whole take-off, and the way to one place when it is on more than one (S16).
  if (!p || !ps || ps.length === 0) return { title: a.name, items: ones().length > 0 ? [{ id: 'onePlace', label: SAY.onePlace, says: SAY.onePlaceSays }, takeOff, why] : [takeOff, why] };
  const title = SAY.about(a.name, a.look.name(p));
  const pcols = columnsOf(p, a.cols, a.look);
  const s = span(a.on);
  // A gap: a column of the place inside the bar that the bar is not on. Putting back is an edit, tried on first.
  const gap = s !== null && pcols.length > 0 && pcols.every((i) => i > s.first && i < s.last && !a.on[i]);
  if (gap) {
    const set = withPlace(a.drawn, p, a.look);
    return { title, items: set ? [{ id: 'putBack', label: onePlaceLabel('putBack', a.look.name(p)), says: SAY.putBackSays, set }, takeOff, why] : [takeOff, why] };
  }
  const lights = lightsOf(a.house, a.look);
  const here: Range[] = ps;
  // Not on the chosen place, or on it only: Take off alone.
  if (!meets(lights, here) || within(lights, here)) return { title, items: [takeOff, why] };
  const left = without(a.house, p, a.look);
  if (!left) return { title, items: [takeOff, why] };
  const column = a.cols.some((c) => c.place === p);
  if (column) {
    const here = onHere(a.around, a.id, ps);
    const says = [SAY.stays(line(left)), here.under ? SAY.under(here.under) : SAY.noneUnder, ...(here.waiting.length > 0 ? [SAY.waiting(here.waiting)] : []), SAY.now].join(' ');
    return { title, items: [{ id: 'takeOffHere', label: onePlaceLabel('takeOff', a.look.name(p)), says, place: p }, takeOff, why] };
  }
  // A zone or a group it is partly on: it is taken off every place of it, and its line names where it stays.
  return { title, items: [{ id: 'takeOffOn', label: onePlaceLabel('takeOff', a.look.name(p)), says: `${SAY.stays(line(left))} ${SAY.now}`, place: p }, takeOff, why] };
}

export { setOf };
