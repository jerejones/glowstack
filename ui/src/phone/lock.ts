// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The try-on's lock: the one path every command about this screen's
// try-on goes through (WP3 review 2). The rule it keeps: what is shown at
// the press is what the command does.
//
//   - While anything this screen sent about its try-on is unresolved (a
//     change, a raise, leaving, Put on), the try-on cannot be changed by
//     any route: the sentence, Back to Looks and another look, a link to
//     /try?look=…, the list of places, the time sheet. A change asked for
//     then is not sent, and the part says why. A brightness drag is one
//     change: its newest value waits for the one in flight (api/commands.ts,
//     newest), and nothing else is sent meanwhile.
//   - Put on (phone/putting.ts) is not sent while anything is unresolved,
//     so the server's try-on, which is what it puts on, is the sentence
//     shown and confirmed at the press.
//   - The raise is built, complete, at the press from what the screen
//     shows: each zone at 0% and the level the button names, sent as
//     dimmer.set, one undo step. Nothing read later (the try-on's place
//     when the command arrives) enters it.

import { useSyncExternalStore } from 'react';
import { act } from '../api/client.ts';
import { randomID } from '../api/commands.ts';
import type { RaisedDimmer, TryOnChange } from '../api/types.gen.ts';
import { WORDS } from '../words.ts';
import { pendingParts, refuse, subscribeEdits, track, type Part } from './edits.ts';
import { forget, frozen, putting, subscribePutting } from './putting.ts';

/** lockedFor says why the try-on cannot be changed now (for a part, its own drag excepted), or null. */
export function lockedFor(part?: Part): string | null {
  if (frozen(putting())) return WORDS.waitForIt;
  const others = pendingParts().filter((p) => !(part === 'bright' && p === 'bright'));
  return others.length > 0 ? WORDS.waitForChange : null;
}

/** guarded runs a command about the try-on if it is not locked; else says why at the part, and sends nothing. */
function guarded(part: Part, send: () => Promise<unknown>): boolean {
  const why = lockedFor();
  if (why) {
    refuse(part, WORDS.notChanged(why));
    return false;
  }
  forget();
  void send();
  return true;
}

/** changeTryOn sends a change to one part of the try-on, if it may be changed now. */
export function changeTryOn(part: Part, args: TryOnChange): boolean {
  return guarded(part, () => track(part, act('tryon.change', args).outcome));
}

/**
 * raise sets each dimmer the button names to the level it names: built at
 * the press from what is shown, one undo step, nothing read later.
 */
export function raise(dark: readonly RaisedDimmer[]): boolean {
  const shown = dark.map((d) => ({ zone: d.zone, level: d.to }));
  const group = randomID();
  return guarded('raise', () => Promise.all(shown.map((d) => track('raise', act('dimmer.set', d, { group }).outcome))));
}

/** leave drops the try-on (the X), if it may be changed now; then done is called once the server has dropped it. */
export function leave(done: () => void): boolean {
  return guarded('leave', () =>
    track('leave', act('tryon.clear', {}).outcome).then((out) => {
      if (out.kind === 'done') done();
    }),
  );
}

/** useLock is why the try-on cannot be changed now, or null; for a part, its own drag excepted. */
export function useLock(part?: Part): string | null {
  return useSyncExternalStore(
    (fn) => {
      const a = subscribeEdits(fn);
      const b = subscribePutting(fn);
      return () => {
        a();
        b();
      };
    },
    () => lockedFor(part),
  );
}
