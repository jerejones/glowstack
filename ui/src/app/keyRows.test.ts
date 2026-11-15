// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { fixedKey, keyBreaks } from './keyRows.ts';

test('the key\'s rows: none alone on a line (FX1, D37)', () => {
  const rows = (n: number) => {
    const at = [0, ...keyBreaks(n), n];
    return at.slice(1).map((x, i) => x - (at[i] as number));
  };
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(rows), [[1], [2], [3], [2, 2], [3, 2], [3, 3], [3, 2, 2]]);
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
