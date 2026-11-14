// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The card's swipe (swipe.ts; WP4 review 1, M1 and M2). The browser's part,
// that a touch on the strip reaches the strip and pans the page as its
// touch-action says, is tryon.test.mjs's WP4 case.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { down, inert, lift, move, type Down, type Swipe } from './swipe.ts';
import { createGesture, watchEnds, type Phase } from '../kit/gesture.ts';

const touch = (over: Partial<Down> = {}): Down => ({ id: 1, x: 200, y: 300, mouse: false, owned: false, inert: false, ...over });
/** drag runs a touch from its start through (x, y) points, and says whether its lift at the last takes the look off a 360 px card. */
const drag = (start: Down, points: [number, number][], interrupt?: number) => {
  let s = down(start);
  points.forEach(([x, y], k) => {
    if (k === interrupt) s = inert(s, true);
    s = move(s, start.id, x, y).swipe;
  });
  const [x] = points.at(-1)!;
  return lift(s, start.id, x, 360);
};

test('a swipe to the left past 40% of the card takes its look off; a shorter one does not', () => {
  assert.equal(drag(touch(), [[180, 302], [120, 303], [50, 303]]), true, '150 px of 360');
  assert.equal(drag(touch(), [[180, 302], [120, 303], [70, 303]]), false, '130 px of 360');
  assert.equal(drag(touch(), [[220, 300], [300, 300]]), false, 'to the right');
});

test('M1: one touch is one thing, decided once: on the strip, the menu or a control it is never a swipe', () => {
  assert.equal(down(touch({ owned: true })), null);
  assert.equal(drag(touch({ owned: true }), [[150, 300], [20, 300]]), false);
  assert.equal(down(touch({ mouse: true })), null, 'a mouse never swipes');
  assert.equal(down(touch({ x: 20 })), null, 'the left edge is the browser\'s Back');
});

test('M1: a touch that moves up or down first is a scroll, and never a swipe after', () => {
  assert.equal(drag(touch(), [[198, 320], [100, 320], [20, 320]]), false, 'down 20 px, then far to the left');
  assert.equal(drag(touch(), [[195, 309], [20, 309]]), true, 'within 10 px of level it is still a swipe');
  // Once begun, a swipe that drifts up or down is still the swipe.
  assert.equal(drag(touch(), [[180, 300], [100, 330], [20, 360]]), true);
});

test('M2: a touch begun while the card may not act, or that it stops being able to act during, takes nothing off', () => {
  assert.equal(down(touch({ inert: true })), null, 'begun while the link is lost');
  assert.equal(drag(touch({ inert: true }), [[150, 300], [20, 300]]), false, '…released once it is back');
  assert.equal(drag(touch(), [[150, 300], [100, 300], [20, 300]], 1), false, 'interrupted part way');
  // A fresh touch, begun able to act, still takes it off.
  assert.equal(drag(touch({ id: 2 }), [[150, 300], [20, 300]]), true);
});

test('another pointer\'s events do not move or lift this one\'s swipe', () => {
  const s = down(touch());
  const m = move(s, 9, 20, 300);
  assert.equal(m.swipe, s);
  assert.equal(m.dx, 0);
  assert.equal(lift(move(s, 1, 100, 300).swipe, 9, 20, 360), false);
});

/**
 * swiper composes the swipe's rule with the gesture's owner and watchEnds as Tonight's Swipeable does
 * (decision 27; WP6 review 4, R4-M1): a move past the threshold is the owner's step (release-only,
 * nothing sent), the lift its end, and every other ending reaches it through watchEnds.
 */
function swiper() {
  const doc = new EventTarget();
  const win = new EventTarget();
  const sent: [boolean, Phase][] = [];
  let away = 0;
  let s: Swipe = null;
  const g = createGesture<boolean>(() => ({
    release: true,
    send: (v, p) => {
      sent.push([v, p]);
      if (p === 'cancel') s = null;
      else if (p && v) away++;
    },
  }));
  let stop: (() => void) | null = null;
  return {
    doc,
    win,
    sent,
    away: () => away,
    down(x: number) {
      g.down();
      s = down(touch({ x }));
    },
    move(x: number) {
      const m = move(s, 1, x, 300);
      s = m.swipe;
      if (m.swipe?.on) {
        g.move(false);
        stop ??= watchEnds({ doc, win, pointer: true, later: () => {} }, g.lapse);
      }
    },
    lift(x: number) {
      const a = lift(s, 1, x, 360);
      s = null;
      if (g.active) g.end(a);
    },
  };
}

test('a swipe past the threshold, then the window blurs: the swipe is void, and the lift takes nothing off (review 4, R4-M1)', () => {
  const w = swiper();
  w.down(300);
  for (const x of [280, 220, 150]) w.move(x);
  w.win.dispatchEvent(new Event('blur'));
  w.lift(140);
  assert.equal(w.away(), 0);
  assert.deepEqual(w.sent, [[false, 'cancel']], 'nothing but the abandonment');
});

test('a system cancel mid-swipe is the same; an ordinary swipe still takes the look off, once', () => {
  const c = swiper();
  c.down(300);
  for (const x of [280, 150]) c.move(x);
  c.doc.dispatchEvent(new Event('pointercancel'));
  c.lift(140);
  assert.equal(c.away(), 0);
  const o = swiper();
  o.down(300);
  for (const x of [280, 220, 150]) o.move(x);
  o.lift(140);
  assert.equal(o.away(), 1);
  const short = swiper();
  short.down(300);
  for (const x of [280, 250]) short.move(x);
  short.lift(250);
  assert.equal(short.away(), 0, 'a swipe let go short of the threshold takes nothing off');
});
