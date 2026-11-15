// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The words of the trying-on screen, worked out from `mine` and the site.
// Pure, so node --test runs it (tryon.test.ts).

import type { LifetimeSet, LookRef, RaisedDimmer, Strip } from '../api/types.gen.ts';
import { joinNames } from './placeLine.ts';
import { count } from '../words.ts';

/** The three lengths the time sheet offers; its fourth row is a time of day (atOf). */
export const TIMES: readonly { key: string; label: string; lifetime: LifetimeSet | null }[] = [
  { key: '10m', label: '10 minutes', lifetime: { for: '10m' } },
  { key: '1h', label: '1 hour', lifetime: { for: '1h' } },
  { key: 'off', label: 'until I take it off', lifetime: null },
];

/** seconds reads a duration as the server or a person writes it ("10m", "1h", "600 s", "90"). */
export function seconds(d: string): number | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(h|m|min|s)?\s*$/i.exec(d);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = (m[2] ?? 's').toLowerCase();
  return unit === 'h' ? n * 3600 : unit === 'm' || unit === 'min' ? n * 60 : n;
}

/** timeKey says which of TIMES a lifetime is, or null for another (a time of day, another length). */
export function timeKey(l: LifetimeSet | null | undefined): string | null {
  if (!l || (!l.for && !l.until)) return 'off';
  if (l.until) return null;
  const s = seconds(l.for ?? '');
  if (s === 600) return '10m';
  if (s === 3600) return '1h';
  return null;
}

/** UNTIL_KEY is the time sheet's fourth row: until a time of day. */
export const UNTIL_KEY = 'at';

/**
 * atOf is a time of day as the time sheet sends it ("23:30"), or null for
 * something that is not one. The phone sends only the time the person
 * chose; the server works out its next reading on its own clock, in the
 * site's zone, and the try-on then shows that moment (WP7 review 1, R1).
 */
export function atOf(hhmm: string): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** What the time sheet shows: the sentence it sets, or why there is none (the try-on lost, or nothing tried on). */
export type TimeSheet<L> = { kind: 'look'; look: L; chosen: string } | { kind: 'gone' } | { kind: 'lost'; name: string } | { kind: 'none' };

/**
 * timeSheet is the time sheet's state, from the sentences shown, the item
 * the sheet was opened for (the first without one) and the name of a
 * try-on lost with the session: the sentence and which row is chosen; or,
 * with no sentence, that the try-on was lost (and which), or that nothing
 * is tried on.
 */
export function timeSheet<L extends { item: string; lifetime: LifetimeSet | null }>(looks: readonly L[] | null | undefined, item: string | undefined, lost: string | null): TimeSheet<L> {
  const all = looks ?? [];
  // A sentence named (the sheet's subject, resolved above it: decision 31's addendum, item 2) and gone is gone, never
  // another sentence; none named, the first.
  const look = item ? all.find((l) => l.item === item) : all[0];
  if (look) return { kind: 'look', look, chosen: timeKey(look.lifetime) ?? (look.lifetime?.until ? UNTIL_KEY : '') };
  if (item && all.length > 0) return { kind: 'gone' };
  return lost ? { kind: 'lost', name: lost } : { kind: 'none' };
}

/** clockValue is a lifetime's time of day as a time field holds it ("23:30"), or "" for none. */
export function clockValue(l: LifetimeSet | null | undefined): string {
  if (!l?.until) return '';
  const at = new Date(l.until);
  if (Number.isNaN(at.getTime())) return '';
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
}

export { tryOnName } from './tryName.ts';

/** timeWords is the time token's words: "10 minutes", "until I take it off", "until 11:30 pm". */
export function timeWords(l: LifetimeSet | null | undefined, clock: (ms: number) => string): string {
  const k = timeKey(l);
  const t = TIMES.find((x) => x.key === k);
  if (t) return t.label;
  if (l?.until) {
    const at = Date.parse(l.until);
    return Number.isNaN(at) ? 'until a time' : `until ${clock(at)}`;
  }
  const s = seconds(l?.for ?? '');
  if (s === null) return 'a while';
  return s >= 3600 ? `${+(s / 3600).toFixed(1)} hours` : `${Math.round(s / 60)} minutes`;
}

/** overLine says what the try-on goes on top of: "Goes on top of Tide breath and Cinder walk on Fence." */
export function overLine(over: readonly LookRef[] | null | undefined, place: string): string {
  const list = over ?? [];
  if (list.length === 0) return 'Nothing else is on there now.';
  // Each look by where it is (FX1, D16): "White on Porch and Shed, and Ember glow on Everything", never one place
  // for all. A look the server names no place for (the desk's bar) is said on the place it goes on.
  const by = new Map<string, string[]>();
  for (const l of list) {
    const at = l.place || place;
    const places = by.get(l.name) ?? [];
    if (!places.includes(at)) places.push(at);
    by.set(l.name, places);
  }
  const parts = [...by].map(([name, places]) => `${name} on ${joinNames(places)}`);
  const all = [...by.values()].every((p) => p.length === 1 && p[0] === place);
  if (all) return `Goes on top of ${joinNames([...by.keys()])} on ${place}.`;
  return `Goes on top of ${parts.length > 2 ? parts.join('; ') : parts.join(', and ')}.`;
}

type StripIn = Pick<Strip, 'name' | 'first' | 'last' | 'condition'>;
type Spans = readonly (readonly [number, number])[] | null | undefined;

/** A strip in a set of lights that cannot light, and why: its own condition. */
export interface Unlit {
  name: string;
  condition: Exclude<Strip['condition'], 'working'>;
}

/** unlit lists the strips in a set of lights that cannot light, each with its condition, in the site's order. */
export function unlit(spans: Spans, strips: readonly StripIn[] | null | undefined): Unlit[] {
  const out: Unlit[] = [];
  for (const s of strips ?? []) {
    if (s.condition === 'working') continue;
    if ((spans ?? []).some(([lo, hi]) => lo <= s.last && hi >= s.first)) out.push({ name: s.name, condition: s.condition });
  }
  return out;
}

/** unwired lists the strips in a set of lights that are not wired yet (not those needing repair or to be replaced). */
export function unwired(spans: Spans, strips: readonly StripIn[] | null | undefined): string[] {
  return unlit(spans, strips)
    .filter((u) => u.condition === 'not_wired')
    .map((u) => u.name);
}

/** unwiredLine: "Loft eave isn't wired yet, so it stays dark." For strips not wired yet only; conditionLine says every kind. */
export function unwiredLine(names: readonly string[]): string | null {
  return conditionLine(names.map((name) => ({ name, condition: 'not_wired' })));
}

const SAYS: Record<Unlit['condition'], { one: string; many: string }> = {
  not_wired: { one: "isn't wired yet", many: "aren't wired yet" },
  repair: { one: 'needs repair', many: 'need repair' },
  replace: { one: 'is to be replaced', many: 'are to be replaced' },
};

/**
 * conditionLine says which part of a place cannot light, each by its own
 * condition: "Fence w2 is to be replaced, so it stays dark." "Loft eave
 * isn't wired yet and Shed eave west needs repair, so they stay dark."
 */
export function conditionLine(list: readonly Unlit[]): string | null {
  if (list.length === 0) return null;
  const clauses: string[] = [];
  for (const c of ['not_wired', 'repair', 'replace'] as const) {
    const names = list.filter((u) => u.condition === c).map((u) => u.name);
    if (names.length === 0) continue;
    const say = SAYS[c];
    if (names.length === 1) clauses.push(`${names[0]} ${say.one}`);
    else if (names.length <= 3) clauses.push(`${joinNames(names)} ${say.many}`);
    else clauses.push(`${count(names.length)} strips here ${say.many}`);
  }
  return `${joinNames(clauses)}, so ${list.length === 1 ? 'it stays' : 'they stay'} dark.`;
}

/**
 * conditionShort is conditionLine counted, for a line that must stay short (the desk panel's lead, two lines at most:
 * FX2b-room, item 5): how many strips here cannot light, by their one condition, or "aren't working" for several; the
 * names and that they stay dark are the full line's (its tip) and the light path's.
 */
export function conditionShort(list: readonly Unlit[]): string | null {
  if (list.length === 0) return null;
  const kinds = new Set(list.map((u) => u.condition));
  const one = list.length === 1;
  const say = kinds.size === 1 ? SAYS[list[0]!.condition][one ? 'one' : 'many'] : "aren't working";
  // The count and its condition, its consequence left to the full line (its tip) and the light path (FX2b-room: one
  // line, with Why?, at 130% text too).
  return `${one ? '1 strip here' : `${count(list.length)} strips here`} ${say}.`;
}

/**
 * darkLine: "Porch is at 0% now, so this won't show", for the dimmers at
 * 0% that hide the try-on; two are named, more are counted ("3 dimmers
 * are at 0% now …"), and named with their levels under the raise
 * (raiseList), so the line fits a phone.
 */
export function darkLine(dark: readonly RaisedDimmer[] | null | undefined): string | null {
  const names = (dark ?? []).map((d) => dimmerName(d));
  if (names.length === 0) return null;
  const who = names.length > 2 ? `${names.length} dimmers` : joinNames(names);
  const text = `${who} ${names.length === 1 ? 'is' : 'are'} at 0% now, so this won't show.`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function dimmerName(d: RaisedDimmer): string {
  return d.zone === '' ? 'the whole house' : d.name;
}
const setTo = (d: RaisedDimmer) => `${dimmerName(d)} to ${Math.round(d.to * 100)}%`;

/**
 * raiseWords is the raise button's words: what it sets, "Raise Porch to
 * 80%" for one dimmer; for more, they are counted ("Raise 3 dimmers") and
 * what each is set to is listed under the button (raiseList).
 */
export function raiseWords(dark: readonly RaisedDimmer[]): string {
  return dark.length === 1 && dark[0] ? `Raise ${setTo(dark[0])}` : `Raise ${dark.length} dimmers`;
}

/** raiseList is what a raise of more than one dimmer sets, one line each ("Porch to 80%", "The whole house to 100%"); empty for one. */
export function raiseList(dark: readonly RaisedDimmer[]): string[] {
  return dark.length > 1 ? dark.map((d) => setTo(d).replace(/^./, (c) => c.toUpperCase())) : [];
}

/**
 * alsoLine says which other looks on the house are on the dimmers the
 * raise sets, as the server sends them: "Also on Porch: Hearth glow and
 * Quiet blue on Shed." (a look's place is named where it is not the
 * dimmer's). It is where they are, never that they will be lit (decision
 * 20): after the raise, what is lit is what the house measures.
 */
export function alsoLine(dark: readonly RaisedDimmer[] | null | undefined, also: readonly LookRef[] | null | undefined): string | null {
  const zones = (dark ?? []).map((d) => dimmerName(d));
  if (zones.length === 0 || !also?.length) return null;
  const names = also.map((l) => (zones.length === 1 && l.place === zones[0] ? l.name : `${l.name} on ${l.place}`));
  return `Also on ${zones.length > 2 ? 'those dimmers' : joinNames(zones)}: ${joinNames(names)}.`;
}
