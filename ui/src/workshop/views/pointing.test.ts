// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { pointedAt, pointTo, type Pointing } from './pointing.ts';

const run = (steps: [string, number | null][]) => steps.reduce<readonly Pointing[]>((p, [by, k]) => pointTo(p, by, k), []);
const shown = (steps: [string, number | null][]) => pointedAt(run(steps));

test('T-main: a pointer that stops takes away only itself', () => {
  // Straight from the front house onto strip 4's name: the name's enter, then the house's leave (the browser's order).
  assert.equal(shown([['front', 2], ['hover:4', 4], ['front', null]]), 4);
  // Off the name: nothing pointed.
  assert.equal(shown([['hover:4', 4], ['hover:4', null]]), null);
  // From one name to the next: the first's leave comes first, then the next's enter.
  assert.equal(shown([['hover:4', 4], ['hover:4', null], ['hover:5', 5]]), 5);
  // The house over another strip: its newest strip; its leave lets it go.
  assert.equal(shown([['front', 2], ['front', 3]]), 3);
  assert.equal(shown([['front', 2], ['front', null]]), null);
  // The same pointing again is the same value (no new render).
  const p = run([['hover:4', 4]]);
  assert.equal(pointTo(p, 'hover:4', 4), p);
});

test('T-main review 1, M2: every pointer still there is kept; the newest shows, and what is left when it stops', () => {
  // The keyboard on a name, the pointer over it, the pointer off: the keyboard is still there.
  assert.equal(shown([['focus:4', 4], ['hover:4', 4], ['hover:4', null]]), 4);
  // The keyboard on A, the pointer over B: B; the pointer off B: A again.
  assert.equal(shown([['focus:4', 4], ['hover:5', 5]]), 5);
  assert.equal(shown([['focus:4', 4], ['hover:5', 5], ['hover:5', null]]), 4);
  // The reverse: the pointer resting on B, the keyboard on A and then away: B again.
  assert.equal(shown([['hover:5', 5], ['focus:4', 4], ['focus:4', null]]), 5);
  // The pointer over the house while the keyboard is on a name; off the house: the name.
  assert.equal(shown([['focus:4', 4], ['back', 7], ['back', null]]), 4);
  // Every pointer gone: nothing.
  assert.equal(shown([['focus:4', 4], ['hover:5', 5], ['focus:4', null], ['hover:5', null]]), null);
});
