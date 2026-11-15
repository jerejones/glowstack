// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import assert from 'node:assert/strict';
import test from 'node:test';
import { afterDelete, deleted, deletedWords, goneSays, goneWhy, UNDO_WAITS, UNDO_WHERE } from './deleted.ts';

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

// FX5a review 1, M1: the store over the orders a delete's answer, a refusal and the list's publication can come in.
test('FX5a review 1, M1: a delete is this screen\'s from its press, whatever comes first; a path seen saved again has no provenance', () => {
  const both = 'a 1\nb 1';
  const onlyB = 'b 1';
  type Step = ['press'] | ['answer', boolean] | ['list', string];
  for (const [name, steps, want] of [
    ['answer first, then the list', [['list', both], ['press'], ['answer', true], ['list', onlyB]], { why: 'here', last: true }],
    ['the list first, then the answer', [['list', both], ['press'], ['list', onlyB]], { why: 'here', last: false, sent: true }],
    ['the list first, answered after', [['list', both], ['press'], ['list', onlyB], ['answer', true]], { why: 'here', last: true }],
    ['refused', [['list', both], ['press'], ['answer', false]], { why: 'elsewhere', last: false }],
    ['refused after the list showed it gone (another screen deleted it)', [['list', both], ['press'], ['list', onlyB], ['answer', false]], { why: 'elsewhere', last: false }],
    ['an unrelated change between, then restored, then deleted elsewhere', [['list', both], ['press'], ['answer', true], ['list', onlyB], ['list', 'b 2'], ['list', 'a 2\nb 2'], ['list', 'b 2']], { why: 'elsewhere', last: false }],
    ['restored by an Undo while the line stands', [['list', both], ['press'], ['answer', true], ['list', onlyB], ['list', 'a 2\nb 1']], { why: 'elsewhere', last: false }],
    ['never seen saved here', [['list', onlyB]], { why: 'never', last: false }],
  ] as [string, Step[], { why: string; last: boolean; sent?: boolean }][]) {
    deleted.reset();
    for (const st of steps) {
      if (st[0] === 'press') deleted.press('a', 'Path A');
      else if (st[0] === 'answer') deleted.answer('a', st[1], 'b');
      else {
        // As the page reads a published list: what it sees saved, then whether the line stands.
        const list = st[1];
        deleted.saw(list.split('\n').map((r) => r.split(' ')[0]!));
        deleted.settle(list);
      }
    }
    assert.equal(deleted.why('a'), want.why, `${name}: why`);
    assert.equal(deleted.last() !== null, want.last, `${name}: the line above the panel`);
    assert.equal(deleted.sent('a'), !!want.sent, `${name}: still unanswered`);
  }
  // While a delete made here is unanswered, the panel says this screen deleted it, and that Undo comes with the answer.
  assert.deepEqual(goneSays('here', 'Path A', false, true), { title: 'Path A', line: 'You deleted Path A on this screen.', undo: UNDO_WAITS });
  deleted.reset();
});

// FX5a review 1, M1: where the page goes after a delete made here: never the deleted address.
test('FX5a review 1, M1: after a delete, the next path, else the one before, else the empty list', () => {
  assert.deepEqual(afterDelete(['a', 'b', 'c'], 'b'), { to: 'c', address: 'workshop/travel?path=c' });
  assert.deepEqual(afterDelete(['a', 'b', 'c'], 'c'), { to: 'b', address: 'workshop/travel?path=b' });
  assert.deepEqual(afterDelete(['a'], 'a'), { to: null, address: 'workshop/travel' }, 'the only path: the empty list');
});
