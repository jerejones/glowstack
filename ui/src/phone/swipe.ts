// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A card's swipe to the left takes its look off (P4a; WP4 review 1, M1 and
// M2). The rule is here, as a state machine of a touch's events; Tonight's
// useSwipe feeds it the pointer's events and the kit's guard (inert, and
// the permit its report checks at the lift).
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

/** The swipe's owner (kit/gesture.ts through useHeldValue, release-only): what createSwipeTouch tells it. */
export interface SwipeOwner {
  readonly active: boolean;
  move(v: boolean): void;
  end(v?: boolean): void;
  cancel(): void;
}

/** One card's touch, as its pointer events give it: the rule above, under the owner from touch-down. */
export interface SwipeTouch {
  /** A pointer went down on the card (Down describes it). */
  down(d: Down): void;
  /** It moved; true when the swipe began at this move (the card then captures the pointer). */
  move(id: number, x: number, y: number): boolean;
  /** It lifted at x on a card width wide. */
  lift(id: number, x: number, width: number): void;
  /** The system cancelled pointer id. */
  cancel(id: number): void;
  /** The owner abandoned it (its send's 'cancel': a blur, the link lost or inert, the card gone): forget it. */
  drop(): void;
  /** The card may not act now (useGated's inert). */
  inert(isInert: boolean): void;
}

/**
 * createSwipeTouch connects the rule to the swipe's owner (decision 27; WP7 review 3, M2). The touch's
 * pointer is the guard's from its pointerdown (holds, useGated; decision 27's addendum): asked on every
 * event, a pointer the guard no longer holds is over (a blur, a system cancel, the card inert), and the
 * touch is forgotten and abandoned at the owner before anything else is done with it. The touch keeps its
 * pointer's identity (WP7 review 4, N1): another pointer's down, move, lift or cancel takes nothing from
 * it, neither ending nor completing it. A touch that
 * may become a swipe is the owner's from the moment it goes down, before it has gone left far enough to
 * be one: the owner's gesture is under way (release-only, nothing sent) from touch-down. So every
 * ending the owner hears (the window blurred, a system cancel, the link lost or the card inert, the
 * card gone) ends that touch too, whether or not it had begun to swipe, and its later moves and lift
 * do nothing: the owner takes nothing from that pointer until a new one goes down. A touch the rule
 * gives up (a scroll) is abandoned at the owner. Only a lift past the threshold of a swipe still under
 * way is an end with away: one completed release, sent once.
 *
 * show is how far the card is drawn to the left (0 or less).
 */
export function createSwipeTouch(owner: SwipeOwner, show: (dx: number) => void, holds: (pointerId: number) => boolean): SwipeTouch {
  let s: Swipe = null;
  const forget = () => {
    s = null;
    show(0);
  };
  /** alive: the touch's pointer is still the guard's; if not, it is over: forgotten, and abandoned at the owner. */
  const alive = () => {
    if (s && !holds(s.id)) {
      forget();
      owner.cancel();
    }
    return s !== null;
  };
  return {
    down(d) {
      // The same pointer down again: it lifted where the card did not see, so that touch is over (the owner
      // takes this touch as its gesture: its pointer is this one).
      if (s && s.id === d.id) forget();
      if (alive()) return; // a second pointer while the first is the card's: the first keeps it
      s = down(d);
      if (s && !holds(s.id)) s = null; // no permit: no touch at all
      if (s) owner.move(false); // under the owner from touch-down: nothing is sent until the lift
    },
    move(id, x, y) {
      if (!alive() || s?.id !== id) return false; // over, or another pointer's
      const was = s;
      const m = move(s, id, x, y);
      s = m.swipe;
      if (was && !s) {
        // The rule gave the touch up (a scroll): it is over at the owner too.
        show(0);
        owner.cancel();
        return false;
      }
      if (m.began) owner.move(false);
      if (s?.on) show(m.dx);
      return m.began;
    },
    lift(id, x, width) {
      if (!alive() || s?.id !== id) return; // over, or another pointer's lift: it takes nothing from this touch
      const away = lift(s, id, x, width);
      forget();
      // Only a touch still the owner's ends: one it dropped is over, and its lift does nothing.
      if (owner.active) owner.end(away);
    },
    cancel(id) {
      if (s?.id !== id) return; // another pointer's
      forget();
      owner.cancel();
    },
    drop: forget,
    inert(isInert) {
      s = inert(s, isInert);
      if (isInert) show(0);
    },
  };
}
