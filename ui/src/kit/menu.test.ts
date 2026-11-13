// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { menuOf } from './menu.ts';

test('an action that cannot be done now is disabled and says why; another says what it does, or nothing', () => {
  const m = menuOf([
    { id: 'off', label: 'Take off', disabled: 'Nothing is on here' },
    { id: 'save', label: 'Save as a look', says: 'Keeps it for later' },
    { id: 'rename', label: 'Rename' },
    { id: 'both', label: 'Edit', says: 'Opens it', disabled: 'Not while it plays' },
  ]);
  assert.deepEqual(m.menu.disabledKeys, ['off', 'both']);
  assert.deepEqual(m.items.map((i) => i.line), ['Nothing is on here', 'Keeps it for later', null, 'Not while it plays']);
});
