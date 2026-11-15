// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { fixedKey, keyBreaks } from './keyRows.ts';

// The rows' lengths, from where they break.
const rows = (widths: number[], room: number, gap = 16) => {
  const at = [0, ...keyBreaks(widths, room, gap), widths.length];
  return at.slice(1).map((x, i) => x - (at[i] as number));
};

test('the key is one line of whole entries while they fit, and wraps as whole entries, none alone (FX1c, PT2; FX1 review 1, S1)', () => {
  // Two or three entries in a phone's 358 px: one line.
  assert.deepEqual(rows([60, 60], 358), [2]);
  assert.deepEqual(rows([60, 60, 140], 358), [3]);
  // Three that do not fit one line: two and one is all there is, so the one alone is allowed, as even as it can be.
  assert.deepEqual(rows([150, 150, 150], 358), [2, 1]);
  // Four that do not fit one line: two and two, never three and one.
  assert.deepEqual(rows([100, 60, 120, 120], 358), [2, 2]);
  // Six (the longest a house shows): three rows when two do not fit, none alone.
  assert.deepEqual(rows([60, 60, 130, 130, 140, 140], 358), [2, 2, 2]);
  assert.deepEqual(rows([60, 60, 100, 100, 110, 90], 358), [3, 3]);
  // Most even: a split whose longest row is shorter wins over one that packs the first row full.
  assert.deepEqual(rows([80, 80, 80, 80, 80], 358), [3, 2]);
  // At a desk's width, one line.
  assert.deepEqual(rows([60, 60, 130, 130, 140, 140, 160], 1200), [7]);
  // An entry wider than the room has a row of its own, whole.
  assert.deepEqual(rows([400, 60, 60], 358), [1, 2]);
  assert.deepEqual(rows([60], 10), [1]);
});

test("the show editor's key: two items in fixed places, then the site's conditions, never what is lit now (FX4, T28)", () => {
  const two = ['lit', 'tried_on'] as const;
  for (const [name, seen, want] of [
    ['nothing drawn yet', [], ['lit', 'tried_on']],
    ['a quiet moment: nothing lit', ['off', 'not_wired'], ['lit', 'tried_on']],
    ['mid-play: lit, tried on, off', ['lit', 'tried_on', 'off'], ['lit', 'tried_on']],
    ["the site's conditions, in order", ['unanswered', 'lit', 'repair'], ['lit', 'tried_on', 'repair', 'unanswered']],
    ['all three', ['replace', 'repair', 'unanswered'], ['lit', 'tried_on', 'repair', 'replace', 'unanswered']],
  ] as const) {
    assert.deepEqual(fixedKey(two, seen), want, name);
  }
});
