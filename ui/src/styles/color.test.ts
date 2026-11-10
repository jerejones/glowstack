// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { cssColor, parseColor } from './color.ts';

test('cssColor writes a data color as CSS that parseColor reads back', () => {
  assert.equal(cssColor(255, 217, 168), 'rgb(255 217 168)');
  assert.equal(cssColor(300, -4, 12.6), 'rgb(255 0 13)');
  assert.equal(cssColor(10, 9, 8, 0.5), 'rgb(10 9 8 / 0.5)');
  assert.deepEqual(parseColor(cssColor(10, 9, 8, 0.5)), { r: 10, g: 9, b: 8, a: 0.5 });
});
