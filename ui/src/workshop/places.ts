// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Places page (slice W6a; d-places), as rules: the tree of places the
// page draws from the site document, what each row's menu offers, the
// rules a name and a group are held to (the same as the server's,
// place_commands.go, so Save is disabled with the reason before it is
// pressed), the lines at the tree's foot and the question "Delete group"
// asks. Pure, so node --test runs it (places.test.ts).
//
// The tree is Everything, then the groups, then each zone with its places,
// then the places that reach across zones and are no column. Under a zone
// its columns come first, in the stack's order (what the studio's columns
// are), then its places that are not columns (a place of whole strips that
// another division took, then a part of a strip), each marked so. Under a
// place of several strips are its strips. Which strips make a place, and
// its zone, are the config's: nothing here offers to change either.

import type { Group, Place, Site, TimedLook } from '../api/model.ts';
import { joinNames } from '../app/placeLine.ts';
import { zonesOf, type Shape } from './views/places.ts';
import { CONDITION_WORDS } from './health.ts';

/** The longest name a place takes, in characters (the server's maxPlaceName). */
export const MAX_NAME = 40;

export type RowKind = 'everything' | 'group' | 'zone' | 'place' | 'strip';

export interface Row {
  /** Unique in the tree (a column that is under two zones is two rows). */
  key: string;
  /** What a command names: a place's id, a group's, a strip's own place. */
  id: string;
  kind: RowKind;
  name: string;
  lights: number;
  /** How many strips it has (a place of several opens to them). */
  strips: number;
  /** Its second line: a group's places; "Part of Shed eave · not a column"; "Not a column". */
  line: string | null;
  /** A column of the stack (a zone's place that is one). */
  column: boolean;
  /** A group from the config files: renamed and moved, its places changed there. */
  fromConfig: boolean;
  /** Its name was given here ("Changed here", "Use the config's name"). */
  renamed: boolean;
  /** The list it moves in (its siblings' ids, in their order), or null: it does not move. */
  list: string | null;
  /** A strip not wired yet (its condition). */
  notWired: boolean;
  /** Its other names, found by a search (FX1's also); none for a strip, Everything or a group. */
  also: string[];
  children: Row[];
}

export interface Tree {
  everything: Row | null;
  groups: Row[];
  zones: Row[];
  /** Places that reach across zones and are no column of any. */
  across: Row[];
  /** Each list a row moves in: its ids in their order now (the server's, from the site document). */
  lists: Record<string, string[]>;
  /**
   * The rows under a zone that are no column, by what each says of itself (the foot's clause, FX5c WR41): whole,
   * "Not a column"; part, "Part of … · not a column".
   */
  notColumn: { whole: boolean; part: boolean };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** lightsLine is a row's figure: "2 strips · 571 lights", "204 lights", "6 places · 8,238 lights". */
export function lightsLine(r: Pick<Row, 'kind' | 'strips' | 'lights' | 'children'>): string {
  const lights = plural(r.lights, 'light');
  if (r.kind === 'zone') return `${plural(r.children.length, 'place')} · ${lights}`;
  if (r.kind === 'everything' || (r.kind === 'place' && r.strips > 1)) return `${plural(r.strips, 'strip')} · ${lights}`;
  return lights;
}

/** isAppGroup: a group made here (in Site.groups, not from the config). */
const isAppGroup = (g: Group) => !g.config;

/** byId finds a place, a group (made here) or a strip's own place by id: its name. */
export function nameOf(site: Site, id: string): string {
  return (
    site.places?.find((p) => p.id === id)?.name ??
    site.groups?.find((g) => g.id === id)?.name ??
    site.strips?.find((s) => s.place === id)?.name ??
    id
  );
}

const GROUPS = 'groups';
const ZONES = 'zones';

/**
 * listThings is what a list of the tree is as the server's writes name it (decision 34; K2d review 1, S2's WP18 row),
 * for its WholeList: the groups' order, each group's existence and every property of it (values.go, touches: a
 * change of its places is "group:<id>/places", a rename "group:<id>/name"; covers takes "/*" for all of them, but
 * not for the bare existence, so both are watched; WP18c review 1, M2) for the groups; the zones' order for the zones; and
 * for a list of places, the order each moves in (values.go, orderThing: "order:place/" and the zones it is in). And
 * every list watches "reload:places", the places overlay read again, which covers matches only as itself.
 */
export function listThings(site: Site, list: string, ids: readonly string[]): string[] {
  const out = new Set<string>(['reload:places']);
  if (list === GROUPS) {
    out.add('order:group');
    for (const id of ids) {
      out.add(`group:${id}`);
      out.add(`group:${id}/*`);
    }
  } else if (list === ZONES) {
    out.add('order:zone');
  } else {
    const places = new Map((site.places ?? []).map((p) => [p.id, p]));
    for (const id of ids) out.add(`order:place/${(places.get(id)?.zones ?? []).join(',')}`);
  }
  return [...out];
}

/**
 * treeOf builds the tree the page draws from the site document. Each row that moves names the list it moves in,
 * as the page shows it: the groups, the zones, a zone's columns, a zone's other places, and the places across
 * the same zones. Each such list is a run of the server's own list for that kind (place_commands.go, siblingIDs:
 * a place moves among the places with exactly its zones), so a move before the row shown above it is a move the
 * server makes, and the page then shows it there.
 */
export function treeOf(site: Site): Tree {
  const places = site.places ?? [];
  const groups = site.groups ?? [];
  const strips = site.strips ?? [];
  const lists: Record<string, string[]> = {};
  const notColumn = { whole: false, part: false };
  const placeById = new Map(places.map((p) => [p.id, p]));
  const into = (list: string, id: string) => (lists[list] ??= []).push(id);
  const stripRow = (k: number, key: string): Row | null => {
    const s = strips[k];
    if (!s) return null;
    return {
      key: `${key}/strip:${s.id}`, id: s.place, kind: 'strip', name: s.name, lights: s.lights, strips: 1, line: null, column: false,
      fromConfig: false, renamed: !!s.renamed, list: null, notWired: s.condition === 'not_wired', also: [], children: [],
    };
  };
  const stripsUnder = (p: Pick<Place, 'strips'>, key: string): Row[] =>
    (p.strips ?? []).length > 1 ? (p.strips ?? []).map((k) => stripRow(k, key)).filter((r): r is Row => r !== null) : [];
  const placeRow = (p: Place, key: string, column: boolean, line: string | null, list: string | null): Row => {
    if (list) into(list, p.id);
    return {
      key, id: p.id, kind: 'place', name: p.name, lights: p.lights, strips: p.strips?.length ?? 0, line, column,
      fromConfig: false, renamed: !!p.renamed, list,
      notWired: (p.strips ?? []).length > 0 && (p.strips ?? []).every((k) => strips[k]?.condition === 'not_wired'),
      also: [...(p.also ?? [])],
      children: stripsUnder(p, key),
    };
  };
  const whole = (p: Place) => (p.partial?.length ?? 0) === 0;

  const ev = places.find((p) => p.everything);
  const everything: Row | null = ev
    ? { key: 'everything', id: ev.id, kind: 'everything', name: ev.name, lights: ev.lights, strips: ev.strips?.length ?? 0, line: null, column: false, fromConfig: false, renamed: false, list: null, notWired: false, also: [], children: [] }
    : null;

  const groupRows: Row[] = groups.map((g) => {
    into(GROUPS, g.id);
    return {
      key: `group:${g.id}`, id: g.id, kind: 'group', name: g.name, lights: g.lights, strips: 0, line: joinNames((g.places ?? []).map((id) => nameOf(site, id)), 'commas'),
      column: false, fromConfig: !!g.config, renamed: !!g.renamed && !!g.config_name, list: GROUPS, notWired: false, also: [...(g.also ?? [])], children: [],
    };
  });

  const groupIds = new Set(groups.map((g) => g.id));
  const listed = new Set<string>();
  const zoneRows: Row[] = (site.zones ?? []).map((z) => {
    const zp = placeById.get(z.place);
    const key = `zone:${z.id}`;
    if (zp) into(ZONES, zp.id);
    const children: Row[] = [];
    for (const c of z.columns ?? []) {
      const p = placeById.get(c.place);
      if (p) {
        listed.add(p.id);
        // A column that reaches across zones moves among the places that do, not among this zone's.
        children.push(placeRow(p, `${key}/${p.id}`, true, null, (p.zones?.length ?? 0) > 1 ? null : `${key}/columns`));
      } else {
        // A strip in no named place is a column of its own: its own row, with no grip.
        const k = c.strips?.[0];
        const r = k === undefined ? null : stripRow(k, key);
        if (r) children.push({ ...r, key: `${key}/${c.place}`, column: true });
      }
    }
    const inZone = places.filter((p) => !p.everything && !p.zone && !groupIds.has(p.id) && !listed.has(p.id) && (p.zones?.length ?? 0) === 1 && p.zones?.[0] === z.id);
    for (const p of inZone.filter(whole)) {
      listed.add(p.id);
      notColumn.whole = true;
      children.push(placeRow(p, `${key}/${p.id}`, false, NOT_COLUMN, `${key}/others`));
    }
    for (const p of inZone.filter((p) => !whole(p))) {
      listed.add(p.id);
      notColumn.part = true;
      const of = (p.partial ?? []).map((k) => strips[k]?.name).filter((n): n is string => !!n);
      children.push(placeRow(p, `${key}/${p.id}`, false, `Part of ${joinNames(of)} · not a column`, null));
    }
    return {
      key, id: z.place, kind: 'zone', name: zp?.name ?? z.name, lights: zp?.lights ?? 0, strips: z.strips?.length ?? 0, line: null, column: false,
      fromConfig: false, renamed: !!zp?.renamed, list: zp ? ZONES : null, notWired: false, also: [...(zp?.also ?? [])], children,
    } satisfies Row;
  });
  const across = places
    .filter((p) => !p.everything && !p.zone && !groupIds.has(p.id) && !listed.has(p.id))
    .map((p) => placeRow(p, `across/${p.id}`, false, whole(p) ? NOT_COLUMN : 'Part of a strip · not a column', whole(p) ? `across:${(p.zones ?? []).join('+')}` : null));
  return { everything, groups: groupRows, zones: zoneRows, across, lists, notColumn };
}

const NOT_COLUMN = 'Not a column';

/** The words of the page. */
/**
 * Where a group made now will be among the groups (FX6c, WT2), as the server says (Site.new_group_after): after: the
 * group it follows (null: first); words: in the words the list's order uses ("first among the groups", "after Way in",
 * "last among the groups").
 */
export function newGroupWhere(site: Site): { after: string | null; words: string } {
  const groups = site.groups ?? [];
  const after = site.new_group_after || null;
  if (after === null || !groups.some((g) => g.id === after)) return { after: null, words: 'first among the groups' };
  if (groups[groups.length - 1]?.id === after) return { after, words: 'last among the groups' };
  return { after, words: `after ${nameOf(site, after)}` };
}

export const PLACES = {
  /** Where the rows that cannot be added were, while a group is made or changed (FX6c, WT3). */
  leftOut: 'Everything and the groups aren’t listed while a group is made: a group holds places, not other groups.',
  says: 'What each part of the house is called, their order, and your groups.',
  groups: 'Groups · a group is a place everywhere',
  zones: 'Zones, and the places in each',
  across: 'Places across zones',
  noGroups: 'No groups yet. A group is places you use together, such as the front of the house.',
  noPlaces: 'No places yet. Places are set in the config files.',
  fromConfig: 'From the config files',
  changedHere: 'Changed here',
  configGroup: 'It comes from the config files, so its places are changed there.',
  renameSays: 'Shows everywhere at once. The home-automation system keeps its own names.',
  alsoSays: 'A search finds the place by any of these; it keeps its one name. Leave it empty for none.',
  editorSays: 'Add from the list, or click the house.',
  configLine: 'Which strips make a place, and its zone, are set in the config files.',
  orderLine: 'The places under a zone are the stack’s columns, in this order.',
  /** The clause after orderLine while a row under a zone is no column, in that row's own words (FX5c, WR41). */
  notColumnClause: (words: string) => `A row marked “${words}” adds no column.`,
  // A strip's own condition, in the words every Workshop page says it with (FX3c, WS50; FX3a's CONDITION_WORDS):
  // Places says a strip's condition, never which controller feeds it.
  notWired: CONDITION_WORDS.not_wired,
};

/**
 * footLines are the two lines at the tree's foot: what the config decides, and the design's line on the order. While a
 * row under a zone is no column, a clause says so in the words that row says of itself (FX5c, WR41): "Not a column"
 * when a whole place is one (a part's "· not a column" reads the same), else a part's "not a column".
 */
export function footLines(tree: Pick<Tree, 'notColumn'>): [string, string] {
  const { whole, part } = tree.notColumn;
  const words = whole ? NOT_COLUMN : part ? 'not a column' : null;
  return [PLACES.configLine, words ? `${PLACES.orderLine} ${PLACES.notColumnClause(words)}` : PLACES.orderLine];
}

export type Action = 'rename' | 'also' | 'up' | 'down' | 'config-name' | 'change' | 'delete' | `add:${string}` | 'new-group';

export interface MenuItem {
  id: Action;
  label: string;
  /** Why it can't be done now; the menu draws it disabled with the reason. */
  disabled?: string;
}

/**
 * REORDER: whether the page offers to reorder (the grips, Move up and Move down). Off from WP18 review 1 until K2d
 * landed (decision 34: a list written whole ends its interactions on the server's word of who changed it); on again
 * from WP18c, with the site document's fence (fencedWhile) for the time the tree shown lags the server's.
 */
export const REORDER = true;

/** menuOf is what a row's menu offers: only what can be done (Everything has none). */
export function menuOf(row: Row, tree: Tree, reorder: boolean = REORDER, fenced: string | null = null): { items: MenuItem[]; title: string | null } {
  if (row.kind === 'everything') return { items: [], title: null };
  const items: MenuItem[] = [{ id: 'rename', label: 'Rename' }];
  if (row.kind === 'zone' || row.kind === 'place') items.push({ id: 'also', label: row.also.length ? 'Change its other names' : 'Give it other names' });
  const list = reorder && row.list ? tree.lists[row.list] : undefined;
  if (list) {
    const at = list.indexOf(row.id);
    // While the order shown is not the server's (fenced, WP18c) a move waits, with the reason.
    const why = fenced ? { disabled: fenced } : {};
    if (at > 0) items.push({ id: 'up', label: 'Move up', ...why });
    if (at >= 0 && at < list.length - 1) items.push({ id: 'down', label: 'Move down', ...why });
  }
  if (row.kind === 'zone' || row.kind === 'place') {
    for (const g of tree.groups) if (!g.fromConfig) items.push({ id: `add:${g.id}`, label: `Add to ${g.name}` });
    items.push({ id: 'new-group', label: 'New group with this' });
  }
  if (row.kind === 'group' && !row.fromConfig) {
    items.push({ id: 'change', label: 'Change its places' });
    items.push({ id: 'delete', label: 'Delete group' });
  }
  if (row.renamed) items.push({ id: 'config-name', label: 'Use the config’s name' });
  return { items, title: row.kind === 'group' && row.fromConfig ? PLACES.configGroup : null };
}

/** moveTo is where Move up or Move down puts a row: the place.move it sends ({before}: '' for last), or null. */
export function moveTo(tree: Tree, row: Pick<Row, 'id' | 'list'>, way: 'up' | 'down'): { before: string } | null {
  const list = row.list ? tree.lists[row.list] : undefined;
  if (!list) return null;
  const at = list.indexOf(row.id);
  if (at < 0) return null;
  if (way === 'up') return at > 0 ? { before: list[at - 1]! } : null;
  if (at >= list.length - 1) return null;
  return { before: list[at + 2] ?? '' };
}

/**
 * dropAt is where a dragged row lands in its list: the place.move for a drop before the row now at index slot
 * (slot = list.length: last), or null when that leaves it where it is (no line is drawn there).
 */
export function dropAt(list: readonly string[], id: string, slot: number): { before: string } | null {
  const at = list.indexOf(id);
  if (at < 0 || slot < 0 || slot > list.length || slot === at || slot === at + 1) return null;
  return { before: list[slot] ?? '' };
}

/** nameProblem is why a name can't be saved, or null: the server's rules (checkName), said before Save. */
export function nameProblem(site: Site, self: string, typed: string, strip: boolean): string | null {
  const name = typed.trim();
  if (name === '') return 'A name needs at least one character.';
  if ([...name].length > MAX_NAME) return `A name is at most ${MAX_NAME} characters.`;
  if (strip) return null;
  const same = (n: string) => n.toLowerCase() === name.toLowerCase();
  if (name.toLowerCase() === 'everything') return 'Another place is called Everything.';
  for (const p of site.places ?? []) if (p.id !== self && same(p.name)) return `Another place is called ${p.name}.`;
  for (const g of site.groups ?? []) if (g.id !== self && same(g.name)) return `Another place is called ${g.name}.`;
  for (const z of site.zones ?? []) if (z.place !== self && same(z.name)) return `Another place is called ${z.name}.`;
  return null;
}

type Span = readonly [number, number];

/** union is the lights of several places as one normal list of ranges. */
export function union(spans: readonly (readonly Span[])[]): [number, number][] {
  const all = spans.flat().map(([a, b]) => [a, b] as [number, number]).sort((p, q) => p[0] - q[0]);
  const out: [number, number][] = [];
  for (const [lo, hi] of all) {
    const last = out[out.length - 1];
    if (last && lo <= last[1] + 1) last[1] = Math.max(last[1], hi);
    else out.push([lo, hi]);
  }
  return out;
}

const sameRanges = (a: readonly Span[], b: readonly Span[]) => {
  const x = union([a]);
  const y = union([b]);
  return x.length === y.length && x.every(([lo, hi], i) => lo === y[i]![0] && hi === y[i]![1]);
};

/**
 * groupProblem is why Save group is disabled, or null (the server's groupPlaces and checkName): the name, then
 * two places or more counting a zone as its places, then a set that is exactly a place already there.
 */
export function groupProblem(site: Site, self: string, name: string, ids: readonly string[]): string | null {
  const bad = nameProblem(site, self, name, false);
  if (bad) return bad;
  const places = site.places ?? [];
  let count = 0;
  const spans: (readonly Span[])[] = [];
  for (const id of new Set(ids)) {
    const p = places.find((q) => q.id === id);
    if (!p) continue;
    const zone = p.zone ? site.zones?.find((z) => z.id === p.zone) : undefined;
    count += zone ? Math.max(1, zone.columns?.length ?? 0) : 1;
    spans.push(p.spans ?? []);
  }
  if (count < 2) return 'A group needs two places or more.';
  const set = union(spans);
  const p = places.find((q) => q.id !== self && sameRanges(q.spans ?? [], set));
  if (p) return `That is all of ${p.name}, which is already a place.`;
  const g = (site.groups ?? []).find((q) => q.id !== self && sameRanges(q.spans ?? [], set));
  if (g) return `That is all of ${g.name}, which is already a group.`;
  return null;
}

/** groupFigure is the editor's count: "2 places, 900 lights". */
export function groupFigure(site: Site, ids: readonly string[]): string {
  const set = union(ids.map((id) => site.places?.find((p) => p.id === id)?.spans ?? []));
  const lights = set.reduce((n, [a, b]) => n + b - a + 1, 0);
  return `${plural(ids.length, 'place')}, ${plural(lights, 'light')}`;
}

/** deleteQuestion is what "Delete group" asks first, in the row: what names the group, and what that leaves. */
export function deleteQuestion(group: { id: string; name: string }, timed: readonly Pick<TimedLook, 'place' | 'look_name'>[]): string {
  const naming = timed.filter((t) => t.place === group.id).map((t) => t.look_name);
  const looks = 'Looks that are on keep the places they are on.';
  if (naming.length === 0) return `Delete ${group.name}? Nothing else names it. ${looks}`;
  const who = naming.length === 1 ? `${naming[0]}, a timed look, names ${group.name}` : `${joinNames(naming)}, timed looks, name ${group.name}`;
  return `Delete ${group.name}? ${who}; it has no place then, and its starts are missed until it is given one. ${looks} Ctrl Z brings the group back.`;
}

/** isAppGroupId: the group was made here (its places can be changed and it can be deleted). */
export function isAppGroupId(site: Site, id: string): boolean {
  const g = site.groups?.find((x) => x.id === id);
  return !!g && isAppGroup(g);
}

/**
 * siblingsOf is the order a place moves in, as the server keeps it (place_commands.go, siblingIDs): a group among
 * the groups, a zone among the zones, a whole-strip place among the places with exactly its zones, in the site
 * document's order. A move names it as shown (place.move's expect; decision 19). Null for one that does not move.
 */
export function siblingsOf(site: Site, id: string): string[] | null {
  const groups = site.groups ?? [];
  if (groups.some((g) => g.id === id)) return groups.map((g) => g.id);
  const p = site.places?.find((x) => x.id === id);
  if (!p || p.everything || (p.partial?.length ?? 0) > 0) return null;
  if (p.zone) return (site.zones ?? []).map((z) => z.place);
  const same = (q: Place) => (q.zones ?? []).length === (p.zones ?? []).length && (q.zones ?? []).every((z, i) => z === p.zones?.[i]);
  return (site.places ?? []).filter((q) => !q.everything && !q.zone && (q.partial?.length ?? 0) === 0 && same(q) && !groups.some((g) => g.id === q.id)).map((q) => q.id);
}

/** A group as a screen shows it: what a command that changes or deletes it names (place.group's and place.ungroup's expect). */
export interface ShownGroup {
  name: string;
  places: string[];
}

/** shownGroup is a group as the site document has it now, or null. */
export function shownGroup(site: Site, id: string): ShownGroup | null {
  const g = site.groups?.find((x) => x.id === id);
  return g ? { name: g.name, places: [...(g.places ?? [])] } : null;
}

/** sameGroup says whether two showings of a group are the same. */
export const sameGroup = (a: ShownGroup | null, b: ShownGroup | null): boolean =>
  a === b || (!!a && !!b && a.name === b.name && a.places.length === b.places.length && a.places.every((p, i) => p === b.places[i]));

/** alsoLine is a row's other names as its second line shows them: "Also found as Garden, Lawn". */
export const alsoLine = (also: readonly string[]): string | null => (also.length ? `Also found as ${also.join(', ')}` : null);

/** alsoOf reads other names as typed: separated by commas, each trimmed, the empty ones left out. */
export function alsoOf(typed: string): string[] {
  return typed.split(',').map((n) => n.trim()).filter((n) => n !== '');
}

/**
 * alsoProblem is why the other names typed can't be saved, or null: the server's rules (place.also), said before
 * Save. Each is 1 to 40 characters, none said twice, none the name of a place, a group or a zone.
 */
export function alsoProblem(site: Site, names: readonly string[]): string | null {
  const seen = new Set<string>();
  for (const n of names) {
    if ([...n].length > MAX_NAME) return `An other name is at most ${MAX_NAME} characters.`;
    if (seen.has(n.toLowerCase())) return `${n} is in the list twice.`;
    seen.add(n.toLowerCase());
    const taken = nameProblem(site, '', n, false);
    if (taken) return `${taken.replace(/^Another place is called (.+)\.$/, 'A place is called $1')}, so it can’t be another name.`;
  }
  return null;
}

/**
 * fencedWhile says whether the tree shown lags what the server holds after another screen wrote an order it shows
 * (WP18c): the page took the server's notice of that write when its site document was at generation noticed; while
 * the server is past the document shown, a press here would act on an order that may no longer be the server's, so
 * a reorder waits, whichever document is drawn meanwhile (an older request's answer lifts nothing: review 1, M3). A
 * notice whose write moved no generation (a gap, say) fences nothing.
 */
export function fencedWhile(noticed: number | null, shown: number, server: number): boolean {
  return noticed !== null && server > shown;
}

/** The fence's state (WP18c): the generation shown when another hand's write was noticed, and the lists' epoch. */
export interface Fence {
  noticed: number | null;
  epoch: number;
}

/** noticeIn is the fence after another hand's write of an order shown here is noticed, with generation shown drawn. */
export function noticeIn(f: Fence, shown: number): Fence {
  return f.noticed === null ? { ...f, noticed: shown } : f;
}

/**
 * fenceAt is the fence as a render draws generation shown while the server is at server: whether a reorder waits,
 * and the fence after it. A notice that fences nothing (the server is not past what is shown: the early listing
 * of a write that landed during a build, an equal value, a gap) or no longer does (a newer document is drawn) is
 * let go in that render, and every list remounts (the epoch), ending what was under way.
 */
export function fenceAt(f: Fence, shown: number, server: number): { fence: Fence; fenced: boolean } {
  const fenced = fencedWhile(f.noticed, shown, server);
  if (f.noticed !== null && !fenced) return { fence: { noticed: null, epoch: f.epoch + 1 }, fenced };
  return { fence: f, fenced };
}

/** FENCE_FAILED is what a reorder says while the tree could not be read again (review 1, M3): the page offers to retry. */
export const FENCE_FAILED = 'The order changed on another screen, and the places could not be read again. Read them again above.';

/** FENCED is what a reorder says while it waits for the tree to be read again. */
export const FENCED = 'The order changed on another screen; this list is being read again.';

/** treeThings is every list's things the page shows (listThings), for the notice that fences a reorder. */
export function treeThings(site: Site, tree: Pick<Tree, 'lists'>): string[] {
  return [...new Set(Object.entries(tree.lists).flatMap(([l, ids]) => listThings(site, l, ids)))];
}

/** A zone's mark as the Places view draws it: its color (1 to 8, the --v-z tokens) and its shape. */
export interface ZoneMarkOf {
  color: number;
  shape: Shape;
}

/**
 * zoneMarksOf is each zone's mark by the zone's place id, the Places view's own (views/places.ts: zonesOf and its
 * zoneMark, the zones in the stack's order), so a zone has one color and one shape on the Places page and in the
 * Places view, and a zone reordered here changes on both at once (FX3c, WS4 and WS46).
 */
export function zoneMarksOf(site: Site): Map<string, ZoneMarkOf> {
  const byId = new Map(zonesOf(site).map((z) => [z.id, { color: z.color, shape: z.shape }]));
  const out = new Map<string, ZoneMarkOf>();
  for (const z of site.zones ?? []) {
    const m = byId.get(z.id);
    if (m) out.set(z.place, m);
  }
  return out;
}

/** markOfPlace is the mark a place's name carries on the house: its own if it is a zone, else its first zone's. */
export function markOfPlace(site: Site, marks: ReadonlyMap<string, ZoneMarkOf>, id: string): ZoneMarkOf | null {
  const own = marks.get(id);
  if (own) return own;
  const zone = site.places?.find((p) => p.id === id)?.zones?.[0];
  const place = zone ? site.zones?.find((z) => z.id === zone)?.place : undefined;
  return place ? (marks.get(place) ?? null) : null;
}

/**
 * joinReason is why a row of the tree cannot be added to the group being made, said in the row (FX3c, WS45), or
 * null when it can be (its Add, or "In the group"). No row simply lacks the button: a strip's place is added, not
 * the strip; a place already in through its zone says so; a group and Everything are not places of a group.
 */
export function joinReason(site: Site, row: Pick<Row, 'kind' | 'id'>, places: readonly string[]): string | null {
  switch (row.kind) {
    case 'strip':
      return 'Its place is added, not the strip';
    case 'group':
      return 'A group is not added to a group';
    case 'everything':
      return 'Everything is every place';
  }
  if (places.includes(row.id)) return null;
  const zones = row.kind === 'place' ? (site.places?.find((p) => p.id === row.id)?.zones ?? []) : [];
  const through = zones.some((z) => {
    const place = site.zones?.find((x) => x.id === z)?.place;
    return !!place && place !== row.id && places.includes(place);
  });
  return through ? 'In the group through its zone' : null;
}
