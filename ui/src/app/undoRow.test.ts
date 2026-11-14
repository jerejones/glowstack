// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { rowWanted } from './undoRow.ts';

test('the Undo row is wanted for a step, a restart, or a redo with no undo left (FX1b review 1, M4)', () => {
  assert.equal(rowWanted({ text: null, restarted: false }, null), false, 'nothing to say');
  assert.equal(rowWanted({ text: 'Solid put on', restarted: false }, null), true);
  assert.equal(rowWanted({ text: null, restarted: true }, null), true);
  assert.equal(rowWanted({ text: null, restarted: false }, 'Solid put on'), true, 'the only step undone: Redo is offered');
});
