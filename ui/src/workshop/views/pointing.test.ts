// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { pointTo, type Pointing } from './pointing.ts';

const run = (steps: [string, number | null][]) => steps.reduce<Pointing | null>((p, [by, k]) => pointTo(p, by, k), null);

test('T-main: a pointer that stops lets go only of its own pointing', () => {
  // Straight from the front house onto strip 4's name: the name's enter, then the house's leave (the browser's order).
  assert.deepEqual(run([['front', 2], ['hover:4', 4], ['front', null]]), { strip: 4, by: 'hover:4' });
  // Off the name: nothing pointed.
  assert.equal(run([['hover:4', 4], ['hover:4', null]]), null);
  // From one name to the next: the first's leave comes first, then the next's enter.
  assert.deepEqual(run([['hover:4', 4], ['hover:4', null], ['hover:5', 5]]), { strip: 5, by: 'hover:5' });
  // The house over another strip takes the pointing; its leave lets it go.
  assert.deepEqual(run([['front', 2], ['front', 3]]), { strip: 3, by: 'front' });
  assert.equal(run([['front', 2], ['front', null]]), null);
  // The keyboard leaving a name the pointer rests on leaves the pointer's pointing.
  assert.deepEqual(run([['focus:4', 4], ['hover:4', 4], ['focus:4', null]]), { strip: 4, by: 'hover:4' });
  // The same pointing again is the same value (no new render).
  const p = run([['hover:4', 4]]);
  assert.equal(pointTo(p, 'hover:4', 4), p);
});
