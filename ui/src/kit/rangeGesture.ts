// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The rule of how a pointer moves a slider (rangeInput.ts says why), with
// no DOM and no React: a reducer over the events the grip receives, which
// says what to do in answer. rangeInput.ts feeds it the grip's events and
// does what it says; rangeGesture.test.ts drives it through synthetic
// sequences and through event traces recorded from Chrome
// (touchTraces.json), whose order of pointermove, touchmove and
// pointercancel is the browser's, not ours.
//
// For a touch (or a pen), nothing is reported until the browser has
// decided who owns it, on its first touchmove: a pointercancel then is the
// browser's scroll, and nothing is undone; a pointermove after it, with no
// cancel, is the slider's drag. A lift with no touchmove at all is a tap.
// A mouse sets the value under it on press and drags at once. A gesture
// that starts while the slider is disabled is refused, and one under way
// when it becomes disabled is over, its pending value dropped.
//
// A pointercancel after the slider owns the touch (a system gesture, the
// browser's own interruption) abandons the drag (WP6 review 2, M1): it is
// answered with 'cancel', never with 'end', so nothing it reached is
// committed; the control's owner of the value cancels it.

export type Pointer = 'mouse' | 'touch' | 'pen' | string;

export type RangeEvent =
  /** pointerdown on the grip; disabled: the slider is disabled now. */
  | { type: 'down'; id: number; pointer: Pointer; button: number; x: number; disabled: boolean }
  | { type: 'move'; id: number; pointer: Pointer; x: number }
  | { type: 'up'; id: number; pointer: Pointer; x: number }
  | { type: 'cancel'; id: number; pointer: Pointer }
  /** A touchmove on the grip: the browser has decided whether the touch is its scroll. */
  | { type: 'touchmove' }
  /** The slider became disabled. */
  | { type: 'disabled' }
  /** The input's change event: a key's step is a whole change. */
  | { type: 'key'; value: number };

export type RangeEffect =
  | { do: 'focus' }
  | { do: 'capture' }
  /** preventDefault on the event: no text selection while a mouse drags. */
  | { do: 'prevent' }
  | { do: 'dragging'; on: boolean }
  /** onChange, with the value under the pointer. */
  | { do: 'change'; value: number }
  /** onChangeEnd, once, with the last value. */
  | { do: 'end'; value: number }
  /** onChangeCancel: the drag was abandoned; what it reported is not committed (WP6 review 2, M1). */
  | { do: 'cancel' };

export interface RangeState {
  /** The pointer whose gesture this slider owns: null when none, or it was refused or cancelled. */
  readonly owner: number | null;
  readonly touch: { readonly id: number; readonly decided: 'no' | 'pending' | 'slider' } | null;
  /** The last value reported by this gesture. */
  readonly last: number | null;
  readonly dragging: boolean;
}

export const IDLE: RangeState = { owner: null, touch: null, last: null, dragging: false };

/**
 * rangeStep is the slider's answer to one event: the state after it, and
 * what to do, in order. valueAt is the value under a point (null when the
 * slider is not on the page).
 */
export function rangeStep(s: RangeState, e: RangeEvent, valueAt: (x: number) => number | null): [RangeState, RangeEffect[]] {
  const out: RangeEffect[] = [];
  let { owner, touch, last, dragging } = s;
  const move = (x: number) => {
    const v = valueAt(x);
    if (v === null || v === last) return;
    last = v;
    out.push({ do: 'change', value: v });
  };
  const end = () => {
    if (dragging) out.push({ do: 'dragging', on: false });
    dragging = false;
    owner = null;
    if (last !== null) out.push({ do: 'end', value: last });
    last = null;
  };
  const drag = () => {
    if (!dragging) out.push({ do: 'dragging', on: true });
    dragging = true;
  };
  switch (e.type) {
    case 'down':
      if (e.button !== 0 || e.disabled) break; // a press on a disabled slider is no gesture at all
      owner = e.id;
      last = null;
      if (e.pointer === 'mouse') {
        out.push({ do: 'focus' }, { do: 'capture' }, { do: 'prevent' });
        drag();
        move(e.x);
        break;
      }
      touch = { id: e.id, decided: 'no' };
      break;
    case 'touchmove':
      if (touch && touch.decided === 'no') touch = { ...touch, decided: 'pending' };
      break;
    case 'move':
      if (owner !== e.id) break; // not this slider's gesture, or one that was cancelled
      if (e.pointer === 'mouse') {
        if (dragging) move(e.x);
        break;
      }
      if (!touch || touch.id !== e.id || touch.decided === 'no') break;
      if (touch.decided === 'pending') {
        // A move after the browser's first touchmove, and no pointercancel: the browser declined it.
        touch = { ...touch, decided: 'slider' };
        out.push({ do: 'capture' }, { do: 'focus' });
        drag();
      }
      move(e.x);
      break;
    case 'up': {
      if (owner !== e.id) {
        touch = null;
        break; // a gesture refused or cancelled: its lift reports nothing
      }
      if (e.pointer === 'mouse') {
        if (dragging) end();
        break;
      }
      const t = touch;
      touch = null;
      if (!t || t.id !== e.id) break;
      // A tap, or a drag the browser declined: the value where the finger lifted, committed.
      if (t.decided === 'no') out.push({ do: 'focus' });
      move(e.x);
      end();
      break;
    }
    case 'cancel': {
      // Before the browser declined it, a cancel is the browser taking the touch for its scroll:
      // nothing was reported, so nothing is undone. After (a system gesture, the browser's own
      // interruption), the drag is abandoned: 'cancel', never an end (WP6 review 2, M1).
      const t = touch;
      touch = null;
      if (owner !== e.id) break;
      const reported = e.pointer === 'mouse' || t?.decided === 'slider';
      if (dragging) out.push({ do: 'dragging', on: false });
      if (reported && last !== null) out.push({ do: 'cancel' });
      owner = null;
      last = null;
      dragging = false;
      break;
    }
    case 'disabled':
      // Disabled while a gesture is under way: the gesture is over, and it reports nothing more.
      if (dragging) out.push({ do: 'dragging', on: false });
      owner = null;
      touch = null;
      last = null;
      dragging = false;
      break;
    case 'key':
      out.push({ do: 'end', value: e.value });
      break;
  }
  return [{ owner, touch, last, dragging }, out];
}
