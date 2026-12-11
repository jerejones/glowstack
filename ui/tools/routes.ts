// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Every concrete path of the route table for a running instance (plan 3.4,
// "Routes"): one path per row, with real ids, plus the forms a reviewer
// must also see. scripts/routes.sh prints them; the smoke check (ui/e2e/smoke.test.mjs)
// and scripts/shots.sh visit them. A new row in src/app/routes.ts is
// listed the day it lands; a row whose parameter or query this file does
// not know how to fill fails loudly here, so nobody adds a screen the
// sweep cannot see.
//
//   node tools/routes.ts URL [--mount /] [--csv]
//
// URL is the server (http://127.0.0.1:PORT). Paths are printed with the
// mount in front, one per line, or comma-separated with --csv (for
// measure.js's --routes).
//
// Where each id comes from, on a server with the site loaded:
//
//   :place, ?for=, ?on=   the place with the longest name (the site document)
//   :strip                the strip with the longest name (the site document)
//   :look                 the look on the house with the longest name
//                         (/api/v1/layers); with none on, an id that is not
//                         on, which is the "that look has ended" screen
//   ?look=                the saved look with the longest name (/api/v1/presets);
//                         with none, the query path is left out
//   :show                 the first show (/api/v1/shows); with none, an id
//                         that is not a show
//   (names)               an entry with no name, or an empty one, is called
//                         by its id, as the app calls it
//   :view                 every view, one path each
//   :tile                 power, until the health topic lists the tiles (W slices)
//   :pixel                the lowest-numbered light on the strip with the longest name
//   ?tools=               off
//   ?name=                see-through (a look's own setting screen; every look has it)
//   (optional keys)       left out: a band's color (&band=) is not listed
//
// Beside the table's rows: /?tools=off and /device?tools=off (the hidden
// owner tools, decision O1), and one unknown path (the not-found screen).

import { adaptSite } from '../src/api/site.ts';
import type { LibTravel, Site as Wire } from '../src/api/types.gen.ts';
import { ROUTES, TILE_NAMES, VIEWS, fill, type Route } from '../src/app/routes.ts';

/** What the lister reads from a running instance, every name already filled in (normalize). */
export interface Sources {
  places: readonly { id: string; name: string }[];
  strips: readonly { id: string; name: string }[];
  /** Looks on the house: the layer's id and its name (the saved look's, else the id). */
  looks: readonly { id: string; name: string }[];
  saved: readonly { id: string; name: string }[];
  shows: readonly { id: string; name: string }[];
  /** A light for the one-light screen: the lowest-numbered on the strip with the longest name. */
  light?: number;
  /**
   * The place that is the whole house, when the site names one: a try-on
   * on it is also visited, so a house with its dimmers at 0% shows the
   * amber line with every dimmer it has (scripts/dev.sh --dark).
   */
  everything?: string | undefined;
  /**
   * The controller that feeds the most strips: Health's Controllers detail
   * is also visited with its row open (WP15 review 1, M4), so an open
   * row's names and links are measured.
   */
  controller?: string | undefined;
}

/** The id the look routes use when nothing is on: not on, so the screen is "that look has ended". */
export const NO_LOOK = 'not-on';

/** The id the show route uses when the site has no show: the show editor's "no such show". */
export const NO_SHOW = 'no-such-show';

/** The unknown path listed for the not-found screen. */
export const UNKNOWN = 'no-such-page';

/** longest is the entry with the longest name; on a tie, the first. */
const longest = <T extends { name: string }>(xs: readonly T[]): T | undefined =>
  xs.reduce<T | undefined>((a, x) => (a === undefined || [...x.name].length > [...a.name].length ? x : a), undefined);

function need<T>(x: T | undefined, what: string): T {
  if (x === undefined) throw new Error(`routes: the instance has no ${what}`);
  return x;
}

/** paramValues lists the values to fill a route's parameter with: one, or every view. */
function paramValues(route: Route, name: string, src: Sources): string[] {
  const kind = route.params?.[name];
  if (kind === 'place') return [need(longest(src.places), 'place').id];
  if (kind === 'strip') return [need(longest(src.strips), 'strip').id];
  if (kind === 'view') return [...VIEWS];
  // Health's four details are one screen with four lists (W1): each is listed, since each draws its own rows.
  if (kind === 'tile') return Object.keys(TILE_NAMES);
  if (kind === 'id') {
    if (name === 'look') return [longest(src.looks)?.id ?? NO_LOOK];
    if (name === 'show') return [src.shows[0]?.id ?? NO_SHOW];
    if (name === 'pixel') return [String(src.light ?? 0)];
  }
  throw new Error(`routes: no source for :${name} (${kind ?? 'no kind'}) in route "${route.name}"; add one to ui/tools/routes.ts`);
}

/** Query keys that stand instead of another (a try-on of a raw pattern instead of a look): not filled, and not needed. */
const INSTEAD = new Set(['pattern', 'swap', 'strip']); // strip: which ladder a place is shown on, which the place itself decides without it

/** queryValue fills one query parameter, or gives undefined when the site has nothing for it (no saved look). */
function queryValue(route: Route, key: string, src: Sources): string | undefined {
  if (key === 'for' || key === 'on') return need(longest(src.places), 'place').id;
  if (key === 'look') return longest(src.saved)?.id;
  if (key === 'tools') return 'off';
  // A look's own screen for one setting: See-through, which every look has.
  if (key === 'name') return 'see-through';
  if (route.optional?.includes(key) || INSTEAD.has(key)) return undefined;
  throw new Error(`routes: no value for ?${key}= in route "${route.name}"; add one to ui/tools/routes.ts`);
}

/** product lists every combination of the parameters' values. */
function product(route: Route, src: Sources): Record<string, string>[] {
  let out: Record<string, string>[] = [{}];
  for (const name of Object.keys(route.params ?? {})) {
    const values = paramValues(route, name, src);
    out = out.flatMap((p) => values.map((v) => ({ ...p, [name]: v })));
  }
  return out;
}

/**
 * concretePaths lists every path to visit, relative to the mount (no
 * leading slash; "" is the mount itself): each row filled with real ids,
 * then the same with its query filled in when it reads one.
 */
export function concretePaths(src: Sources): string[] {
  const out: string[] = [];
  for (const route of ROUTES) {
    for (const params of product(route, src)) {
      const path = fill(route.path, params);
      out.push(path);
      if (route.query?.length) {
        const pairs = route.query.flatMap((k) => {
          const v = queryValue(route, k, src);
          return v === undefined ? [] : [[k, v]];
        });
        // Only with every key filled: a try-on names both a look and a place. Never with none: an empty
        // query is the path itself (a place's ?strip= is left out, INSTEAD), and no page is ever at "path?".
        if (pairs.length > 0 && pairs.length === route.query.filter((k) => !INSTEAD.has(k) && !route.optional?.includes(k)).length) {
          out.push(path + '?' + new URLSearchParams(pairs).toString());
          // A try-on on the whole house too: on a dark house, its amber line names every dimmer.
          const all = src.everything;
          if (route.query.includes('look') && all && pairs.some(([k]) => k === 'on')) {
            out.push(path + '?' + new URLSearchParams(pairs.map(([k, v]): [string, string] => [k as string, k === 'on' ? all : (v as string)])).toString());
          }
        }
      }
    }
  }
  // An open row: Health's Controllers with the busiest controller's row open (its strips' names and links).
  if (src.controller) out.push(`workshop/health/controllers?row=${encodeURIComponent(src.controller)}`);
  // The Schedule with its "now" fixed (WP18b): the smoke check reads #now= and sets the page's test seam before it loads
  // (e2e/load.mjs, loadRoute); the page never reads the address for it. Now at the page's sunset, twenty minutes
  // either side of it, and at the page's two ends: the day's flags laid out where they would touch.
  for (const now of ['sunset', 'sunset+20', 'sunset-20', 'from+0', 'from+1435']) out.push(`workshop/schedule#now=${now}`);
  out.splice(1, 0, '?tools=off');
  out.push(UNKNOWN);
  return [...new Set(out)];
}

/**
 * The parts of the server's documents the lister reads, as loosely as the
 * server may send them: a preset, a show or even a place may have no name
 * (the API leaves it out) or an empty one, and a list may be missing.
 */
interface Named { id: string; name?: string | null }
export interface Raw {
  site: { places?: Named[] | null; strips?: (Named & { first?: number })[] | null; everything?: string | null; controllers?: { id: string; unassigned?: boolean; strips?: number[] | null }[] | null };
  layers: { layers?: { id: string; preset?: string | null }[] | null };
  presets: { presets?: Named[] | null };
  shows: Named[] | null;
}

/** lightOfLongest is the lowest-numbered light on the strip with the longest name, when the site says it. */
function lightOfLongest(strips: readonly (Named & { first?: number })[]): { light?: number } {
  const s = longest(strips.map((x) => ({ ...x, name: shown(x).name })));
  return typeof s?.first === 'number' ? { light: s.first } : {};
}

/** mostStrips is the controller (not a stand-in) that feeds the most strips; on a tie, the first. */
function mostStrips(cs: readonly { id: string; unassigned?: boolean; strips?: number[] | null }[]): { controller?: string } {
  let best: { id: string; n: number } | null = null;
  for (const c of cs) if (!c.unassigned && (c.strips?.length ?? 0) > (best?.n ?? 0)) best = { id: c.id, n: c.strips?.length ?? 0 };
  return best ? { controller: best.id } : {};
}

/** shown is what the app would call an entry: its name, or its id when it has none. */
const shown = (x: Named): { id: string; name: string } => ({ id: x.id, name: x.name?.trim() || x.id });

/** normalize turns the server's documents into Sources, never failing on a missing name or list. */
export function normalize(raw: Raw): Sources {
  const presets = (raw.presets.presets ?? []).map(shown);
  const names = new Map(presets.map((p) => [p.id, p.name]));
  return {
    places: (raw.site.places ?? []).map(shown),
    strips: (raw.site.strips ?? []).map(shown),
    looks: (raw.layers.layers ?? []).map((l) => ({ id: l.id, name: (l.preset && names.get(l.preset)) || l.id })),
    saved: presets,
    shows: (raw.shows ?? []).map(shown),
    ...lightOfLongest(raw.site.strips ?? []),
    ...(raw.site.everything ? { everything: raw.site.everything } : {}),
    ...mostStrips(raw.site.controllers ?? []),
  };
}

async function get<T>(base: string, path: string): Promise<T> {
  const r = await fetch(base + path, { signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`routes: GET ${path} answered ${r.status}`);
  return (await r.json()) as T;
}

/** sources reads what concretePaths needs from a running instance. */
export async function sources(base: string): Promise<Sources> {
  const [wire, travels, layers, presets, shows] = await Promise.all([
    get<Wire>(base, '/api/v1/site'),
    get<LibTravel[]>(base, '/api/v1/travels'),
    get<Raw['layers']>(base, '/api/v1/layers'),
    get<Raw['presets']>(base, '/api/v1/presets'),
    get<Raw['shows']>(base, '/api/v1/shows'),
  ]);
  // The site as the app reads it (places, the whole house), never re-derived here.
  const site = adaptSite(wire, travels);
  return normalize({ site, layers, presets, shows });
}

/** listRoutes is every path for a running instance, with the mount in front ("/looks"). */
export async function listRoutes(base: string, mount = '/'): Promise<string[]> {
  const m = mount.endsWith('/') ? mount : mount + '/';
  return concretePaths(await sources(base.replace(/\/$/, ''))).map((p) => m + p);
}

/** main prints the paths; it returns the exit code. */
async function main(args: string[]): Promise<number> {
  const csv = args.includes('--csv');
  const i = args.indexOf('--mount');
  const mount = i < 0 ? '/' : (args[i + 1] ?? '/');
  const url = args.find((a, j) => !a.startsWith('--') && (i < 0 || j !== i + 1));
  if (!url || !/^https?:\/\//.test(url)) {
    console.error('usage: node tools/routes.ts URL [--mount /] [--csv]');
    return 2;
  }
  try {
    const paths = await listRoutes(url, mount);
    console.log(csv ? paths.join(',') : paths.join('\n'));
    return 0;
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    return 1;
  }
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
