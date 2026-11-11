// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the screens that change the lights share: the screen's commands
// (made in main.tsx, api/commands.ts) and what this screen's Undo will
// take back.
//
// Undo's words come from the server: every command's reply says what this
// screen's newest step is now (`undo`, null for none), so the button
// shows that until the next reply changes it (plan decision 9: the
// phone's button shows the newest). A reload of the tab keeps the session
// and its steps on the server, so the words are kept beside it in
// sessionStorage. A restart of the server forgets every step: the button
// then reads "Nothing to undo" with the restart's line, until the next
// change (the build's decisions, section 11, item 5). A session lost
// (taken over) has no steps either.

import { useSyncExternalStore } from 'react';
import type { CommandArgs, Commands, Restart, SendOptions, Sent } from './commands.ts';
import { store } from './store.ts';

let cmds: Commands | null = null;

/** UndoState is what this screen's Undo button says. */
export interface UndoState {
  /** What it will take back ("Take Northern veil off Fence"), or null for nothing. */
  text: string | null;
  /** Glowstack restarted since this screen's last change: its steps are gone. */
  restarted: boolean;
}

const UNDO_KEY = 'glowstack.undo';
let undo: UndoState = { text: null, restarted: false };
let lastRestart: Restart | null = null;
const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function setUndo(next: UndoState) {
  if (next.text === undo.text && next.restarted === undo.restarted) return;
  undo = next;
  try {
    const s = store.getSnapshot().session;
    if (s) storage()?.setItem(UNDO_KEY, JSON.stringify({ session: s, text: next.text }));
  } catch {
    // no storage: the words last until the page is reloaded
  }
  for (const fn of listeners) fn();
}

/** provideCommands hands the app's commands to the screens (main.tsx, once). */
export function provideCommands(c: Commands): void {
  cmds = c;
  // The words kept for this session across a reload of the tab.
  const unsub = store.subscribe(() => {
    const s = store.getSnapshot().session;
    if (!s) return;
    unsub();
    try {
      const kept = JSON.parse(storage()?.getItem(UNDO_KEY) ?? 'null') as { session?: string; text?: string | null } | null;
      if (kept?.session === s && typeof kept.text === 'string') setUndo({ text: kept.text, restarted: false });
    } catch {
      // nothing kept
    }
  });
}

/** booted tells the commands the server's boot; a restart leaves Undo with nothing and says so. */
export function booted(boot: string): void {
  const r = cmds?.booted(boot) ?? null;
  if (!r) return;
  lastRestart = r;
  setUndo({ text: null, restarted: r.hadUndo || undo.text !== null });
}

/** sessionLost: the screen's session (and its steps) is gone. */
export function forgetUndo(): void {
  setUndo({ text: null, restarted: false });
}

/** restart is what the screen was left with by the last restart, or null. */
export function restart(): Restart | null {
  return lastRestart;
}

/**
 * send sends a command as a control does: stamped at the press, sent once.
 * A reply that says what Undo now takes back updates the button.
 */
export function send<N extends keyof CommandArgs>(name: N, args: CommandArgs[N], opts?: SendOptions): Sent {
  if (!cmds) throw new Error('send() before provideCommands()');
  const sent = cmds.send(name, args, opts);
  void sent.outcome.then((out) => {
    if (out.kind === 'done') setUndo({ text: out.reply.undo, restarted: false });
    else if (out.kind === 'refused' && out.code === 'nothing_to_undo') setUndo({ text: null, restarted: undo.restarted });
  });
  return sent;
}

/** useUndo is what this screen's Undo says now. */
export function useUndo(): UndoState {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => undo,
  );
}
