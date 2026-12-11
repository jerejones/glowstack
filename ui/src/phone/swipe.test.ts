// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The card's swipe (swipe.ts; WP4 review 1, M1 and M2). The browser's part,
// that a touch on the strip reaches the strip and pans the page as its
// touch-action says, is tryon.test.mjs's WP4 case.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { down, inert, lift, move, swipeAdapter, type Down, type SwipeCtx } from './swipe.ts';
import type { Effect } from '../kit/pointer.ts';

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

// The swipe's adapter (swipeAdapter): its next state and its effects, directly. Its endings in a press (a
// blur or a cancel before or after it has begun, a second pointer, the same pointer down again) are the
// owner's table (kit/press.test.ts): an adapter keeps no pointer of its own and is never asked again
// once its press has ended.

const ctx = (over: Partial<SwipeCtx> = {}): SwipeCtx => ({ owned: false, width: () => 360, ...over });
const at = (x: number, y = 300) => ({ x, y });
const dn = (x: number, kind: 'touch' | 'mouse' = 'touch') => ({ x, y: 300, kind, button: 0 });

test('the adapter takes a touch on the card, never a mouse, a part that owns its touches, or the screen\'s left edge', () => {
  assert.ok(swipeAdapter.down(dn(200), ctx()));
  assert.equal(swipeAdapter.down(dn(200, 'mouse'), ctx()), null);
  assert.equal(swipeAdapter.down(dn(200), ctx({ owned: true })), null);
  assert.equal(swipeAdapter.down(dn(10), ctx()), null);
});

test('a swipe begins past 12 px to the left: the pointer is captured and the card drawn aside; then it follows', () => {
  let [s] = swipeAdapter.down(dn(300), ctx())!;
  let fx: Effect[];
  [s, fx] = swipeAdapter.on(s, { type: 'move', ...at(295) }, ctx());
  assert.deepEqual(fx, [], 'not yet a swipe');
  [s, fx] = swipeAdapter.on(s, { type: 'move', ...at(280) }, ctx());
  assert.deepEqual(fx, [{ do: 'capture' }, { do: 'view', view: { dx: -20 } }]);
  [s, fx] = swipeAdapter.on(s, { type: 'move', ...at(200) }, ctx());
  assert.deepEqual(fx, [{ do: 'view', view: { dx: -100 } }]);
});

test('a touch that goes up or down first is a scroll: the press is given up', () => {
  const [s] = swipeAdapter.down(dn(300), ctx())!;
  const [, fx] = swipeAdapter.on(s, { type: 'move', ...at(298, 320) }, ctx());
  assert.deepEqual(fx, [{ do: 'abandon' }]);
});

test("the lift is its one value: away past 40% of the card's width, not away short of it; a lift with no swipe is not away", () => {
  const swiped = (to: number) => {
    let [s] = swipeAdapter.down(dn(300), ctx())!;
    [s] = swipeAdapter.on(s, { type: 'move', ...at(280) }, ctx());
    [s] = swipeAdapter.on(s, { type: 'move', ...at(to) }, ctx());
    return swipeAdapter.on(s, { type: 'up', inside: true, ...at(to) }, ctx())[1];
  };
  assert.deepEqual(swiped(140), [{ do: 'give', value: true, end: true }]);
  assert.deepEqual(swiped(250), [{ do: 'give', value: false, end: true }]);
  const [s] = swipeAdapter.down(dn(300), ctx())!;
  assert.deepEqual(swipeAdapter.on(s, { type: 'up', inside: true, ...at(100) }, ctx())[1], [{ do: 'give', value: false, end: true }], 'a lift far left with no move: no swipe began');
});
