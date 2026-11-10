// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { clock, WORDS } from './words.ts';

test('a time of day reads the way the design writes it', () => {
  const at = (h: number, m: number) => new Date(2026, 10, 10, h, m).getTime();
  assert.equal(clock(at(21, 38)), '9:38 pm');
  assert.equal(clock(at(0, 5)), '12:05 am');
  assert.equal(clock(at(12, 0)), '12:00 pm');
  assert.equal(clock(at(9, 7)), '9:07 am');
  assert.equal(WORDS.lookedAt(at(21, 38)), 'This is how the house looked at 9:38 pm.');
});
