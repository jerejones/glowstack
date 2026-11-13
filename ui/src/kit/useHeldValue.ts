// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// useHeldValue is where every setting control takes the value it shows,
// and its gesture (gesture.ts has the rule and every route that ends it,
// tested there). This hook only connects the routes React and the page
// give: a pointer let go anywhere and the window blurred (watchEnds), the
// link closed or the control inert, and the control unmounted.

import { useEffect, useReducer, useRef, type ReactNode } from 'react';
import { useLights } from '../app/LightsGate.tsx';
import { createGesture, watchEnds, type Gesture, type GestureOptions, type Phase } from './gesture.ts';

export type { Phase };

export interface HeldOptions<T> extends GestureOptions<T> {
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
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const o = useRef(opts);
  o.current = opts;
  const g = useRef<Gesture<T> | null>(null);
  g.current ??= createGesture(() => o.current, redraw);
  const gesture = g.current;

  // A pointer or key going down anywhere: a new gesture may begin.
  useEffect(() => {
    const down = () => gesture.down();
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', down, true);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('keydown', down, true);
    };
  }, [gesture]);

  // inert: the link closed, or the control became inert.
  const inert = !live || opts.inert === true;
  useEffect(() => {
    if (inert) gesture.lapse();
  }, [inert, gesture]);

  // a pointer let go elsewhere, the window blurred: heard only while a gesture is in progress.
  const active = gesture.active;
  useEffect(() => {
    if (!active) return;
    return watchEnds({ doc: document, win: window, later: (fn) => setTimeout(fn, 0), pointer: o.current.pointer !== false }, gesture.lapse);
  }, [active, gesture]);

  // unmount
  useEffect(() => () => gesture.lapse(), [gesture]);

  return { value: gesture.shown(server), active, move: gesture.move, end: gesture.end, cancel: gesture.cancel };
}

/** HeldValue gives a part of a screen that is not its own component the same hook, as a render prop. */
export function HeldValue<T>({ server, send, release, children }: HeldOptions<T> & { server: T; children: (h: HeldValue<T>) => ReactNode }): ReactNode {
  return children(useHeldValue(server, { send, release }));
}
