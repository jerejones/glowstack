// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { filled, fraction, shiftStep, snap, valueAt } from './range.ts';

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

test('shiftStep: Shift and an arrow is a tenth of the range, clamped; anything else is not (review 1, S2)', () => {
  const k = (key: string, mods: Partial<{ shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean }> = {}) => ({ key, shiftKey: true, ctrlKey: false, altKey: false, metaKey: false, ...mods });
  assert.equal(shiftStep(k('ArrowLeft'), 55, 0, 100), 45);
  assert.equal(shiftStep(k('ArrowDown'), 55, 0, 100), 45);
  assert.equal(shiftStep(k('ArrowRight'), 55, 0, 100), 65);
  assert.equal(shiftStep(k('ArrowUp'), 95, 0, 100), 100, 'clamped');
  assert.equal(shiftStep(k('ArrowLeft'), 4, 0, 100), 0, 'clamped');
  assert.equal(shiftStep(k('ArrowLeft', { shiftKey: false }), 55, 0, 100), null, 'a plain arrow is the input\'s own step');
  assert.equal(shiftStep(k('ArrowLeft', { ctrlKey: true }), 55, 0, 100), null);
  assert.equal(shiftStep(k('Home'), 55, 0, 100), null);
});
