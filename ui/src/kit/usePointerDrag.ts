// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// usePointerDrag: the one hook for a control dragged by a pointer that is
// not a native range (plan 3.4): the color wheel, the dial, a band's
// handles and the band itself. The browser decides whether a touch is its
// scroll (arbiter.ts says the rule, F6.5's), and a mouse click that does
// not move is a tap, not a drag; the element it is put on has
// touch-action: pan-y in its stylesheet. A finger that starts sideways, a
// tap, and a mouse are the control's; a finger that starts up or down
// scrolls the page and reports nothing.
//
// The callbacks get the pointer's position in the viewport. Disabled, no
// gesture starts and one under way ends without reporting; the caller
// still passes its own report() for the gate at the moment of the call.

import { useCallback, useEffect, useRef, type PointerEvent } from 'react';
import { IDLE, step, type Action, type Event, type Kind, type State } from './arbiter.ts';

/** How far a mouse may move, pressed, and still be a click (CSS pixels). */
export const SLACK = 4;

export interface Point {
  x: number;
  y: number;
}

export interface PointerDragOptions {
  disabled: boolean;
  /** The drag began (a mouse moved past its slack; a finger the browser declined), with where the pointer went down. */
  onStart?: (p: Point, from: Point) => void;
  onMove?: (p: Point) => void;
  /** The drag ended: let go where it stands. */
  onEnd?: (p: Point) => void;
  /** The drag was abandoned (a system gesture took the pointer): nothing it reached is committed. */
  onCancel?: () => void;
  /** A finger lifted without moving. */
  onTap?: (p: Point) => void;
}

export function usePointerDrag(o: PointerDragOptions) {
  const opts = useRef(o);
  opts.current = o;
  const state = useRef<State>(IDLE);
  const pointer = useRef<number | null>(null);
  const last = useRef<Point>({ x: 0, y: 0 });
  const from = useRef<Point>({ x: 0, y: 0 });
  const el = useRef<HTMLElement | null>(null);

  // Disabled while a gesture is under way: it is over, and reports nothing more.
  useEffect(() => {
    if (!o.disabled) return;
    state.current = IDLE;
    pointer.current = null;
  }, [o.disabled]);

  const act = (a: Action, p: Point) => {
    const c = opts.current;
    if (c.disabled) return;
    if (a === 'start') c.onStart?.(p, from.current);
    else if (a === 'move') c.onMove?.(p);
    else if (a === 'end') c.onEnd?.(p);
    else if (a === 'tap') c.onTap?.(p);
    else if (a === 'cancel') c.onCancel?.();
  };
  const feed = (e: Event, p: Point, target?: Element, id?: number) => {
    const [next, a] = step(state.current, e);
    state.current = next;
    if (a === 'start' && target && id !== undefined) (target as HTMLElement).setPointerCapture?.(id);
    act(a, p);
  };

  // The first touchmove is the moment the browser decides.
  const touchMove = useCallback(() => feed({ type: 'touchmove' }, last.current), []); // eslint-disable-line react-hooks/exhaustive-deps
  const ref = useCallback(
    (node: HTMLElement | null) => {
      el.current?.removeEventListener('touchmove', touchMove);
      el.current = node;
      node?.addEventListener('touchmove', touchMove, { passive: true });
    },
    [touchMove],
  );

  const at = (e: PointerEvent): Point => ({ x: e.clientX, y: e.clientY });
  const mine = (e: PointerEvent) => pointer.current === e.pointerId;
  return {
    ref,
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0 || opts.current.disabled || pointer.current !== null) return;
      pointer.current = e.pointerId;
      last.current = at(e);
      from.current = last.current;
      const kind = (e.pointerType === 'mouse' ? 'mouse' : e.pointerType === 'pen' ? 'pen' : 'touch') as Kind;
      if (kind === 'mouse') e.preventDefault(); // no text selection while dragging
      feed({ type: 'down', kind }, last.current, e.currentTarget, e.pointerId);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (!mine(e)) return;
      last.current = at(e);
      // A mouse's click allows a few pixels of tremble before it is a drag.
      const far = Math.hypot(last.current.x - from.current.x, last.current.y - from.current.y) > SLACK;
      feed({ type: 'move', far }, last.current, e.currentTarget, e.pointerId);
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      if (!mine(e)) return;
      pointer.current = null;
      last.current = at(e);
      feed({ type: 'up' }, last.current);
    },
    // The capture lost mid-gesture (the browser took it; a release outside, after): the
    // gesture is over and reports nothing more. Whoever shows its value ends it too
    // (useHeldValue's pointer route; WP5 review 3, M3).
    onLostPointerCapture: (e: PointerEvent<HTMLElement>) => {
      if (!mine(e)) return;
      pointer.current = null;
      state.current = IDLE;
    },
    onPointerCancel: (e: PointerEvent<HTMLElement>) => {
      if (!mine(e)) return;
      pointer.current = null;
      feed({ type: 'cancel' }, last.current);
    },
    dragging: () => state.current.phase === 'dragging',
  };
}
