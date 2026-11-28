// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The route table: every screen and sheet has a path (plan 3.4, "Routes").
// One table for both shells; each row says how the phone and the desktop
// show it. Pure, so node --test runs it (routes.test.ts).
//
// A screen no slice has built yet answers with a placeholder in its own
// gray shape, and nothing links to it. A tab, button or link to an area
// appears with the slice that builds the area's first screen.

import { join } from './paths.ts';
import { labelFor } from '../kit/labels.ts';

/** settingTitle names a setting's own screen: the setting's name, Color for a band's color, or with none named the route's own name. */
export function settingTitle(name: string, band: string | undefined): string {
  if (band !== undefined) return 'Color';
  return name ? labelFor(name) : 'No setting named'; // an address that names none says so (FX1b, P33)
}

/** How the phone shows a route. */
export type PhoneForm =
  | 'tab' //      a screen with the tab bar under it (Tonight, Looks)
  | 'screen' //   another screen with the tab bar (the Workshop's)
  | 'sheet' //    a sheet over its parent screen; Back closes it
  | 'task' //     a full screen of its own, no tab bar, closed with the down arrow
  | 'deskJob'; // "a desk job": the page's name, one line and a way back

/** How the desktop shows a route. */
export type DeskForm =
  | 'studio' //   the studio, in some state (a place chosen, a panel or popover open)
  | 'later' //    a later package's view at the desk: its name, that it is not built here yet, the way back (review 1, S4)
  | 'editor' //   the show editor (lazy)
  | 'workshop'; // a Workshop page (lazy)

/** The gray shape a screen loads as (the design's "Loading and empty"). */
export type Shape = 'tonight' | 'looks' | 'list' | 'task' | 'picture' | 'card' | 'studio' | 'editor' | 'workshop';

/** What a path parameter names, so an id that does not exist gets the not-found screen. */
export type Param = 'place' | 'strip' | 'view' | 'tile' | 'id';

export interface Route {
  name: string;
  /** The pattern, relative to the mount: "" is the mount, ":x" a parameter. */
  path: string;
  /** The page's name: its heading and its document title. */
  title: string;
  /** The page's name on the desktop, where it differs. */
  deskTitle?: string;
  phone: PhoneForm;
  desk: DeskForm;
  /** The tab that is current on the phone. */
  tab?: 'tonight' | 'looks' | 'workshop';
  /** Where a sheet or a task screen closes to: a pattern, filled from this route's parameters. */
  parent?: string;
  params?: Record<string, Param>;
  /** The query parameters the route reads; others are ignored. */
  query?: readonly string[];
  /** Of those, the ones a page may be visited without (routes.sh leaves them out). */
  optional?: readonly string[];
  /** No shell around it: the dashboard card and the specimen at /kit. */
  bare?: boolean;
  phoneShape: Shape;
  deskShape: Shape;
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
  { name: 'tonight', path: '', title: 'Tonight', deskTitle: 'Studio', phone: 'tab', desk: 'studio', tab: 'tonight', phoneShape: 'tonight', deskShape: 'studio' },
  { name: 'place', path: 'place/:place', title: 'A place', phone: 'screen', parent: '', desk: 'studio', tab: 'tonight', params: { place: 'place' }, query: ['strip'], phoneShape: 'list', deskShape: 'studio' },
  { name: 'light', path: 'light/:pixel', title: 'A light', phone: 'screen', parent: '', desk: 'studio', tab: 'tonight', params: { pixel: 'id' }, phoneShape: 'list', deskShape: 'studio' },
  { name: 'house-places', path: 'places', title: 'Places', phone: 'task', parent: '', desk: 'studio', phoneShape: 'list', deskShape: 'studio' },
  { name: 'looks', path: 'looks', title: 'Looks', phone: 'tab', desk: 'studio', tab: 'looks', query: ['for', 'add', 'swap', 'only'], optional: ['add', 'swap', 'only'], phoneShape: 'looks', deskShape: 'studio' },
  { name: 'looks-manage', path: 'looks/manage', title: 'Manage looks', phone: 'task', parent: 'looks', desk: 'studio', phoneShape: 'list', deskShape: 'studio' },
  { name: 'try', path: 'try', title: 'Not on the house yet', deskTitle: 'Trying on', phone: 'task', parent: 'looks', desk: 'studio', query: ['look', 'pattern', 'edit', 'on', 'swap', 'add', 'setting', 'band'], optional: ['add', 'edit', 'setting', 'band'], phoneShape: 'task', deskShape: 'studio' },
  { name: 'try-time', path: 'try/time', title: 'For how long', phone: 'sheet', parent: 'try', desk: 'studio', query: ['item'], optional: ['item'], phoneShape: 'list', deskShape: 'studio' },
  { name: 'try-more', path: 'try/more', title: 'More settings', phone: 'task', parent: 'try', desk: 'studio', query: ['item'], optional: ['item'], phoneShape: 'list', deskShape: 'studio' },
  { name: 'try-setting', path: 'try/setting', title: 'A setting', phone: 'task', parent: 'try/more', desk: 'studio', query: ['item', 'name', 'band'], optional: ['item', 'band'], phoneShape: 'list', deskShape: 'studio' },
  { name: 'try-place', path: 'try/place', title: 'Choose a place', phone: 'task', parent: 'try', desk: 'studio', query: ['item'], optional: ['item'], phoneShape: 'list', deskShape: 'studio' },
  { name: 'look', path: 'look/:look', title: 'Adjust', phone: 'task', parent: '', desk: 'studio', params: { look: 'id' }, phoneShape: 'task', deskShape: 'studio' },
  { name: 'look-time', path: 'look/:look/time', title: 'Stays on', phone: 'sheet', parent: 'look/:look', desk: 'studio', params: { look: 'id' }, phoneShape: 'list', deskShape: 'studio' },
  { name: 'look-place', path: 'look/:look/place', title: 'Change where it is', phone: 'task', parent: '', desk: 'studio', params: { look: 'id' }, phoneShape: 'list', deskShape: 'studio' },
  { name: 'look-more', path: 'look/:look/more', title: 'More settings', phone: 'task', parent: 'look/:look', desk: 'studio', params: { look: 'id' }, phoneShape: 'list', deskShape: 'studio' },
  { name: 'look-setting', path: 'look/:look/setting', title: 'A setting', phone: 'task', parent: 'look/:look/more', desk: 'studio', params: { look: 'id' }, query: ['name', 'band'], optional: ['band'], phoneShape: 'list', deskShape: 'studio' },
  { name: 'eyes-up', path: 'look/:look/eyes-up', title: 'Eyes up', phone: 'task', parent: 'look/:look', desk: 'studio', params: { look: 'id' }, phoneShape: 'task', deskShape: 'studio' },
  { name: 'dimmers', path: 'dimmers', title: 'Dimmers', phone: 'sheet', parent: '', desk: 'studio', tab: 'tonight', phoneShape: 'list', deskShape: 'studio' },
  { name: 'why-look', path: 'why/look/:look', title: 'Why is it dark?', phone: 'task', parent: '', desk: 'studio', params: { look: 'id' }, phoneShape: 'picture', deskShape: 'studio' },
  { name: 'why-place', path: 'why/place/:place', title: 'Why is it dark?', phone: 'task', parent: '', desk: 'studio', params: { place: 'place' }, phoneShape: 'picture', deskShape: 'studio' },
  { name: 'why-strip', path: 'why/strip/:strip', title: 'Why is it dark?', phone: 'task', parent: '', desk: 'studio', params: { strip: 'strip' }, phoneShape: 'picture', deskShape: 'studio' },
  { name: 'show', path: 'shows/:show', title: 'Show editor', phone: 'deskJob', desk: 'editor', params: { show: 'id' }, query: ['in'], optional: ['in'], phoneShape: 'list', deskShape: 'editor' },
  { name: 'workshop', path: 'workshop', title: 'Workshop', deskTitle: 'Health', phone: 'tab', desk: 'workshop', tab: 'workshop', phoneShape: 'list', deskShape: 'workshop' },
  { name: 'health', path: 'workshop/health/:tile', title: 'Health', phone: 'screen', parent: 'workshop', desk: 'workshop', tab: 'workshop', params: { tile: 'tile' }, query: ['row'], optional: ['row'], phoneShape: 'list', deskShape: 'workshop' },
  { name: 'calibrate', path: 'workshop/calibrate', title: 'Calibrate', phone: 'task', parent: 'workshop', desk: 'workshop', query: ['strip', 'corner', 'end', 'gap', 'from'], optional: ['strip', 'corner', 'end', 'gap', 'from'], phoneShape: 'picture', deskShape: 'workshop' },
  { name: 'calibrate-strips', path: 'workshop/calibrate/strips', title: 'Progress by strip', phone: 'task', parent: 'workshop/calibrate', desk: 'workshop', query: ['strip'], optional: ['strip'], phoneShape: 'list', deskShape: 'workshop' },
  // At a desk nothing opens over the house: these two addresses are the Calibrate page, titled so (FX3b, WS15).
  { name: 'calibrate-problem', path: 'workshop/calibrate/problem', title: 'Can’t see the white light?', deskTitle: 'Calibrate', phone: 'sheet', parent: 'workshop/calibrate', desk: 'workshop', phoneShape: 'list', deskShape: 'workshop' },
  { name: 'calibrate-menu', path: 'workshop/calibrate/menu', title: 'Calibrate’s menu', deskTitle: 'Calibrate', phone: 'sheet', parent: 'workshop/calibrate', desk: 'workshop', phoneShape: 'list', deskShape: 'workshop' },
  { name: 'view', path: 'workshop/views/:view', title: 'Views', phone: 'screen', parent: 'workshop', tab: 'workshop', desk: 'workshop', params: { view: 'view' }, query: ['controller', 'strip', 'path'], optional: ['controller', 'strip', 'path'], phoneShape: 'picture', deskShape: 'workshop' },
  { name: 'places', path: 'workshop/places', title: 'Places', phone: 'deskJob', desk: 'workshop', tab: 'workshop', phoneShape: 'list', deskShape: 'workshop' },
  { name: 'travel', path: 'workshop/travel', title: 'Travel paths', phone: 'deskJob', desk: 'workshop', tab: 'workshop', query: ['path'], optional: ['path'], phoneShape: 'list', deskShape: 'workshop' },
  { name: 'schedule', path: 'workshop/schedule', title: 'Schedule', phone: 'deskJob', desk: 'workshop', tab: 'workshop', query: ['date'], optional: ['date'], phoneShape: 'list', deskShape: 'workshop' },
  { name: 'device', path: 'device', title: 'This phone', deskTitle: 'This device', phone: 'screen', desk: 'later', query: ['tools'], phoneShape: 'list', deskShape: 'studio' },
  { name: 'card', path: 'card', title: 'Glowstack', phone: 'screen', desk: 'studio', bare: true, phoneShape: 'card', deskShape: 'card' },
  { name: 'kit', path: 'kit', title: 'Every control', phone: 'screen', desk: 'studio', bare: true, phoneShape: 'list', deskShape: 'list' },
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
 * screenKey names the screen a route shows on the phone: a sheet's is its
 * parent's, since the screen under the sheet stays. Focus moves to the new
 * screen's heading only when this changes.
 */
export function screenKey(m: Match | null, path: string): string {
  if (m === null) return 'not-found:' + path;
  if (m.route.phone === 'sheet') return parentPath(m) ?? '';
  // A place and a light are one screen while it widens or moves to
  // another strip or light: the keyboard stays where it is (on the ladder).
  if (m.route.name === 'place' || m.route.name === 'light') return 'place';
  return fill(m.route.path, m.params);
}

import type { Shell } from '../words.ts';
export type { Shell };

/** heading is the page's name in a shell. */
export function heading(m: Match, shell: Shell): string {
  if (m.route.name === 'look-setting' || m.route.name === 'try-setting') return settingTitle(m.query.name ?? '', m.query.band);
  if (m.route.name === 'view') {
    const view = viewName(m.params.view ?? '');
    // Its name, as the view draws it (W2a; no "View" eyebrow since FX3a, WS52).
    if (view) return view;
  }
  if (m.route.name === 'health') {
    const tile = tileOf(m.params.tile ?? '');
    // At a desk, Controllers is Health's first screen itself: one title at each of its addresses (FX3a, WS53).
    if (tile === 'controllers' && shell === 'desktop') return 'Health';
    if (tile) return TILE_NAMES[tile];
  }
  return (shell === 'desktop' && m.route.deskTitle) || m.route.title;
}

/** documentTitle is the browser's title for a page: its name, then the product's. */
export function documentTitle(name: string): string {
  return name === 'Glowstack' ? name : `${name} · Glowstack`;
}
