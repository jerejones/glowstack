// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { cx } from './cx.ts';

test('cx joins what is there and skips the rest', () => {
  assert.equal(cx('a', undefined, false, null, '', 'b'), 'a b');
  assert.equal(cx(), '');
});
