// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A card's swipe to the left takes its look off (P4a; WP4 review 1, M1 and
// M2). The rule is here, as a state machine of a touch's events, and as
// the press's adapter (swipeAdapter, below): the press owns the touch from
// its pointerdown and feeds it the pointer's events (kit/press.ts,
// decision 29); the kit's guard gives the claim its permit, and the take
// off's report checks it at the lift.
//
//   - One touch is one thing, decided once: a touch that starts on a part
//     that owns its touches (the brightness strip, the menu: data-own-touch)
//     or on any control is never a swipe; a mouse never swipes; a touch at
//     the screen's left edge is the browser's Back.
//   - A touch that moves up or down first is a scroll: never a swipe after.
//   - A touch that starts while the card may not act (inert), or during
//     which it becomes inert, is over: nothing comes of it at its lift, even
//     if the link is back by then.
//   - At the lift, a swipe past a share of the card's width takes it off.

import type { Adapter, Effect } from '../kit/press.ts';

/** How far a card is swiped before it is taken off: a share of its width. */
export const SWIPE_SHARE = 0.4;
/** A touch this close to the screen's left edge is the browser's Back, not a swipe. */
export const EDGE_PX = 24;
/** Up or down this far, before the swipe has begun, is a scroll. */
export const SCROLL_PX = 10;
/** Left this far begins the swipe. */
export const BEGIN_PX = 12;

/** Swipe is one touch: none, a touch not yet decided, or a swipe under way. */
export type Swipe = null | { id: number; x: number; y: number; on: boolean };

export interface Down {
  id: number;
  x: number;
  y: number;
  mouse: boolean;
  /** The touch started on a part that owns its touches, or on a control. */
  owned: boolean;
  inert: boolean;
}

/** down is a pointer going down: a touch that may become a swipe, or none. */
export function down(d: Down): Swipe {
  if (d.mouse || d.owned || d.inert || d.x < EDGE_PX) return null;
  return { id: d.id, x: d.x, y: d.y, on: false };
}

/** move is the swipe after a move to (x, y), and how far the card is drawn to the left (dx, 0 or less). */
export function move(s: Swipe, id: number, x: number, y: number): { swipe: Swipe; dx: number; began: boolean } {
  if (!s || s.id !== id) return { swipe: s, dx: 0, began: false };
  const dx = x - s.x;
  if (!s.on) {
    if (Math.abs(y - s.y) > SCROLL_PX) return { swipe: null, dx: 0, began: false }; // a scroll
    if (dx > -BEGIN_PX) return { swipe: s, dx: 0, began: false };
    return { swipe: { ...s, on: true }, dx: Math.min(0, dx), began: true };
  }
  return { swipe: s, dx: Math.min(0, dx), began: false };
}

/** lift is whether a pointer lifting at x takes the look off a card width wide. */
export function lift(s: Swipe, id: number, x: number, width: number): boolean {
  return !!s && s.on && s.id === id && x - s.x < -width * SWIPE_SHARE;
}

/** inert is the swipe once the card may not act: none. A swipe under way is over. */
export function inert(s: Swipe, isInert: boolean): Swipe {
  return isInert ? null : s;
}

/** What the card gives the swipe's adapter: whether the touch began on a part that owns its touches, and the card's width, read when it lifts. */
export interface SwipeCtx {
  owned: boolean;
  width: () => number;
}

/** What the swipe asks the card to draw: how far it is drawn to the left (0 or less). */
export interface SwipeView {
  dx: number;
}

/**
 * swipeAdapter is the swipe's rule as the press's adapter (press.ts, decision 29; WP7 review 3, M2): the
 * touch is the press's from its pointerdown, before it has gone left far enough to be a swipe, so every
 * ending the press has (the window blurred, a system cancel, the link lost or the card inert, the card
 * gone, the same pointer down again) ends it, and a later move or lift of that pointer reaches nothing.
 * A touch the rule gives up (a scroll) is given up at the press. Its one value is its lift: away or not,
 * given once to the card's release-only setting, which takes the look off only when away.
 */
export const swipeAdapter: Adapter<NonNullable<Swipe>, SwipeCtx> = {
  down(d, ctx) {
    const s = down({ id: 0, x: d.x, y: d.y, mouse: d.kind === 'mouse', owned: ctx.owned, inert: false });
    return s ? [s, []] : null;
  },
  on(s, e, ctx) {
    if (e.type === 'touchmove') return [s, []];
    if (e.type === 'up') return [s, [{ do: 'give', value: lift(s, 0, e.x, ctx.width()), end: true }]];
    const m = move(s, 0, e.x, e.y);
    if (!m.swipe) return [s, [{ do: 'abandon' }]]; // a scroll: the swipe is over
    const fx: Effect[] = m.began ? [{ do: 'capture' }] : [];
    if (m.swipe.on) fx.push({ do: 'view', view: { dx: m.dx } satisfies SwipeView });
    return [m.swipe, fx];
  },
};
