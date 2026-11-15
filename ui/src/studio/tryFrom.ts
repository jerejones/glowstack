// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Where a try-on came from (FX2c, the show editor's TB10; review 1, M1 and M2), and where Discard or Escape then go.
// It is a fact about the pending try-on, not about the address: set once, when a press begins a new try-on, from the
// panel that began it (a look in Looks on the shows: 'shows'; anything else: none), kept while it waits whatever the
// panel and the address do (a setting opened and closed, a place chosen on the house, another look added), and gone
// with it (put on, discarded, gone with the session). A try-on this screen did not see begin (a reload) keeps what the
// tab had for it; an address alone never makes one. Pure: tryOrigin.ts holds it for the screen.

import { pathTo } from '../app/routes.ts';

/** Where a try-on was begun, when it is somewhere Discard goes back to. */
export type From = 'shows' | null;

/** The origin as last seen: what the try-on came from, a start pressed and not yet seen, and whether anything waited. */
export interface Origin {
  from: From;
  /** A start pressed (beginTry) and not yet seen waiting; undefined when there is none. */
  mark: From | undefined;
  /** Whether something waited when last seen; undefined until the screen's try-on is known. */
  was: boolean | undefined;
}

/**
 * seen is the origin once the screen's try-on is seen again: now is whether anything waits (undefined: not yet known).
 * The first sight keeps what the tab had when something waits (a reload of a live try-on) and drops it when nothing
 * does. Something waiting where nothing did is a new try-on: it takes the start's mark, or none (the command bar's, a
 * first change of a look on the house, another tab's). Nothing waiting where something did: it has gone, and its
 * origin with it.
 */
export function seen(o: Origin, now: boolean | undefined): Origin {
  if (now === undefined || now === o.was) return o;
  if (o.was === undefined) return { from: now ? o.from : null, mark: now ? undefined : o.mark, was: now };
  if (now) return { from: o.mark ?? null, mark: undefined, was: true };
  return { from: null, mark: o.mark, was: false };
}

/**
 * backTo is where Discard or Escape goes as the try-on ends, or null to stay: begun on the shows, Looks on the shows
 * (with the chosen place, which stays chosen: it is the studio's own, state.ts); otherwise /try goes to the studio and
 * anywhere else stays, as before FX2c.
 */
export function backTo(from: From, parts: readonly string[], place: string | null): string | null {
  if (from === 'shows') return pathTo('looks', {}, place ? { for: place, only: 'shows' } : { only: 'shows' });
  return parts.length === 1 && parts[0] === 'try' ? '' : null;
}
