// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backTo, seen, type Origin } from './tryFrom.ts';

const none: Origin = { from: null, mark: undefined, was: false };

test('FX2c review 1, M1 and M2: a try-on takes its origin from the start that began it, keeps it while it waits, and loses it as it goes', () => {
  // Begun on the shows: the mark, then the try-on seen waiting.
  const begun = seen({ ...none, mark: 'shows' }, true);
  assert.deepEqual(begun, { from: 'shows', mark: undefined, was: true });
  // Its panels and the address move, another look is added: it still waits, the origin stays.
  assert.equal(seen(begun, true), begun);
  // Not yet known (a link lost and coming back) changes nothing.
  assert.equal(seen(begun, undefined), begun);
  // Put on or discarded: it goes with it.
  const gone = seen(begun, false);
  assert.equal(gone.from, null);
  // The next one, begun from All: none, though the last was the shows (All after Shows).
  assert.equal(seen({ ...gone, mark: null }, true).from, null);
  // One begun with no start of this panel's (the command bar's, a first change on the house, another tab): none.
  assert.equal(seen(gone, true).from, null);
});

test('FX2c review 1, M2: the tab as it is loaded: a live try-on keeps what the tab had; with none, an origin is dropped', () => {
  const loaded: Origin = { from: 'shows', mark: undefined, was: undefined };
  assert.equal(seen(loaded, undefined), loaded, 'not yet known');
  assert.deepEqual(seen(loaded, true), { from: 'shows', mark: undefined, was: true }, 'a reload of a live try-on');
  const empty = seen(loaded, false);
  assert.deepEqual(empty, { from: null, mark: undefined, was: false }, 'nothing waits: nothing to go back for');
  // A start then begun from All is from nowhere.
  assert.equal(seen({ ...empty, mark: null }, true).from, null);
});

test('FX2c, TB10: Discard and Escape go back to Looks on the shows, keeping a chosen place; otherwise as before', () => {
  assert.equal(backTo('shows', ['try'], null), 'looks?only=shows');
  assert.equal(backTo('shows', ['try', 'time'], null), 'looks?only=shows');
  assert.equal(backTo('shows', ['looks'], 'porch'), 'looks?for=porch&only=shows');
  assert.equal(backTo(null, ['try'], null), '');
  assert.equal(backTo(null, ['try', 'time'], null), null);
  assert.equal(backTo(null, ['looks'], 'porch'), null);
});
