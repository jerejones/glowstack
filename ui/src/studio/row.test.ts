// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookupOf, type PlaceSet } from './placeSet.ts';
import { SITE } from './placeSet.test.ts';
import { endSet, moved, placeStep, rowMenu, onHere, snap, stepEnd, stops, type Around } from './row.ts';

const look = lookupOf(SITE);
const cols = [{ place: 'eave' }, { place: 'ridge' }, { place: 'fence' }, { place: 'gate' }];
const S = (targets: string[], except: string[] = []): PlaceSet => ({ targets, except });
// A bar with a gap: on Eave and Fence, not Ridge (between them), not Gate.
const GAPPED = [true, false, true, false];

test('stops: outward anywhere, inward only on the places of the bar, never past the other end', () => {
  assert.deepEqual(stops(GAPPED, 'left'), [0, 2]);
  assert.deepEqual(stops(GAPPED, 'right'), [0, 2, 3]);
  assert.deepEqual(stops([false, true, true, false], 'left'), [0, 1, 2]);
  assert.deepEqual(stops([false, false, false, false], 'left'), []);
});

test('snap: on a gap inward the end goes on to the next place the look is on', () => {
  assert.equal(snap([0, 2], 1, 'left'), 2); // the left end pushed in onto the gap: on to Fence
  assert.equal(snap([0, 2, 3], 1, 'right'), 0); // the right end pushed in onto the gap: back to Eave
  assert.equal(snap([0, 2], 9, 'left'), 2); // past the other end: it stays at it
  assert.equal(snap([1, 2], 0, 'left'), 1);
});

test('stepEnd: a key moves a handle one stop', () => {
  assert.equal(stepEnd([0, 2, 3], 2, 1), 3);
  assert.equal(stepEnd([0, 2, 3], 2, -1), 0);
  assert.equal(stepEnd([0, 2, 3], 3, 1), null);
});

test('moved: the old bar with one end moved, its gaps kept', () => {
  assert.deepEqual(moved(GAPPED, 'right', 3), [true, false, true, true]); // pulled out over Gate
  assert.deepEqual(moved(GAPPED, 'left', 2), [false, false, true, false]); // pushed in past the gap
  assert.deepEqual(moved([false, false, true, false], 'left', 0), [true, true, true, false]); // pulled out: filled
});

test('endSet: an end out and back changes nothing; in, out and across a gap make the set the bar shows', () => {
  const set = S(['eave', 'fence']);
  assert.equal(endSet(set, cols, GAPPED, 'right', 2, look), null, 'back where it began');
  assert.deepEqual(endSet(set, cols, GAPPED, 'right', 3, look), S(['eave', 'fence', 'gate']));
  assert.deepEqual(endSet(set, cols, GAPPED, 'left', 2, look), S(['fence']));
  assert.deepEqual(endSet(S(['all'], ['gate']), cols, [true, true, true, false], 'right', 1, look), S(['all'], ['gate', 'fence']));
  assert.deepEqual(endSet(S(['all'], ['yard']), cols, [true, true, false, false], 'right', 2, look), S(['all'], ['gate']));
});

test('placeStep: along the places and gaps of the bar; none chosen goes to an end; outside it, the nearest on that side', () => {
  assert.equal(placeStep(GAPPED, [], 1), 0);
  assert.equal(placeStep(GAPPED, [], -1), 2);
  assert.equal(placeStep(GAPPED, [0], 1), 1, 'onto the gap');
  assert.equal(placeStep(GAPPED, [2], 1), null, 'the last place of the bar');
  assert.equal(placeStep([false, false, true, true], [0], 1), 2, 'from outside it, the nearest of the bar');
  assert.equal(placeStep([true, true, false, false], [2, 3], -1), 1, 'a zone chosen: from its first column');
});

// This screen's try-on (a private row, Spark trail) above the house's three; the chosen row is Ember sweep.
const around: Around = {
  rows: [
    { key: 't1', name: 'Spark trail', section: 'try', cells: [{ mark: 'lit', part: false }, { mark: 'empty', part: false }, { mark: 'empty', part: false }, { mark: 'empty', part: false }] },
    { key: 'a', name: 'Ember sweep', section: 'house', cells: [{ mark: 'lit', part: false }, { mark: 'gap', part: false }, { mark: 'lit', part: false }, { mark: 'empty', part: false }] },
    { key: 'b', name: 'Glitter', section: 'house', cells: [{ mark: 'empty', part: false }, { mark: 'lit', part: false }, { mark: 'lit', part: false }, { mark: 'lit', part: false }] },
    { key: 'c', name: 'Warm base', section: 'house', cells: [{ mark: 'covered', part: false }, { mark: 'lit', part: false }, { mark: 'covered', part: false }, { mark: 'lit', part: false }] },
  ],
};

// What else is on a column, as the stack has it (decision 20; review 1, M3): never what shows once a look is taken
// off, which a dimmer at 0% or a look above can make dark.
test('onHere: the first look under it on the house, told apart from what waits on this screen', () => {
  const table: [string, Around, string, number[], { under: string | null; waiting: string[] }][] = [
    ['under it on the house: the first below that is on the column (Glitter is not on column 0)', around, 'a', [0], { under: 'Warm base', waiting: ['Spark trail'] }],
    ['the first below on column 2, see-through or not', around, 'a', [2], { under: 'Glitter', waiting: [] }],
    ['a look above it is not under it', around, 'c', [0], { under: null, waiting: ['Spark trail'] }],
    ['a private row is never named as on the house, ghost cells included', { rows: [{ ...around.rows[0]!, cells: [{ mark: 'ghost', part: false }] }, around.rows[1]!] }, 'a', [0], { under: null, waiting: ['Spark trail'] }],
    ['nothing else on it', { rows: [around.rows[1]!] }, 'a', [0], { under: null, waiting: [] }],
  ];
  for (const [what, ar, key, cols, want] of table) assert.deepEqual(onHere(ar, key, cols), want, what);
});

test('rowMenu: Take off here, Take off on a zone, Put back here on a gap, and Take off alone', () => {
  const base = { name: 'Ember sweep', rowKey: 'a', house: S(['eave', 'fence']), on: GAPPED, drawn: S(['eave', 'fence']), cols, look, around, site: SITE };
  const ids = (m: ReturnType<typeof rowMenu>) => m.items.map((i) => i.id);
  let m = rowMenu({ ...base, place: 'eave' });
  assert.equal(m.title, 'Ember sweep on Eave');
  assert.deepEqual(ids(m), ['takeOffHere', 'takeOff']);
  assert.equal(m.items[0]?.says, 'It stays on Fence. Under it on the house here: Warm base. Waiting on this screen here, not on the house: Spark trail.');
  assert.equal(m.items[1]?.says, 'From Eave and Fence');
  m = rowMenu({ ...base, place: 'ridge' });
  assert.deepEqual(ids(m), ['putBack', 'takeOff'], 'a gap');
  assert.deepEqual(m.items[0]?.set, S(['eave', 'fence', 'ridge']));
  m = rowMenu({ ...base, place: 'shed' });
  assert.deepEqual(ids(m), ['takeOffOn', 'takeOff'], 'a zone it is partly on');
  assert.equal(m.items[0]?.label, 'Take off on Shed');
  assert.equal(m.items[0]?.says, 'It stays on Fence.');
  assert.deepEqual(ids(rowMenu({ ...base, place: 'gate' })), ['takeOff'], 'not on it');
  assert.deepEqual(ids(rowMenu({ ...base, place: 'all' })), ['takeOff'], 'Everything holds all of it');
  assert.deepEqual(ids(rowMenu({ ...base, house: S(['eave']), on: [true, false, false, false], drawn: S(['eave']), place: 'eave' })), ['takeOff'], 'on that place only');
  m = rowMenu({ ...base, place: null });
  assert.equal(m.title, 'Ember sweep');
  assert.deepEqual(ids(m), ['takeOff']);
});
