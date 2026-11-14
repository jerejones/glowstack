// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Travel paths (slice W6b; d-travel-paths): the saved ways a pattern
// travels, in the order the owner gives them, each with how it travels,
// its length or lap, and the looks that use it; the question Save, Delete
// and Restore original ask when a look uses the path. Pure, so node --test
// runs it (paths.test.ts).
//
// What is listed: the travels that are paths (along the roofline, a
// drawn route, around the house, out from a point, across the property).
// "Each strip by itself" is not a path and is not listed (the design), and
// nor are the wiring's order and the plan's (the built-in index and plan):
// they are not paths either, no handle aims them and nothing here could be
// done to them (W6b's open point, decided here).

import type { House, Library, PathView, Site, Travel } from '../../api/types.gen.ts';
import { HOW, pathMeters } from '../views/path.ts';
import { count } from '../../words.ts';


/** listed are the paths, in the order the owner gives them (the site's order). */
export function listed(site: Pick<Site, 'travels'>): Travel[] {
  return (site.travels ?? []).filter((t) => t.path);
}

/** A look that uses a path: its name, whether it is a show, and whether it is on the house now. */
export interface Use {
  id: string;
  name: string;
  show: boolean;
  on: boolean;
}

/**
 * usesOf are the looks that travel along a path: those on the house now
 * (named as the house names them, "on the house now"), then the saved
 * looks in the library that are not on the house, each once. A show
 * counts when one of its cues travels the path (the server's lists).
 */
export function usesOf(id: string, house: Pick<House, 'looks'> | undefined, library: Pick<Library, 'looks'> | undefined, shows: ReadonlySet<string>): Use[] {
  const out: Use[] = [];
  const onHouse = new Set<string>();
  for (const l of house?.looks ?? []) {
    if (!(l.travels ?? []).includes(id)) continue;
    out.push({ id: `h:${l.id}`, name: l.name, show: shows.has(l.pattern), on: true });
    if (l.look) onHouse.add(l.look);
  }
  for (const l of library?.looks ?? []) {
    if (!(l.travels ?? []).includes(id) || onHouse.has(l.id)) continue;
    out.push({ id: `l:${l.id}`, name: l.name, show: !!l.show, on: false });
  }
  return out;
}

/** reach is a path's length, lap or farthest light, as its row and its panel say it. */
export function reach(t: Pick<Travel, 'kind' | 'handle'>): string | null {
  const h = t.handle;
  switch (t.kind) {
    case 'flow':
      return h.far ? pathMeters(h.far.distance) : null;
    case 'route':
      return h.lap ? (h.closed ? `${pathMeters(h.lap)} lap` : pathMeters(h.lap)) : null;
    case 'angular':
      return h.lap ? `${pathMeters(h.lap)} lap` : null;
    case 'radial':
      return h.far ? `${pathMeters(h.far.distance)} to the farthest light` : null;
    case 'axis':
      return h.near && h.far ? `${pathMeters(Math.abs(h.far.distance - h.near.distance))} across` : null;
  }
  return null;
}

/** inLooks is how many looks use a path: "in 3 looks", "in 1 look", "in no look". */
export function inLooks(uses: number): string {
  return uses === 0 ? 'in no look' : uses === 1 ? 'in 1 look' : `in ${count(uses)} looks`;
}

/** rowLine is a row's second line: how it travels. Its third: its length or lap and how many looks use it. */
export function rowLines(t: Travel, uses: number): [string, string] {
  const how = (HOW as Record<string, string>)[t.kind] ?? 'Its own way';
  const r = reach(t);
  return [how, [r, inLooks(uses)].filter(Boolean).join(' · ')];
}

/** source is where a path comes from, in the panel's words. */
export function source(t: Pick<Travel, 'source' | 'changed_here'>): string {
  if (t.source === 'saved') return 'Made here';
  return t.changed_here ? 'The config files, changed here' : 'The config files';
}

/** What a handle of each kind moves, for the question's title: "Save the new middle?". */
const MOVED: Readonly<Record<string, string>> = { flow: 'start', route: 'route', angular: 'middle', radial: 'middle', axis: 'direction' };

/** The question Save asks first (the design: in the panel, naming every look). */
export interface Question {
  title: string;
  /** The question's words. */
  text: string;
  /** A look that uses it is on the house: the question takes a warm outline and its first answer is the page's one warm button. */
  warm: boolean;
  /** Its first answer's words. */
  yes: string;
}

/** names joins names in a sentence: "A", "A and B", "A, B and C". */
export function names(list: readonly string[]): string {
  if (list.length <= 1) return list[0] ?? '';
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

/**
 * saveQuestion is what Save asks when looks use the path, or null when
 * none does (Save then saves). It names every look; when one is on the
 * house it says so, and that it changes at once. It says what Save sets,
 * never what will light (decision 20).
 */
export function saveQuestion(kind: string, uses: readonly Use[]): Question | null {
  if (uses.length === 0) return null;
  const on = uses.filter((u) => u.on);
  const named = uses.map((u) => (u.show ? `${u.name} (a show)` : u.name));
  const travels = uses.length === 1 ? 'travels' : 'travel';
  const what = MOVED[kind] ?? 'path';
  const now = nowWords(uses, on);
  return {
    title: `Save the new ${what}?`,
    text: `${names(named)} ${travels} along this path, and will use the new ${what} from then on.${now}`,
    warm: on.length > 0,
    yes: on.length > 0 ? 'Save, and change the house' : uses.length === 1 ? `Save, and change ${uses[0]!.name}` : `Save, and change these ${count(uses.length)} looks`,
  };
}

/** nowWords says which of the looks are on the house now, naming them only when it is not every one of them. */
function nowWords(uses: readonly Use[], on: readonly Use[]): string {
  if (on.length === 0) return uses.length === 1 ? ' It is not on the house now, so no light changes.' : ' None of them is on the house now, so no light changes.';
  if (on.length === uses.length) return uses.length === 1 ? ' It is on the house now, and will change at once.' : ' All of them are on the house now, and will change at once.';
  return ` ${names(on.map((u) => u.name))} ${on.length === 1 ? 'is' : 'are'} on the house now, and will change at once.`;
}

/** deleteQuestion is what Delete asks when looks use the path: they then travel each strip by itself. */
export function deleteQuestion(uses: readonly Use[]): Question | null {
  if (uses.length === 0) return null;
  const on = uses.filter((u) => u.on);
  const named = uses.map((u) => (u.show ? `${u.name} (a show)` : u.name));
  const now = on.length ? nowWords(uses, on) : '';
  return {
    title: 'Delete this path?',
    text: `${names(named)} ${uses.length === 1 ? 'travels' : 'travel'} along it. They will travel each strip by itself.${now}`,
    warm: on.length > 0,
    yes: on.length > 0 ? 'Delete, and change the house' : 'Delete it',
  };
}

/** restoreQuestion is what Restore original asks when looks use the path, as Save's does. */
export function restoreQuestion(uses: readonly Use[]): Question | null {
  const q = saveQuestion('path', uses);
  if (!q) return null;
  return { ...q, title: 'Restore the original?', text: q.text.replace('will use the new path from then on', 'will travel as the config files have it from then on'), yes: q.warm ? 'Restore, and change the house' : 'Restore it' };
}

/** nextName is a new path's name offered as Duplicate's would be: "Yard drift 2", the first number free. */
export function nextName(name: string, taken: readonly string[]): string {
  const lower = new Set(taken.map((t) => t.toLowerCase()));
  const base = name.replace(/ \d+$/, '');
  for (let i = 2; ; i++) {
    const c = `${base} ${i}`;
    if (!lower.has(c.toLowerCase())) return c;
  }
}

/** checkName is why a path cannot take a name (1 to 40 characters, no other path's), or null. */
export function checkName(name: string, self: string, travels: readonly Pick<Travel, 'id' | 'name'>[]): string | null {
  const v = name.trim();
  if (v.length === 0) return 'A name needs at least one character.';
  if ([...v].length > 40) return 'A name is at most 40 characters.';
  const other = travels.find((t) => t.id !== self && t.name.toLowerCase() === v.toLowerCase());
  return other ? `Another path is called ${other.name}.` : null;
}

/** moves are where Move up and Move down put a path (travel.move's before: the path it goes before, or '' for last), or null where it cannot go. */
export function moves(order: readonly string[], id: string): { up: string | null; down: string | null } {
  const i = order.indexOf(id);
  if (i < 0) return { up: null, down: null };
  return { up: i > 0 ? order[i - 1]! : null, down: i < order.length - 1 ? (order[i + 2] ?? '') : null };
}

/** moved says whether this screen's draft of a path differs from the path as saved. */
/**
 * chosenOf is the path the page shows: the one the address names; the first
 * when it names none; or, when the one it names is not saved (deleted on
 * another screen, or never), that id gone, so no other path stands in under
 * its address (review 1, M4).
 */
export function chosenOf(paths: readonly Travel[], asked: string | undefined): { travel: Travel } | { gone: string } | null {
  if (!asked) return paths[0] ? { travel: paths[0] } : null;
  const t = paths.find((p) => p.id === asked);
  return t ? { travel: t } : { gone: asked };
}

/** orphans are this screen's moved paths whose path is no longer saved, in the order they were moved. */
export function orphans<D extends { travel: string }>(drafts: readonly D[], site: Pick<Site, 'travels'>): D[] {
  const ids = new Set((site.travels ?? []).map((t) => t.id));
  return drafts.filter((d) => !ids.has(d.travel));
}

/** reachOfView is reach of a path as a view of it reads it (a moved path's draft, review 1 S6), or null. */
export function reachOfView(pv: Pick<PathView, 'kind' | 'laps' | 'lap' | 'near' | 'far'>): string | null {
  const handle: Travel['handle'] = { kind: 'none', forward: '', backward: '', closed: pv.laps };
  if (pv.lap) handle.lap = pv.lap;
  if (pv.near) handle.near = pv.near;
  if (pv.far) handle.far = pv.far;
  return reach({ kind: pv.kind, handle });
}

export function changedOnAnother(draft: { base: string } | undefined, t: Pick<Travel, 'version'>): boolean {
  return !!draft && draft.base !== t.version;
}
