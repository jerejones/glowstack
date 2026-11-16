// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A value dragged on Tonight (a look's brightness on its card, a dimmer)
// or on the try-on (its brightness): what the screen needs beside the one
// sender (api/sender.ts, decision 27), which does all the sending. Plan
// 3.4, "State on the client": the only local copy of server state.
//
//   - Sending is the sender's: steps paced, one in flight with the newest
//     waiting, an end let go of always sent, an abandoned gesture's steps
//     and the screen's on leaving retired. Nothing here queues.
//   - The undo group: a gesture's changes share one group, so one drag is
//     one step for Undo. A stepped value (a key's step, a tap on a plus)
//     carries its control's adjustment (decision 36, kit/adjustment.ts: one
//     visit to a stepped control), so a visit's keys are one step; a
//     completed change with none is a group of its own. A value keeps the
//     group it had when it entered the queue, whenever the sender fires it.
//   - The acknowledgement: after the release the control keeps showing
//     the released value until the house holds it (the store reaches the
//     version the last done reply named, with nothing left to send), so
//     the thumb never jumps back on a slow link. An answer that is not
//     "done" (refused, unconfirmed, restarted) drops it once nothing is
//     left to send, so the
//     control shows the server's value, and the answer is kept for the
//     screen to say at the control. An abandoned gesture shows the
//     server's value at once. Another hand's write of the value drops it
//     at once (forget; useLive hears it from the state messages): it is
//     not the truth any more.
//
// While the gesture is in progress the control shows its own value: that
// is its setting's (kit/setting.ts), as for every control. Pure, so
// node --test runs it (live.test.ts).

import type { Outcome, Pressed } from './commands.ts';
import type { PacedOptions } from './paced.ts';
import { createSender } from './sender.ts';
import type { Phase, SendMeta } from '../kit/setting.ts';
import type { Values } from './sender.ts';

export interface LiveOptions {
  /** Press a value, in an undo group. */
  press(value: number, group: string): Pressed;
  /** The store's version now. */
  version(): number;
  /** A new undo group's id. */
  newGroup(): string;
  /** Told whenever what the control shows, or the answer, changes. */
  changed(): void;
  /** The sender's pacing clock (a test's own). */
  pace?: PacedOptions | undefined;
}

export interface Live {
  /** The gesture owner's send: a step (false), the end (true), or the gesture abandoned ('cancel'); a stepped value with its adjustment (meta). */
  send(value: number, phase: Phase, meta?: SendMeta): void;
  /** The screen goes: steps not yet sent are retired; an end let go of still goes. */
  leave(): void;
  /** The released value to show until the house holds it, or null to show the server's. */
  value(): number | null;
  /** The last answer that was not done, or null. */
  failed(): Outcome | null;
  /** The store moved: drop the released value once it holds the last one sent. */
  check(): void;
  /**
   * Another hand wrote this value (a state message says so, decision 34): the released value is not the truth any
   * more, so it is dropped now and the server's is shown, and a next key steps from it (FX2 review 3, R3-B1: the
   * released value outlived another screen's write, and the next key stepped from it, over that write). The
   * sending goes on as ever: what is in flight or waiting is the sender's.
   */
  forget(): void;
}

export function createLive(o: LiveOptions): Live {
  let group: string | null = null;
  let released: number | null = null;
  let needV = 0; // the version that holds the last done change
  let failed: Outcome | null = null;
  // Each value's group, as it entered the queue (decision 36, item 4): the sender fires a value later, after a drag's
  // group is let go or an adjustment ended, and the command carries the group the value was given with.
  const groupOf = new WeakMap<Values, string>();
  const sender = createSender((v) => o.press(v.level as number, groupOf.get(v) ?? group ?? o.newGroup()), {
    ...o.pace,
    outcome(_key, _v, out) {
      if (out.kind === 'done') {
        needV = Math.max(needV, out.reply.v);
        failed = null;
      } else {
        failed = out;
      }
      o.changed();
      settle();
    },
    // A step withdrawn unposted (WP21 review 1, M2): nothing to say, but the sender may be idle now.
    withdrawn() {
      o.changed();
      settle();
    },
  });
  const settle = () => {
    if (released === null || !sender.idle()) return;
    if (failed || o.version() >= needV) {
      released = null;
      o.changed();
    }
  };
  return {
    send(value, phase, meta) {
      if (phase === 'claim') {
        sender.set({ level: value }, 'claim'); // the gesture's claim of the key: nothing is sent
        return;
      }
      if (phase === 'cancel') {
        sender.set({ level: value }, 'cancel');
        group = null;
        o.changed();
        return;
      }
      if (meta) {
        // A stepped value: its adjustment's group, not the gesture's (a key's step has no gesture before it).
        failed = null;
      } else if (group === null) {
        group = o.newGroup(); // a new gesture: a new undo step
        failed = null;
      }
      const values = { level: value };
      groupOf.set(values, meta?.group ?? group!);
      sender.set(values, phase);
      if (phase) {
        if (!meta) group = null;
        released = value;
        settle();
      }
      o.changed();
    },
    leave: () => sender.leave(),
    value: () => released,
    failed: () => failed,
    check: settle,
    forget() {
      if (released === null) return;
      released = null;
      o.changed();
    },
  };
}
