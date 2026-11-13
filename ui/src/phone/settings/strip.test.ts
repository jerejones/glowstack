// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lightsOf, nthLight, offsetOf, stripOf } from './strip.ts';

test('a light is found in a frame of ranges, and along a sentence\'s spans', () => {
  const ranges = [[0, 9], [20, 29]] as const;
  assert.equal(offsetOf(0, ranges), 0);
  assert.equal(offsetOf(9, ranges), 9);
  assert.equal(offsetOf(20, ranges), 10);
  assert.equal(offsetOf(15, ranges), -1);
  assert.equal(lightsOf([[5, 7], [10, 10]]), 4);
  assert.equal(nthLight([[5, 7], [10, 10]], 3), 10);
  assert.equal(nthLight([[5, 7]], 5), -1);
});

test('the strip is the sentence\'s own lights, evenly, as the frame has them; a light the frame lacks is dark', () => {
  // A frame of lights 0..3 (red, green, blue, white) and 10..11 (both gray).
  const rgb = new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 9, 9, 9, 9, 9, 9]);
  const ranges = [[0, 3], [10, 11]] as const;
  assert.deepEqual(stripOf(rgb, ranges, [[0, 3]], 4), [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]]);
  assert.deepEqual(stripOf(rgb, ranges, [[0, 3]], 2), [[0, 255, 0], [255, 255, 255]], 'two dots: the middle of each half');
  assert.deepEqual(stripOf(rgb, ranges, [[2, 2], [10, 10], [50, 50]], 3), [[0, 0, 255], [9, 9, 9], [0, 0, 0]]);
  assert.deepEqual(stripOf(rgb, ranges, [], 8), []);
});
