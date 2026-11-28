// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookupOf, type PlaceSet } from '../app/placeSet.ts';
import { SITE } from '../app/placeSet.test.ts';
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

// The house, top first, each on its house place (Eave 0-9, Ridge 10-19, Fence 20-29, Gate 30-39), and this screen's
// work: a new look, Spark trail, on Eave; the chosen row is Ember sweep (a), on Eave and Fence.
const around: Around = {
  house: [
    { id: 'a', name: 'Ember sweep', spans: [[0, 9], [20, 29]] },
    { id: 'b', name: 'Glitter', spans: [[10, 39]] },
    { id: 'c', name: 'Warm base', spans: [[0, 39]] },
  ],
  waiting: [{ name: 'Spark trail', edit: null, spans: [[0, 9]] }],
};
const EAVE = [[0, 9]] as const;
const FENCE = [[20, 29]] as const;

// What else is on a place, from the house's facts and this screen's own changes (review 1, M3; review 2, M1), never
// from the stack's drawing, which mixes an edit waiting into its house row: and never what shows once a look is
// taken off, which a dimmer at 0% or a look above can make dark.
test('onHere: the first look under it on the house, by the house, told apart from the changes waiting here', () => {
  const lighthouse = { id: 'd', name: 'Lighthouse sweep', spans: [[30, 39]] as [number, number][] };
  // Lighthouse sweep is on Gate on the house, under Ember sweep; this screen has moved it onto Eave (an edit), and
  // moved Warm base off Eave.
  const moved: Around = {
    house: [around.house[0]!, lighthouse, around.house[1]!, around.house[2]!],
    waiting: [...around.waiting, { name: 'Lighthouse sweep', edit: 'd', spans: [[0, 9]] }, { name: 'Warm base', edit: 'c', spans: [[10, 39]] }],
  };
  const table: [string, Around, string, readonly (readonly [number, number])[], ReturnType<typeof onHere>][] = [
    ['under it on the house: the first below that is on it (Glitter is not on Eave)', around, 'a', EAVE, { under: 'Warm base', waiting: [{ name: 'Spark trail', edit: false }] }],
    ['the first below on Fence', around, 'a', FENCE, { under: 'Glitter', waiting: [] }],
    ['a look above it is not under it', around, 'c', EAVE, { under: null, waiting: [{ name: 'Spark trail', edit: false }] }],
    [
      "a look moved here on this screen only is a change waiting, not the house's; a look moved away on this screen only is still under it on the house",
      moved, 'a', EAVE,
      { under: 'Warm base', waiting: [{ name: 'Spark trail', edit: false }, { name: 'Lighthouse sweep', edit: true }] },
    ],
    ["the row's own change is not another's", { house: around.house, waiting: [{ name: 'Ember sweep', edit: 'a', spans: [[0, 39]] }] }, 'a', EAVE, { under: 'Warm base', waiting: [] }],
    ['nothing else on it', { house: [around.house[0]!], waiting: [] }, 'a', EAVE, { under: null, waiting: [] }],
  ];
  for (const [what, ar, id, here, want] of table) assert.deepEqual(onHere(ar, id, here), want, what);
});

test('rowMenu: Take off here, Take off on a zone, Put back here on a gap, and Take off alone', () => {
  const base = { name: 'Ember sweep', rowKey: 'a', id: 'a', house: S(['eave', 'fence']), on: GAPPED, drawn: S(['eave', 'fence']), cols, look, around, site: SITE };
  const ids = (m: ReturnType<typeof rowMenu>) => m.items.map((i) => i.id);
  let m = rowMenu({ ...base, place: 'eave' });
  assert.equal(m.title, 'Ember sweep on Eave');
  assert.deepEqual(ids(m), ['takeOffHere', 'takeOff', 'why']);
  // FX2b, SB1: the item that acts on one place names it in its own label; "here" is never the whole of it.
  assert.equal(m.items[0]?.label, 'Take off on Eave');
  assert.equal(m.items[0]?.says, 'It stays on Fence. Under it on the house here: Warm base. Waiting on this screen here, not on the house: Spark trail. The house changes now.', 'a take-off says it acts now (SB20)');
  assert.equal(rowMenu({ ...base, place: 'eave', around: { ...around, waiting: [{ name: 'Glitter', edit: 'b', spans: [[0, 9]] }] } }).items[0]?.says, 'It stays on Fence. Under it on the house here: Warm base. Waiting on this screen here, not on the house: a change to Glitter. The house changes now.', 'a change to a house look, in words that say so');
  assert.equal(m.items[1]?.says, 'From Eave and Fence. The house changes now.');
  m = rowMenu({ ...base, place: 'ridge' });
  assert.deepEqual(ids(m), ['putBack', 'takeOff', 'why'], 'a gap');
  assert.equal(m.items[0]?.label, 'Put back on Ridge', 'putting back names the place too');
  assert.deepEqual(m.items[0]?.set, S(['eave', 'fence', 'ridge']));
  m = rowMenu({ ...base, place: 'shed' });
  assert.deepEqual(ids(m), ['takeOffOn', 'takeOff', 'why'], 'a zone it is partly on');
  assert.equal(m.items[0]?.label, 'Take off on Shed');
  assert.equal(m.items[0]?.says, 'It stays on Fence. The house changes now.');
  assert.deepEqual(ids(rowMenu({ ...base, place: 'gate' })), ['takeOff', 'why'], 'not on it');
  assert.deepEqual(ids(rowMenu({ ...base, place: 'all' })), ['takeOff', 'why'], 'Everything holds all of it');
  assert.deepEqual(ids(rowMenu({ ...base, house: S(['eave']), on: [true, false, false, false], drawn: S(['eave']), place: 'eave' })), ['takeOff', 'why'], 'on that place only');
  // FX2, S16: no place chosen, a look on more than one place offers the way to one place first; its second step lists
  // the look's places, each its own Take off saying where it stays. S1: the light path from every menu.
  m = rowMenu({ ...base, place: null });
  assert.equal(m.title, 'Ember sweep');
  assert.deepEqual(ids(m), ['onePlace', 'takeOff', 'why']);
  assert.equal(m.items[0]?.label, 'Take off on one place…');
  m = rowMenu({ ...base, place: null, onePlace: true });
  assert.equal(m.title, 'Take Ember sweep off one place');
  assert.deepEqual(m.items.map((i) => [i.id, i.label, i.says, i.place]), [
    ['takeOffHere', 'Take off on Eave', 'It stays on Fence. The house changes now.', 'eave'],
    ['takeOffHere', 'Take off on Fence', 'It stays on Eave. The house changes now.', 'fence'],
  ]);
  assert.deepEqual(ids(rowMenu({ ...base, house: S(['eave']), on: [true, false, false, false], drawn: S(['eave']), place: null })), ['takeOff', 'why'], 'on one place only: nothing to choose');
});

// FX2b, SB1: one function writes every one-place item's label; none is "here" alone.
test('onePlaceLabel: an item that acts on one place names the place', async () => {
  const { onePlaceLabel } = await import('./row.ts');
  assert.equal(onePlaceLabel('takeOff', 'Shed eave'), 'Take off on Shed eave');
  assert.equal(onePlaceLabel('putBack', 'Ridge'), 'Put back on Ridge');
  const all = [rowMenu({ name: 'Ember sweep', rowKey: 'a', id: 'a', house: S(['eave', 'fence']), on: GAPPED, drawn: S(['eave', 'fence']), cols, look, around, site: SITE, place: 'eave' }), rowMenu({ name: 'Ember sweep', rowKey: 'a', id: 'a', house: S(['eave', 'fence']), on: GAPPED, drawn: S(['eave', 'fence']), cols, look, around, site: SITE, place: 'ridge' })];
  for (const m of all) for (const i of m.items) assert.ok(!/\bhere\b/.test(i.label), `no label is "here": ${i.label}`);
});
