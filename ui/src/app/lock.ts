// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The commands about this screen's try-on, and the one hold on them.
//
// What Put on does is bound on the server (decision 19): the press names
// the try-on's version on screen, and the server puts on exactly that
// try-on or refuses with "changed" (app/putting.ts). So nothing here
// guards against a change landing between a press and its answer; a
// change that lands refuses the Put on instead. What stays is for the
// screen to read well: from the press of Put on until its answer the
// sentence holds still, so it does not change under the press.
//
// The other hold (review 5 of WP8, M1): while a command that ends this
// screen's private work is unanswered (tryon.clear, a replacing
// tryon.start; Put on is the one above), no change is sent either. The
// server orders a change pressed before an end and arriving after it (the
// end's mark makes it nothing, decision 28), but not the other crossing: a
// change pressed after an end, arriving before it, would be emptied by it.
// With the hold the screen never has an end and a later change both on
// their way, so for that pair press order is arrival order. The hold ends
// with the end's answer, or with its unconfirmed outcome: CONFIRM_MS, 5 s
// after the press (api/commands.ts), is later than the server's last
// moment to admit it, commandMaxAge, 4 s after the pong it names, which
// came before the press (internal/uiapi/sessions.go). So an end whose
// answer was lost can no longer be done once the hold is gone. A drop
// would be held the same way; this screen sends none.
//
// The raise carries its whole meaning: the zones at 0% and the levels its
// button names, read at the press, sent as dimmer.set in one undo group.

import { useSyncExternalStore } from 'react';
import { act } from '../api/client.ts';
import { randomID, type Outcome } from '../api/commands.ts';
import type { RaisedDimmer, TryOnChange } from '../api/types.gen.ts';
import { WORDS } from './tryWords.ts';
import { refuse, track, type Part } from './edits.ts';
import { forget, frozen, putting, subscribePutting } from './putting.ts';

let ends = 0;
const endListeners = new Set<() => void>();

/** ending holds every change of this screen's from now until outcome, an end's (a clear, a replacing start), is known. */
export function ending(outcome: Promise<Outcome>): Promise<Outcome> {
  ends++;
  for (const fn of endListeners) fn();
  void outcome.then(() => {
    ends--;
    for (const fn of endListeners) fn();
  });
  return outcome;
}

/** lockReason is the hold's rule: why no change can be sent, given whether a Put on is unanswered and how many ends are. */
export function lockReason(putOnUnanswered: boolean, endsUnanswered: number): string | null {
  if (putOnUnanswered) return WORDS.waitForIt;
  return endsUnanswered > 0 ? WORDS.waitForEnd : null;
}

/** lockedFor says why the try-on cannot be changed now (a Put on, a clear or a replacing start unanswered), or null. The part is kept for callers. */
export function lockedFor(_part?: Part): string | null {
  return lockReason(frozen(putting()), ends);
}

/** changeTryOn sends a change to one part of the try-on, unless a Put on is unanswered. */
export function changeTryOn(part: Part, args: TryOnChange): boolean {
  const why = lockedFor();
  if (why) {
    refuse(part, WORDS.notChanged(why));
    return false;
  }
  forget();
  void track(part, act('tryon.change', args).outcome);
  return true;
}

/** raise sets each dimmer the button names to the level it names: built at the press from what is shown, one undo step. */
export function raise(dark: readonly RaisedDimmer[]): boolean {
  const shown = dark.map((d) => ({ zone: d.zone, level: d.to }));
  const group = randomID();
  for (const d of shown) void track('raise', act('dimmer.set', d, { group }).outcome);
  return true;
}

/** leave drops the try-on (the X); done is called once the server has dropped it. */
export function leave(done: () => void): boolean {
  if (lockedFor()) return false;
  void track('leave', ending(act('tryon.clear', {}).outcome)).then((out) => {
    if (out.kind === 'done') done();
  });
  return true;
}

/** useLock is why the sentence cannot be changed now, or null. */
export function useLock(_part?: Part): string | null {
  return useSyncExternalStore(subscribeLock, () => lockedFor());
}

/** subscribeLock is told, in the same task, whenever the hold may have begun or ended (an end pressed or answered, a Put on's state): the command bar's sender keeps its sets under it (decision 28's addendum; WP10 review 2, M2). */
export function subscribeLock(fn: () => void): () => void {
  const off = subscribePutting(fn);
  endListeners.add(fn);
  return () => {
    off();
    endListeners.delete(fn);
  };
}
