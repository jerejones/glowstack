// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Where a try-on came from (FX2c, the show editor's TB10; reviews 1 and 2), and where Discard or Escape then go.
// It is a fact about one pending group, not about the address, and it says which group: the items it was seen with.
//
// The mark belongs to the request that made it (review 2, R2-M1). A start admitted (the lock let it be sent) marks
// where it was pressed; only that request's own definite refusal drops its mark (a refusal, or a restart, which ends
// every try-on); a press refused before it was admitted makes none and drops none. An answer that says nothing for sure
// (unconfirmed: the server may have taken it) settles nothing: what the screen's try-on then shows settles it, as
// "only positive proof and a refusal are answers". A group seen that this screen did not know is the mark's when it
// has a look such a start makes (not an edit of a look on the house, not the command bar's); one that has none is
// proof the start did not make it, and the mark is retired, so it never labels a later, unrelated group. A newer
// admitted start replaces the mark (only one start is ever admitted with nothing waiting).
//
// The origin keeps its group (review 2, R2-M2): at every sight of the try-on it is the same group while any of the
// items it was seen with is still there (a look added, an edit made, a reload of the same group), and it is dropped
// when none is (put on, discarded, or replaced elsewhere while this screen was away), however the screen came to see
// it again. Never cleared merely because the link came back. Pure: tryOrigin.ts holds it for the screen.

import { pathTo } from '../app/routes.ts';

/** Where a try-on was begun, when it is somewhere Discard goes back to. */
export type From = 'shows' | null;

/** One admitted start's mark: where it was pressed. Its identity is the request's (tryOrigin.ts's beginTry). */
export interface Mark {
  readonly from: From;
}

/** The origin: where the group it belongs to came from, that group's items as last seen, and a start's mark. */
export interface Origin {
  from: From;
  /** The pending group's items as last seen (its identity); empty when nothing waits, or not yet seen. */
  items: readonly string[];
  /** An admitted start not yet seen in a group; undefined when there is none. */
  mark: Mark | undefined;
}

export const NO_ORIGIN: Origin = { from: null, items: [], mark: undefined };

/** The screen's try-on as the origin reads it: its items, whether anything waits, and whether a start made one. */
export interface Sight {
  items: readonly string[];
  waiting: boolean;
  /** A look a start from Looks makes: neither an edit of a look on the house nor the command bar's. */
  started: boolean;
}

/** sightOf reads the screen's try-on (undefined: not yet known; null: none). */
export function sightOf(looks: readonly { item: string; gone?: boolean; edit?: string; bar?: boolean }[] | null | undefined, known: boolean): Sight | undefined {
  if (!known) return undefined;
  const all = looks ?? [];
  return { items: all.map((l) => l.item), waiting: all.some((l) => !l.gone), started: all.some((l) => !l.gone && !l.edit && !l.bar) };
}

/** seen is the origin once the screen's try-on is seen again (undefined: not yet known, which changes nothing). */
export function seen(o: Origin, s: Sight | undefined): Origin {
  if (s === undefined) return o;
  if (!s.waiting) return o.from === null && o.items.length === 0 ? o : { from: null, items: [], mark: o.mark };
  if (s.items.some((i) => o.items.includes(i))) return sameList(o.items, s.items) ? o : { ...o, items: s.items };
  // A group this screen did not know: the mark's when a start made it; otherwise from nowhere, and the mark retired.
  if (o.mark && s.started) return { from: o.mark.from, items: s.items, mark: undefined };
  return { from: null, items: s.items, mark: undefined };
}

/** settled is the origin once an admitted start's answer comes: only its own definite refusal drops its mark. */
export function settled(o: Origin, mark: Mark, kind: 'done' | 'refused' | 'unconfirmed' | 'restarted'): Origin {
  if (o.mark !== mark) return o;
  return kind === 'refused' || kind === 'restarted' ? { ...o, mark: undefined } : o;
}

/** kept is what the tab keeps of an origin for a reload (its word and its group), or null when there is nothing to keep. */
export function kept(o: Origin): string | null {
  return o.from === null || o.items.length === 0 ? null : JSON.stringify({ from: o.from, items: o.items });
}

/** restored is the origin the tab kept, read back; anything else is none. tryFrom.seen then checks it is that group. */
export function restored(text: string | null): Origin {
  try {
    const v = JSON.parse(text ?? 'null') as { from?: unknown; items?: unknown } | null;
    if (v && v.from === 'shows' && Array.isArray(v.items) && v.items.length > 0 && v.items.every((i) => typeof i === 'string')) return { from: 'shows', items: v.items as string[], mark: undefined };
  } catch {
    // Not one this screen wrote: none.
  }
  return NO_ORIGIN;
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

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
