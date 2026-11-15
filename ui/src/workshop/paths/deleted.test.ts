// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import assert from 'node:assert/strict';
import test from 'node:test';
import type { UndoOf } from '../../api/types.gen.ts';
import { afterDelete, deletedNotice, goneSays, UNDO_WHERE } from './deleted.ts';

const mine = (id: string, deleted = true): UndoOf => ({ kind: 'travel', id, name: id === 'drift' ? 'Drift' : 'Fan', deleted });

// FX5a review 2: the panel for a path not in the list is a function of what the server says now: this screen's Undo
// offer, and whether this screen's delete of the path is unanswered. Each row is a state the reviewer's orders reach,
// as it stands; the history that led there changes nothing.
test('FX5a review 2: what the panel says of a path not saved, from the offer and an unanswered delete only', () => {
  for (const [name, offer, asked, want] of [
    ['this screen deleted it (answer first, list first, an answer lost and the link back: the offer is the deletion)', mine('drift'), null, 'yours'],
    ['its delete is out and the list already lacks it', null, 'Drift', 'asked'],
    ['its delete is out, and its Undo offer is already that deletion: the offer speaks', mine('drift'), 'Drift', 'yours'],
    ['another screen won while this screen\'s delete was out, now refused: nothing known', null, null, 'missing'],
    ['Undo before the answer: the offer is no longer the deletion', mine('drift', false), null, 'missing'],
    ['two deletes, the second answered: the offer is the second path\'s', mine('fan'), null, 'missing'],
    ['another screen\'s Undo, or a later change of this screen\'s', null, null, 'missing'],
    ['a reload', null, null, 'missing'],
  ] as [string, UndoOf | null, string | null, string][]) {
    const says = goneSays('drift', offer, asked);
    assert.equal(says.kind, want, name);
    assert.ok(!/another screen|never saved/.test(`${says.title} ${says.line} ${says.undo ?? ''}`), `${name}: no sentence says another screen deleted it`);
  }
  assert.deepEqual(goneSays('drift', mine('drift'), null), { kind: 'yours', title: 'Drift', line: 'You deleted Drift on this screen.', undo: UNDO_WHERE });
  // Unanswered, it says only what is so: no "you deleted", no Undo.
  assert.deepEqual(goneSays('drift', null, 'Drift'), { kind: 'asked', title: 'Drift', line: 'This screen asked to delete Drift, and Glowstack has not answered yet.', undo: null });
  assert.deepEqual(goneSays('drift', null, null), { kind: 'missing', title: 'Not saved', line: 'No saved path is at this address.', undo: null });
});

test('FX5a review 2: the notice over a neighbor is there while the offer is a deletion of a path not in the list', () => {
  assert.equal(deletedNotice(mine('drift'), ['fan'], 'fan'), `Drift deleted. ${UNDO_WHERE}`);
  assert.equal(deletedNotice(mine('drift'), ['fan'], null), `Drift deleted. ${UNDO_WHERE}`, 'over the empty list too');
  assert.equal(deletedNotice(mine('drift'), ['drift', 'fan'], 'fan'), null, 'the path is back (an Undo elsewhere): no notice');
  assert.equal(deletedNotice(mine('drift', false), ['fan'], 'fan'), null, 'the offer is not a deletion');
  assert.equal(deletedNotice(null, ['fan'], 'fan'), null, 'no offer');
  assert.equal(deletedNotice(mine('drift'), ['fan'], 'drift'), null, 'at its own address the panel says it');
});

// Rule 5: a completion never moves a person who has moved on, and never to a path deleted since.
test('FX5a review 2: after a delete\'s answer, a neighbor only while the page is still at its address, from the list as it is then', () => {
  const pressed = ['a', 'b', 'c', 'd'];
  const b: UndoOf = { kind: 'travel', id: 'b', name: 'B', deleted: true };
  for (const [name, at, offer, now, want] of [
    ['still at it: the next', 'b', b, ['a', 'c', 'd'], 'workshop/travel?path=c'],
    ['the next deleted since: the one after it', 'b', b, ['a', 'd'], 'workshop/travel?path=d'],
    ['all after it deleted since: the one before', 'b', b, ['a'], 'workshop/travel?path=a'],
    ['the only one: the empty list', 'b', b, [], 'workshop/travel'],
    ['moved on to another path (a second delete chose it)', 'c', b, ['a', 'c', 'd'], null],
    ['moved on to another Workshop page', null, b, ['a', 'c', 'd'], null],
    ['the list still has it (the old document): never it', 'b', b, ['a', 'b', 'c'], 'workshop/travel?path=c'],
    ['an Undo before the answer: the offer is no longer the deletion', 'b', { ...b, deleted: false }, ['a', 'b', 'c'], null],
    ['a later step of this screen\'s', 'b', { ...b, id: 'z' }, ['a', 'c'], null],
    ['no offer (the answer\'s state not here)', 'b', null, ['a', 'c'], null],
  ] as [string, string | null, UndoOf | null, string[], string | null][]) {
    assert.equal(afterDelete('b', at, offer, pressed, now), want, name);
  }
});
