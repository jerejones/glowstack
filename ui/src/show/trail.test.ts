// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { formatTrail, inside, opened, outOf, parseTrail } from './trail.ts';

test('the trail carries each show around and its cue, through the address and back', () => {
  for (const [s, steps] of [
    [undefined, []],
    ['', []],
    ['night-market:c3', [{ show: 'night-market', cue: 'c3' }]],
    ['a:c1,b:c9', [{ show: 'a', cue: 'c1' }, { show: 'b', cue: 'c9' }]],
    ['a', [{ show: 'a', cue: '' }]],
    ['a:c1,,', [{ show: 'a', cue: 'c1' }]],
  ] as const) {
    assert.deepEqual(parseTrail(s), steps, String(s));
    if (s) assert.equal(formatTrail(parseTrail(s)), s.replace(/,+$/, ''));
  }
});

test('one show used twice: opened from each cue, the trail tells them apart', () => {
  const a = inside([], 'outer', 'c1');
  const b = inside([], 'outer', 'c2');
  assert.notEqual(formatTrail(a), formatTrail(b));
  const deep = inside(inside([], 'outer', 'c1'), 'middle', 'c7');
  assert.equal(formatTrail(deep), 'outer:c1,middle:c7');
  assert.deepEqual(outOf(deep), { show: 'middle', steps: [{ show: 'outer', cue: 'c1' }] });
  assert.deepEqual(outOf([]), null);
  assert.equal(opened(deep, 'inner'), 'outer', 'the warm button puts on the show the editor was opened for');
  assert.equal(opened([], 'inner'), 'inner');
});

test('the creation slot in a trail (review 2, M2): ":new" around a show, with and without its cue, and a saved show called "new"', () => {
  for (const steps of [[{ show: ':new', cue: 'c1' }], [{ show: ':new', cue: '' }], [{ show: 'new', cue: 'c2' }, { show: ':new', cue: 'c3' }]]) {
    assert.deepEqual(parseTrail(formatTrail(steps)), steps, formatTrail(steps));
  }
});
