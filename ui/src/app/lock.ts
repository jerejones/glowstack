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
// their way, so for that pair press order is arrival order. A drop (a
// sentence's X, which ends that sentence's work) is held the same way.
//
// The hold lasts until the end's outcome is definite, or until the end can
// no longer be admitted (review 6 of WP8, M1). Definite: done (its state
// in the store, api/settle.ts), a refusal the server's handler made (an
// error it wrote, below 500: nothing was done), nothing sent (NOT_SENT), or
// a restart (every command from before is refused by its boot). Not
// definite: unconfirmed, whatever made it (the fetch rejected, an answer
// that is not JSON, a 5xx, the confirm timer): a proxy can fail the
// answer while the request is still on its way, and the socket stay live.
// Such an end may still be admitted until commandMaxAge (4 s) after the
// pong its stamp names (internal/uiapi/sessions.go), on the hub's clock;
// that pong came before the press, so the server's last moment comes
// before 4 s after the press, and the hold lasts until CONFIRM_MS (4 s and
// the 1 s margin, api/commands.ts) after the press on this page's clock
// (Outcome.pressed, read with the stamp). The command is not stamped,
// sent or put off again: only the hold waits. An end admitted in time
// runs, and commits, before any later command (the server serializes
// them, and checks its deadline again at the commit).
//
// The raise carries its whole meaning: the zones at 0% and the levels its
// button names, read at the press, sent as dimmer.set in one undo group.

import { useSyncExternalStore } from 'react';
import { act } from '../api/client.ts';
import { CONFIRM_MS, randomID, type Outcome } from '../api/commands.ts';
import type { RaisedDimmer, TryOnChange, TryOnLookSet } from '../api/types.gen.ts';
import { WORDS } from './tryWords.ts';
import { refuse, track, type Part } from './edits.ts';
import { forget, frozen, putting, subscribePutting } from './putting.ts';
import { abandonEverywhere } from '../kit/press.ts';
import { currentLocation } from './router.ts';

let ends = 0;
const endListeners = new Set<() => void>();

/** The page's monotonic clock and its timers, as api/commands.ts reads it (performance.now); a test gives its own. */
let clock = { now: () => performance.now(), later: (fn: () => void, ms: number): unknown => setTimeout(fn, ms) };
export function setLockClock(c: typeof clock): void {
  clock = c;
}

/** definite says whether an outcome settles what the server did: all but unconfirmed (above). */
export function definite(out: Outcome): boolean {
  return out.kind !== 'unconfirmed';
}

/**
 * ending holds every change of this screen's from now until outcome, an end's (a clear, a replacing start), is
 * definite, or, unconfirmed, until CONFIRM_MS after its press, when it can no longer be admitted (above). An
 * outcome that does not say when it was pressed counts from now, which is no earlier.
 */
export function ending(outcome: Promise<Outcome>): Promise<Outcome> {
  // At the hold's source (WP7 review 7, N3): every gesture under way ends now, as the link's loss ends them, so
  // nothing of one begun before the end is sent after it, a step already waiting in a queue included.
  abandonEverywhere();
  const called = clock.now();
  ends++;
  for (const fn of endListeners) fn();
  const release = () => {
    ends--;
    for (const fn of endListeners) fn();
  };
  void outcome.then((out) => {
    // A timer only for an unconfirmed outcome, and none to clear: an outcome comes once (a restart after it settles
    // nothing again, api/commands.ts), so no definite one can follow; it fires at the end's deadline, at most
    // CONFIRM_MS after the press. The command's own confirm timer is cleared by whatever answer comes first
    // (api/commands.ts, post's settle).
    if (definite(out)) return release();
    const left = (out.kind === 'unconfirmed' && out.pressed !== undefined ? out.pressed : called) + CONFIRM_MS - clock.now();
    if (left <= 0) release();
    else clock.later(release, left);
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

/** addTryOn adds a sentence to the try-on ("Try another look with it"), unless the try-on is held (above). */
export function addTryOn(args: TryOnLookSet): boolean {
  const why = lockedFor();
  if (why) {
    refuse('add', WORDS.notChanged(why));
    return false;
  }
  forget();
  void track('add', act('tryon.add', args).outcome);
  return true;
}

/** dropTryOn takes one sentence out of the try-on (its X), unless the try-on is held; it is an end, held as one. */
export function dropTryOn(item: string): boolean {
  const why = lockedFor();
  if (why) {
    refuse(`drop:${item}`, WORDS.notChanged(why));
    return false;
  }
  forget();
  void track(`drop:${item}`, ending(act('tryon.drop', { item }).outcome));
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
  // Leaves the address it was pressed on, and no other: a link opened meanwhile is the screen's to handle (FX1 review 1, M1).
  const at = currentLocation().path;
  void track('leave', ending(act('tryon.clear', {}).outcome)).then((out) => {
    if (out.kind === 'done' && currentLocation().path === at) done();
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
