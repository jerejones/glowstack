// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a settings screen sends of a look's changes (useLookEdit.ts), pure
// so node --test runs it on a clock of its own, with the transport's queue
// it is given (commands.ts's newest):
//
//   - one sender per setting (settings sent together, See-through's blend
//     and opacity, are one), each paced to under 30 a second while a
//     control is dragged (paced.ts), into one command in flight with only
//     the newest waiting (newest); the end of a gesture goes at once, in
//     place of any value held back;
//   - an end that repeats the value its gesture just gave is not sent
//     again (a second copy could land after an undo); the memory of it
//     lasts until the gesture ends, by any route, so the same value given
//     by a later gesture is sent (WP5 review 3, M1);
//   - this is the one owner of a gesture's unsent values: a gesture
//     abandoned ('cancel': cancelled, the link lost, the control gone)
//     and the screen leaving retire every step not yet sent, held by the
//     pacer or waiting behind the command in flight (review 4, M1). An
//     end the person let go of still goes; a command already sent is not
//     undone; abandoning sends nothing.
//
// How a gesture ends, by what is in the queue (WP6 review 2). Every ending
// but a release reaches this sender as 'cancel' (kit/gesture.ts: cancel
// and lapse; a system cancel on a range is a cancel, never an end,
// kit/rangeGesture.ts and arbiter.ts), or as leave():
//
//   ending                   nothing waiting       a step held by the     a step waiting behind
//                            (none in flight, or   pacer                  one in flight (newest)
//                            the last in flight)
//   ----------------------   -------------------   --------------------   ------------------------
//   release, a new value     sent at once          the held step is       the end replaces the
//                                                  dropped; the end is    waiting step: sent when
//                                                  sent at once           the reply comes
//   release repeating the    nothing more: it      the held step goes     the waiting step is
//   last step                was sent, or is in    now, as the end        marked the end (ended):
//                            flight                                       sent when the reply
//                                                                         comes, never twice, and
//                                                                         it survives leaving and
//                                                                         a later gesture's cancel
//                                                                         (M2)
//   'cancel': a system       nothing sent          the held step is       the waiting step is
//   cancel (M1), the link                          dropped; nothing is    retired; nothing is sent
//   lost, the window                               sent                   (an earlier end waiting
//   blurred, the control                                                  behind it still goes)
//   gone, Undo's question
//   opening (inert)
//   leave(): the screen      nothing sent; one     the held step is       the waiting step is
//   goes                     in flight finishes    dropped                retired; a waiting end
//                                                                         still goes
//
// A command in flight is never undone, by any ending.

import { paced, type Paced, type PacedOptions } from '../../api/paced.ts';
import type { Newest } from '../../api/commands.ts';
import type { Phase } from '../../kit/gesture.ts';

export type Values = Record<string, unknown>;

export interface LookSender {
  /** A step (false), the end of a gesture (true), or its abandonment ('cancel'). */
  set(values: Values, phase: Phase): void;
  /** The screen goes: every step not yet sent is retired; ends already let go of still go. */
  leave(): void;
}

/** createLookSender sends through the queue open(key) gives each key (the settings' names, sorted, joined by +). */
export function createLookSender(open: (key: string) => Newest<Values>, pace: PacedOptions = {}): LookSender {
  const senders = new Map<string, { paced: Paced<Values>; queue: Newest<Values> }>();
  // The value the gesture in progress last gave each sender, to know an end that repeats it.
  const given = new Map<string, string>();
  // Whether what the pacer hands on now is a gesture's end.
  let ending = false;
  const sender = (key: string) => {
    let s = senders.get(key);
    if (!s) {
      const queue = open(key);
      s = { queue, paced: paced((v: Values) => queue(v, ending), pace) };
      senders.set(key, s);
    }
    return s;
  };
  const retire = (s: { paced: Paced<Values>; queue: Newest<Values> }) => {
    s.paced.stop();
    s.queue.retire();
  };
  return {
    set(values, phase) {
      const key = Object.keys(values).sort().join('+');
      if (phase === 'cancel') {
        given.delete(key);
        const s = senders.get(key);
        if (s) retire(s);
        return;
      }
      const s = sender(key);
      const json = JSON.stringify(values);
      if (phase) {
        const repeat = given.get(key) === json;
        given.delete(key);
        ending = true;
        try {
          if (repeat) {
            // The release repeats the last step: sent once, as the end. Held by the pacer, it goes now,
            // as an end; already handed to the queue and waiting there, it is marked the end there,
            // so leaving or a later gesture's cancel does not retire it (review 2, M2); in flight or
            // sent, it is done.
            s.paced.flush();
            s.queue.ended();
          } else s.paced(values, true);
        } finally {
          ending = false;
        }
        return;
      }
      given.set(key, json);
      s.paced(values, false);
    },
    leave() {
      for (const s of senders.values()) retire(s);
      given.clear();
    },
  };
}
