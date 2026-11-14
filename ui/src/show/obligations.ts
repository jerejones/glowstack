// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The screen's record of its edit senders' completed obligations (WP20
// review 3, M1). Save keeps the closure as shown, so it waits while any
// edit of this screen is unsettled: a completed change sent and not yet
// answered, or a completed end queued behind it. A sender is a control's
// (a cue's, a setting's), but what it has completed is the screen's: when
// its control goes (the cue let go, the panel closed, the editor backed
// out of a show inside), its unfinished gesture is retired (the sender's
// leave), and it stays in this record until what it had completed is
// answered. Kept by the page, not by any control, so every screen of the
// editor asks the same record: the show's Save, Save as and its form's
// Enter, and the outer show's after backing out. Pure, so node --test runs
// it (obligations.test.ts).

/** What the record needs of a sender. */
export interface Obligated {
  /** Nothing held, in flight or waiting. */
  idle(): boolean;
}

export interface Obligations<S extends Obligated> {
  /** A control's sender, while the control is there. */
  add(s: S): void;
  /** Its control went: kept until it is idle. */
  left(s: S): void;
  /** Whether any sender, there or gone, has work not yet settled; senders gone and settled leave the record. */
  unsettled(): boolean;
  /** How many it holds (a control's, or one gone with work unsettled), for tests. */
  size(): number;
}

export function createObligations<S extends Obligated>(): Obligations<S> {
  const live = new Set<S>();
  const gone = new Set<S>();
  return {
    add(s) {
      gone.delete(s);
      live.add(s);
    },
    left(s) {
      if (!live.delete(s)) return;
      if (!s.idle()) gone.add(s);
    },
    unsettled() {
      for (const s of gone) if (s.idle()) gone.delete(s);
      for (const s of live) if (!s.idle()) return true;
      return gone.size > 0;
    },
    size: () => live.size + gone.size,
  };
}
