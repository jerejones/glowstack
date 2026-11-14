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
import type { Holds } from './control.tsx';
import { dragEvent, FREE, type Action, type Drag, type Kind, type PointerEv } from './arbiter.ts';

/** How far a mouse may move, pressed, and still be a click (CSS pixels). */
export const SLACK = 4;

export interface Point {
  x: number;
  y: number;
}

export interface PointerDragOptions {
  disabled: boolean;
  /**
   * Whether the guard still holds a pointer as this control's, alive (useGated's holds): asked on every
   * pointer event (decision 27's addendum; WP8 review 3, M1). One it no longer holds is over (the window
   * blurred, the system cancelled it, the control inert), in its slack or before the browser decided as
   * much as mid-drag: the drag forgets it, and its move, lift or tap reports nothing.
   */
  holds: Holds;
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
  // The pointer and the rule's state: dragEvent's (arbiter.ts), which asks the guard on every event.
  const drag = useRef<Drag>(FREE);
  const last = useRef<Point>({ x: 0, y: 0 });
  const from = useRef<Point>({ x: 0, y: 0 });
  const el = useRef<HTMLElement | null>(null);

  // Disabled while a gesture is under way: it is over, and reports nothing more.
  useEffect(() => {
    if (o.disabled) drag.current = FREE;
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
  const feed = (e: PointerEv, p: Point, target?: Element, id?: number) => {
    const [next, actions] = dragEvent(drag.current, e, opts.current.holds);
    drag.current = next;
    for (const a of actions) {
      if (a === 'start' && target && id !== undefined) (target as HTMLElement).setPointerCapture?.(id);
      act(a, p);
    }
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
  return {
    ref,
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      const kind = (e.pointerType === 'mouse' ? 'mouse' : e.pointerType === 'pen' ? 'pen' : 'touch') as Kind;
      const before = drag.current.pointer;
      feed({ type: 'down', id: e.pointerId, kind, button: e.button, disabled: opts.current.disabled }, at(e), e.currentTarget, e.pointerId);
      if (drag.current.pointer !== e.pointerId || before === e.pointerId) return; // not taken
      last.current = at(e);
      from.current = last.current;
      if (kind === 'mouse') e.preventDefault(); // no text selection while dragging
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (drag.current.pointer === e.pointerId) last.current = at(e);
      // A mouse's click allows a few pixels of tremble before it is a drag.
      const far = Math.hypot(last.current.x - from.current.x, last.current.y - from.current.y) > SLACK;
      feed({ type: 'move', id: e.pointerId, far }, last.current, e.currentTarget, e.pointerId);
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      if (drag.current.pointer === e.pointerId) last.current = at(e);
      feed({ type: 'up', id: e.pointerId }, last.current);
    },
    // The capture lost mid-gesture (the browser took it; a release outside, after): the
    // gesture is over and reports nothing more. Whoever shows its value ends it too
    // (useHeldValue's pointer route; WP5 review 3, M3).
    onLostPointerCapture: (e: PointerEvent<HTMLElement>) => feed({ type: 'lost', id: e.pointerId }, last.current),
    onPointerCancel: (e: PointerEvent<HTMLElement>) => feed({ type: 'cancel', id: e.pointerId }, last.current),
    dragging: () => drag.current.state.phase === 'dragging',
  };
}
