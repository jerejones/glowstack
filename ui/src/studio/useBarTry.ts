// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The command bar's try-on, sent (decision 30): one instance of the one
// sender (api/sender.ts), made by the studio and not by the bar, one key
// (BAR_KEY). Each change of the reading or the highlight is a step: paced,
// the newest winning, each press a whole value (tryon.bar). Closing the
// bar cancels the unsent steps in the same task and sends one completed
// "none" at once (dropBarTry, listed in tools/senders.ts): the server's
// order makes a set that lands after it harmless, and a close does not
// wait behind a lost answer. After a Put on the bar closes with no "none":
// the Put on took the look.
//
// What it keeps is one number, the seq of the bar's newest press, and the
// newest press's failure, for the gate (barTry.ts). Nothing here starts,
// adds, drops or puts anything on because of an answer, and nothing is
// sent that a key or a press did not make.

import { act, pressAct } from '../api/client.ts';
import { seqOf } from '../api/commands.ts';
import { createSender, type Values } from '../api/sender.ts';
import type { TryOnBar } from '../api/types.gen.ts';
import { BAR_KEY, NONE } from './barTry.ts';
import { WORDS } from './words.ts';

export interface BarTryState {
  /** The seq of the bar's newest press of a reading; 0 before any. */
  newest: number;
  /** Why the newest reading is not shown: refused, its answer lost, or it could not be tried on. */
  failed: string | null;
  /** Nothing of the bar's is waiting or in flight. */
  idle: boolean;
}

export interface BarTry {
  /** The bar reads this now: a step. */
  show(value: TryOnBar): void;
  /** The bar closes: its unsent steps go, and "none" is sent unless a Put on took the look. */
  close(sendNone: boolean): void;
  get(): BarTryState;
  subscribe(fn: () => void): () => void;
}

/** dropBarTry takes the bar's look away as the bar closes: one completed press (decision 30). */
export function dropBarTry(): void {
  void act('tryon.bar', NONE).outcome;
}

/** createBarTry makes the bar's sender: the studio makes one, as it mounts. */
export function createBarTry(): BarTry {
  let state: BarTryState = { newest: 0, failed: null, idle: true };
  const listeners = new Set<() => void>();
  const set = (next: Partial<BarTryState>) => {
    const merged = { ...state, ...next };
    if (merged.newest === state.newest && merged.failed === state.failed && merged.idle === state.idle) return;
    state = merged;
    for (const fn of listeners) fn();
  };
  const sender = createSender(
    (values: Values) => {
      const p = pressAct('tryon.bar', values[BAR_KEY] as TryOnBar);
      set({ newest: seqOf(p.id), failed: null });
      return p;
    },
    {
      outcome: (_key, _values, out) => {
        // Only the last answer, with nothing else of the bar's waiting or in flight, says whether the newest reading is
        // shown; an older one's says nothing now (read once the queue has let it go).
        let failed: string | null = null;
        if (out.kind === 'done' && out.reply.why) failed = out.reply.why.fix ? `${out.reply.why.text} ${out.reply.why.fix}` : out.reply.why.text;
        else if (out.kind === 'refused') failed = out.fix ? `${out.text} ${out.fix}` : out.text;
        else if (out.kind === 'unconfirmed') failed = WORDS.barNotShown;
        else if (out.kind === 'restarted') failed = WORDS.barNotShown;
        if (out.kind === 'done' && out.reply.skipped) failed = null;
        queueMicrotask(() => set({ failed: sender.idle() ? failed : state.failed, idle: sender.idle() }));
      },
    },
  );
  return {
    show(value) {
      sender.set({ [BAR_KEY]: value }, false);
      set({ idle: sender.idle() });
    },
    close(sendNone) {
      sender.set({ [BAR_KEY]: NONE }, 'cancel');
      if (sendNone) dropBarTry();
      set({ idle: sender.idle(), failed: null });
    },
    get: () => state,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
