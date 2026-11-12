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
