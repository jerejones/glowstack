// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import assert from 'node:assert/strict';
import test from 'node:test';
import { deleted, deletedWords, goneSays, goneWhy, UNDO_WHERE } from './deleted.ts';

// FX5a, WR6: which sentence the panel of a path that is not saved shows is decided once, from what this screen did.
test('FX5a, WR6: deleted here, deleted elsewhere, never saved, and deleted here with a move not saved, each in its own words', () => {
  assert.deepEqual([goneWhy(true, true), goneWhy(true, false), goneWhy(false, true), goneWhy(false, false)], ['here', 'here', 'elsewhere', 'never']);
  for (const [why, name, moved, want] of [
    ['here', 'Spare sweep', false, { title: 'Spare sweep', line: 'You deleted Spare sweep on this screen.', undo: UNDO_WHERE }],
    ['elsewhere', null, false, { title: 'Deleted', line: 'This path was deleted on another screen.', undo: 'Undo on the screen that deleted it brings it back.' }],
    ['never', null, false, { title: 'Not saved', line: 'No saved path is at this address.', undo: null }],
    // A move of it this screen has not saved: the move's offer follows (review 1, M4), and no Undo line stands in for it.
    ['here', 'Spare sweep', true, { title: 'Spare sweep', line: 'You deleted Spare sweep on this screen.', undo: null }],
  ] as const) assert.deepEqual(goneSays(why, name, moved), want, `${why}, moved ${moved}`);
  // Nothing said of a delete made here names another screen or "never saved".
  for (const moved of [false, true]) assert.ok(!/another screen|never saved/.test(Object.values(goneSays('here', 'Spare sweep', moved)).join(' ')));
  assert.equal(deletedWords('Spare sweep'), 'Spare sweep deleted. Undo, at the top of the page, brings it back.');
});

test('FX5a, WR6: the store keeps what this screen deleted and saw; the line ends at the next change, or the path comes back', () => {
  deleted.reset();
  deleted.saw(['a', 'b']);
  assert.deepEqual([deleted.why('a'), deleted.why('z')], ['elsewhere', 'never']);
  deleted.note('a', 'Path A', 'b');
  assert.equal(deleted.why('a'), 'here');
  assert.equal(deleted.settle('b 1'), 'kept', 'the list once the delete shows');
  assert.equal(deleted.settle('b 1'), 'kept', 'the same list: the line stays');
  assert.equal(deleted.settle('a 1\nb 1'), 'back', 'an Undo brings it back');
  assert.equal(deleted.last(), null);
  assert.equal(deleted.why('a'), 'elsewhere', 'back: no longer this screen\'s delete');
  deleted.note('b', 'Path B', null);
  deleted.settle('');
  assert.equal(deleted.settle('c 1'), 'ended', 'another change: the line ends');
  deleted.reset();
});
