// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The studio's completed actions (decision 27): each is one press, never a
// gesture's value, listed in tools/senders.ts's COMPLETED_ACTIONS by the
// function it is in. The settings panel's changes go through the one
// sender instead (useTryEdit.ts).

import { act } from '../api/client.ts';
import type { Outcome } from '../api/commands.ts';
import { ending, leave, lockedFor } from '../app/lock.ts';
import { currentLocation, navigate } from '../app/router.ts';
import { openPanel } from './openPanel.ts';
import { studio } from './state.ts';

/** startTryOn starts trying a look on: a look in Looks pressed (or its Enter), or dropped on the house at a place. */
export function startTryOn(look: string, place: string | null): Promise<Outcome> {
  // While an end is unanswered (a Discard, another start, a Put on) a start waits too: the older end arriving after
  // it would empty it (app/lock.ts). A replacing start ends the try-on's work: changes wait for its answer.
  const why = lockedFor();
  if (why) return Promise.resolve({ kind: 'refused', code: 'locked', text: why });
  return ending(act('tryon.start', { look, ...(place ? { place: { targets: [place], except: [] } } : {}) }).outcome);
}

/**
 * discardTryOn drops everything waiting (app/lock.ts's leave: tryon.clear): Discard's press, or Escape (keys.ts); off
 * /try it goes back to the studio. The open panel's unsent steps are retired first; a change on its way, pressed
 * before the clear, makes nothing when it lands (the clear's mark, decision 28).
 */
export function discardTryOn(): void {
  studio.setHolding(false);
  openPanel.leave();
  leave(() => {
    const at = currentLocation().parts;
    if (at.length === 1 && at[0] === 'try') navigate('', { replace: true });
  });
}
