// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { CUT_LEAST, middleCut } from './cut.ts';

test('a label is cut in its middle, its start and its end kept, with one ellipsis', () => {
  const words = 'Undo: the gap from the porch corner to the north fence posts';
  assert.equal(middleCut(words, 100), words);
  assert.equal(middleCut(words, words.length), words);
  const cut = middleCut(words, 20);
  assert.equal(cut, 'Undo: the…ence posts');
  assert.equal(cut.split('…').length, 2);
  assert.ok(words.startsWith(cut.split('…')[0]!) && words.endsWith(cut.split('…')[1]!));
});

test('a cut keeps at least CUT_LEAST characters, and never cuts a label that short', () => {
  assert.equal(middleCut('Undo: the porch', 2).replace('…', '').length, CUT_LEAST);
  assert.equal(middleCut('Undo it', 2), 'Undo it');
});
