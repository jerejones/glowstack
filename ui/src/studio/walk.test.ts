// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { directionOf, step, wider } from './walk.ts';

//   0 . . 1
//   . 2 . .
//   3 . . 4      (strip numbers at their places on the picture, 100 px apart)
const POINTS = [
  { strip: 0, x: 0, y: 0 },
  { strip: 1, x: 300, y: 0 },
  { strip: 2, x: 100, y: 100 },
  { strip: 3, x: 0, y: 200 },
  { strip: 4, x: 300, y: 200 },
];
const MIDDLE = { x: 150, y: 100 };

test('the first arrow lands on the strip nearest the picture’s middle', () => {
  assert.equal(step(null, 'right', POINTS, MIDDLE), 2);
  assert.equal(step(7, 'left', POINTS, MIDDLE), 2, 'a strip no longer drawn starts again from the middle');
  assert.equal(step(null, 'up', [], MIDDLE), null);
});

test('an arrow goes to the nearest strip that way, and stays at the edge', () => {
  assert.equal(step(2, 'right', POINTS, MIDDLE), 1, 'up-right and down-right tie: the first in the site’s order');
  assert.equal(step(2, 'left', POINTS, MIDDLE), 0);
  assert.equal(step(2, 'down', POINTS, MIDDLE), 3);
  assert.equal(step(0, 'down', POINTS, MIDDLE), 3, 'straight down before diagonally');
  assert.equal(step(0, 'left', POINTS, MIDDLE), 0, 'nothing that way: it stays');
  assert.equal(step(3, 'right', POINTS, MIDDLE), 4);
});

test('the arrow keys, and a place one rung wider', () => {
  assert.equal(directionOf('ArrowUp'), 'up');
  assert.equal(directionOf('a'), null);
  const ladder = [{ place: 'porch-rail' }, { place: 'porch' }, { place: 'everything' }];
  assert.equal(wider('porch-rail', ladder), 'porch');
  assert.equal(wider('everything', ladder), null);
  assert.equal(wider('shed', ladder), null);
});

test('a strip mostly to the side is not that way, however near', () => {
  const pts = [
    { strip: 0, x: 0, y: 0 },
    { strip: 1, x: 30, y: -5 }, // near, but to the right
    { strip: 2, x: 0, y: -200 }, // far, straight up
  ];
  assert.equal(step(0, 'up', pts, MIDDLE), 2);
});
