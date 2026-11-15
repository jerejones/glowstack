// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What is known of a save (FX5c review 1, M4): its outcome, and for one
// with no answer ("unconfirmed"), what the server's own account says once
// the screen is current, as Put on's "Checking…" (app/putting.ts) learns
// from the state. The account here is the server's list of writes, each
// with who made it and the seq of the session's command that made it
// (StateMessage.touched, decision 34): a write listed with this screen's
// name and the save's seq means the save was done; none by the time the
// screen is current means it was not. Never by comparing values.
//
// Why "current" is enough: a command is admitted only within the server's
// commandMaxAge of the stamp it carries, which was read before its press,
// and CONFIRM_MS (when it becomes unconfirmed) is past that. So once the
// server has answered a ping sent after the unconfirmed outcome (client.ts,
// whenCurrent), which it does only after every state that was pending, any
// write the save made has been listed. A restart in between leaves it not
// known: the restarted server lists nothing of the one before.
//
// Nothing here sends anything. While it is checking, a screen holds its
// Save as busy (a new add is never sent a second time on a guess).

import type { Outcome, Sent } from './commands.ts';
import { seqOf } from './commands.ts';
import type { Touch } from './types.gen.ts';

export type Known =
  | Outcome
  /** Unconfirmed, and being checked: the screen is not yet current. */
  | { kind: 'checking' }
  /** It was done: the server listed its write. things: what the write touched ("timed:<id>", "group:<id>"). */
  | { kind: 'saved'; things: string[] }
  /** It was not done: the screen is current and no write of it was listed. */
  | { kind: 'not_saved' };

/** What follow reads: the server's list of writes, this screen's name, when it is current, how many restarts it has seen. */
export interface KnownFrom {
  onTouched(fn: (touched: readonly Touch[], gap: boolean) => void): () => void;
  me(): string;
  whenCurrent(since: number): Promise<void>;
  restarts(): number;
  now(): number;
}

/**
 * follow tells on what is known of a sent save: its outcome when it has one; for one unconfirmed, checking, then
 * saved or not_saved once the screen is current (restarted, after a restart). Each kind is told once, in that order.
 * The write is looked for from the send, since its listing can come before an answer held up. The return lets go.
 */
export function follow(sent: Sent, on: (k: Known) => void, from: KnownFrom): () => void {
  const seq = seqOf(sent.id);
  const me = from.me();
  const restarts = from.restarts();
  let things: string[] | null = null;
  let live = true;
  const stop = from.onTouched((touched) => {
    for (const t of touched) if (seq > 0 && t.seq === seq && t.by.screen === me) things = [...(things ?? []), ...(t.things ?? [])];
  });
  const end = (k: Known) => {
    if (!live) return;
    live = false;
    stop();
    on(k);
  };
  void sent.outcome.then((out) => {
    if (!live) return;
    if (out.kind !== 'unconfirmed') return end(out);
    if (things) return end({ kind: 'saved', things });
    on({ kind: 'checking' });
    const since = from.now();
    void from.whenCurrent(since).then(() => {
      if (from.restarts() !== restarts) end({ kind: 'restarted' });
      else end(things ? { kind: 'saved', things } : { kind: 'not_saved' });
    });
  });
  return () => {
    live = false;
    stop();
  };
}

/** idOf is the id a save's write names for a kind ("timed", "group"): a new timed look's, a new group's. */
export function idOf(things: readonly string[], kind: 'timed' | 'group'): string | null {
  const t = things.find((x) => x.startsWith(`${kind}:`) && !x.slice(kind.length + 1).includes('/'));
  return t ? t.slice(kind.length + 1) : null;
}
