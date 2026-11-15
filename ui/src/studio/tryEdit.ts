// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The settings panel's edits at a desk, on the one sender (decision 27)
// and made by their first change (decision 28). Pure, so node --test runs
// it against the real sender (tryEdit.test.ts); studio/useTryEdit.ts makes
// the sender (tryon.change, the press written there).
//
//   - Every change is tryon.change, through one sender per panel: one
//     queue per setting, paced while dragged, its end sent once, an
//     abandoned gesture's unsent steps retired, and leaving the panel
//     retiring every step not sent while an end let go of still goes
//     (api/sender.ts has the table; this adds no ending of its own). A
//     change of a look that is on names the look, and the server makes its
//     edit with the first one; nothing is sent before it, and nothing is
//     kept here of the edit's lifetime.
//   - A change the panel cannot send now (a Put on unanswered: the try-on
//     is locked) becomes the gesture's 'cancel' (nothing more of it goes,
//     and what of it waits is retired), and its control says why.

import type { TryOnLook } from '../api/types.gen.ts';
import type { Sender, Values } from '../api/sender.ts';
import type { Phase } from '../kit/setting.ts';

export interface Guard {
  /** Why no change can be sent now (a Put on unanswered), or null. */
  locked(): string | null;
  /** A change not sent: its key (the settings' names, sorted, joined by +) and why, for its control's line. */
  refused(key: string, why: string): void;
  /** A change about to be sent: what a Put on last said is forgotten (app/putting.ts). */
  sending(): void;
}

/** keyOf names a change by what it changes, as the sender and SettingsColumn's errors do. */
export const keyOf = (values: Values) => Object.keys(values).sort().join('+');

/**
 * guarded is the panel's sender: sender, with a change it cannot send now
 * made the gesture's cancel. An abandonment is always passed on, so what
 * of the gesture waits is retired whatever else holds.
 */
export function guarded(sender: Sender, g: Guard): Sender {
  return {
    set(values, phase: Phase) {
      // A press's claim of its key (decision 29) sends nothing, so no lock is asked: its steps are.
      if (phase !== 'cancel' && phase !== 'claim') {
        const why = g.locked();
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

/** changing is what of the try-on waits to be put on: its looks less one that is gone (an edit exists only once a change made it, decision 28). */
export function changing(looks: readonly TryOnLook[] | null | undefined): TryOnLook[] {
  return (looks ?? []).filter((l) => !l.gone);
}
