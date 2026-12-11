// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The route table: every screen and sheet has a path (plan 3.4, "Routes").
// One shell draws them all, at every size; each row says how. Pure, so
// node --test runs it (routes.test.ts).

import { join } from './paths.ts';
import { labelFor } from '../kit/labels.ts';

/** settingTitle names a setting's own screen: the setting's name, Color for a band's color, or with none named the route's own name. */
export function settingTitle(name: string, band: string | undefined): string {
  if (band !== undefined) return 'Color';
  return name ? labelFor(name) : 'No setting named'; // an address that names none says so (FX1b, P33)
}

/** How the shell shows a route. */
export type Form =
  | 'tab' //      a screen with the tab bar under it (Tonight, Looks, the Workshop)
  | 'screen' //   another screen with the tab bar
  | 'sheet' //    a sheet over its parent screen; Back closes it
  | 'task'; //    a full screen of its own, no tab bar, closed with the down arrow

/** The gray shape a screen loads as (the design's "Loading and empty"). */
export type Shape = 'tonight' | 'looks' | 'list' | 'task' | 'picture' | 'card' | 'editor' | 'workshop';

/** What a path parameter names, so an id that does not exist gets the not-found screen. */
export type Param = 'place' | 'strip' | 'view' | 'tile' | 'id';

export interface Route {
  name: string;
  /** The pattern, relative to the mount: "" is the mount, ":x" a parameter. */
  path: string;
  /** The page's name: its heading and its document title. */
  title: string;
  form: Form;
  /** The tab that is current. */
  tab?: 'tonight' | 'looks' | 'workshop';
  /** Where a sheet or a task screen closes to: a pattern, filled from this route's parameters. */
  parent?: string;
  params?: Record<string, Param>;
  /** The query parameters the route reads; others are ignored. */
  query?: readonly string[];
  /** Of those, the ones a page may be visited without (routes.sh leaves them out). */
  optional?: readonly string[];
  /** No shell around it: the dashboard card. */
  bare?: boolean;
  shape: Shape;
}

/** The Workshop's views, by the name in their path. */
const VIEW_NAMES: Readonly<Record<string, string>> = {
  wiring: 'Wiring',
  travel: 'Travel',
  stretch: 'Stretch',
  measured: 'Measured',
  places: 'Places',
  power: 'Power',
};

/** Health's four tiles, by the name in their path (W1). */
export const TILE_NAMES = { controllers: 'Controllers', frames: 'Frames', power: 'Power', strips: 'Strips' } as const;
export type Tile = keyof typeof TILE_NAMES;

/** tileOf reads a tile from its path segment: one of the four, or null (only the tiles' own names). */
export function tileOf(id: string): Tile | null {
  return Object.hasOwn(TILE_NAMES, id) ? (id as Tile) : null;
}

export const ROUTES: readonly Route[] = [
  { name: 'tonight', path: '', title: 'Tonight', form: 'tab', tab: 'tonight', shape: 'tonight' },
  { name: 'place', path: 'place/:place', title: 'A place', form: 'screen', parent: '', tab: 'tonight', params: { place: 'place' }, query: ['strip'], shape: 'list' },
  { name: 'light', path: 'light/:pixel', title: 'A light', form: 'screen', parent: '', tab: 'tonight', params: { pixel: 'id' }, shape: 'list' },
  { name: 'house-places', path: 'places', title: 'Places', form: 'task', parent: '', shape: 'list' },
  { name: 'looks', path: 'looks', title: 'Looks', form: 'tab', tab: 'looks', query: ['for', 'add', 'swap', 'only'], optional: ['add', 'swap', 'only'], shape: 'looks' },
  { name: 'looks-manage', path: 'looks/manage', title: 'Manage looks', form: 'task', parent: 'looks', shape: 'list' },
  { name: 'try', path: 'try', title: 'Not on the house yet', form: 'task', parent: 'looks', query: ['look', 'pattern', 'edit', 'on', 'swap', 'add', 'setting', 'band'], optional: ['add', 'edit', 'setting', 'band'], shape: 'task' },
  { name: 'try-time', path: 'try/time', title: 'For how long', form: 'sheet', parent: 'try', query: ['item'], optional: ['item'], shape: 'list' },
  { name: 'try-more', path: 'try/more', title: 'More settings', form: 'task', parent: 'try', query: ['item'], optional: ['item'], shape: 'list' },
  { name: 'try-setting', path: 'try/setting', title: 'A setting', form: 'task', parent: 'try/more', query: ['item', 'name', 'band'], optional: ['item', 'band'], shape: 'list' },
  { name: 'try-place', path: 'try/place', title: 'Choose a place', form: 'task', parent: 'try', query: ['item'], optional: ['item'], shape: 'list' },
  { name: 'look', path: 'look/:look', title: 'Adjust', form: 'task', parent: '', params: { look: 'id' }, shape: 'task' },
  { name: 'look-time', path: 'look/:look/time', title: 'Stays on', form: 'sheet', parent: 'look/:look', params: { look: 'id' }, shape: 'list' },
  { name: 'look-place', path: 'look/:look/place', title: 'Change where it is', form: 'task', parent: '', params: { look: 'id' }, shape: 'list' },
  { name: 'look-more', path: 'look/:look/more', title: 'More settings', form: 'task', parent: 'look/:look', params: { look: 'id' }, shape: 'list' },
  { name: 'look-setting', path: 'look/:look/setting', title: 'A setting', form: 'task', parent: 'look/:look/more', params: { look: 'id' }, query: ['name', 'band'], optional: ['band'], shape: 'list' },
  { name: 'eyes-up', path: 'look/:look/eyes-up', title: 'Eyes up', form: 'task', parent: 'look/:look', params: { look: 'id' }, shape: 'task' },
  { name: 'dimmers', path: 'dimmers', title: 'Dimmers', form: 'sheet', parent: '', tab: 'tonight', shape: 'list' },
  { name: 'why-look', path: 'why/look/:look', title: 'Why is it dark?', form: 'task', parent: '', params: { look: 'id' }, shape: 'picture' },
  { name: 'why-place', path: 'why/place/:place', title: 'Why is it dark?', form: 'task', parent: '', params: { place: 'place' }, shape: 'picture' },
  { name: 'why-strip', path: 'why/strip/:strip', title: 'Why is it dark?', form: 'task', parent: '', params: { strip: 'strip' }, shape: 'picture' },
  { name: 'show', path: 'shows/:show', title: 'Show editor', form: 'task', parent: 'looks', params: { show: 'id' }, query: ['in'], optional: ['in'], shape: 'editor' },
  { name: 'workshop', path: 'workshop', title: 'Workshop', form: 'tab', tab: 'workshop', shape: 'list' },
  { name: 'health', path: 'workshop/health/:tile', title: 'Health', form: 'screen', parent: 'workshop', tab: 'workshop', params: { tile: 'tile' }, query: ['row'], optional: ['row'], shape: 'list' },
  { name: 'calibrate', path: 'workshop/calibrate', title: 'Calibrate', form: 'task', parent: 'workshop', query: ['strip', 'corner', 'end', 'gap', 'from'], optional: ['strip', 'corner', 'end', 'gap', 'from'], shape: 'picture' },
  { name: 'calibrate-strips', path: 'workshop/calibrate/strips', title: 'Progress by strip', form: 'task', parent: 'workshop/calibrate', query: ['strip'], optional: ['strip'], shape: 'list' },
  { name: 'calibrate-problem', path: 'workshop/calibrate/problem', title: 'Can’t see the white light?', form: 'sheet', parent: 'workshop/calibrate', shape: 'list' },
  { name: 'calibrate-menu', path: 'workshop/calibrate/menu', title: 'Calibrate’s menu', form: 'sheet', parent: 'workshop/calibrate', shape: 'list' },
  { name: 'view', path: 'workshop/views/:view', title: 'Views', form: 'screen', parent: 'workshop', tab: 'workshop', params: { view: 'view' }, query: ['controller', 'strip', 'path'], optional: ['controller', 'strip', 'path'], shape: 'picture' },
  { name: 'places', path: 'workshop/places', title: 'Places', form: 'screen', parent: 'workshop', tab: 'workshop', shape: 'list' },
  { name: 'travel', path: 'workshop/travel', title: 'Travel paths', form: 'screen', parent: 'workshop', tab: 'workshop', query: ['path'], optional: ['path'], shape: 'list' },
  { name: 'schedule', path: 'workshop/schedule', title: 'Schedule', form: 'screen', parent: 'workshop', tab: 'workshop', query: ['date'], optional: ['date'], shape: 'list' },
  { name: 'device', path: 'device', title: 'This device', form: 'screen', query: ['tools'], shape: 'list' },
  { name: 'card', path: 'card', title: 'Glowstack', form: 'screen', bare: true, shape: 'card' },
];

export interface Match {
  route: Route;
  /** Decoded path parameters. */
  params: Record<string, string>;
  /** The query parameters the route reads, when present. */
  query: Record<string, string>;
}

/** viewName is a view's name for its path segment, or undefined: only the view's own names, never what every object has (constructor, __proto__). */
export function viewName(id: string): string | undefined {
  return Object.hasOwn(VIEW_NAMES, id) ? VIEW_NAMES[id] : undefined;
}

/** VIEWS lists the views' path segments, in their order. */
export const VIEWS: readonly string[] = Object.keys(VIEW_NAMES);

/** match finds the route for a path's segments, or null: no such page. */
export function match(parts: readonly string[], search = ''): Match | null {
  const q = new URLSearchParams(search);
  for (const route of ROUTES) {
    const pattern = route.path === '' ? [] : route.path.split('/');
    if (pattern.length !== parts.length) continue;
    const params: Record<string, string> = {};
    const ok = pattern.every((p, i) => {
      const part = parts[i] ?? '';
      if (p.startsWith(':')) {
        params[p.slice(1)] = part;
        return part !== '';
      }
      return p === part;
    });
    if (!ok) continue;
    const query: Record<string, string> = {};
    for (const k of route.query ?? []) {
      const v = q.get(k);
      if (v !== null) query[k] = v;
    }
    return { route, params, query };
  }
  return null;
}

/** fill writes a pattern with parameters: fill("look/:look/more", {look: "a/b"}) is "look/a%2Fb/more". */
export function fill(pattern: string, params: Readonly<Record<string, string>> = {}): string {
  if (pattern === '') return '';
  return join(
    pattern.split('/').map((p) => {
      if (!p.startsWith(':')) return p;
      const v = params[p.slice(1)];
      if (v === undefined || v === '') throw new Error(`no value for ${p} in ${pattern}`);
      return v;
    }),
  );
}

/** pathTo is the path of the named route, relative to the mount, with an optional query. */
export function pathTo(name: string, params: Readonly<Record<string, string>> = {}, query: Readonly<Record<string, string>> = {}): string {
  const route = ROUTES.find((r) => r.name === name);
  if (!route) throw new Error(`no route named ${name}`);
  const q = new URLSearchParams(query).toString();
  return fill(route.path, params) + (q ? '?' + q : '');
}

/** parentPath is where a sheet or task screen closes to, or null for a route with no parent. */
export function parentPath(m: Match): string | null {
  return m.route.parent === undefined ? null : fill(m.route.parent, m.params);
}

/**
 * screenKey names the screen a route shows: a sheet's is its
 * parent's, since the screen under the sheet stays. Focus moves to the new
 * screen's heading only when this changes.
 */
export function screenKey(m: Match | null, path: string): string {
  if (m === null) return 'not-found:' + path;
  if (m.route.form === 'sheet') return parentPath(m) ?? '';
  // A place and a light are one screen while it widens or moves to
  // another strip or light: the keyboard stays where it is (on the ladder).
  if (m.route.name === 'place' || m.route.name === 'light') return 'place';
  return fill(m.route.path, m.params);
}

import type { Shell } from '../words.ts';
export type { Shell };

/** heading is the page's name. */
export function heading(m: Match): string {
  if (m.route.name === 'look-setting' || m.route.name === 'try-setting') return settingTitle(m.query.name ?? '', m.query.band);
  if (m.route.name === 'view') {
    const view = viewName(m.params.view ?? '');
    // Its name, as the view draws it (W2a; no "View" eyebrow since FX3a, WS52).
    if (view) return view;
  }
  if (m.route.name === 'health') {
    const tile = tileOf(m.params.tile ?? '');
    if (tile) return TILE_NAMES[tile];
  }
  return m.route.title;
}

/** documentTitle is the browser's title for a page: its name, then the product's. */
export function documentTitle(name: string): string {
  return name === 'Glowstack' ? name : `${name} · Glowstack`;
}
