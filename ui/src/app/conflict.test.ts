// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settleCommand } from './conflict.ts';

test('Put mine back and Keep theirs name the conflict shown at the press (decision 19; WP6 review 1, R2)', () => {
  assert.deepEqual(settleCommand('7', 'mine', { version: 's3.abc' }), { look: '7', keep: 'mine', expect: 's3.abc' });
  assert.deepEqual(settleCommand('7', 'theirs', { version: 's4.def' }), { look: '7', keep: 'theirs', expect: 's4.def' });
});
