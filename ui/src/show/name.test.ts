// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { nameSays, nextFree, unnamed, NAME_WORDS as W } from './name.ts';

const taken = ['Kites', 'Kites 2', 'Copper kettle'];

test('what the show\'s Name field says (FX4b, TB20, TB15)', () => {
  for (const [name, input, want] of [
    ['empty: refused, in words', { name: '  ', source: 'saved', asked: false, taken }, { line: W.blank, offer: null }],
    ['the placeholder, never changed, not yet asked: nothing', { name: 'New show', source: 'new', asked: false, taken }, { line: null, offer: null }],
    ['the placeholder, asked once by Save: a line to name it', { name: 'New show', source: 'new', asked: true, taken }, { line: W.nameIt, offer: null }],
    ['a name another show or look has: said, with the next free number', { name: 'Kites', source: 'new', asked: false, taken }, { line: W.inUse('Kites'), offer: 'Kites 3' }],
    ['the same, whatever its case and spaces', { name: ' copper KETTLE ', source: 'saved', asked: false, taken }, { line: W.inUse('copper KETTLE'), offer: 'copper KETTLE 2' }],
    ['its own name (never in taken): nothing', { name: 'Lamp parade', source: 'saved', asked: false, taken }, { line: null, offer: null }],
    ['a fresh name: nothing', { name: 'Paper owls', source: 'new', asked: true, taken }, { line: null, offer: null }],
    ['"New show" on a saved show is a name like any other', { name: 'New show', source: 'saved', asked: false, taken }, { line: null, offer: null }],
  ] as const) assert.deepEqual(nameSays(input), want, name);
});

test('the next free name, and whose first Save asks (FX4b, TB15, TB20)', () => {
  assert.equal(nextFree('Kites', taken), 'Kites 3');
  assert.equal(nextFree('Kites 2', taken), 'Kites 3', 'a number already there is replaced, not added to');
  assert.equal(nextFree('Orchard', taken), 'Orchard 2');
  assert.deepEqual([unnamed({ name: 'New show', source: 'new' }), unnamed({ name: 'Kites', source: 'new' }), unnamed({ name: 'New show', source: 'saved' })], [true, false, false]);
});
