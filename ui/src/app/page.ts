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
export function pageOf(m: Match | null, path: string, site: Named | null, shell: Shell): Page {
  if (m === null) return { kind: 'unknown', path };
  const c = check(m, site);
  if (!c.ok) return { kind: 'missing', match: m, param: c.param, id: c.id };
  const name = m.route.name === 'place' && c.names['place'] ? c.names['place'] : heading(m, shell);
  return { kind: 'page', match: m, heading: name };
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
}

/** notFound is what a page that is not there says, by what is missing, with the way back for the shell. */
export function notFound(page: Exclude<Page, { kind: 'page' }>, shell: Shell): Message {
  let title: string = WORDS.noPage;
  let line = '';
  if (page.kind === 'unknown') line = WORDS.noPageWhy(page.path);
  else if (page.param === 'place') [title, line] = [WORDS.noPlace, WORDS.noPlaceWhy(page.id)];
  else if (page.param === 'strip') [title, line] = [WORDS.noStrip, WORDS.noStripWhy(page.id)];
  else if (page.param === 'view') [title, line] = [WORDS.noView, WORDS.noViewWhy(page.id)];
  return { title, line, to: '', action: WORDS.goTo(shell) };
}

/** deskJob is what a page the phone does not do says: its name, that it is done at a desk, and the way back. */
export function deskJob(title: string): Message {
  return { title, line: WORDS.deskJob, to: '', action: WORDS.backToTonight };
}
