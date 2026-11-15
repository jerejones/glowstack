// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { sheetEdge } from './sheetEdge.ts';

test("a sheet's top edge covers the Undo and Redo rows behind it or clears them, never cuts them (FX1c, PT31)", () => {
  const rows = { top: 140, bottom: 260 };
  assert.equal(sheetEdge({ top: 400, growable: 300, rows: null }), null, 'no rows showing');
  assert.equal(sheetEdge({ top: 100, growable: 0, rows }), null, 'covers them');
  assert.equal(sheetEdge({ top: 300, growable: 0, rows }), null, 'clears them');
  assert.deepEqual(sheetEdge({ top: 200, growable: 100, rows }), { grow: 68 }, 'across them: it grows to 8 px above their top');
  assert.deepEqual(sheetEdge({ top: 200, growable: 40, rows }), { shrink: 68 }, 'it cannot grow that far: held short to 8 px under their bottom');
  assert.deepEqual(sheetEdge({ top: 135, growable: 2, rows }), { shrink: 133 }, 'within the gap above them, it cannot rise: it clears them');
});
