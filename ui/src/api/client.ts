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
import { settled } from './settle.ts';
import { store } from './store.ts';

let cmds: Commands | null = null;
let stampNow: () => Freshness | null = () => null;
let lastRestart: Restart | null = null;
/** Whether a restart left this screen with an undo it no longer has, until its next change. */
let restarted = false;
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
    if ((r.hadUndo || undoSeen) && !restarted) {
      restarted = true;
      changed();
    }
  }
  undoSeen = undoNow !== null;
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
export function whenCurrent(since: number): Promise<void> {
  return new Promise((resolve) => {
    const ready = () => store.getSnapshot().status.kind === 'open' && heardSince(since);
    if (ready()) {
      resolve();
      return;
    }
    const t = setInterval(() => {
      if (!ready()) return;
      clearInterval(t);
      resolve();
    }, 200);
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
  /** What the step did, short, for the button ("Northern veil put on"; mine.undo_label, E-words), or null for nothing. */
  text: string | null;
  /** The same with where it was done, for the line said once it is undone ("Northern veil put on Fence"; mine.undo_full). */
  full: string | null;
  /** The id of the step those words describe (decision 19): Undo names it, and the server undoes that step or nothing. */
  step: string | null;
  /** Glowstack restarted since this screen's last change: its steps are gone. */
  restarted: boolean;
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
  const text = mine?.undo_label ?? null;
  return { text, full: mine?.undo_full ?? text, step: mine?.undo_step ?? null, restarted: r && text === null };
}
