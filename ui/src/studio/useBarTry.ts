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

import { useEffect, useState } from 'react';
import { act, pressAct } from '../api/client.ts';
import { seqOf, type Pressed } from '../api/commands.ts';
import type { PacedOptions } from '../api/paced.ts';
import { createSender, type Values } from '../api/sender.ts';
import type { TryOnBar } from '../api/types.gen.ts';
import { lockedFor, subscribeLock } from '../app/lock.ts';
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
  /** The bar reads this now: a step, unless an end of this screen's is unanswered (then it goes when it is answered). */
  show(value: TryOnBar): void;
  /** The bar closes: its unsent steps go, and "none" is sent unless a Put on took the look. */
  close(sendNone: boolean): void;
  /** The studio goes: stop listening to the hold. */
  /** Watches the lock (again, after dispose): an effect's setup, so a mount replayed under StrictMode (React's development
      build: mount, cleanup, mount) watches it after its cleanup (FX2d; the Workshop thread's find). */
  watch(): void;
  dispose(): void;
  get(): BarTryState;
  subscribe(fn: () => void): () => void;
}

/** dropBarTry takes the bar's look away as the bar closes: one completed press (decision 30). */
export function dropBarTry(): void {
  void act('tryon.bar', NONE).outcome;
}

/** What createBarTry is made with; the defaults are the app's, a test gives its own. */
export interface BarTryOptions {
  /** Presses one value as tryon.bar. */
  press?: ((value: TryOnBar) => Pressed) | undefined;
  /** Why no set may be sent now (an end of this screen's unanswered: app/lock.ts), or null. */
  locked?: (() => string | null) | undefined;
  /** Told, in the same task, when the hold may have begun or ended. */
  watchLock?: ((fn: () => void) => () => void) | undefined;
  /** The pacer's clock (api/paced.ts): a test gives its own. */
  pace?: PacedOptions | undefined;
}

/**
 * createBarTry makes the bar's sender: the studio makes one, as it mounts.
 *
 * Under the one hold (review 2, M2; decision 28's addendum): while an end of this screen's is unanswered (a Discard,
 * a replacing start, a Put on), no set is sent. A reading given meanwhile waits, and a step the pacer or the queue
 * still holds unsent is retired the moment the hold begins (in the same task as the end's press). When the hold
 * ends, the reading the bar has now is sent once, as a new press, as when the link comes back. So this screen never
 * has an end and a later set both on their way, and an end pressed before a set never empties it.
 */
export function createBarTry(o: BarTryOptions = {}): BarTry {
  const locked = o.locked ?? (() => lockedFor());
  const watchLock = o.watchLock ?? subscribeLock;
  let state: BarTryState = { newest: 0, failed: null, idle: true };
  // The reading the bar has now (null: closed), and whether the hold kept it from going.
  let current: TryOnBar | null = null;
  let owed = false;
  const listeners = new Set<() => void>();
  const set = (next: Partial<BarTryState>) => {
    const merged = { ...state, ...next };
    if (merged.newest === state.newest && merged.failed === state.failed && merged.idle === state.idle) return;
    state = merged;
    for (const fn of listeners) fn();
  };
  const sender = createSender(
    (values: Values) => {
      const value = values[BAR_KEY] as TryOnBar;
      const p = o.press ? o.press(value) : pressAct('tryon.bar', value);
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
      ...o.pace,
    },
  );
  const step = (value: TryOnBar) => {
    sender.set({ [BAR_KEY]: value }, false);
    set({ idle: sender.idle() });
  };
  const onLock = () => {
    if (locked()) {
      // The hold began: what is not sent yet does not go (it would be pressed after the end).
      if (!sender.idle()) owed = current !== null;
      sender.set({ [BAR_KEY]: NONE }, 'cancel');
      set({ idle: sender.idle() });
    } else if (owed && current) {
      owed = false;
      step(current);
    }
  };
  // Watched from watch() only, never at the making: React's development build makes a component's state twice under
  // StrictMode, and a sender that watched at its making would be one that nobody disposes.
  let offLock: (() => void) | null = null;
  return {
    show(value) {
      current = value;
      if (locked()) {
        owed = true;
        return;
      }
      owed = false;
      step(value);
    },
    close(sendNone) {
      current = null;
      owed = false;
      sender.set({ [BAR_KEY]: NONE }, 'cancel');
      if (sendNone) dropBarTry();
      set({ idle: sender.idle(), failed: null });
    },
    watch() {
      offLock ??= watchLock(onLock);
    },
    dispose() {
      offLock?.();
      offLock = null;
    },
    get: () => state,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/**
 * useBarTry is the studio's bar's sender for as long as it is mounted: made once, its watch of the lock begun in an
 * effect's setup and ended in its cleanup, so a mount React replays under StrictMode (its development build: mount,
 * cleanup, mount) watches the lock after the replay (FX2d; the Workshop thread's find: made once and disposed in the
 * cleanup with no setup that began it again, the bar's try no longer heard the lock on the Vite page).
 */
export function useBarTry(o: BarTryOptions = {}): BarTry {
  const [bar] = useState(() => createBarTry(o));
  useEffect(() => {
    bar.watch();
    return () => bar.dispose();
  }, [bar]);
  return bar;
}
