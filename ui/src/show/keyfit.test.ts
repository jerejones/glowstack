// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { keyFit, wholeKey } from './keyfit.ts';

// The widths measured at 1440 x 900 at 100%: Lit, Not wired yet, and three of the site's conditions; the note; "2 more".
const five = [53, 249, 118, 130, 128];
const gap = 16;
const note = 444;
const more = 60;

test('the key on its one line: the note gives way first, then entries from the end, the rest behind one control', () => {
  for (const [name, entries, room, want] of [
    ['room for everything: no control', five, 1300, { shown: 5, note: true, more: false }],
    ['the five whole, the note behind the control (1440, its own line)', five, 1022, { shown: 5, note: false, more: true }],
    ['three entries and the control (1024, its own line)', five, 650, { shown: 3, note: false, more: true }],
    ['the commonest only', five, 140, { shown: 1, note: false, more: true }],
    ['not even the first: the control alone', five, 100, { shown: 0, note: false, more: true }],
    ['the two fixed entries and the note, whole', [53, 249], 800, { shown: 2, note: true, more: false }],
    ['nothing seen yet: the note alone', [], 500, { shown: 0, note: true, more: false }],
    ['exactly the room: it fits', [100], 100 + gap + note, { shown: 1, note: true, more: false }],
    ['a pixel short: the note goes behind the control', [100], 100 + gap + note - 1, { shown: 1, note: false, more: true }],
  ] as const) {
    assert.deepEqual(keyFit(entries, room, gap, note, more), want, name);
  }
});

test('the whole key, without the note, decides whether it goes beside the transport', () => {
  assert.equal(wholeKey(five, gap), 53 + 249 + 118 + 130 + 128 + 4 * gap);
  assert.equal(wholeKey([53], gap), 53);
  assert.equal(wholeKey([], gap), 0);
});
