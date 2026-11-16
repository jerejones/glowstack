// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What Manage looks shows (p-looks-manage): the order of the rows, what
// each row's tags and buttons are, and the line that says why. Pure, so
// node --test runs it (manage.test.ts).
//
// Looks that are on the house come first, in Tonight's order (top first),
// then the rest from A to Z. A look from the config files has no Delete:
// unedited it has Rename, Duplicate and "Edit in a try-on" across the
// second line; changed here, "Restore original" takes Delete's place. A
// show has the same buttons; its cues are edited at a desk. Nothing here
// changes the lights: deleting a look leaves it on the house.

import type { HouseLook, LibraryLook } from '../api/types.gen.ts';
import { joinNames } from './placeLine.ts';
import { matches } from './looks.ts';

/** What a row's fourth button is: Delete, Restore original, or none (a config look not changed here). */
export type Fourth = 'delete' | 'restore' | 'none';

/** RowKind is how a library look is kept: saved here, from the config files, or from the config files and changed here. */
export interface RowFacts {
  /** It came from the config files (it can't be deleted here). */
  config: boolean;
  /** A config look changed here: tagged "Changed here", with Restore original. */
  changed: boolean;
  fourth: Fourth;
}

/** facts reads a library look's kind from the topic. */
export function facts(l: Pick<LibraryLook, 'source' | 'shadows'>): RowFacts {
  if (l.shadows) return { config: true, changed: true, fourth: 'restore' };
  if (l.source === 'config') return { config: true, changed: false, fourth: 'none' };
  return { config: false, changed: false, fourth: 'delete' };
}

/** wherePlaces lists where a library look is on the house now, top first, each place once ("Porch and Shed"); [] when it is not on. */
export function wherePlaces(id: string, house: readonly Pick<HouseLook, 'look' | 'place'>[] | null | undefined): string[] {
  const out: string[] = [];
  for (const l of house ?? []) if (l.look === id && !out.includes(l.place.name)) out.push(l.place.name);
  return out;
}

/**
 * order is the rows: the looks on the house first, in Tonight's order (its
 * topmost layer decides a look on twice), then the rest from A to Z by
 * name, ignoring case; a search keeps the order and drops what does not
 * match.
 */
export function order<L extends Pick<LibraryLook, 'id' | 'name' | 'tags'>>(library: readonly L[], house: readonly Pick<HouseLook, 'look'>[] | null | undefined, query = ''): L[] {
  const rank = new Map<string, number>();
  (house ?? []).forEach((l, i) => {
    if (l.look && !rank.has(l.look)) rank.set(l.look, i);
  });
  const on = library.filter((l) => rank.has(l.id)).sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
  const rest = library.filter((l) => !rank.has(l.id)).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id));
  return [...on, ...rest].filter((l) => matches(l as unknown as LibraryLook, query));
}

/** countLine is the screen's second line: "31 looks · 2 on the house". */
export function countLine(looks: number, onHouse: number): string {
  const n = `${looks} ${looks === 1 ? 'look' : 'looks'}`;
  return onHouse > 0 ? `${n} · ${onHouse} on the house` : n;
}

/**
 * reasonLine is what an open row says under its buttons: where the look is
 * on and that deleting leaves it there; why a config look has no Delete;
 * what Restore original does; that a show's cues are edited at a desk; and
 * when the file's version changed since it was changed here. Null when
 * there is nothing to say.
 */
export function reasonLine(l: Pick<LibraryLook, 'source' | 'shadows' | 'show' | 'original_changed'>, on: readonly string[]): string | null {
  const f = facts(l);
  const parts: string[] = [];
  if (f.config) parts.push("It's a built-in look, so it can't be deleted here.");
  if (f.changed) parts.push(l.original_changed ? "The built-in version has changed since. Restore original brings that back." : "Restore original brings back the built-in version.");
  if (on.length > 0) parts.push(f.fourth === 'delete' ? `It is on ${joinNames(on)} now. Deleting it here leaves it on the house until you take it off.` : `It is on ${joinNames(on)} now.`);
  if (f.changed && on.length > 0) parts.push('The house keeps what it is wearing.');
  if (l.show) parts.push('Its cues are edited at a desk.');
  return parts.length > 0 ? parts.join(' ') : null;
}

/**
 * deleteLine is what the delete dialog says: where it is on and that it stays there, and at a desk that Ctrl Z brings
 * it back (FX11: the desk's Undo is its key; a phone has none, so there it says only what goes).
 */
export function deleteLine(name: string, on: readonly string[], desk: boolean): string {
  const where = on.length > 0 ? `${name} is on ${joinNames(on)} now. Deleting it here leaves it on the house until you take it off. ` : '';
  return `${where}It goes from Looks${desk ? '; Ctrl Z brings it back' : ''}.`;
}

/** restoreLine is what the restore dialog says; at a desk, that Ctrl Z brings the change back (deleteLine). */
export function restoreLine(on: readonly string[], desk: boolean): string {
  const house = on.length > 0 ? ` The house keeps what it is wearing on ${joinNames(on)}.` : '';
  return `Looks gets the built-in version back, and what was changed here goes.${house}${desk ? ' Ctrl Z brings the change back.' : ''}`;
}

/** starLabel is the star's spoken name, with its state: "Favorite, on: Aurora". */
export function starLabel(name: string, on: boolean): string {
  return `Favorite, ${on ? 'on' : 'off'}: ${name}`;
}

/**
 * rove is where the arrow keys take the list's one Tab stop (the roving
 * pattern: the rows are one stop, the keys move inside it): Down and Up to
 * the next and the one before (staying at the ends), Home and End to the
 * first and the last; any other key leaves it where it is. A current row no
 * longer listed (a search narrowed the list) counts as the first.
 */
export function rove(ids: readonly string[], current: string | null, key: string): string | null {
  if (ids.length === 0) return null;
  const at = Math.max(0, current === null ? 0 : ids.indexOf(current));
  const to = key === 'ArrowDown' ? Math.min(ids.length - 1, at + 1) : key === 'ArrowUp' ? Math.max(0, at - 1) : key === 'Home' ? 0 : key === 'End' ? ids.length - 1 : at;
  return ids[to] ?? null;
}
