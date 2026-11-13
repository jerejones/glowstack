// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A chip row's arrows (chipRow.ts): shown at an end with more, and
// moving the row by most of its width toward that end.
import test from 'node:test';
import assert from 'node:assert/strict';
import { moreOf, stepOf } from './chipRow.ts';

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
