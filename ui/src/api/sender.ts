// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The one sender (decision 27): every gesture that changes the house or a
// try-on sends through it, whatever command it carries (look.change from
// a look's settings screens and Eyes up, look.change and dimmer.set from
// Tonight's cards and dimmers, tryon.change from the try-on's brightness;
// app/useLive.ts and phone/settings/useLookEdit.ts make it). Pure, so
// node --test runs it on a clock of its own (sender.test.ts):
//
//   - one queue per setting (settings sent together, See-through's blend
//     and opacity, are one), each paced to under 30 a second while a
//     control is dragged (paced.ts), into one command in flight with only
//     the newest waiting (commands.ts's newest, made only here);
//   - an end that repeats the value its gesture just gave is not sent
//     again (a second copy could land after an undo); the memory of it
//     lasts until the gesture ends, by any route, so the same value given
//     by a later gesture is sent (WP5 review 3, M1);
//   - this is the one owner of a gesture's unsent values: a gesture
//     abandoned ('cancel') and the screen leaving (leave()) retire every
//     step not yet sent, held by the pacer or waiting behind the command
//     in flight. An end the person let go of still goes; a command already
//     fired is not undone; abandoning sends nothing;
//   - a gesture's binding of a key is here, where the key's queue is
//     (decision 29, item 5): a press's setting asks for it at the claim
//     ('claim', given with the gesture's Lease, under()), and one Lease
//     holds a key at a time. A claim on a key another live Lease holds is
//     refused (lease.refused): one gesture at a time per key, whatever
//     settings feed it (ListEditor's fields each write their list whole).
//     A Lease that does not hold its key gives it nothing and retires
//     nothing: an ended or refused gesture cannot cancel a newer one's
//     steps. A claim is the only way to hold a key (WP7 review 7, M1): a
//     value under a Lease that did not claim this key, here, is refused,
//     so a gesture that reaches another sender than the one it claimed
//     gives that sender nothing. A Lease's own cancel ends its hold.
//     leave() revokes every Lease holding a key here: the screen is gone,
//     so those gestures are over (their presses end at their next event).
//     A value with no Lease (a completed change, or a caller that paces
//     steps of its own with no pointer behind them, the studio's command
//     bar) is the caller's: it is sent as ever, whoever holds the key. A step whose Lease is no longer live (its press over, or its
//     permit void) is never sent, held by the pacer or waiting in the
//     queue; an end is. A completed change (a key's step, a typed value
//     applied, a stepper's tick) has no Lease: it is sent as an end
//     whatever Lease holds its key, and an end survives that gesture's
//     cancel, so it is neither lost nor in the gesture's way (the
//     gesture's own later end, its last word, follows it).
//
// The boundary. A control's values reach this sender only through its
// setting (kit/setting.ts), which a press the control claims feeds
// (kit/press.ts, decision 29): a step (false), the end (true) or 'cancel'.
// Every ending but a release reaches it as 'cancel' in the same task as the
// event, by the press's one ending: a system cancel (pointercancel, a
// range's or a drag's abandonment), the link lost or the control inert
// (Undo's question open), the window blurred, the control gone, the same
// pointer down again. A pointer's release gives the adapter its last word
// first, in the same listener. A screen going calls leave().
// Tonight's swipe is such a gesture, release-only (phone/Tonight.tsx). The
// source check (tools/senders.ts) holds the boundary: the transport is
// called by its own name, nothing under src/ sends a command from a gesture
// except through this sender, a completed action it lists is reached by no
// gesture's handler, and a component that takes an end takes a cancel and
// passes it on.
//
// The specification: what each ending does in each state of one setting's
// queue. "Handed on" is given to the queue (newest); "fires" is the request
// sent. I is the command in flight; P a step held by the pacer; Q a step
// handed on, waiting behind I; E an end handed on, waiting behind I; R the
// value released. A command in flight is never undone. sender.test.ts has
// one case per cell. Where states overlap, each part keeps its own rule:
// the pacer's step is dropped or handed on, the queue's step is replaced or
// retired, and an older end behind it waits again unless a newer end
// supersedes it.
//
//  state before       release, a new value R  release repeating the   'cancel' (every         leave(): the
//                                             last step given         ending but release)     screen goes
//  -----------------  ----------------------  ----------------------  ----------------------  --------------------
//  idle: nothing in   R fires now             nothing more (the step  nothing                 nothing
//  flight or waiting                          has fired)
//  I alone            R handed on: fires      nothing more (the step  nothing; I finishes     nothing; I finishes
//                     when I answers          is I)
//  Q behind I         R replaces Q: fires     Q is made the end       Q retired: never fires  Q retired
//                     when I answers          (ended): fires once
//                                             when I answers, and
//                                             survives leave() and a
//                                             later 'cancel' (WP6
//                                             review 2, M2)
//  E behind I         R replaces E (the       no step of this         E kept: fires when I    E kept: fires when I
//                     newer end of the same   gesture was given, so   answers                 answers
//                     setting)                not a repeat: as R
//  Q behind I, an     R replaces Q; E is      Q is made the end; E    Q retired; E waits      Q retired; E waits
//  older E behind Q   superseded              is superseded           again: fires when I     again
//                                                                     answers
//  P (I in flight,    P dropped; R handed     P handed on now as the  P dropped; any Q        P dropped; any Q
//  any Q behind it)   on: replaces Q, fires   end: replaces Q, fires  retired                 retired
//                     when I answers          when I answers
//  P while E waits    P dropped; R replaces   P handed on as the end, P dropped; E kept       P dropped; E kept
//  behind I           E                       replacing E
//  P, nothing in      P dropped; R fires now  P fires now, as the     P dropped: nothing      P dropped: nothing
//  flight (I answered                         end                     fires                   fires
//  inside the pacer's
//  gap)
//  P and Q in front   P dropped; R replaces   P handed on as the end, P dropped; Q retired;   P dropped; Q retired;
//  of an older E      Q; E superseded         replacing Q; E          E waits again: fires    E waits again
//  (behind I)                                 superseded              when I answers
//
// Press-and-repeat (a held stepper, kit/pressRepeat.ts) gives no steps:
// each tick is a completed step, an end (decision 27, addendum, item 2),
// handed on as R in the first column. An ending of the hold (its press
// ended, the window blurred, the link lost or the control inert, the
// control gone) stops it: no new tick is made. Ticks already handed on are
// ends, so no ending retires them: one waiting behind I fires when I
// answers.
//
// A fired command's later fate (a refusal, a restart) is the transport's
// and the outcome's: nothing here sends it again.
//
// Fired is not posted (WP21 review 1, M2): a step fired while the link's
// evidence was old waits inside its press (Connection.stampAfter), unposted,
// for at most CHECKING_MS. Asked again just before it is posted, it goes
// only if its gesture still lives or it has been made the end (a release
// repeating it marks it so, in flight or waiting); otherwise it is withdrawn,
// nothing is sent, and the sender's withdrawn is told instead of an outcome.
// So 'cancel' and leave() end a step that only waited, as they end one
// held by the pacer or the queue. An end, and a completed change, are
// never withdrawn.

import { paced, type Paced, type PacedOptions } from './paced.ts';
import { newest, type Newest, type Outcome, type Pressed } from './commands.ts';
import type { Phase } from '../kit/setting.ts';

export type Values = Record<string, unknown>;

/**
 * A gesture's binding of a key, as the sender holds it (decision 29, item 5): live while its press lives
 * and has its permit; refused when its claim found the key held by another live Lease; revoked by the
 * sender when its screen leaves (leave()), after which it is never live again.
 */
export interface Lease {
  live(): boolean;
  refused: boolean;
  revoked?: boolean;
}

/** The Lease of the gesture whose values are being given now (under()), or null: a completed change. */
let giving: Lease | null = null;

/** under gives fn's values to the sender as lease's gesture's (setting.ts, around each of its sends). */
export function under<T>(lease: Lease | null, fn: () => T): T {
  const was = giving;
  giving = lease;
  try {
    return fn();
  } finally {
    giving = was;
  }
}

export interface Sender {
  /**
   * A step (false), the end of a gesture (true), its abandonment ('cancel'), or its claim of the key
   * ('claim': nothing is sent). A gesture's values come under() its Lease; a completed change's under none.
   */
  set(values: Values, phase: Phase): void;
  /** The screen goes: every step not yet sent is retired; ends already let go of still go. */
  leave(): void;
  /** Nothing held by a pacer, in flight or waiting, for any setting. */
  idle(): boolean;
}

export interface SenderOptions extends PacedOptions {
  /** Each fired command's outcome, by its key (the settings' names, sorted, joined by +) and the values it carried. */
  outcome?: ((key: string, values: Values, out: Outcome) => void) | undefined;
  /**
   * A step withdrawn unposted (WP21 review 1, M2): fired while the link's evidence was old, it waited, and its gesture
   * was over or its screen gone before the link answered, so nothing was sent and there is no outcome to say. Told so
   * that whoever follows the sender's state (idle) can look again.
   */
  withdrawn?: ((key: string, values: Values) => void) | undefined;
  /** The queue each key sends through: newest, unless a test gives its own. */
  queue?: ((press: (v: Values) => Pressed, onOutcome: (v: Values, out: Outcome) => void, alive?: (v: Values) => boolean, onWithdrawn?: (v: Values) => void) => Newest<Values>) | undefined;
}

/** createSender presses each value as the command it carries (press) and sends it through one queue per key. */
export function createSender(press: (values: Values, key: string) => Pressed, o: SenderOptions = {}): Sender {
  const { outcome, withdrawn, queue: makeQueue = newest, ...pace } = o;
  // Each step's Lease: a step whose gesture is no longer live is not sent, from the pacer or the queue.
  const leaseOf = new WeakMap<Values, Lease>();
  const alive = (v: Values) => leaseOf.get(v)?.live() ?? true;
  const open = (key: string) => makeQueue((v) => press(v, key), (v, out) => outcome?.(key, v, out), alive, (v) => withdrawn?.(key, v));
  // The Lease holding each key.
  const holders = new Map<string, Lease>();
  const senders = new Map<string, { paced: Paced<Values>; queue: Newest<Values> }>();
  // The value the gesture in progress last gave each sender, to know an end that repeats it.
  const given = new Map<string, string>();
  // Whether what the pacer hands on now is a gesture's end.
  let ending = false;
  const sender = (key: string) => {
    let s = senders.get(key);
    if (!s) {
      const queue = open(key);
      s = {
        queue,
        paced: paced((v: Values) => {
          if (!ending && !alive(v)) return; // a step of a gesture no longer live: never sent
          queue(v, ending);
        }, pace),
      };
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
      const lease = giving;
      const holder = holders.get(key);
      // Another live gesture holds the key: this one is refused (a claim), or gives and retires nothing.
      const other = !!holder && holder !== lease && holder.live();
      if (phase === 'claim') {
        if (!lease) return;
        if (other || lease.revoked) lease.refused = true;
        else holders.set(key, lease);
        return;
      }
      if (phase === 'cancel') {
        // Only the gesture that holds the key retires it (an ended or refused one cannot); a cancel with no
        // Lease is a caller's own (tests, and leave()'s kin) and retires as before.
        if (lease && holder !== lease) return;
        if (lease) holders.delete(key);
        given.delete(key);
        const s = senders.get(key);
        if (s) retire(s);
        return;
      }
      // A gesture's value only from the Lease that claimed this key and still holds it.
      if (lease && (holder !== lease || other || lease.refused || lease.revoked)) return;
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
      if (lease) leaseOf.set(values, lease);
      s.paced(values, false);
    },
    leave() {
      for (const s of senders.values()) retire(s);
      given.clear();
      // The gestures holding a key here are over: none of them gives this sender anything again.
      for (const l of holders.values()) l.revoked = true;
      holders.clear();
    },
    idle: () => [...senders.values()].every((s) => !s.paced.holding() && s.queue.idle()),
  };
}
