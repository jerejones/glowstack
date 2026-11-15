// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// How a pointer moves a slider (the slider, the speed slider, the
// brightness strip), so that a thumb scrolling a sheet full of sliders
// never moves one.
//
// The native range input keeps the keyboard and focus: it is the visible
// control, its arrows, Page Up and Down, Home and End are the browser's,
// and each key's step is a completed change. It takes no pointer events of its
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
// The pointer is a press (press.ts, decision 29): the grip's one handler
// claims it, for the rule (rangeAdapter, rangeGesture.ts) and the setting
// the slider feeds; the press delivers the pointer's later events to the
// rule, gives the setting what it reaches, and ends the setting with
// itself, however it ends (the window blurred, the system cancelled it,
// the link lost, the slider inert or gone, the same pointer down again).
// The grip has no move, up or cancel handler of its own. Its passive
// touchmove is passed on: the browser's decision carries no pointer id.
//
// A gesture belongs to an enabled slider: a press on a disabled one is
// not claimed (the guard gives it no permit), and the slider becoming
// disabled ends its press (useGated). A key's step on the native input is
// a completed change (the setting's complete), judged by the key's own
// permit.
//
// The rule is rangeGesture.ts's, with no DOM; this file hands the press
// the rule, the slider's geometry and its setting.

import { useEffect, useRef, useState, type PointerEvent, useLayoutEffect } from 'react';
import type { Claim, Report } from './control.tsx';
import { valueAt } from './range.ts';
import { rangeAdapter, type RangeView } from './rangeGesture.ts';
import type { Setting } from './setting.ts';
import { useAdjustment } from './useAdjustment.ts';

export interface RangeInputOptions {
  min: number;
  max: number;
  step: number;
  /** The slider's useGated: its claim, its touchmove forward, and its report (for a key's step). */
  claim: Claim;
  touched: () => void;
  report: Report;
  /** The setting it feeds: a press's values, and a key's completed step. */
  setting?: Setting<number> | undefined;
}

/**
 * useRangeInput gives the grip its one handler (the claim) and its touchmove forward, and the input its
 * key step; what the slider draws while a press drags it is the press's view.
 */
export function useRangeInput({ min, max, step, claim, touched, report, setting }: RangeInputOptions) {
  const inputRef = useRef<HTMLInputElement>(null);
  const gripRef = useRef<HTMLSpanElement>(null);
  const geometry = useRef({ min, max, step });
  useLayoutEffect(() => {
    geometry.current = { min, max, step };
  });
  const [dragging, setDragging] = useState(false);
  // One visit's keys are one undo step (decision 36): the grip, which holds the input, is the control's root.
  const adjust = useAdjustment(setting?.things ?? []);

  // The value under a point, read when the press asks.
  const at = (x: number) => {
    const el = inputRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const { min, max, step } = geometry.current;
    return valueAt(x, { left: r.left, width: r.width, pad: parseFloat(cs.paddingLeft) || 0, thumb: parseFloat(cs.getPropertyValue('--k')) || 0 }, min, max, step);
  };

  // The first touchmove is the moment the browser decides whether a touch is its scroll.
  const latest = useRef(touched);
  useLayoutEffect(() => {
    latest.current = touched;
  });
  useEffect(() => {
    const grip = gripRef.current;
    if (!grip) return;
    const moved = () => latest.current();
    grip.addEventListener('touchmove', moved, { passive: true });
    return () => grip.removeEventListener('touchmove', moved);
  }, []);

  const gripProps = {
    ref: (el: HTMLSpanElement | null) => {
      gripRef.current = el;
      adjust.root.ref(el);
    },
    onBlur: adjust.root.onBlur,
    onKeyDownCapture: adjust.root.onKeyDownCapture,
    onPointerDown: (e: PointerEvent<HTMLElement>) =>
      claim(e, {
        adapter: rangeAdapter,
        ctx: { at },
        settings: setting ? [setting] : [],
        focus: () => inputRef.current?.focus({ preventScroll: true }),
        view: (v) => setDragging((v as RangeView).dragging),
        ended: () => setDragging(false),
        // A drag or a tap that changes it ends its adjustment (it keeps its own group, and the keys after it are a new
        // one), told just before its first value; a touch the browser took for its scroll, or a refused claim, is not.
        gives: adjust.drag,
      }),
  };
  /** The input's change: a key's step (the input takes no pointer of its own), a completed change in its adjustment. */
  const onInput = report('complete', (v: number) => setting?.complete(v, adjust.step()));
  return { inputRef, gripProps, dragging, onInput };
}
