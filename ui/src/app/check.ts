// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Whether a route's ids name something that exists, so a link to a place
// that was removed gets the not-found screen instead of an empty sheet.
// Pure, so node --test runs it.
//
// Places and strips are in the site document; a view is one of the views
// routes.ts names. Looks, shows and health tiles live in topics the socket
// brings (slice F3b), so their screens check them when they are built.

import { tileOf, TILE_NAMES, viewName, type Match, type Param } from './routes.ts';

/** The part of the site document a check reads. */
export interface Named {
  places: readonly { id: string; name: string }[] | null;
  /** A strip's lights are first to last, numbered along the strip in its own direction (reversed: from last). */
  strips: readonly { id: string; name: string; place?: string; first?: number; last?: number; reversed?: boolean }[] | null;
}

export type Check =
  | { ok: true; names: Record<string, string> } // each checked parameter's name for people
  | { ok: false; param: Param; id: string };

/** needsSite says whether checking a route's ids needs the site document. */
export function needsSite(m: Match): boolean {
  // one light is named by its strip and its number along it (page.ts)
  return m.route.name === 'light' || Object.values(m.route.params ?? {}).some((p) => p === 'place' || p === 'strip');
}

/** check looks up each id a route names. Without a site, only what needs none is checked. */
export function check(m: Match, site: Named | null): Check {
  const names: Record<string, string> = {};
  for (const [key, kind] of Object.entries(m.route.params ?? {})) {
    const id = m.params[key] ?? '';
    if (kind === 'view') {
      const view = viewName(id);
      if (!view) return { ok: false, param: kind, id };
      names[key] = view;
    } else if (kind === 'tile') {
      const tile = tileOf(id);
      if (!tile) return { ok: false, param: kind, id };
      names[key] = TILE_NAMES[tile];
    } else if (kind === 'place' && site) {
      // A look's place set can name a strip as well as a place, so a strip's id is a place too, and so is its own place id (run:…).
      const found = site.places?.find((p) => p.id === id) ?? site.strips?.find((s) => s.id === id || s.place === id);
      if (!found) return { ok: false, param: kind, id };
      names[key] = found.name;
    } else if (kind === 'strip' && site) {
      const found = site.strips?.find((s) => s.id === id);
      if (!found) return { ok: false, param: kind, id };
      names[key] = found.name;
    }
  }
  return { ok: true, names };
}
