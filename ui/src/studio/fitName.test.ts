// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cutMiddle } from './fitName.ts';

test('FX2d: a name is cut in its middle, by whole words, to fit', () => {
  const room = (n: number) => (t: string) => t.length <= n;
  const name = 'Lantern walk past the old mill race';
  assert.equal(cutMiddle(name, room(40)), name, 'it fits: whole');
  assert.equal(cutMiddle(name, room(30)), 'Lantern walk past … mill race');
  assert.equal(cutMiddle(name, room(22)), 'Lantern walk … race');
  assert.equal(cutMiddle(name, room(16)), 'Lantern … race');
  assert.equal(cutMiddle(name, room(10)), 'Lantern …', 'two words do not fit: the first and the cut');
  assert.equal(cutMiddle('Windmill', room(5)), 'Wind…', 'one word longer than the room: its letters');
  // No cut falls inside a word while whole words fit.
  for (const n of [14, 18, 25, 33]) {
    const out = cutMiddle(name, room(n));
    for (const w of out.split(' ')) assert.ok(w === '…' || name.split(' ').includes(w), `${n}: "${out}" keeps whole words`);
  }
});
