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
// A mouse press is a click until it has moved more than a few pixels
// (`far`): a release before that is a tap, never a drag (review 2, R2);
// once it has, it is a drag. A cancel after a drag started abandons it
// ('cancel', never 'end': nothing it reached is committed; WP6 review 2,
// M1). Pure, so node --test runs it; usePointerDrag.ts wires it.

export type Kind = 'mouse' | 'touch' | 'pen';

export type Event =
  | { type: 'down'; kind: Kind }
  | { type: 'touchmove' }
  | { type: 'move'; far?: boolean } // far: the pointer is past the click's slack from where it went down (a mouse's)
  | { type: 'up' }
  | { type: 'cancel' };

/** What the control does with the pointer's position at this event. */
export type Action = 'start' | 'move' | 'end' | 'tap' | 'cancel' | 'none';

export type State = { phase: 'idle' } | { phase: 'waiting'; moved: boolean } | { phase: 'pressing' } | { phase: 'dragging' };

export const IDLE: State = { phase: 'idle' };

/** step gives the state after an event and what to do with it. */
export function step(s: State, e: Event): [State, Action] {
  switch (e.type) {
    case 'down':
      return e.kind === 'mouse' ? [{ phase: 'pressing' }, 'none'] : [{ phase: 'waiting', moved: false }, 'none'];
    case 'touchmove':
      return s.phase === 'waiting' ? [{ phase: 'waiting', moved: true }, 'none'] : [s, 'none'];
    case 'move':
      if (s.phase === 'dragging') return [s, 'move'];
      if (s.phase === 'pressing') return e.far ? [{ phase: 'dragging' }, 'start'] : [s, 'none'];
      if (s.phase === 'waiting' && s.moved) return [{ phase: 'dragging' }, 'start'];
      return [s, 'none'];
    case 'up':
      if (s.phase === 'dragging') return [IDLE, 'end'];
      if (s.phase === 'pressing' || (s.phase === 'waiting' && !s.moved)) return [IDLE, 'tap'];
      return [IDLE, 'none'];
    case 'cancel':
      return [IDLE, s.phase === 'dragging' ? 'cancel' : 'none'];
  }
}

/** A drag's pointer and its state: the pointer the control keeps (null when none), and the rule's state for it. */
export interface Drag {
  readonly pointer: number | null;
  readonly state: State;
}

export const FREE: Drag = { pointer: null, state: IDLE };

/** A pointer event on the control, as dragEvent takes it. disabled: the control is disabled now. */
export type PointerEv =
  | { type: 'down'; id: number; kind: Kind; button: number; disabled: boolean }
  | { type: 'touchmove' }
  | { type: 'move'; id: number; far: boolean }
  | { type: 'up'; id: number }
  | { type: 'cancel'; id: number }
  /** The pointer's capture was lost: the gesture is over and reports nothing more. */
  | { type: 'lost'; id: number };

/**
 * dragEvent is the drag's answer to one pointer event: the drag after it, and what to do (in order). The
 * pointer is the guard's from its pointerdown (holds; decision 27's addendum, WP8 review 3, M1): before
 * anything else, a pointer the drag keeps that the guard no longer holds is over (a blur, a system
 * cancel, the control inert), in its slack or before the browser decided as much as mid-drag. It is
 * forgotten, and a drag that had begun is abandoned ('cancel', never an end). The drag keeps its
 * pointer's identity (WP7 review 4, N1): another pointer's events take nothing from it, and a second
 * pointer's down, while the first is held, is no gesture.
 */
export function dragEvent(d: Drag, e: PointerEv, holds: (pointerId: number) => boolean): [Drag, Action[]] {
  const out: Action[] = [];
  let { pointer, state } = d;
  // The pointer kept is over: the guard no longer holds it, or it goes down again (so it lifted where the control did not see).
  if (pointer !== null && (!holds(pointer) || (e.type === 'down' && e.id === pointer))) {
    if (state.phase === 'dragging') out.push('cancel');
    pointer = null;
    state = IDLE;
  }
  const run = (ev: Event, release: boolean) => {
    const [next, a] = step(state, ev);
    state = next;
    if (release) pointer = null;
    if (a !== 'none') out.push(a);
  };
  switch (e.type) {
    case 'down':
      if (e.button !== 0 || e.disabled || pointer !== null || !holds(e.id)) break;
      pointer = e.id;
      run({ type: 'down', kind: e.kind }, false);
      break;
    case 'touchmove':
      if (pointer !== null) run(e, false);
      break;
    case 'move':
      if (pointer === e.id) run({ type: 'move', far: e.far }, false);
      break;
    case 'up':
      if (pointer === e.id) run({ type: 'up' }, true);
      break;
    case 'cancel':
      if (pointer === e.id) run({ type: 'cancel' }, true);
      break;
    case 'lost':
      if (pointer === e.id) {
        pointer = null;
        state = IDLE;
      }
      break;
  }
  return [{ pointer, state }, out];
}
