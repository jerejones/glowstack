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
// M1). Pure, so node --test runs it; dragAdapter (below) is it as the
// press's adapter (kit/press.ts, decision 29), and usePointerDrag.ts
// claims the press with it.

import type { Adapter, Effect as PressEffect } from './press.ts';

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

/** How far a mouse may move, pressed, and still be a click (CSS pixels). */
export const SLACK = 4;

/**
 * A drag's state in its press (press.ts): the rule's phase, where the pointer went down (its own down,
 * so a new press has a new origin), where it is now, its kind, and what its control kept when the drag
 * began (Bands: the bands as they were, and the band it moves).
 */
export interface DragState<D> {
  readonly phase: State;
  readonly kind: Kind;
  readonly from: Point;
  readonly last: Point;
  readonly data: D | undefined;
}

/** A point on the page. */
export interface Point {
  x: number;
  y: number;
}

/**
 * What a drag's control gives its adapter: act, read when called, says what an action of the rule at a
 * point does (the values it gives its setting, what it draws), from the point the drag went down at and
 * what it keeps; it may keep something new (a start's data). It sends nothing itself: its effects are
 * the press's to carry out.
 */
export interface DragCtx<D> {
  act(a: Exclude<Action, 'none' | 'cancel'>, p: Point, from: Point, data: D | undefined): { effects: PressEffect[]; data?: D | undefined };
}

/**
 * dragAdapter is the pointer-drag rule (step, above) as the press's adapter (decision 29): the wheel, the
 * dial and the bands. A mouse's right button is no drag; a mouse's press prevents text selection; a drag
 * that begins captures the pointer.
 */
export function dragAdapter<D>(): Adapter<DragState<D>, DragCtx<D>> {
  const run = (s: DragState<D>, e: Event, p: Point, ctx: DragCtx<D>): [DragState<D>, PressEffect[]] => {
    const [phase, a] = step(s.phase, e);
    let next: DragState<D> = { ...s, phase, last: p };
    if (a === 'none' || a === 'cancel') return [next, []];
    const out: PressEffect[] = a === 'start' ? [{ do: 'capture' }] : [];
    const r = ctx.act(a, p, s.from, s.data);
    if ('data' in r) next = { ...next, data: r.data };
    return [next, [...out, ...r.effects]];
  };
  return {
    down(d) {
      if (d.button !== 0) return null;
      const kind = d.kind;
      const [phase] = step(IDLE, { type: 'down', kind });
      const at = { x: d.x, y: d.y };
      return [{ phase, kind, from: at, last: at, data: undefined }, kind === 'mouse' ? [{ do: 'prevent' }] : []];
    },
    on(s, e, ctx) {
      if (e.type === 'touchmove') return run(s, { type: 'touchmove' }, s.last, ctx);
      const p = { x: e.x, y: e.y };
      // Let go off the control before any drag began: no tap there (a release the control never saw).
      if (e.type === 'up' && !e.inside && s.phase.phase !== 'dragging') return [{ ...s, phase: IDLE, last: p }, []];
      if (e.type === 'up') return run(s, { type: 'up' }, p, ctx);
      // A mouse's click allows a few pixels of tremble before it is a drag, from where this press went down.
      const far = Math.hypot(p.x - s.from.x, p.y - s.from.y) > SLACK;
      return run(s, { type: 'move', far }, p, ctx);
    },
  };
}
