// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The studio's start of a try-on (decision 27's completed actions, studio/actions.ts, which exports it): its own file,
// with nothing of React's, so tryOrigin.test.ts runs the start as the studio presses it.

import { act } from '../api/client.ts';
import type { Outcome } from '../api/http.ts';
import type { From } from '../app/tryFrom.ts';
import { beginTry, settleTry } from '../app/tryOrigin.ts';

/**
 * startTryOn starts trying a look on: a look in Looks pressed (or its Enter), or dropped on the house at a place. from
 * is where it was pressed (FX2c: the shows). Only that start's own answer settles its mark (tryOrigin.ts, beginTry).
 */
export function startTryOn(look: { look: string } | { pattern: string }, place: { targets: readonly string[]; except: readonly string[] } | null, from: From = null): Promise<Outcome> {
  const mark = beginTry(from);
  // What is chosen, one place or a set (FX7: targets less except, as the server keeps a look's place).
  return act('tryon.start', { ...look, ...(place ? { place: { targets: [...place.targets], except: [...place.except] } } : {}) }).outcome.then((out) => {
    settleTry(mark, out);
    return out;
  });
}
