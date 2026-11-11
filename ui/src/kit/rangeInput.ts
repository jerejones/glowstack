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
// it ends, with the last value. A gesture belongs to an enabled slider
// (F6 review 3, M6): one that starts while the slider is disabled (F6.1's
// gate included) is refused, and one under way when the slider becomes
// disabled is cancelled there, with its pending value dropped. Nothing it
// does afterwards reports, even once the link is back: a fresh press is
// needed. Each report also needs the permit of the gesture it belongs to
// (useGated, control.tsx), which the slider's becoming disabled voids.

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { valueAt } from './range.ts';

export interface RangeInputOptions {
  min: number;
  max: number;
  step: number;
  /** Whether the slider may report now (useGated's report). */
  report: <A extends unknown[]>(fn: ((...a: A) => void) | undefined) => (...a: A) => void;
  /** Disabled now: no gesture starts, and one under way is cancelled. */
  disabled: boolean;
  onChange?: ((value: number) => void) | undefined;
  onChangeEnd?: ((value: number) => void) | undefined;
}

type Touch = { id: number; decided: 'no' | 'pending' | 'slider' };

export function useRangeInput({ min, max, step, report, disabled, onChange, onChangeEnd }: RangeInputOptions) {
  const inputRef = useRef<HTMLInputElement>(null);
  const gripRef = useRef<HTMLSpanElement>(null);
  const opts = useRef({ min, max, step, change: report(onChange), end: report(onChangeEnd) });
  opts.current = { min, max, step, change: report(onChange), end: report(onChangeEnd) };
  const touch = useRef<Touch | null>(null);
  const last = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);
  // The pointer whose gesture this slider owns now: null when there is none, or it was cancelled.
  const owner = useRef<number | null>(null);
  const off = useRef(disabled);
  off.current = disabled;

  // Disabled while a gesture is under way: the gesture is over, and it reports nothing more.
  useEffect(() => {
    if (!disabled) return;
    owner.current = null;
    touch.current = null;
    last.current = null;
    setDragging(false);
  }, [disabled]);

  // A key's step ends with the native change event.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const end = () => opts.current.end(Number(el.value));
    el.addEventListener('change', end);
    return () => el.removeEventListener('change', end);
  }, []);

  // The first touchmove is the moment the browser decides whether a touch is its scroll.
  useEffect(() => {
    const grip = gripRef.current;
    if (!grip) return;
    const moved = () => {
      const t = touch.current;
      if (t && t.decided === 'no') t.decided = 'pending';
    };
    grip.addEventListener('touchmove', moved, { passive: true });
    return () => grip.removeEventListener('touchmove', moved);
  }, []);

  const at = (x: number) => {
    const el = inputRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const { min, max, step } = opts.current;
    return valueAt(x, { left: r.left, width: r.width, pad: parseFloat(cs.paddingLeft) || 0, thumb: parseFloat(cs.getPropertyValue('--k')) || 0 }, min, max, step);
  };
  const move = (x: number) => {
    const v = at(x);
    if (v === null || v === last.current) return;
    last.current = v;
    opts.current.change(v);
  };
  const end = () => {
    setDragging(false);
    owner.current = null;
    if (last.current !== null) opts.current.end(last.current);
    last.current = null;
  };

  const gripProps = {
    ref: gripRef,
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0 || off.current) return; // a press on a disabled slider is no gesture at all
      owner.current = e.pointerId;
      if (e.pointerType === 'mouse') {
        inputRef.current?.focus({ preventScroll: true });
        e.currentTarget.setPointerCapture(e.pointerId);
        e.preventDefault(); // no text selection while dragging
        last.current = null;
        setDragging(true);
        move(e.clientX);
        return;
      }
      last.current = null;
      touch.current = { id: e.pointerId, decided: 'no' };
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (owner.current !== e.pointerId) return; // not this slider's gesture, or one that was cancelled
      if (e.pointerType === 'mouse') {
        if (dragging) move(e.clientX);
        return;
      }
      const t = touch.current;
      if (!t || t.id !== e.pointerId || t.decided === 'no') return;
      if (t.decided === 'pending') {
        // A move after the browser's first touchmove, and no pointercancel: the browser declined it.
        t.decided = 'slider';
        e.currentTarget.setPointerCapture(e.pointerId);
        inputRef.current?.focus({ preventScroll: true });
        setDragging(true);
      }
      move(e.clientX);
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      if (owner.current !== e.pointerId) {
        touch.current = null;
        return; // a gesture refused or cancelled: its lift reports nothing
      }
      if (e.pointerType === 'mouse') {
        if (dragging) end();
        return;
      }
      const t = touch.current;
      touch.current = null;
      if (!t || t.id !== e.pointerId) return;
      // A tap, or a drag the browser declined: the value where the finger lifted, committed.
      if (t.decided === 'no') inputRef.current?.focus({ preventScroll: true });
      move(e.clientX);
      end();
    },
    // Before the browser declined it, a cancel is the browser taking the touch for its scroll:
    // nothing was reported, so nothing is undone. After (a system gesture), the drag ends as it stands.
    onPointerCancel: (e: PointerEvent<HTMLElement>) => {
      const t = touch.current;
      touch.current = null;
      if (owner.current !== e.pointerId) return;
      if (e.pointerType === 'mouse' || t?.decided === 'slider') {
        if (dragging || t) end();
        return;
      }
      last.current = null;
      setDragging(false);
    },
  };
  return { inputRef, gripProps, dragging };
}
