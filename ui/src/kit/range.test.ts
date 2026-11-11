// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { filled, fraction, gesture, snap, valueAt } from './range.ts';

test('fraction places a value along the track, clamped', () => {
  assert.equal(fraction(50, 0, 100), 0.5);
  assert.equal(fraction(-5, 0, 100), 0);
  assert.equal(fraction(105, 0, 100), 1);
  assert.equal(fraction(1, 1, 1), 0, 'an empty range');
  assert.equal(fraction(Number.NaN, 0, 1), 0);
});

test('a plain slider fills from its start; a signed one from zero to the thumb', () => {
  assert.deepEqual(filled(80, 0, 100, false), { lo: 0, hi: 0.8, zero: 0 });
  assert.deepEqual(filled(1, -2, 2, true), { lo: 0.5, hi: 0.75, zero: 0.5 });
  assert.deepEqual(filled(-2, -2, 2, true), { lo: 0, hi: 0.5, zero: 0.5 });
  assert.deepEqual(filled(0, -2, 2, true), { lo: 0.5, hi: 0.5, zero: 0.5 }, 'stopped fills nothing');
});

test('snap keeps a value on its step and in range', () => {
  assert.equal(snap(0.30000000000000004, 0, 1, 0.1), 0.3);
  assert.equal(snap(7, 0, 100, 5), 5);
  assert.equal(snap(8, 0, 100, 5), 10);
  assert.equal(snap(120, 0, 100, 1), 100);
  assert.equal(snap(-1.26, -2, 2, 0.1), -1.3);
});

test('valueAt reads the value under a point, the thumb\'s run from end to end', () => {
  const box = { left: 100, width: 244, pad: 8, thumb: 28 }; // the run is 200 px, from x = 122
  assert.equal(valueAt(122, box, 0, 100, 1), 0);
  assert.equal(valueAt(222, box, 0, 100, 1), 50);
  assert.equal(valueAt(322, box, 0, 100, 1), 100);
  assert.equal(valueAt(10, box, 0, 100, 1), 0, 'clamped before the start');
  assert.equal(valueAt(900, box, -2, 2, 0.1), 2, 'clamped after the end');
  assert.equal(valueAt(172, box, -2, 2, 0.1), -1);
});

test('a touch is a drag only once it has moved sideways more than up or down', () => {
  assert.equal(gesture(3, 4), 'pending');
  assert.equal(gesture(12, 4), 'drag');
  assert.equal(gesture(-12, 4), 'drag');
  assert.equal(gesture(5, 20), 'scroll');
  assert.equal(gesture(10, 10), 'scroll', 'a diagonal is left to the page');
});
