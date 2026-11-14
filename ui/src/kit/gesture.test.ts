// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A setting control's gesture (gesture.ts): what it shows, what it sends,
// and each route that ends it, one case a path. These hold what the
// settings walk and the reproductions of WP5 reviews 2 and 3 held in the
// browser: after any route the server's value shows, nothing from the
// gesture is sent, and the next fresh gesture is.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createGesture, watchEnds, type Phase } from './gesture.ts';

/** make gives a gesture and the sends it makes, as [value, phase]. */
function make(release = false) {
  const sent: [number, Phase][] = [];
  const g = createGesture<number>(() => ({ send: (v, p) => sent.push([v, p]), release }));
  return { g, sent };
}

test('a drag: each step is sent and shown, then its end; afterwards the server shows', () => {
  const { g, sent } = make();
  g.down();
  g.move(5);
  g.move(6);
  assert.equal(g.shown(1), 6, 'its own value while it moves, whatever the server says');
  g.end();
  assert.deepEqual(sent, [[5, false], [6, false], [6, true]]);
  assert.equal(g.active, false);
  assert.equal(g.shown(2), 2, 'the server, at once, and a later change too');
});

test('a setting that goes only on release: the steps are shown, not sent; the end is sent once', () => {
  const { g, sent } = make(true);
  g.down();
  g.move(5);
  g.move(6);
  assert.deepEqual(sent, []);
  g.end();
  assert.deepEqual(sent, [[6, true]]);
});

test('a key: an end with its value and no steps is sent; an end with neither sends nothing', () => {
  const { g, sent } = make();
  g.down();
  g.end(7);
  g.end();
  assert.deepEqual(sent, [[7, true]]);
});

for (const route of ['cancel', 'lapse'] as const) {
  test(`${route}: the server shows, the sender is told once to forget, a late end or step sends nothing, and the next gesture does`, () => {
    const { g, sent } = make();
    g.down();
    g.move(5);
    g[route]();
    assert.equal(g.shown(1), 1, 'the server, at once');
    assert.deepEqual(sent, [[5, false], [5, 'cancel']]);
    g.move(9); // a step the abandoned gesture delivers late
    g.end(); //   its release, late (released after the blur)
    g.end(9);
    assert.equal(g.shown(1), 1);
    assert.deepEqual(sent.length, 2, 'nothing more from the ended gesture');
    g.down(); // the next pointer or key down
    g.move(3);
    g.end();
    assert.deepEqual(sent.slice(2), [[3, false], [3, true]], 'the next gesture is sent');
  });
}

test('a typed field (pointer: false): after a cancel, the next change is taken at once, with no key going down (a paste, dictation)', () => {
  const sent: [string, Phase][] = [];
  const g = createGesture<string>(() => ({ send: (v, p) => sent.push([v, p]), pointer: false }));
  g.move('70000');
  g.cancel();
  g.move('123');
  assert.equal(g.shown('4271'), '123');
  g.end();
  assert.deepEqual(sent, [['70000', false], ['70000', 'cancel'], ['123', false], ['123', true]]);
});

test('lapse with no gesture in progress (an ordinary release came first) does nothing', () => {
  const { g, sent } = make();
  g.down();
  g.move(5);
  g.end();
  g.lapse();
  g.move(6);
  assert.deepEqual(sent, [[5, false], [5, true], [6, false]], 'not a cancel, and the control is not left dead');
});

/** stand-ins for the page: a document, a window, and a turn that runs when told. */
function page() {
  const doc = new EventTarget();
  const win = new EventTarget();
  const turns: (() => void)[] = [];
  return { doc, win, turns, later: (fn: () => void) => void turns.push(fn), run: () => turns.splice(0).forEach((f) => f()) };
}

test('watchEnds: a pointer let go anywhere lapses the gesture a turn later, after the control\'s own end', () => {
  const p = page();
  let lapsed = 0;
  watchEnds({ ...p, pointer: true }, () => lapsed++);
  p.doc.dispatchEvent(new Event('pointerup'));
  assert.equal(lapsed, 0, "not before the control's own handlers have run");
  p.run();
  assert.equal(lapsed, 1, 'then');
});

test('watchEnds: a pointer the system cancelled, or the window blurred, lapses the gesture at once, in the same task (review 3, R3-M1)', () => {
  for (const [target, type] of [['doc', 'pointercancel'], ['win', 'blur']] as const) {
    const p = page();
    let lapsed = 0;
    watchEnds({ ...p, pointer: true }, () => lapsed++);
    p[target].dispatchEvent(new Event(type));
    assert.equal(lapsed, 1, `${type}: at once, before any answer can run`);
    assert.equal(p.turns.length, 0, `${type}: nothing waits a turn`);
  }
});

test('watchEnds: a typed field (pointer: false) ignores a pointer let go, not a blur; stop stops it', () => {
  const p = page();
  let lapsed = 0;
  const stop = watchEnds({ ...p, pointer: false }, () => lapsed++);
  p.doc.dispatchEvent(new Event('pointerup'));
  p.run();
  assert.equal(lapsed, 0);
  p.win.dispatchEvent(new Event('blur'));
  assert.equal(lapsed, 1);
  stop();
  p.win.dispatchEvent(new Event('blur'));
  p.run();
  assert.equal(lapsed, 1, 'nothing heard once stopped');
});

test('a release outside: the control never ends the gesture, the pointer let go lapses it', () => {
  const { g, sent } = make(true);
  const p = page();
  g.down();
  g.move(8);
  watchEnds({ ...p, pointer: true }, g.lapse);
  p.doc.dispatchEvent(new Event('pointerup'));
  p.run();
  assert.equal(g.shown(1), 1);
  assert.deepEqual(sent, [[8, 'cancel']], 'a release-only value abandoned is never sent (review 3, M3)');
});
