// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A visit to a look's settings is one step for Undo (plan 3.2, "Undo
// groups"; review 1, M3). The visit is every screen of that one look:
// Adjust (look/{id}), More settings and each setting's own screen, the
// band's color included. Its commands share one group, from the first
// screen of the visit to the moment the screen is on none of them; coming
// back is a new visit and a new step. Pure, so node --test runs it.

import { randomID } from '../../api/commands.ts';

let visit: { look: string; group: string; changed: boolean } | null = null;
const heard = new Set<() => void>();
const tell = () => {
  for (const f of heard) f();
};

/** inVisit says whether a path (relative to the mount, "look/7/more") is a screen of the look's visit. */
export function inVisit(path: string, look: string): boolean {
  const [a, b] = path.replace(/^\/+/, '').split('?')[0]!.split('/');
  return a === 'look' && b !== undefined && decodeURIComponent(b) === look;
}

/** visitGroup is the undo group of the visit to a look: the one under way, or a new one. */
export function visitGroup(look: string, newID: () => string = randomID): string {
  if (visit?.look !== look) {
    visit = { look, group: newID(), changed: false };
    tell();
  }
  return visit.group;
}

/** leftFor ends the visit when the screen is no longer on one of its look's screens. */
export function leftFor(path: string): void {
  if (visit && !inVisit(path, visit.look)) {
    visit = null;
    tell();
  }
}

/**
 * changedIn marks the visit to a look as having changed the house: a command sent with its group was done (Adjust,
 * a setting's screen, the look's list of places). From then until the visit ends, Adjust offers the visit's one
 * Undo step under its top row, as Eyes up does after a change there (FX1c, PT18; FX1's D5).
 */
export function changedIn(look: string): void {
  if (visit?.look !== look || visit.changed) return;
  visit = { ...visit, changed: true };
  tell();
}

/** visitChanged says whether the visit to this look has changed the house (changedIn). */
export function visitChanged(look: string): boolean {
  return visit?.look === look && visit.changed;
}

/** onVisit hears each change to the visit (begun, changed, ended), for useSyncExternalStore. */
export function onVisit(f: () => void): () => void {
  heard.add(f);
  return () => heard.delete(f);
}
