// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A place in an address, the same on every screen (FX7, review 1, M3): the
// studio's /looks?for= and a try-on link's ?on= name one place by its id,
// or a set of places as its targets' ids and its excepted places' ids marked
// with "!", joined by commas (for=porch-steps,shed-door, for=east-fence,!fence-e5).
// A place's id never holds a comma or starts with "!", so one place reads as
// it did before sets. The studio makes sets (Shift and a click, studio/choice.ts);
// the phone reads them where an address brings one (Looks' "for" line, a
// look tried on there), so a set made at a desk goes on exactly that set
// from a phone too. Pure, so node --test runs it (placeAddress.test.ts).

import type { Site } from '../api/types.gen.ts';
import { lookupOf, whereOf } from '../studio/placeSet.ts';
import { placeLine } from './placeLine.ts';

/** A set of places: the lights of the targets less those of the excepted places. */
export interface PlaceChoice {
  targets: string[];
  except: string[];
}

/** forOf is a choice's address value, or null for nothing chosen. */
export function forOf(c: PlaceChoice | null): string | null {
  if (!c || c.targets.length === 0) return null;
  return [...c.targets, ...c.except.map((e) => `!${e}`)].join(',');
}

/** choiceOf reads an address value; null (nothing) when it names no target. */
export function choiceOf(v: string | null | undefined): PlaceChoice | null {
  if (!v) return null;
  const parts = v.split(',').filter((p) => p !== '' && p !== '!');
  const targets = parts.filter((p) => !p.startsWith('!'));
  const except = parts.filter((p) => p.startsWith('!')).map((p) => p.slice(1));
  return targets.length > 0 ? { targets, except } : null;
}

/** sameAs says whether two choices are the same places, whatever their order. */
export function sameAs(a: PlaceChoice | null, b: PlaceChoice | null): boolean {
  const key = (c: PlaceChoice | null) => (c ? JSON.stringify([[...c.targets].sort(), [...c.except].sort()]) : '');
  return key(a) === key(b);
}

/**
 * nameOf is what an address's place is called, as the server names a look's place: one place by its name (a strip's
 * own by the strip's); a set by placeLine ("Shed eave east and Tower ring 1", "Shed eave, except Shed eave east").
 * Null for no place; with no site yet, the value itself.
 */
export function nameOf(v: string | null | undefined, site: Pick<Site, 'places' | 'groups' | 'strips' | 'columns'> | null | undefined): string | null {
  const c = choiceOf(v);
  if (!c) return null;
  if (!site) return v ?? null;
  const look = lookupOf(site);
  if (c.targets.length === 1 && c.except.length === 0) {
    const id = c.targets[0] as string;
    return site.places?.find((p) => p.id === id)?.name ?? site.strips?.find((x) => x.place === id)?.name ?? look.name(id);
  }
  return placeLine(whereOf(c, look), { places: site.places, joiner: 'and' });
}
