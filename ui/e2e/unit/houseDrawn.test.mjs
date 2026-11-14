// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The restart test's wait for the lit house (houseDrawn.mjs; WP7 review
// 5, M4), in both orders: the test's look before the render that draws
// the applied frame, and after it, on a static house that draws nothing
// more.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appliedDrawn } from '../houseDrawn.mjs';

const house = (applied, drawn, state = 'drawn') => ({ state, stats: { framesApplied: applied, framesDrawn: drawn } });

test('looked at before the render: it waits, then holds once the render has drawn the applied frame', () => {
  assert.equal(appliedDrawn(house(0, 0)), false, 'no frame applied yet');
  assert.equal(appliedDrawn(house(1, 0)), false, 'applied, not drawn yet');
  assert.equal(appliedDrawn(house(1, 1)), true, 'the render drew it');
});

test('looked at after the render, on a static house: it holds at once, with no further render', () => {
  // The review's forced schedule: renders 2, framesApplied 2, nothing pending, nothing more to draw.
  assert.equal(appliedDrawn(house(2, 2)), true);
});

test('a frame applied after the last render is waited for; no house, or one not drawn, is not', () => {
  assert.equal(appliedDrawn(house(3, 2)), false);
  assert.equal(appliedDrawn(null), false);
  assert.equal(appliedDrawn(house(1, 1, 'loading')), false);
});
