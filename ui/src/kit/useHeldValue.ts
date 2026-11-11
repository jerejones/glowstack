// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// useHeldValue is where every setting control takes the value it shows,
// and the one owner of its gesture (heldValue.ts says the rule; WP5
// reviews 2 and 3): the control shows the server's value, except while its
// own gesture is in progress, and when that gesture ends, by any route,
// it shows the server's value again at once and nothing from the gesture
// survives it.
//
// With `send`, the hook also sends: each step of the gesture (not for a
// setting that goes only on release), then its end. Every route that ends
// a gesture calls one function, finish, which clears the local value and
// tells the sender to forget the gesture (`'cancel'`: its memory of what
// it last sent, and any value it still holds back), unless the gesture
// ended by being sent. The routes:
//
//   end       the control let go: what it reached is sent, then finish.
//             A gesture cancelled sends nothing more, even an end it
//             delivers late; the next pointer or key down starts anew.
//   cancel    the caller abandons it
//   pointer   a pointer let go anywhere without the control ending its
//             gesture (its capture was lost; it was released outside)
//   blur      the window lost focus mid-gesture
//   inert     the link closed, or the control became inert
//   unmount   the screen went
//
// A refusal comes after the gesture has ended, so there is nothing left
// to clear; the control already shows the server's value.

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useLights } from '../app/LightsGate.tsx';
import { IDLE, shown, step, type Held } from './heldValue.ts';

/** What a send is: a step of the gesture (false), its end (true), or its abandonment ('cancel', nothing more is sent). */
export type Phase = boolean | 'cancel';

export interface HeldOptions<T> {
  send?: ((v: T, phase: Phase) => void) | undefined;
  /** The setting goes to the house only when the gesture ends (releaseOnly). */
  release?: boolean | undefined;
  /** The control is inert now (beside the link, which the hook reads itself). */
  inert?: boolean | undefined;
  /** A pointer let go anywhere ends a gesture the control did not end (default); a typed field, which ends on blur, says false. */
  pointer?: boolean | undefined;
}

export interface HeldValue<T> {
  value: T;
  /** A gesture is in progress on this control. */
  active: boolean;
  /** A step of the gesture: shown, and sent unless the setting goes only on release. */
  move: (v: T) => void;
  /** The gesture ends: its value (the last step's when none is given) is sent, then everything it held is cleared. */
  end: (v?: T) => void;
  /** The gesture is abandoned: nothing more is sent, and everything it held is cleared. */
  cancel: () => void;
}

export function useHeldValue<T>(server: T, opts: HeldOptions<T> = {}): HeldValue<T> {
  const { live } = useLights();
  const [h, setH] = useState<Held<T>>(IDLE);
  const ref = useRef(h);
  // A gesture cancelled is over for good: an end it delivers late (a release after a
  // blur) sends nothing. The next pointer or key going down starts a new gesture.
  const dead = useRef(false);
  const o = useRef(opts);
  o.current = opts;

  // The one function every route calls. `sent`: the gesture ended by being sent, so the sender has finished with it already.
  const finish = useCallback((sent: boolean) => {
    const was = ref.current;
    ref.current = IDLE;
    setH(IDLE);
    if (was.active && !sent) {
      dead.current = true;
      o.current.send?.(was.local as T, 'cancel');
    }
  }, []);
  useEffect(() => {
    const alive = () => (dead.current = false);
    document.addEventListener('pointerdown', alive, true);
    document.addEventListener('keydown', alive, true);
    return () => {
      document.removeEventListener('pointerdown', alive, true);
      document.removeEventListener('keydown', alive, true);
    };
  }, []);

  const move = useCallback((v: T) => {
    if (dead.current) return; // a step the cancelled gesture delivers late
    ref.current = step(ref.current, { type: 'move', value: v });
    setH(ref.current);
    if (!o.current.release) o.current.send?.(v, false);
  }, []);
  const end = useCallback(
    (v?: T) => {
      if (dead.current) return; // the cancelled gesture's own late end
      const was = ref.current;
      const value = v !== undefined ? v : (was.local as T);
      if (v !== undefined || was.active) o.current.send?.(value, true);
      finish(true);
    },
    [finish],
  );
  const cancel = useCallback(() => finish(false), [finish]);

  // inert: the link closed, or the control became inert.
  const inert = !live || opts.inert === true;
  useEffect(() => {
    if (inert && ref.current.active) finish(false);
  }, [inert, finish]);

  // pointer and blur: watched only while a gesture is in progress. A
  // pointer let go is judged after the control's own handlers have run, so
  // an ordinary release has already ended the gesture.
  const active = h.active;
  useEffect(() => {
    if (!active) return;
    const late = () => setTimeout(() => ref.current.active && finish(false), 0);
    const pointer = o.current.pointer !== false;
    if (pointer) {
      document.addEventListener('pointerup', late, true);
      document.addEventListener('pointercancel', late, true);
    }
    window.addEventListener('blur', late);
    return () => {
      document.removeEventListener('pointerup', late, true);
      document.removeEventListener('pointercancel', late, true);
      window.removeEventListener('blur', late);
    };
  }, [active, finish]);

  // unmount
  useEffect(() => () => finish(false), [finish]);

  return { value: shown(h, server), active, move, end, cancel };
}

/** HeldValue gives a part of a screen that is not its own component the same hook, as a render prop. */
export function HeldValue<T>({ server, send, release, children }: HeldOptions<T> & { server: T; children: (h: HeldValue<T>) => ReactNode }): ReactNode {
  return children(useHeldValue(server, { send, release }));
}
