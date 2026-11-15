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
// The pointer is a press (press.ts, decision 29): the element's one
// handler claims it, for the rule (dragAdapter, arbiter.ts), the control's
// act (what an action at a point gives its settings, and draws), and the
// settings it feeds. The press delivers the pointer's later events and
// ends the settings with itself. The element has no move, up, cancel or
// lost-capture handler; its passive touchmove is passed on, since the
// browser's decision carries no pointer id. A disabled control's press is
// not claimed (no permit), and one under way ends when it becomes disabled.

import { useCallback, useRef, type PointerEvent, useLayoutEffect } from 'react';
import { dragAdapter, type DragCtx } from './arbiter.ts';
import type { Claim } from './control.tsx';
import type { Setting } from './setting.ts';

export interface PointerDragOptions<D> {
  /** The control's useGated: its claim and its touchmove forward. */
  claim: Claim;
  touched: () => void;
  /** What an action of the rule at a point does (read when called). */
  act: DragCtx<D>['act'];
  /** The settings it feeds, bound when it claims. */
  settings: readonly Setting<any>[]; // eslint-disable-line @typescript-eslint/no-explicit-any
  /** What a view effect draws. */
  view?: ((v: unknown) => void) | undefined;
  /** Told when the press has ended (to draw it ended). */
  ended?: (() => void) | undefined;
  /** Told once, before the press's first value: it changes the control (press.ts, ClaimSpec.gives). */
  gives?: (() => void) | undefined;
}

export function usePointerDrag<D = undefined>(o: PointerDragOptions<D>) {
  const opts = useRef(o);
  useLayoutEffect(() => {
    opts.current = o;
  });
  const adapter = useRef(dragAdapter<D>()).current;
  const ctx = useRef<DragCtx<D>>({ act: (a, p, from, data) => opts.current.act(a, p, from, data) }).current;
  // The first touchmove is the moment the browser decides.
  const el = useRef<HTMLElement | null>(null);
  const touchMove = useCallback(() => opts.current.touched(), []);
  const ref = useCallback(
    (node: HTMLElement | null) => {
      el.current?.removeEventListener('touchmove', touchMove);
      el.current = node;
      node?.addEventListener('touchmove', touchMove, { passive: true });
    },
    [touchMove],
  );
  return {
    ref,
    onPointerDown: (e: PointerEvent<HTMLElement>) =>
      opts.current.claim(e, {
        adapter,
        ctx,
        settings: opts.current.settings,
        view: (v) => opts.current.view?.(v),
        ended: () => opts.current.ended?.(),
        gives: () => opts.current.gives?.(),
      }),
  };
}
