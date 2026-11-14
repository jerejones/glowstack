// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A completed press runs what it went down on (atDown.ts; K2b, item 1), with
// the real guard's record of gestures (gestures.ts) as control.tsx's
// useGated joins them: a render's handlers recorded and committed, kept at a
// press's down, chosen at its release, the guard's judgement first.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createAtDown } from './atDown.ts';
import { createGestures, type Gesture } from './gestures.ts';

/** control: one control's guard as useGated makes it: render(handler) is a render reporting it; release runs what the guard lets. */
function control() {
  const g = createGestures();
  const c = g.seen(false);
  const at = createAtDown<Gesture>();
  let wrapper: (() => void) | null = null;
  const render = (fn: () => void, inert = false) => {
    at.render();
    g.draw(c, inert);
    const k = at.slot(fn);
    wrapper = () => {
      const cur = g.current;
      if (!g.judge(cur, c)) return;
      at.choose(cur, k, fn)?.();
    };
    at.commit();
  };
  return {
    render,
    down(id = 1) {
      g.pointerDown(id, 0);
      g.downOn(c, false);
      if (g.current) at.down(g.current);
    },
    key(k = ' ') {
      g.keyDown(k, false);
      if (g.current) at.down(g.current);
    },
    keyUp(k = ' ') {
      g.keyUp(k);
      wrapper?.(); // a key's press completes on its up (React Aria's Space)
    },
    release(id = 1) {
      g.pointerLift(id);
      g.upOn(c);
      wrapper?.();
    },
  };
}

// The handlers a control reports: a press on "White on Porch rail" names Porch rail, whatever it is relabeled to.
const ran: string[] = [];
const lights = (place: string) => () => void ran.push(place);

test("down on A's handler, a render with B's, the release: A's runs, once", () => {
  ran.length = 0;
  const c = control();
  c.render(lights('porch-rail'));
  c.down();
  c.render(lights('shed-ridge')); // the same button, relabeled under the press
  c.release();
  assert.deepEqual(ran, ['porch-rail']);
  // A fresh press runs the handler shown now.
  c.down(2);
  c.release(2);
  assert.deepEqual(ran, ['porch-rail', 'shed-ridge']);
});

test("a key's press: down on A's, a render with B's, the up: A's runs", () => {
  ran.length = 0;
  const c = control();
  c.render(lights('porch-rail'));
  c.key(' ');
  c.render(lights('shed-ridge'));
  c.keyUp(' ');
  assert.deepEqual(ran, ['porch-rail']);
});

test('down, the control inert, the release: nothing runs (the permit is void, before this rule is asked)', () => {
  ran.length = 0;
  const c = control();
  c.render(lights('porch-rail'));
  c.down();
  c.render(lights('porch-rail'), true); // inert: Undo's question open, the link lost
  c.release();
  assert.deepEqual(ran, []);
});

test('down, the control gone, the release: nothing runs (no render reports it, no handler is called)', () => {
  ran.length = 0;
  const c = control();
  c.render(lights('porch-rail'));
  c.down();
  // Unmounted: React calls no handler of it; nothing here releases it. What was kept is never chosen.
  assert.deepEqual(ran, []);
});

test("a slot whose handler is another (a render that reported in another order): the press is refused, never a guess", () => {
  const at = createAtDown<object>();
  const g = {};
  at.render();
  at.slot(() => 'remove red');
  at.commit();
  at.down(g);
  at.render();
  const other = () => 'something else entirely';
  const k = at.slot(other);
  at.commit();
  assert.equal(at.choose(g, k, other), null);
  // No down seen (assistive technology's activation): the handler shown now.
  assert.equal(at.choose({}, k, other), other);
  // A nested report made inside a handler (outside a render): the handler given.
  assert.equal(at.slot(other), -1);
  assert.equal(at.choose(g, -1, other), other);
});
