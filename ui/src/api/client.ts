// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the screens that change the lights share: the screen's commands
// (made in main.tsx, api/commands.ts), the stamp the link has now, and
// what this screen's Undo will take back.
//
// Undo's words come from the server, in this screen's private topic
// (`mine.undo`: its newest step, null for none), so the button shows that
// until the next change (plan decision 9: the phone's button shows the
// newest). A restart of the server forgets every step: the button then
// reads "Nothing to undo" with the restart's line, until the next change
// (the build's decisions, section 11, item 5).

import { useSyncExternalStore } from 'react';
import type { CommandArgs, Commands, Pressed, Restart, SendOptions, Sent } from './commands.ts';
import type { Freshness } from './types.gen.ts';
import { useMine } from './mine.ts';
import { follow, type Known } from './known.ts';
import { settled } from './settle.ts';
import { store } from './store.ts';

let cmds: Commands | null = null;
let stampNow: () => Freshness | null = () => null;
let lastRestart: Restart | null = null;
/** Whether a restart left this screen with an undo it no longer has, until its next change. */
let restarted = false;
/** How many restarts this screen has seen (api/known.ts: a save still being checked across one is not known). */
let restarts = 0;
const listeners = new Set<() => void>();
const changed = () => {
  for (const fn of listeners) fn();
};

/** provideCommands hands the app's commands and the link's stamp to the screens (main.tsx, once). */
export function provideCommands(c: Commands, stamp: () => Freshness | null): void {
  cmds = c;
  stampNow = stamp;
}

/** Whether the server last said this screen had a step to undo (mine.undo), so a reload of the tab knows too. */
let undoSeen = false;

/**
 * booted tells the commands the server's boot, with what this screen's
 * Undo says now; a restart leaves Undo with nothing and says so.
 */
export function booted(boot: string, undoNow: string | null): void {
  const r = cmds?.booted(boot) ?? null;
  if (r) {
    lastRestart = r;
    restarts += 1;
    for (const fn of [...restartListeners]) fn();
    if ((r.hadUndo || undoSeen) && !restarted) {
      restarted = true;
      changed();
    }
  }
  undoSeen = undoNow !== null;
}

const restartListeners = new Set<() => void>();
/** onRestart tells fn of each restart of the server this screen sees (a new boot); the return lets go. */
export function onRestart(fn: () => void): () => void {
  restartListeners.add(fn);
  return () => restartListeners.delete(fn);
}

/** restartsSeen is how many restarts of the server this screen has seen. */
export function restartsSeen(): number {
  return restarts;
}

/** restart is what the screen was left with by the last restart, or null. */
export function restart(): Restart | null {
  return lastRestart;
}

/**
 * heardSince says whether the server has answered a ping this screen sent
 * after `at` (Date.now()): the server sends every pending state ahead of
 * that answer, so what the screen shows then is the truth as of `at`.
 */
export function heardSince(at: number): boolean {
  const s = stampNow();
  return s !== null && Date.now() - s.ago > at;
}

/**
 * whenCurrent resolves once what the screen holds is the server's state as
 * of `since` (Date.now()): the link is open and the server has answered a
 * ping sent after it, which it does only after sending every state that
 * was pending. A command whose answer was lost is resolved this way, by
 * the state, as Put on's own "Checking…" is.
 */
export function whenCurrent(since: number, opts: { signal?: AbortSignal; within?: number } = {}): Promise<boolean> {
  // Resolves true once current; false when the signal ends it, or past within ms (a wait that must not outlive what
  // it was for: FX5a review 3). With neither, it waits as long as it takes.
  return new Promise((resolve) => {
    const ready = () => store.getSnapshot().status.kind === 'open' && heardSince(since);
    if (ready()) {
      resolve(true);
      return;
    }
    const until = opts.within === undefined ? null : Date.now() + opts.within;
    const t = setInterval(() => {
      if (opts.signal?.aborted || (until !== null && Date.now() > until)) {
        clearInterval(t);
        resolve(false);
        return;
      }
      if (!ready()) return;
      clearInterval(t);
      resolve(true);
    }, 200);
  });
}

/**
 * followSave tells on what is known of a save (api/known.ts, FX5c review 1, M4): its outcome, or for one with no
 * answer, checking and then whether the server's list of writes holds it, once this screen is current.
 */
export function followSave(sent: Sent, on: (k: Known) => void): () => void {
  return follow(sent, on, {
    onTouched: (fn) => store.onTouched(fn),
    me: () => store.getSnapshot().screen,
    // As long as it takes: a save being checked waits for the screen to be current, however long the link is gone.
    whenCurrent: (since) => whenCurrent(since).then(() => undefined),
    restarts: restartsSeen,
    now: () => Date.now(),
  });
}

/** send sends a command as a control does: stamped at the press, sent once. */
export function send<N extends keyof CommandArgs>(name: N, args: CommandArgs[N], opts?: SendOptions): Sent {
  if (!cmds) throw new Error('send() before provideCommands()');
  const sent = cmds.send(name, args, opts);
  void sent.outcome.then((out) => {
    if (out.kind === 'done' && restarted) {
      restarted = false;
      changed();
    }
  });
  return sent;
}

/**
 * act sends a command whose result a screen shows: its outcome is settled
 * (api/settle.ts), so "done" means the store already holds its effect.
 */
export function act<N extends keyof CommandArgs>(name: N, args: CommandArgs[N], opts?: SendOptions): Sent {
  return settled(store, send(name, args, opts));
}

/** press reads the stamp now and sends when fired: for a value held back while another is in flight (api/commands.ts, newest). */
export function press<N extends keyof CommandArgs>(name: N, args: CommandArgs[N], opts?: SendOptions): Pressed {
  if (!cmds) throw new Error('press() before provideCommands()');
  return cmds.press(name, args, opts);
}

/** pressAct is press, its outcome settled as act's is: for a dragged value whose result the screen shows. */
export function pressAct<N extends keyof CommandArgs>(name: N, args: CommandArgs[N], opts?: SendOptions): Pressed {
  const p = press(name, args, opts);
  return { id: p.id, fire: () => settled(store, p.fire()) };
}

/** UndoState is what this screen's Undo button says. */
export interface UndoState {
  /** What it will take back ("Take Northern veil off Fence"), or null for nothing. */
  text: string | null;
  /** The id of the step those words describe (decision 19): Undo names it, and the server undoes that step or nothing. */
  step: string | null;
  /** Glowstack restarted since this screen's last change: its steps are gone. */
  restarted: boolean;
  /**
   * The newest step said as what was done (E-words): the button's label ("Warm white put on"), and the full form,
   * with where, for the line once it is undone ("Warm white put on Porch"). Null with nothing to undo.
   */
  label: string | null;
  full: string | null;
  /** What this screen's Redo would put back (decision 33): its words, as what it will apply, and its entry's id. Null for nothing. */
  redo: { label: string; full: string; step: string } | null;
}

/** useUndo is what this screen's Undo says now. */
export function useUndo(): UndoState {
  const mine = useMine();
  const r = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => restarted,
  );
  const text = mine?.undo ?? null;
  // A label is the server's (labels.go); a screen never makes one of its own from the old sentence. Where an older
  // server sends none, the old sentence stands in.
  const label = text === null ? null : (mine?.undo_label ?? text);
  const redoLabel = mine?.redo_label ?? mine?.redo ?? null;
  const redo = mine?.redo_step && redoLabel ? { label: redoLabel, full: mine.redo_full ?? redoLabel, step: mine.redo_step } : null;
  return { text, step: mine?.undo_step ?? null, restarted: r && text === null, label, full: label === null ? null : (mine?.undo_full ?? label), redo };
}
