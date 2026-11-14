// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// How a pointer moves a slider (the slider, the speed slider, the
// brightness strip), so that a thumb scrolling a sheet full of sliders
// never moves one.
//
// The native range input keeps the keyboard and focus: it is the visible
// control, its arrows, Page Up and Down, Home and End are the browser's,
// and its change event ends a key's step. It takes no pointer events of its
// own (a native range jumps to a touch the moment it lands, and commits it
// even when the touch becomes a scroll). The row around it, the grip, takes
// them instead.
//
// Who owns a touch is the browser's decision, not this file's (F6 review
// 2, M1). The grip has touch-action: pan-y. Chrome sends no touchmove until
// a finger has left its own slop, and decides once, on that first
// touchmove: it takes the touch for a vertical scroll (and says so at once
// with pointercancel), or it declines it for the rest of the touch, however
// the finger moves afterwards. So for a touch (or a pen):
//
//   - nothing is reported until the browser has decided;
//   - pointercancel: the browser took it. Nothing was reported, so nothing
//     is undone;
//   - a pointermove after the first touchmove, with no pointercancel: the
//     browser declined it. It is the slider's: captured, and the value
//     follows from then on;
//   - a lift with no touchmove at all: a tap. The value under it is
//     reported and committed;
//   - a lift after the browser declined: the end of a drag, committed.
//
// A pen on a platform that sends no touch events never shows the first
// touchmove; its drag then acts only where it is lifted, like a tap, which
// is safe: a scroll still ends in pointercancel. A mouse sets the value
// under it on press and drags at once.
//
// onChange is called on every movement of a drag; onChangeEnd once, when
// it ends, with the last value; onChangeCancel instead when a system
// gesture takes the touch after the slider owned it, with nothing committed
// (WP6 review 2, M1). The cancel needs no permit: it only abandons. A gesture belongs to an enabled slider
// (F6 review 3, M6): one that starts while the slider is disabled (F6.1's
// gate included) is refused, and one under way when the slider becomes
// disabled is cancelled there, with its pending value dropped. Nothing it
// does afterwards reports, even once the link is back: a fresh press is
// needed. Each report also needs the permit of the gesture it belongs to
// (useGated, control.tsx), which the slider's becoming disabled voids.
//
// The pointer is the guard's from its pointerdown (decision 27's addendum;
// WP8 review 3, M1): on every pointer event this file asks the guard whether
// it still holds the slider's pointer (holds, useGated). One it no longer
// holds is over (the window blurred, the system cancelled it, the slider went
// inert) before or after the browser decided the touch: the slider forgets it
// at once, and its move or lift reports nothing; a tap needs a new
// pointerdown. A second pointer while the first is held takes nothing from it.
//
// The rule is rangeGesture.ts's, with no DOM; this file hands it the
// events and does what it answers.

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { Holds } from './control.tsx';
import { valueAt } from './range.ts';
import { IDLE, rangeEvent, type RangeEvent } from './rangeGesture.ts';

export interface RangeInputOptions {
  min: number;
  max: number;
  step: number;
  /** Whether the guard still holds a pointer as this slider's, alive (useGated's holds). */
  holds: Holds;
  /** Whether the slider may report now (useGated's report). */
  report: <A extends unknown[]>(fn: ((...a: A) => void) | undefined) => (...a: A) => void;
  /** Disabled now: no gesture starts, and one under way is cancelled. */
  disabled: boolean;
  onChange?: ((value: number) => void) | undefined;
  onChangeEnd?: ((value: number) => void) | undefined;
  /** The drag was abandoned: what it reported is not committed. */
  onChangeCancel?: (() => void) | undefined;
}

/**
 * useRangeInput feeds the grip's events, the input's change and the
 * slider's becoming disabled to the rule (rangeGesture.ts), and does what
 * it answers.
 */
export function useRangeInput({ min, max, step, report, holds, disabled, onChange, onChangeEnd, onChangeCancel }: RangeInputOptions) {
  const inputRef = useRef<HTMLInputElement>(null);
  const gripRef = useRef<HTMLSpanElement>(null);
  const opts = useRef({ min, max, step, holds, change: report(onChange), end: report(onChangeEnd), cancel: onChangeCancel });
  opts.current = { min, max, step, holds, change: report(onChange), end: report(onChangeEnd), cancel: onChangeCancel };
  const state = useRef(IDLE);
  const [dragging, setDragging] = useState(false);
  const off = useRef(disabled);
  off.current = disabled;

  const at = (x: number) => {
    const el = inputRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const { min, max, step } = opts.current;
    return valueAt(x, { left: r.left, width: r.width, pad: parseFloat(cs.paddingLeft) || 0, thumb: parseFloat(cs.getPropertyValue('--k')) || 0 }, min, max, step);
  };
  const dispatch = (ev: RangeEvent, e?: PointerEvent<HTMLElement>) => {
    const [next, effects] = rangeEvent(state.current, ev, opts.current.holds, at);
    state.current = next;
    for (const f of effects) {
      if (f.do === 'focus') inputRef.current?.focus({ preventScroll: true });
      else if (f.do === 'capture') e?.currentTarget.setPointerCapture(e.pointerId);
      else if (f.do === 'prevent') e?.preventDefault();
      else if (f.do === 'dragging') setDragging(f.on);
      else if (f.do === 'change') opts.current.change(f.value);
      else if (f.do === 'end') opts.current.end(f.value);
      else opts.current.cancel?.();
    }
  };
  const latest = useRef(dispatch);
  latest.current = dispatch;
  // Disabled while a gesture is under way: the gesture is over, and it reports nothing more.
  useEffect(() => {
    if (disabled) latest.current({ type: 'disabled' });
  }, [disabled]);

  // A key's step ends with the native change event.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const end = () => latest.current({ type: 'key', value: Number(el.value) });
    el.addEventListener('change', end);
    return () => el.removeEventListener('change', end);
  }, []);

  // The first touchmove is the moment the browser decides whether a touch is its scroll.
  useEffect(() => {
    const grip = gripRef.current;
    if (!grip) return;
    const moved = () => latest.current({ type: 'touchmove' });
    grip.addEventListener('touchmove', moved, { passive: true });
    return () => grip.removeEventListener('touchmove', moved);
  }, []);

  const gripProps = {
    ref: gripRef,
    onPointerDown: (e: PointerEvent<HTMLElement>) => dispatch({ type: 'down', id: e.pointerId, pointer: e.pointerType, button: e.button, x: e.clientX, disabled: off.current }, e),
    onPointerMove: (e: PointerEvent<HTMLElement>) => dispatch({ type: 'move', id: e.pointerId, pointer: e.pointerType, x: e.clientX }, e),
    onPointerUp: (e: PointerEvent<HTMLElement>) => dispatch({ type: 'up', id: e.pointerId, pointer: e.pointerType, x: e.clientX }, e),
    onPointerCancel: (e: PointerEvent<HTMLElement>) => dispatch({ type: 'cancel', id: e.pointerId, pointer: e.pointerType }, e),
  };
  return { inputRef, gripProps, dragging };
}
