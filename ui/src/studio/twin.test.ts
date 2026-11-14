// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publish, shownOf } from './twin.ts';

test('twin: the control not held draws what the held one holds, and its own once the press ends', () => {
  assert.equal(shownOf('look-a', 'row', 40), 40, 'nothing held: its own');
  publish('look-a', 'panel', 72);
  assert.equal(shownOf('look-a', 'row', 40), 72, 'the panel held: the row draws it');
  assert.equal(shownOf('look-a', 'panel', 72), 72);
  assert.equal(shownOf('look-b', 'row', 10), 10, 'another look is its own');
  publish('look-a', 'row', null);
  assert.equal(shownOf('look-a', 'row', 40), 72, 'a control that holds nothing cannot let go of another\'s');
  publish('look-a', 'panel', null);
  assert.equal(shownOf('look-a', 'row', 40), 40, 'let go: its own again');
});
