// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The studio's start of a try-on (decision 27's completed actions, studio/actions.ts, which exports it): its own file,
// with nothing of React's, so tryOrigin.test.ts runs the start as the studio presses it.

import { act } from '../api/client.ts';
import type { Outcome } from '../api/commands.ts';
import { ending, lockedFor } from '../app/lock.ts';
import type { From } from '../app/tryFrom.ts';
import { beginTry, settleTry } from '../app/tryOrigin.ts';

/**
 * startTryOn starts trying a look on: a look in Looks pressed (or its Enter), or dropped on the house at a place. from
 * is where it was pressed (FX2c: the shows). Only a start the lock admits marks it (tryOrigin.ts, beginTry; review 2,
 * R2-M1), and only that start's own answer settles its mark: a press refused here makes none and touches none.
 */
export function startTryOn(look: { look: string } | { pattern: string }, place: { targets: readonly string[]; except: readonly string[] } | null, from: From = null): Promise<Outcome> {
  // While an end is unanswered (a Discard, another start, a Put on) a start waits too: the older end arriving after
  // it would empty it (app/lock.ts). A replacing start ends the try-on's work: changes wait for its answer.
  const why = lockedFor();
  if (why) return Promise.resolve({ kind: 'refused', code: 'locked', text: why });
  const mark = beginTry(from);
  // What is chosen, one place or a set (FX7: targets less except, as the server keeps a look's place).
  return ending(act('tryon.start', { ...look, ...(place ? { place: { targets: [...place.targets], except: [...place.except] } } : {}) }).outcome).then((out) => {
    settleTry(mark, out);
    return out;
  });
}
