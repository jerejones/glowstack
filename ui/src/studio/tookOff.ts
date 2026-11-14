// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a take-off's answer does at the screen (D3a): its line, and, when
// the look is off the house, the row let go. The answer carries the look it
// took off, and the row is let go only while the address still names that
// look: a take-off answered late, after another row was chosen, leaves the
// newer choice alone (WP9 review 1, S3). Pure, so node --test runs it.

import type { Outcome } from '../api/commands.ts';

export interface TookOffNow {
  /** The look the address names now (the chosen row), or null. */
  chosen: string | null;
  /** A row menu is open now. */
  menuOpen: boolean;
}

export interface TookOffDoes {
  /** The row's line: a refusal's words, the unconfirmed line, or undefined to leave it as it is. */
  line?: string | undefined;
  /** Let the row go (the address goes home). */
  letGo: boolean;
}

export function afterTakeOff(look: string, place: string | null, out: Outcome, now: TookOffNow, unconfirmed: string): TookOffDoes {
  if (out.kind === 'refused') return { line: out.fix ? `${out.text} ${out.fix}` : out.text, letGo: false };
  if (out.kind !== 'done') return { line: unconfirmed, letGo: false };
  // Off one place only, the look stays on the house and its row stays chosen.
  return { letGo: place === null && !now.menuOpen && now.chosen === look };
}
