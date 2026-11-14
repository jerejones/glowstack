// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The settings panel's edits at a desk, on the one sender (decision 27;
// WP6's "For v2-wp7 and v2-wp8"). Pure, so node --test runs it against the
// real sender (tryEdit.test.ts); studio/useTryEdit.ts makes the sender
// (tryon.change, the press written there) and the edit's start.
//
//   - Every change is tryon.change of the panel's try-on item, through one
//     sender per panel: one queue per setting, paced while dragged, its end
//     sent once, an abandoned gesture's unsent steps retired, and leaving
//     the panel retiring every step not sent while an end let go of still
//     goes (api/sender.ts has the table; this adds no ending of its own).
//   - A change the panel cannot send now becomes the gesture's 'cancel'
//     (nothing more of it goes, and what of it waits is retired), and its
//     control says why: a Put on unanswered (the try-on is locked), or the
//     edit of a look that is on not there yet (its start is on its way).
//   - The edit's start is not a change: it is a completed action, made as
//     the panel opens on a look that is on (useTryEdit.ts, startEdit), so
//     no setting's queue ever starts it.

import type { HouseLook, TryOnLook } from '../api/types.gen.ts';
import type { Sender, Values } from '../api/sender.ts';
import type { Phase } from '../kit/gesture.ts';

export interface Guard {
  /** The try-on item the panel's changes change now, or null while its edit is starting. */
  item(): string | null;
  /** Why no change can be sent now (a Put on unanswered), or null. */
  locked(): string | null;
  /** A change not sent: its key (the settings' names, sorted, joined by +) and why, for its control's line. */
  refused(key: string, why: string): void;
  /** A change about to be sent: what a Put on last said is forgotten (app/putting.ts). */
  sending(): void;
}

/** keyOf names a change by what it changes, as the sender and SettingsColumn's errors do. */
export const keyOf = (values: Values) => Object.keys(values).sort().join('+');

/** The line for a change made before the edit of a look that is on has started. */
export const STARTING = 'Getting this look ready to change. Try again in a moment.';

/** The line while a start's answer was lost and the state is awaited (rowEdit.ts, checking). */
export const CHECKING = 'Checking whether this look is ready to change…';

/**
 * guarded is the panel's sender: sender, with a change it cannot send now
 * made the gesture's cancel. An abandonment is always passed on, so what
 * of the gesture waits is retired whatever else holds.
 */
export function guarded(sender: Sender, g: Guard): Sender {
  return {
    set(values, phase: Phase) {
      if (phase !== 'cancel') {
        const why = g.locked() ?? (g.item() === null ? STARTING : null);
        if (why) {
          g.refused(keyOf(values), why);
          sender.set(values, 'cancel');
          return;
        }
        g.sending();
      }
      sender.set(values, phase);
    },
    leave: () => sender.leave(),
    idle: () => sender.idle(),
  };
}

/**
 * untouched says whether an edit of a look that is on changes nothing of
 * it yet: the server says it sets no value on its look (TryOnLook.sets;
 * the rest follows the house) and it has no lifetime of its own. Such an
 * edit is started as the panel opens (a completed action, not a change),
 * and the studio shows the row as it was: nothing waits to be put on, and
 * letting the row go drops it.
 */
export function untouched(item: TryOnLook): boolean {
  return Boolean(item.edit) && (item.sets ?? []).length === 0 && item.lifetime === null;
}

/**
 * changing is what of the try-on waits to be put on: its looks, less one
 * that is gone and less the untouched edit of a look that is on (the
 * panel's start, nothing changed yet). The studio, its stack and its panel
 * count only these as waiting.
 */
export function changing(looks: readonly TryOnLook[] | null | undefined, house: readonly HouseLook[] | null | undefined): TryOnLook[] {
  return (looks ?? []).filter((l) => {
    if (l.gone) return false;
    if (!l.edit) return true;
    return !(house ?? []).some((h) => h.id === l.edit) || !untouched(l);
  });
}
