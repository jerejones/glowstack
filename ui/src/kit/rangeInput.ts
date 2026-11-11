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
// them instead, with touch-action: pan-y:
//
//   mouse   down sets the value under it, a drag follows, up commits
//   touch   nothing until the finger has moved 8 px or lifted. Sideways
//   (pen)   first is a drag: the value follows from then on and commits on
//           lift. Up or down first is the page's scroll: no value is
//           reported at all. A lift before 8 px is a tap: the value under
//           it, committed at once.
//
// onChange is called on every movement of a drag; onChangeEnd once, when
// it ends, with the last value.

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { gesture, valueAt } from './range.ts';

export interface RangeInputOptions {
  min: number;
  max: number;
  step: number;
  disabled: boolean;
  onChange?: ((value: number) => void) | undefined;
  onChangeEnd?: ((value: number) => void) | undefined;
}

export function useRangeInput({ min, max, step, disabled, onChange, onChangeEnd }: RangeInputOptions) {
  const inputRef = useRef<HTMLInputElement>(null);
  const opts = useRef({ min, max, step, onChange, onChangeEnd });
  opts.current = { min, max, step, onChange, onChangeEnd };
  const touch = useRef<{ id: number; x: number; y: number; state: 'pending' | 'drag' | 'scroll' } | null>(null);
  const last = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);

  // A key's step ends with the native change event.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const end = () => opts.current.onChangeEnd?.(Number(el.value));
    el.addEventListener('change', end);
    return () => el.removeEventListener('change', end);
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
    opts.current.onChange?.(v);
  };
  const end = () => {
    setDragging(false);
    if (last.current !== null) opts.current.onChangeEnd?.(last.current);
    last.current = null;
  };

  const gripProps = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (disabled || e.button !== 0) return;
      inputRef.current?.focus({ preventScroll: true });
      if (e.pointerType === 'mouse') {
        e.currentTarget.setPointerCapture(e.pointerId);
        e.preventDefault(); // no text selection while dragging
        last.current = null;
        setDragging(true);
        move(e.clientX);
        return;
      }
      touch.current = { id: e.pointerId, x: e.clientX, y: e.clientY, state: 'pending' };
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (dragging && e.pointerType === 'mouse') {
        move(e.clientX);
        return;
      }
      const t = touch.current;
      if (!t || t.id !== e.pointerId || t.state === 'scroll') return;
      if (t.state === 'pending') {
        t.state = gesture(e.clientX - t.x, e.clientY - t.y);
        if (t.state !== 'drag') return;
        e.currentTarget.setPointerCapture(e.pointerId);
        last.current = null;
        setDragging(true);
      }
      move(e.clientX);
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType === 'mouse') {
        if (dragging) end();
        return;
      }
      const t = touch.current;
      touch.current = null;
      if (!t || t.id !== e.pointerId) return;
      if (t.state === 'pending') {
        // a tap: the value under it
        last.current = null;
        move(e.clientX);
        end();
      } else if (t.state === 'drag') end();
    },
    // The browser took the touch for a scroll: nothing was reported, so nothing is undone.
    onPointerCancel: () => {
      const t = touch.current;
      touch.current = null;
      if (t?.state === 'drag') end();
    },
  };
  return { inputRef, gripProps, dragging };
}
