// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The gesture of a setting control, the one owner of it (WP5 reviews 2
// and 3): what the control shows (heldValue.ts's rule), what it sends,
// and every route by which the gesture ends. Pure, so node --test runs it
// with plain EventTarget stand-ins; useHeldValue.ts is the hook every
// setting control takes it through.
//
// The control shows the server's value, except while its own gesture is
// in progress; when the gesture ends, by any route, it shows the server's
// value again at once, and nothing from the gesture survives it. With
// `send`, each step is sent (not for a setting that goes only on
// release), then the end. The routes, and what each does:
//
//   end      the control let go: what it reached is sent; the sender has
//            finished with the gesture (finish(true))
//   cancel   the caller abandons it
//   lapse    the gesture ended without the control ending it: a pointer
//            let go anywhere (its capture lost, released outside; judged
//            a turn later), a pointer the system cancelled or the window
//            blurred (at once), the link closed or the control went inert,
//            the control unmounted
//
// cancel and lapse send the gesture's value once with 'cancel': the
// sender forgets its memory of what it last sent and drops any value it
// still holds back; nothing is sent to the house. A pointer's gesture
// cancelled is over for good: an end or a step it delivers late (its
// release after a blur) sends nothing, until the next pointer or key goes
// down (down()). A typed field's is not: its every change is the person's
// own, typed, pasted or dictated, with or without a key going down.
//
// A refusal comes after its gesture has ended, so there is nothing left
// to clear; the control already shows the server's value.

import { IDLE, shown, step, type Held } from './heldValue.ts';

/** What a send is: a step of the gesture (false), its end (true), or its abandonment ('cancel', nothing more is sent). */
export type Phase = boolean | 'cancel';

export interface GestureOptions<T> {
  send?: ((v: T, phase: Phase) => void) | undefined;
  /** The setting goes to the house only when the gesture ends (releaseOnly). */
  release?: boolean | undefined;
  /** A pointer's gesture (default); a typed field, which ends on blur, says false. */
  pointer?: boolean | undefined;
}

export interface Gesture<T> {
  /** What the control shows, given the server's value. */
  shown(server: T): T;
  readonly active: boolean;
  /** A step: shown, and sent unless the setting goes only on release. */
  move(v: T): void;
  /** The control lets go: its value (the last step's when none is given) is sent, then everything it held is cleared. */
  end(v?: T): void;
  /** The caller abandons the gesture. */
  cancel(): void;
  /** The gesture ended without the control ending it (a pointer let go elsewhere, a blur, inert, unmount). */
  lapse(): void;
  /** A pointer or key went down: a new gesture may begin. */
  down(): void;
}

/**
 * createGesture makes a control's gesture. `opts` is read at each call, so
 * the caller can hand its newest send; `changed` is told when what is
 * shown may have changed.
 */
export function createGesture<T>(opts: () => GestureOptions<T>, changed: () => void = () => {}): Gesture<T> {
  let h: Held<T> = IDLE;
  let dead = false;
  const set = (next: Held<T>) => {
    h = next;
    changed();
  };
  // The one function every route ends in. sent: the gesture ended by being sent.
  const finish = (sent: boolean) => {
    const was = h;
    set(IDLE);
    if (was.active && !sent) {
      dead = opts().pointer !== false;
      opts().send?.(was.local as T, 'cancel');
    }
  };
  return {
    shown: (server) => shown(h, server),
    get active() {
      return h.active;
    },
    move(v) {
      if (dead) return; // a step the cancelled gesture delivers late
      set(step(h, { type: 'move', value: v }));
      if (!opts().release) opts().send?.(v, false);
    },
    end(v) {
      if (dead) return; // the cancelled gesture's own late end
      if (v !== undefined || h.active) opts().send?.(v !== undefined ? v : (h.local as T), true);
      finish(true);
    },
    cancel: () => finish(false),
    lapse: () => {
      if (h.active) finish(false);
    },
    down: () => {
      dead = false;
    },
  };
}

/** What watchEnds listens on, and how it waits a turn. */
export interface EndSources {
  /** The document: pointerup and pointercancel, heard in the capture phase. */
  doc: EventTarget;
  /** The window: blur. */
  win: EventTarget;
  /** Runs fn after the handlers of the event in hand (setTimeout(fn, 0) in the page). */
  later: (fn: () => void) => void;
  /** A pointer let go ends the gesture (false for a typed field, which ends on blur). */
  pointer: boolean;
}

/**
 * watchEnds hears, while a gesture is in progress, the routes that end it
 * without the control (decision 27):
 *
 *   - a pointer let go anywhere (pointerup) is judged a turn later, after
 *     the control's own handlers have run, so an ordinary release has
 *     already ended the gesture, and its end is sent, and lapse finds
 *     nothing to do;
 *   - a pointer the system cancelled (pointercancel) and the window
 *     blurred end it at once, in the same task as the event: nothing the
 *     gesture left waiting can be sent after it, whatever answer arrives
 *     next (WP6 review 3, R3-M1). A cancel is never an end, so there is
 *     no end handler to wait for.
 *
 * It returns the way to stop listening.
 */
export function watchEnds(s: EndSources, lapse: () => void): () => void {
  const late = () => s.later(lapse);
  const now = () => lapse();
  if (s.pointer) {
    s.doc.addEventListener('pointerup', late, true);
    s.doc.addEventListener('pointercancel', now, true);
  }
  s.win.addEventListener('blur', now);
  return () => {
    s.doc.removeEventListener('pointerup', late, true);
    s.doc.removeEventListener('pointercancel', now, true);
    s.win.removeEventListener('blur', now);
  };
}
