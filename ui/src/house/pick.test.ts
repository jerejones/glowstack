// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { nearest, press, HOLD_MS, TAP_SLOP, TOLERANCE_DESK, TOLERANCE_PHONE } from './pick.ts';

const pts = (xy: number[], depth?: number[]) => ({ xy: Float32Array.from(xy), depth: Float32Array.from(depth ?? xy.filter((_, i) => i % 2 === 0).map(() => 0)) });

test('the nearest light within the tolerance, and nothing beyond it', () => {
  const p = pts([100, 100, 130, 100]);
  assert.equal(nearest(p.xy, p.depth, 104, 103, TOLERANCE_DESK), 0);
  assert.equal(nearest(p.xy, p.depth, 126, 100, TOLERANCE_DESK), 1);
  assert.equal(nearest(p.xy, p.depth, 115, 120, TOLERANCE_DESK), -1, '8 px at a desk');
  assert.equal(nearest(p.xy, p.depth, 100, 121, TOLERANCE_PHONE), 0, '22 px on a phone');
  assert.equal(nearest(p.xy, p.depth, 100, 123, TOLERANCE_PHONE), -1);
});

test('a light not drawn (NaN) is never picked', () => {
  const p = pts([NaN, NaN, 50, 50]);
  assert.equal(nearest(p.xy, p.depth, 0, 0, 100), 1);
});

test('of two as near, the one in front wins: a strip before one seen through the house', () => {
  const p = pts([10, 10, 10, 10], [0.9, 0.2]);
  assert.equal(nearest(p.xy, p.depth, 10, 10, 8), 1);
});

test('a press is a tap, a hold or a drag', () => {
  assert.equal(press(0, 100), 'tap');
  assert.equal(press(TAP_SLOP - 1, HOLD_MS), 'hold');
  assert.equal(press(TAP_SLOP, 50), 'drag');
});
