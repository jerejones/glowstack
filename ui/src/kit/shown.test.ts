// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// shown.ts's rule, a cell per case: a completed press runs the handler of its name shown when it went down; a render
// that never commits is never seen. The guard's permit (gestures.test.ts) stands before this and is not repeated.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createShown } from './shown.ts';

type G = { n: number };
const ran: string[] = [];
const fn = (label: string) => () => ran.push(label);
/** A render that reports press (and, when given, more), then commits; returns its record. */
const committed = (s: ReturnType<typeof createShown<G>>, press: string, more?: string) => {
  const r = s.render();
  r.set('press', fn(press));
  if (more) r.set('more', fn(more));
  s.commit(r);
  return r;
};
const run = (h: unknown) => (h as (() => void) | undefined)?.();

test('a press down on A, a render of B committed, its release: A runs, once', () => {
  ran.length = 0;
  const s = createShown<G>();
  committed(s, 'A');
  const g = { n: 1 };
  s.down(g);
  committed(s, 'B');
  run(s.pick(g, 'press'));
  assert.deepEqual(ran, ['A']);
});

test('a render that never commits (React abandoned or suspended it) is never seen: neither by a down nor with none', () => {
  ran.length = 0;
  const s = createShown<G>();
  committed(s, 'A');
  const abandoned = s.render();
  abandoned.set('press', fn('abandoned'));
  // The UI shown is still A's: a fresh press on it runs A, and so does an activation with no down.
  const g = { n: 1 };
  s.down(g);
  run(s.pick(g, 'press'));
  run(s.pick(null, 'press'));
  run(s.pick({ n: 2 }, 'press'));
  assert.deepEqual(ran, ['A', 'A', 'A']);
});

test("a report made after its render's commit (at an event) writes nothing shown", () => {
  ran.length = 0;
  const s = createShown<G>();
  const r = committed(s, 'A');
  r.set('press', fn('late'));
  r.set('more', fn('late more'));
  run(s.pick(null, 'press'));
  run(s.pick(null, 'more'));
  assert.deepEqual(ran, ['A']);
});

test('with no down seen (assistive technology), the handler shown now', () => {
  ran.length = 0;
  const s = createShown<G>();
  committed(s, 'A');
  committed(s, 'B');
  run(s.pick({ n: 9 }, 'press'));
  assert.deepEqual(ran, ['B']);
});

test("a name the render shown at the down did not report runs nothing: that is what the press went down on", () => {
  ran.length = 0;
  const s = createShown<G>();
  committed(s, 'A');
  const g = { n: 1 };
  s.down(g);
  committed(s, 'B', 'B more');
  run(s.pick(g, 'more'));
  run(s.pick(g, 'press'));
  assert.deepEqual(ran, ['A']);
});

test("a press's first down is the one kept: a second down of the same gesture (a key's) after a render keeps the first", () => {
  ran.length = 0;
  const s = createShown<G>();
  committed(s, 'A');
  const g = { n: 1 };
  s.down(g);
  committed(s, 'B');
  s.down(g);
  run(s.pick(g, 'press'));
  assert.deepEqual(ran, ['A']);
});

test('two handlers alike in their source are two names: an order changed between renders changes nothing', () => {
  ran.length = 0;
  const s = createShown<G>();
  const first = s.render();
  first.set('left', () => ran.push('left'));
  first.set('right', () => ran.push('right'));
  s.commit(first);
  const g = { n: 1 };
  s.down(g);
  const second = s.render();
  second.set('right', () => ran.push('right 2'));
  second.set('left', () => ran.push('left 2'));
  s.commit(second);
  run(s.pick(g, 'left'));
  run(s.pick({ n: 2 }, 'left'));
  assert.deepEqual(ran, ['left', 'left 2']);
});
