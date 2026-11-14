// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A chip row's arrows (chipRow.ts): shown at an end with more, and
// moving the row by most of its width toward that end.
import test from 'node:test';
import assert from 'node:assert/strict';
import { moreOf, startFor, stepOf } from './chipRow.ts';

test('an arrow shows at each end that has more', () => {
  assert.deepEqual(moreOf({ at: 0, shown: 300, whole: 300 }), { left: false, right: false }, 'all of it shown');
  assert.deepEqual(moreOf({ at: 0, shown: 300, whole: 700 }), { left: false, right: true });
  assert.deepEqual(moreOf({ at: 200, shown: 300, whole: 700 }), { left: true, right: true });
  assert.deepEqual(moreOf({ at: 399.5, shown: 300, whole: 700 }), { left: true, right: false }, 'within a pixel of the end is the end');
});

test('an arrow moves the row toward its end by most of a row', () => {
  assert.equal(stepOf(300, 1), 240);
  assert.equal(stepOf(300, -1), -240);
});

test('a row scrolls to a chip\'s start to show its chosen one, never mid-word (FX1, D26)', () => {
  const chips = [0, 1, 2, 3, 4].map((i) => ({ start: i * 100, end: i * 100 + 90 }));
  assert.equal(startFor(chips, 1, 300, 48), 0, 'already in view: from the first');
  assert.equal(startFor(chips, 3, 300, 48), 200, 'the first start that leaves the chosen whole: a whole chip at the left');
  assert.equal(startFor(chips, 4, 300, 48), 300);
  assert.equal(startFor([{ start: 0, end: 500 }], 0, 300, 48), 0, 'wider than the row: its own start');
  // A wide chosen chip (a long place name, wrapped) after another: the row scrolled from its start fades at the left,
  // so the chosen one starts past that fade, never with its words under it (FX1b).
  assert.equal(startFor([{ start: 0, end: 90 }, { start: 100, end: 330 }], 1, 300, 48), 56, 'clear of the left fade');
  assert.equal(startFor([{ start: 0, end: 90 }, { start: 100, end: 330 }], 1, 300, 48, 44) + 44 <= 100, true);
  assert.equal(startFor(chips, 2, 300, 48), 100, 'the first start that leaves the chosen clear of both fades');
});
