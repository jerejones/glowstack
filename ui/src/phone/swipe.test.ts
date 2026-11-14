// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The card's swipe (swipe.ts; WP4 review 1, M1 and M2). The browser's part,
// that a touch on the strip reaches the strip and pans the page as its
// touch-action says, is tryon.test.mjs's WP4 case.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSwipeTouch, down, inert, lift, move, type Down } from './swipe.ts';
import { createGesture, watchEnds, type Phase } from '../kit/gesture.ts';
import { probePage } from '../kit/pointerProbe.ts';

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
 * swiper is Tonight's Swipeable without React: the swipe's own touch handling (createSwipeTouch, the one
 * Swipeable uses) on a probe page (kit/pointerProbe.ts: the guard's gestures, wired as control.tsx wires
 * the page), with the card's guard and the gesture's owner. The owner hears the routes that end it
 * (watchEnds, its pointer's only) while it is active, attached after each event as useHeldValue's effect
 * is, never inside it: what ends a touch in the same task as its pointerdown is the guard's to hear
 * (decision 27 and its addendum; WP6 review 4, R4-M1; WP7 review 3, M2; WP7 review 4).
 */
function swiper() {
  const page = probePage();
  const card = page.control();
  const { doc, win } = page;
  const sent: [boolean, Phase][] = [];
  let away = 0;
  let stop: (() => void) | null = null;
  // useHeldValue's effect on active, run after the event: listening while the gesture is under way.
  const effects = () => {
    if (g.active && !stop) stop = watchEnds({ doc, win, pointer: true, later: () => {}, id: () => g.pointerId }, g.lapse);
    else if (!g.active && stop) {
      stop();
      stop = null;
    }
  };
  const g = createGesture<boolean>(() => ({
    release: true,
    send: (v, p) => {
      sent.push([v, p]);
      if (p === 'cancel') t.drop();
      else if (p && v) card.report(() => away++)();
    },
  }));
  doc.addEventListener('pointerdown', (e) => g.down((e as Event & { pointerId: number }).pointerId), true); // useHeldValue's
  const t = createSwipeTouch(g, () => {}, card.holds);
  return {
    page,
    card,
    doc,
    win,
    sent,
    away: () => away,
    down(x: number, id = 1) {
      page.down(card, id, () => t.down(touch({ x, id })));
      effects();
    },
    move(x: number, y = 300, id = 1) {
      page.move(id, () => t.move(id, x, y));
      effects();
    },
    lift(x: number, id = 1) {
      page.up(card, id, () => t.lift(id, x, 360));
      effects();
    },
    cancel(id = 1) {
      page.cancel(card, id, () => t.cancel(id));
      effects();
    },
  };
}

test('a touch the window blurs before it has begun to swipe is over: moved past the threshold and lifted, it takes nothing off (review 3, M2)', () => {
  const w = swiper();
  w.down(300);
  w.win.dispatchEvent(new Event('blur'));
  for (const x of [280, 220, 150, 60]) w.move(x);
  w.lift(60);
  assert.equal(w.away(), 0);
  assert.deepEqual(w.sent, [[false, 'cancel']], 'nothing but the abandonment');
  // A new touch is a new gesture: it can take the look off.
  w.down(300);
  for (const x of [280, 150]) w.move(x);
  w.lift(140);
  assert.equal(w.away(), 1);
});

test('a touch given up as a scroll is over at the owner; a tap takes nothing off and leaves nothing waiting', () => {
  const sc = swiper();
  sc.down(300);
  sc.move(298, 330);
  sc.win.dispatchEvent(new Event('blur'));
  for (const x of [220, 150]) sc.move(x);
  sc.lift(140);
  assert.equal(sc.away(), 0);
  const tap = swiper();
  tap.down(300);
  tap.lift(300);
  assert.equal(tap.away(), 0);
  assert.deepEqual(tap.sent, [[false, true]], 'the tap is a completed release that takes nothing off');
});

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
  c.cancel();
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

test("another pointer's lift neither ends nor completes the swipe: pointer 1 past the threshold, pointer 2 up, pointer 1 up takes the look off once (review 4, N1)", () => {
  const w = swiper();
  w.down(300, 1);
  for (const x of [280, 150, 100]) w.move(x, 300, 1);
  w.down(250, 2);
  w.lift(250, 2);
  w.lift(100, 1);
  assert.equal(w.away(), 1);
  assert.ok(!w.sent.some(([, p]) => p === 'cancel'), `nothing abandoned: ${JSON.stringify(w.sent)}`);
});
