// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Every concrete path of the route table for a running instance (plan 3.4,
// "Routes"): one path per row, with real ids, plus the forms a reviewer
// must also see. scripts/routes.sh prints them; the sweep (ui/e2e/sweep)
// and scripts/shots.sh visit them. A new row in src/app/routes.ts is
// listed the day it lands; a row whose parameter or query this file does
// not know how to fill fails loudly here, so nobody adds a screen the
// sweep cannot see.
//
//   node tools/routes.ts URL [--mount /v2/] [--csv]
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
//   ?look=                the saved look with the longest name (/api/v1/presets)
//   :show                 the first show (/api/v1/effects)
//   :view                 every view, one path each
//   :tile                 power, until the health topic lists the tiles (W slices)
//   ?tools=               off
//
// Beside the table's rows: /?tools=off and /device?tools=off (the hidden
// owner tools, decision O1), and one unknown path (the not-found screen).

import { ROUTES, VIEWS, fill, type Route } from '../src/app/routes.ts';

/** What the lister reads from a running instance. */
export interface Sources {
  places: readonly { id: string; name: string }[];
  strips: readonly { id: string; name: string }[];
  /** Looks on the house: the layer's id and its name (the saved look's, else the id). */
  looks: readonly { id: string; name: string }[];
  saved: readonly { id: string; name: string }[];
  shows: readonly { id: string; name: string }[];
}

/** The id the look routes use when nothing is on: not on, so the screen is "that look has ended". */
export const NO_LOOK = 'not-on';

/** The unknown path listed for the not-found screen. */
export const UNKNOWN = 'no-such-page';

const longest = <T extends { name: string }>(xs: readonly T[]): T | undefined =>
  xs.reduce<T | undefined>((a, x) => (a === undefined || x.name.length > a.name.length ? x : a), undefined);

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
  if (kind === 'id') {
    if (name === 'look') return [longest(src.looks)?.id ?? NO_LOOK];
    if (name === 'show') return [need(src.shows[0], 'show').id];
    if (name === 'tile') return ['power'];
  }
  throw new Error(`routes: no source for :${name} (${kind ?? 'no kind'}) in route "${route.name}"; add one to ui/tools/routes.ts`);
}

function queryValue(route: Route, key: string, src: Sources): string {
  if (key === 'for' || key === 'on') return need(longest(src.places), 'place').id;
  if (key === 'look') return need(longest(src.saved), 'saved look').id;
  if (key === 'tools') return 'off';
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
        const q = new URLSearchParams(route.query.map((k) => [k, queryValue(route, k, src)]));
        out.push(path + '?' + q.toString());
      }
    }
  }
  out.splice(1, 0, '?tools=off');
  out.push(UNKNOWN);
  return [...new Set(out)];
}

/** The parts of the server's documents the lister reads. */
interface Site { places: { id: string; name: string }[]; strips: { id: string; name: string }[] }
interface Layers { layers: { id: string; preset?: string }[] }
interface Presets { presets: { id: string; name: string }[] }
interface Effects { effects: { id: string; name: string; show?: boolean }[] }

async function get<T>(base: string, path: string): Promise<T> {
  const r = await fetch(base + path, { signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`routes: GET ${path} answered ${r.status}`);
  return (await r.json()) as T;
}

/** sources reads what concretePaths needs from a running instance. */
export async function sources(base: string): Promise<Sources> {
  const [site, layers, presets, effects] = await Promise.all([
    get<Site>(base, '/api/ui/v1/site'),
    get<Layers>(base, '/api/v1/layers'),
    get<Presets>(base, '/api/v1/presets'),
    get<Effects>(base, '/api/v1/effects'),
  ]);
  const names = new Map(presets.presets.map((p) => [p.id, p.name]));
  return {
    places: site.places,
    strips: site.strips,
    looks: layers.layers.map((l) => ({ id: l.id, name: (l.preset && names.get(l.preset)) || l.id })),
    saved: presets.presets,
    shows: effects.effects.filter((e) => e.show),
  };
}

/** listRoutes is every path for a running instance, with the mount in front ("/v2/looks"). */
export async function listRoutes(base: string, mount = '/v2/'): Promise<string[]> {
  const m = mount.endsWith('/') ? mount : mount + '/';
  return concretePaths(await sources(base.replace(/\/$/, ''))).map((p) => m + p);
}

/** main prints the paths; it returns the exit code. */
async function main(args: string[]): Promise<number> {
  const csv = args.includes('--csv');
  const i = args.indexOf('--mount');
  const mount = i < 0 ? '/v2/' : (args[i + 1] ?? '/v2/');
  const url = args.find((a, j) => !a.startsWith('--') && (i < 0 || j !== i + 1));
  if (!url || !/^https?:\/\//.test(url)) {
    console.error('usage: node tools/routes.ts URL [--mount /v2/] [--csv]');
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
