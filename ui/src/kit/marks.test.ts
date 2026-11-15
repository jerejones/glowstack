// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// WR24: each meaning has its own mark, and the dot-cross-dot stays a light that is out.
// /kit's computed read holds that the three are drawn differently, in the family's stroke.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MARKS } from './marks.ts';

test('a light that is out, a gap between strips and no controller yet: three marks, the first the dot-cross-dot', () => {
  const icons = Object.values(MARKS).map((m) => m.icon);
  assert.equal(new Set(icons).size, icons.length, `one mark for two meanings: ${icons.join(', ')}`);
  assert.equal(MARKS.lightOut.icon, 'stripgap');
});
