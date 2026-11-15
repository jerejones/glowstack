// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitWait, waitForms } from './waitFit.ts';

test('FX2d, SC8: the note beside Brightness is the longest form that fits, never cut', () => {
  const forms = waitForms('100%');
  // Each form says both: what waits (the cool word) and what the house has, with its value.
  for (const f of forms) assert.match(f.house, /100%/);
  // At about 7 px a character, by the room the heading's line leaves.
  const room = (px: number) => (f: { cool: string; house: string }) => (f.cool.length + 3 + f.house.length) * 7 <= px;
  assert.deepEqual(fitWait(forms, room(200)), { cool: 'Waiting', house: '100% on the house' }, 'the whole form, at 100% text');
  assert.deepEqual(fitWait(forms, room(150)), { cool: 'Waiting', house: 'house 100%' }, 'shorter, at 130% text');
  assert.deepEqual(fitWait(forms, room(130)), { cool: 'Waits', house: 'house 100%' });
  assert.deepEqual(fitWait(forms, room(40)), { cool: 'Waits', house: 'house 100%' }, 'none fits: the shortest, which wraps');
});
