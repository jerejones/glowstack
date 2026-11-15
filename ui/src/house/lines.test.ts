// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A line's least width and its dashes (HS4): how many buffer pixels across a line is drawn, and the share of the
// dash pattern a dash is drawn with so the copies, which lengthen it, leave its gap.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dashShare, lineCount } from './house.ts';

/** A dash and its gap, in CSS px, and the dash's share as designed (house.ts's DASH_PX and DASH_ON). */
const DASH_PX = 9;
const DASH_ON = 0.55;

test('a line is 1.5 CSS px across at least at each ratio, and a pixel more where the browser resamples the buffer', () => {
  // [the buffer's ratio, the screen's, buffer pixels across]
  for (const [pr, screen, n] of [[1, 1, 2], [1.25, 1.25, 2], [1.5, 1.5, 3], [2, 2, 3], [2, 2.5, 4], [2, 3, 4]] as const) {
    assert.equal(lineCount(pr, screen), n, `ratio ${pr} on a screen of ${screen}`);
    assert.ok(n / pr >= 1.5, `ratio ${pr}: ${n / pr} CSS px`);
  }
  // Resampled, the line is wider in the buffer than LINE_PX by a buffer pixel at least.
  assert.ok(lineCount(2, 3) / 2 >= 1.5 + 1 / 2);
});

test("the dash drawn is shorter by what the copies add: along an axis dash and gap keep their lengths; on a diagonal the gap is still wider than the line", () => {
  for (const [pr, screen] of [[1, 1], [1.25, 1.25], [1.5, 1.5], [2, 2], [2, 3]] as const) {
    const n = lineCount(pr, screen);
    const pattern = DASH_PX * pr;
    const drawn = dashShare(pr, n) * pattern;
    // Along an axis: the copies add n - 1 pixels.
    assert.ok(Math.abs(drawn + (n - 1) - DASH_ON * pattern) < 1e-9, `ratio ${pr} on ${screen}: the dash as drawn ${drawn + n - 1}, not ${DASH_ON * pattern}`);
    const gapAxis = pattern - drawn - (n - 1);
    assert.ok(Math.abs(gapAxis - (1 - DASH_ON) * pattern) < 1e-9);
    // On a diagonal: the square adds (n - 1)·√2 along the line, and the line is (n - 1)·√2 + 1 pixels across it.
    const gapDiagonal = pattern - drawn - (n - 1) * Math.SQRT2;
    const across = (n - 1) * Math.SQRT2 + 1;
    assert.ok(gapDiagonal >= across, `ratio ${pr} on ${screen}: a diagonal's gap ${gapDiagonal.toFixed(2)} px, the line ${across.toFixed(2)} across`);
  }
  // Without the shortening the gap along an axis is n - 1 pixels short of its length.
  assert.ok(dashShare(2, 3) < DASH_ON);
});
