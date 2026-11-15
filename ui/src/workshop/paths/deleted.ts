// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What Travel paths says of a path that is not saved, and where the page
// goes after this screen's delete (FX5a, WR6; review 2). Pure functions of
// what the server says now, never a history kept on this screen:
//   - the list of saved paths;
//   - this screen's own Undo offer (mine.undo_of, the server's, per screen,
//     which arrives by the socket whatever happened to an HTTP answer);
//   - whether this screen's travel.delete of the path is unanswered now
//     (deleting.ts: a fact the sender has, ended when the command settles).
// "You deleted …" is said exactly while this screen's Undo offer is that
// deletion; otherwise no sentence says who deleted a path.

import type { UndoOf } from '../../api/types.gen.ts';

/** Where Undo is, named for the owner (the top bar at a desk, where Travel paths is). */
export const UNDO_WHERE = 'Undo, at the top of the page, brings it back.';

/** What the panel for a path that is not saved says: its heading, what is so, and where Undo is (or null). */
export interface GoneSays {
  title: string;
  line: string;
  undo: string | null;
  /** Which of the three it is: this screen's deletion, this screen's unanswered ask, or nothing known. */
  kind: 'yours' | 'asked' | 'missing';
}

/**
 * goneSays is the panel for the path id that is not in the list (review 2, rules 2 to 4): this screen's deletion while
 * its Undo offer is that deletion; this screen's ask while its delete is unanswered (asked: the path's name then); else
 * only that no saved path is at the address. moved: this screen has a move of it not saved, whose offer the panel adds.
 */
export function goneSays(id: string, offer: UndoOf | null | undefined, asked: string | null, moved = false): GoneSays {
  if (offer && offer.kind === 'travel' && offer.deleted && offer.id === id) {
    return { kind: 'yours', title: offer.name, line: `You deleted ${offer.name} on this screen.`, undo: moved ? null : UNDO_WHERE };
  }
  if (asked !== null) {
    return { kind: 'asked', title: asked, line: `This screen asked to delete ${asked}, and Glowstack has not answered yet.`, undo: null };
  }
  return { kind: 'missing', title: 'Not saved', line: 'No saved path is at this address.', undo: null };
}

/**
 * deletedNotice is the line above a neighbor's panel, or the empty list, after this screen's delete (rule 5): said
 * while this screen's Undo offer is the deletion of a path not in the list, and gone when the offer is not.
 */
export function deletedNotice(offer: UndoOf | null | undefined, ids: readonly string[], shown: string | null): string | null {
  if (!offer || offer.kind !== 'travel' || !offer.deleted || ids.includes(offer.id) || offer.id === shown) return null;
  return `${offer.name} deleted. ${UNDO_WHERE}`;
}

/**
 * afterDelete is where the page goes once this screen's delete of id is answered done (rule 5), or null for nowhere:
 * only while the page is still at that path's address (at: the address's path, on Travel paths; null elsewhere) and
 * this screen's Undo offer is still that deletion (an Undo before the answer, or a later step, and it stays). The
 * neighbor is chosen from the list as it is then (now), in the order the list had at the press: the next path still
 * saved, else the one before it, else the empty list; never the deleted path or one deleted since.
 */
export function afterDelete(id: string, at: string | null, offer: UndoOf | null | undefined, pressed: readonly string[], now: readonly string[]): string | null {
  if (at !== id || !offer || offer.kind !== 'travel' || !offer.deleted || offer.id !== id) return null;
  const saved = new Set(now.filter((x) => x !== id));
  const i = pressed.indexOf(id);
  const after = i < 0 ? undefined : pressed.slice(i + 1).find((x) => saved.has(x));
  const before = i < 0 ? undefined : pressed.slice(0, i).reverse().find((x) => saved.has(x));
  const to = after ?? before ?? now.find((x) => x !== id) ?? null;
  return to ? `workshop/travel?path=${encodeURIComponent(to)}` : 'workshop/travel';
}
