// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Which page a location is, and its name: what both shells draw and title
// it by (Screens.tsx's usePage), as a plain function of the route, the
// site and the shell, so the sweep can say what each screen should be
// called (ui/e2e/sweep/app.mjs) from the same rule.

import { check, type Named } from './check.ts';
import { heading, screenKey, type Match, type Param, type Shell } from './routes.ts';
import type { Location } from './router.ts';
import { WORDS } from '../words.ts';

export type Page =
  | { kind: 'page'; match: Match; heading: string }
  | { kind: 'missing'; match: Match; param: Param; id: string }
  | { kind: 'unknown'; path: string };

/**
 * pageOf is the page a matched location shows: not found when nothing
 * matched or an id it names does not exist (with the site, once it is
 * known), else the page and its name in the shell (a place's own name).
 */
export function pageOf(m: Match | null, path: string, site: Named | null, shell: Shell, looks?: readonly { id: string; name: string }[] | null): Page {
  if (m === null) return { kind: 'unknown', path };
  const c = check(m, site);
  if (!c.ok) return { kind: 'missing', match: m, param: c.param, id: c.id };
  return { kind: 'page', match: m, heading: ownName(m, c.names, site, looks) ?? heading(m, shell) };
}

/** whyTitle names the light path of a look or a strip by it (WP4's P8). */
export const whyTitle = (name: string) => `Why is ${name} dark?`;
/** lookIsOn names a look's list of places by the look (WP4's P4a). */
export const lookIsOn = (name: string) => `${name} is on`;
/** lightTitle names one light by its strip and its number along it (WP4's P5.5). */
export const lightTitle = (strip: string, n: number) => `${strip} · light ${n.toLocaleString('en-US')}`;
/** A look's light path or list of places once the look is no longer on the house. */
export const LOOK_GONE = 'That look is no longer on';

/**
 * ownName is what a page is called by what it is about, once that is
 * known: a place by its name; a strip's light path, and one light (by its
 * strip and number), from the site; a look's light path and its list of
 * places from the looks on the house (looks, the house topic's), or that it
 * is no longer on; so too a look's own screen (Adjust), Eyes up and the
 * Stays on sheet over Adjust (WP6), each by the look's name. Null while not
 * known: the route's own name.
 */
function ownName(m: Match, names: Record<string, string>, site: Named | null, looks: readonly { id: string; name: string }[] | null | undefined): string | null {
  switch (m.route.name) {
    case 'place':
      return names.place ?? null;
    case 'why-strip':
      return names.strip ? whyTitle(names.strip) : null;
    case 'why-place':
      return names.place ? whyTitle(names.place) : null;
    case 'light': {
      const p = Number(m.params.pixel);
      const s = site?.strips?.find((x) => x.first !== undefined && x.last !== undefined && p >= x.first && p <= x.last);
      if (!s || s.first === undefined || s.last === undefined) return null;
      return lightTitle(s.name, s.reversed ? s.last - p + 1 : p - s.first + 1);
    }
    case 'look':
    case 'eyes-up':
    case 'look-time': {
      if (!looks) return null;
      const l = looks.find((x) => x.id === m.params.look);
      if (!l) return LOOK_GONE;
      // A sheet is named by its own title over the screen under it (Stays on).
      return m.route.name === 'look-time' ? null : l.name;
    }
    case 'why-look':
    case 'look-place': {
      if (!looks) return null;
      const l = looks.find((x) => x.id === m.params.look);
      if (!l) return m.route.name === 'why-look' ? LOOK_GONE : null;
      return m.route.name === 'why-look' ? whyTitle(l.name) : lookIsOn(l.name);
    }
  }
  return null;
}

/** pageKey names the screen a page shows (a sheet's is its parent's). */
export function pageKey(page: Page, loc: Location): string {
  return page.kind === 'page' ? screenKey(page.match, loc.path) : 'not-found:' + loc.path;
}

/** pageTitle is the page's name for the document title. */
export function pageTitle(page: Page): string {
  if (page.kind === 'page') return page.heading;
  return 'Not found';
}

/** What a screen with one way on says: its name, one line, and the link back. */
export interface Message {
  title: string;
  line: string;
  /** Where the link goes, relative to the mount ('' is Tonight, or the studio). */
  to: string;
  action: string;
  /** A desk job's one line on where the phone shows what the page is about, with its link (FX5c, WR22). */
  also?: { line: string; to: string; action: string };
}

/** notFound is what a page that is not there says, by what is missing, with the way back for the shell. */
export function notFound(page: Exclude<Page, { kind: 'page' }>, shell: Shell): Message {
  let title: string = WORDS.noPage;
  let line = '';
  if (page.kind === 'unknown') line = WORDS.noPageWhy(page.path);
  else if (page.param === 'place') [title, line] = [WORDS.noPlace, WORDS.noPlaceWhy(page.id)];
  else if (page.param === 'strip') [title, line] = [WORDS.noStrip, WORDS.noStripWhy(page.id)];
  else if (page.param === 'view') [title, line] = [WORDS.noView, WORDS.noViewWhy(page.id)];
  else if (page.param === 'tile') [title, line] = [WORDS.noTile, WORDS.noTileWhy(page.id)];
  return { title, line, to: '', action: WORDS.goTo(shell) };
}

/**
 * The 'later' desk routes the phone has built: at a desk they say a phone has them now (review 2, S2). WP7 built
 * This phone (device), Manage looks and a try-on's settings screens (the desk's panel has its own).
 */
const ON_PHONE = new Set(['place', 'light', 'house-places', 'dimmers', 'why-look', 'why-place', 'why-strip', 'device', 'looks-manage', 'try-more', 'try-setting']);

/** notAtDesk is what a page whose desk view a later package builds says at a desk: its name, that, where it is now if anywhere, and the way back to the studio. */
export function notAtDesk(title: string, route: string): Message {
  // This phone's settings are a phone's: at a desk the address says so, never that a desk setting is to come (WS22).
  if (route === 'device') return { title, line: WORDS.deviceAtDesk, to: '', action: WORDS.backToStudio };
  return { title, line: ON_PHONE.has(route) ? WORDS.notAtDeskOnPhone : WORDS.notAtDesk, to: '', action: WORDS.backToStudio };
}

/**
 * Where the phone already shows what each Workshop desk page is about (FX5c, WR22): one line and its link, promising
 * nothing the phone does not have. No read-only copy of the page is made for the phone.
 */
export const DESK_JOB_ALSO: Readonly<Record<string, { line: string; to: string; action: string }>> = {
  'workshop/places': { line: 'A place’s strips and its zone are shown in the Places view.', to: 'workshop/views/places', action: 'Open the Places view' },
  'workshop/travel': { line: 'A path’s strips and its length are shown in the Travel view.', to: 'workshop/views/travel', action: 'Open the Travel view' },
  'workshop/schedule': { line: 'A timed look that is on is tagged on Tonight; when one next runs is read at a desk.', to: '', action: 'Open Tonight' },
};

/**
 * deskJob is what a page the phone does not do says: its name, that it is done at a desk, and the way back: to
 * the Workshop for one of its desk pages (Places, Travel paths, Schedule), which lists them, else to Tonight.
 */
export function deskJob(title: string, path = ''): Message {
  if (path.startsWith('workshop/')) {
    const also = DESK_JOB_ALSO[path.split(/[?#]/)[0]!];
    return { title, line: WORDS.deskJob, to: 'workshop', action: WORDS.backToWorkshop, ...(also ? { also } : {}) };
  }
  return { title, line: WORDS.deskJob, to: '', action: WORDS.backToTonight };
}
