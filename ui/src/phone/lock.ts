// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The commands about this screen's try-on, and the one hold on them.
//
// What Put on does is bound on the server (decision 19): the press names
// the try-on's version on screen, and the server puts on exactly that
// try-on or refuses with "changed" (phone/putting.ts). So nothing here
// guards against a change landing between a press and its answer; a
// change that lands refuses the Put on instead. What stays is for the
// screen to read well: from the press of Put on until its answer the
// sentence holds still, so it does not change under the press.
//
// The raise carries its whole meaning: the zones at 0% and the levels its
// button names, read at the press, sent as dimmer.set in one undo group.

import { useSyncExternalStore } from 'react';
import { act } from '../api/client.ts';
import { randomID } from '../api/commands.ts';
import type { RaisedDimmer, TryOnChange, TryOnLookSet } from '../api/types.gen.ts';
import { WORDS } from './tryWords.ts';
import { refuse, track, type Part } from './edits.ts';
import { forget, frozen, putting, subscribePutting } from './putting.ts';

/** lockedFor says why the sentence cannot be changed now (a Put on is unanswered), or null. The part is kept for callers. */
export function lockedFor(_part?: Part): string | null {
  return frozen(putting()) ? WORDS.waitForIt : null;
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

/** addTryOn adds a sentence to the try-on ("Try another look with it"), unless a Put on is unanswered. */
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

/** dropTryOn takes one sentence out of the try-on (its X), unless a Put on is unanswered. */
export function dropTryOn(item: string): boolean {
  const why = lockedFor();
  if (why) {
    refuse(`drop:${item}`, WORDS.notChanged(why));
    return false;
  }
  forget();
  void track(`drop:${item}`, act('tryon.drop', { item }).outcome);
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
  void track('leave', act('tryon.clear', {}).outcome).then((out) => {
    if (out.kind === 'done') done();
  });
  return true;
}

/** useLock is why the sentence cannot be changed now, or null. */
export function useLock(_part?: Part): string | null {
  return useSyncExternalStore(subscribePutting, () => lockedFor());
}
