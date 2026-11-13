// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A value being dragged (plan 3.4, "State on the client": the only local
// copy of server state). While a thumb drags a look's brightness or a
// dimmer, the control shows the thumb's value, not the server's, and keeps
// showing it until the server's state holds the last value sent: so the
// thumb never jumps back, on a slow link too.
//
// What is sent (plan 3.2, "Order"): at most one change in flight; while
// one is, only the newest value waits and is sent when the reply comes
// back, whatever it was. Each value is pressed (stamped) when it is set,
// so one fired late is judged by its own moment. A drag's changes share
// one undo group: one drag is one step for Undo. A key's step is a drag
// of its own.
//
// When the last answer is not "done" (refused, unconfirmed, restarted),
// the local value is dropped at once, so the control shows what the
// server says, and the answer is kept for the screen to say at the
// control. A drag cut short (cancel: the control stopped being live) ends
// at once the same way, and sends nothing more. Pure, so node --test runs
// it (live.test.ts).

import type { Outcome, Pressed } from './commands.ts';

export interface LiveOptions {
  /** Press a value, in an undo group. */
  press(value: number, group: string): Pressed;
  /** The store's version now. */
  version(): number;
  /** A new undo group's id. */
  newGroup(): string;
  /** Told whenever what the control shows, or the answer, changes. */
  changed(): void;
}

export interface Live {
  /** The value to show instead of the server's, or null to show the server's. */
  value(): number | null;
  /** The last answer that was not done, or null. */
  failed(): Outcome | null;
  /** Whether a drag is under way (the thumb is down). */
  dragging(): boolean;
  /** A value from a drag under way. */
  set(value: number): void;
  /** The drag's last value: the drag ends. */
  end(value: number): void;
  /** The store moved: drop the local value once it holds the last one sent. */
  check(): void;
  /**
   * The drag is cut short (the control stopped being live mid-drag): it
   * ends now, sends nothing more (a value waiting behind one in flight is
   * dropped), and the server's value shows at once (WP4 review 1, M3).
   */
  cancel(): void;
}

export function createLive(o: LiveOptions): Live {
  let local: number | null = null;
  let group: string | null = null;
  let down = false;
  let busy = false;
  let waiting: Pressed | null = null;
  let needV = 0; // the version that holds the last done change
  let failed: Outcome | null = null;

  const settle = () => {
    if (down || busy || waiting || local === null) return;
    if (failed || o.version() >= needV) {
      local = null;
      o.changed();
    }
  };

  const fire = (p: Pressed) => {
    busy = true;
    void p.fire().outcome.then((out) => {
      busy = false;
      if (out.kind === 'done') {
        needV = Math.max(needV, out.reply.v);
        if (failed) {
          failed = null;
          o.changed();
        }
      } else {
        failed = out;
        o.changed();
      }
      const next = waiting;
      waiting = null;
      if (next) fire(next);
      else settle();
    });
  };

  const push = (value: number) => {
    if (group === null) group = o.newGroup();
    local = value;
    const p = o.press(value, group);
    if (busy) waiting = p;
    else {
      failed = null;
      fire(p);
    }
    o.changed();
  };

  return {
    value: () => local,
    failed: () => failed,
    dragging: () => down,
    set(value) {
      if (!down) {
        down = true;
        group = null; // a new drag is a new undo step
      }
      if (value !== local) push(value);
    },
    end(value) {
      if (!down) group = null; // a key's step, on its own
      down = false;
      if (value !== local) push(value);
      group = null;
      settle();
      o.changed();
    },
    check: settle,
    cancel() {
      down = false;
      group = null;
      waiting = null;
      local = null;
      o.changed();
    },
  };
}
