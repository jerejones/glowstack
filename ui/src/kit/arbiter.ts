// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Who owns a pointer gesture on a control that is dragged (F6.5's rule,
// as rangeInput.ts applies it to the slider; review 1 of WP5, M2): the
// browser decides a touch, never this code. The element has
// touch-action: pan-y. Chrome sends no touchmove until a finger has left
// its slop, and decides on that first touchmove: it takes the touch for
// its vertical scroll (and says so with pointercancel) or declines it for
// the rest of the touch. So for a touch or a pen:
//
//   - nothing is reported until the browser has decided;
//   - a cancel before that: the browser scrolled. Nothing was reported;
//   - a pointer move after the first touchmove, with no cancel: declined,
//     the control's: it starts, and follows the pointer from then on;
//   - a lift with no touchmove at all: a tap, reported at the lift;
//   - a lift after it started: the end of the drag.
//
// A mouse starts at once. A cancel after a drag started ends it where it
// stands. Pure, so node --test runs it; usePointerDrag.ts wires it.

export type Kind = 'mouse' | 'touch' | 'pen';

export type Event =
  | { type: 'down'; kind: Kind }
  | { type: 'touchmove' }
  | { type: 'move' }
  | { type: 'up' }
  | { type: 'cancel' };

/** What the control does with the pointer's position at this event. */
export type Action = 'start' | 'move' | 'end' | 'tap' | 'none';

export type State = { phase: 'idle' } | { phase: 'waiting'; moved: boolean } | { phase: 'dragging' };

export const IDLE: State = { phase: 'idle' };

/** step gives the state after an event and what to do with it. */
export function step(s: State, e: Event): [State, Action] {
  switch (e.type) {
    case 'down':
      return e.kind === 'mouse' ? [{ phase: 'dragging' }, 'start'] : [{ phase: 'waiting', moved: false }, 'none'];
    case 'touchmove':
      return s.phase === 'waiting' ? [{ phase: 'waiting', moved: true }, 'none'] : [s, 'none'];
    case 'move':
      if (s.phase === 'dragging') return [s, 'move'];
      if (s.phase === 'waiting' && s.moved) return [{ phase: 'dragging' }, 'start'];
      return [s, 'none'];
    case 'up':
      if (s.phase === 'dragging') return [IDLE, 'end'];
      if (s.phase === 'waiting' && !s.moved) return [IDLE, 'tap'];
      return [IDLE, 'none'];
    case 'cancel':
      return [IDLE, s.phase === 'dragging' ? 'end' : 'none'];
  }
}
