// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chosenPlace, holders, parentOfChosen, placeRows, placeSub } from './places.ts';

const place = (id: string, name: string, lights: number, spans: [number, number][], more: object = {}) => ({
  id, name, lights, spans, strips: [] as number[], partial: null, zones: null, ...more,
});
const strip = (name: string, first: number, last: number, condition: 'working' | 'not_wired' | 'repair' | 'replace') => ({ id: name.toLowerCase(), name, first, last, lights: last - first + 1, condition });

const SITE = {
  places: [
    place('all', 'Everything', 100, [[0, 99]], { everything: true }),
    place('fence', 'Fence', 60, [[0, 59]], { zone: 'z1' }),
    place('eave', 'Shed eave', 20, [[0, 19]], { zone: 'z1', strips: [0] }),
    place('upper', 'Loft eave', 40, [[20, 59]], { zone: 'z1', strips: [1] }),
    place('yard', 'Yard', 40, [[60, 99]], { zone: 'z2', strips: [2, 3] }),
  ],
  zones: [
    { id: 'z1', name: 'Fence', place: 'fence', strips: null, columns: null },
    { id: 'z2', name: 'Yard', place: 'yard', strips: null, columns: null },
  ],
  strips: [strip('Eave', 0, 19, 'working'), strip('Upper', 20, 59, 'not_wired'), strip('Gate', 60, 79, 'repair'), strip('Arch', 80, 99, 'replace')],
} as never;

const look = (id: string, name: string) => ({ id, name, look: name.toLowerCase().replace(/ /g, '-') });
const looks = { looks: [look('1', 'Tide breath')], places: ['all', 'fence', 'eave', 'upper', 'yard'].map((id) => ({ id, looks: ['1'], whole: true })) } as never;

test('Everything, then each zone with its places under it', () => {
  const rows = placeRows(SITE, looks);
  assert.deepEqual(rows.map((r) => `${'  '.repeat(r.depth)}${r.name}`), ['Everything', 'Fence', '  Shed eave', '  Loft eave', 'Yard']);
  const fence = rows[1]!;
  assert.equal(placeSub(fence, false), '2 places · 60 lights · Tide breath');
  assert.equal(placeSub(rows[2]!, false), '20 lights · Tide breath');
  assert.equal(placeSub(rows[3]!, false), 'Not wired yet · 40 lights');
});

test('a row names one look only when it shows on all of the place: else on part, or how many (FX1, D2)', () => {
  // White on the shed eave only; Tide breath on the yard under nothing: as the server's house.places says.
  const house = {
    looks: [look('w', 'White'), look('t', 'Tide breath')],
    places: [
      { id: 'all', looks: ['w', 't'], whole: false },
      { id: 'fence', looks: ['w'], whole: false },
      { id: 'eave', looks: ['w'], whole: true },
      { id: 'yard', looks: ['t'], whole: true },
    ],
  } as never;
  const sub = Object.fromEntries(placeRows(SITE, house).map((r) => [r.id, [placeSub(r, false), r.showing?.kind ?? null]]));
  assert.deepEqual(sub, {
    all: ['100 lights · 2 looks', 'mixed'],
    fence: ['2 places · 60 lights · White on part', 'part'],
    eave: ['20 lights · White', 'one'],
    upper: ['Not wired yet · 40 lights', null],
    yard: ["Can't light yet · 40 lights", 'one'],
  });
  // FX1c, PT32: each row's swatch is a look's dots: the one look's, on all or on part, or with several the top one's.
  const rows = Object.fromEntries(placeRows(SITE, house).map((r) => [r.id, r.showing]));
  assert.equal(rows.all?.kind === 'mixed' ? rows.all.top : null, 'white', 'several: the top one\'s look');
  assert.equal(rows.fence?.kind === 'part' ? rows.fence.look : null, 'white', 'one on part: that look');
});

test('a search is flat, with the zone in the second line', () => {
  const rows = placeRows(SITE, null, 'SHED');
  assert.deepEqual(rows.map((r) => [r.name, r.depth]), [['Shed eave', 0], ['Fence', 0]], 'the place by its name, then the zone that holds it (FX1, D19)');
  assert.equal(placeSub(rows[0]!, true), 'Fence · 20 lights');
});

test('a place that cannot light says why, by its strips\' own condition', () => {
  const rows = placeRows(SITE, null);
  const yard = rows.find((r) => r.id === 'yard')!;
  assert.equal(yard.condition, 'mixed');
  assert.equal(placeSub(yard, false), "Can't light yet · 40 lights");
  assert.deepEqual(yard.strips.map((s) => [s.name, s.condition]), [['Gate', 'repair'], ['Arch', 'replace']]);
  const site = { ...(SITE as object), places: [{ id: 'gate', name: 'Gate', lights: 20, spans: [[60, 79]], strips: [2], partial: null, zones: null }] } as never;
  const gate = placeRows(site, null)[0]!;
  assert.equal(placeSub(gate, false), 'Needs repair · 20 lights');
  assert.deepEqual(gate.strips, [], 'a place of one strip does not open');
});

test('a place that names no zone sits under the zone whose lights hold its own', () => {
  const site = {
    ...(SITE as object),
    places: [...(SITE as { places: object[] }).places, { id: 'porch-steps', name: 'Fence posts', lights: 10, spans: [[40, 49]], strips: [], partial: null, zones: null }],
  } as never;
  const rows = placeRows(site, null);
  const i = rows.findIndex((r) => r.id === 'porch-steps');
  assert.equal(rows[i]?.depth, 1);
  assert.ok(i > rows.findIndex((r) => r.id === 'fence') && i < rows.findIndex((r) => r.id === 'yard'));
  assert.equal(placeRows(site, null, 'posts')[0]?.zone, 'Fence');
});

test('the chosen place: one target and nothing excepted, else none', () => {
  assert.equal(chosenPlace({ targets: [{ id: 'porch' }], except: [] }), 'porch');
  assert.equal(chosenPlace({ targets: [{ id: 'run:eave-1' }], except: null }), 'run:eave-1');
  assert.equal(chosenPlace({ targets: [{ id: 'porch' }, { id: 'shed' }], except: [] }), null, 'two places are no one place');
  assert.equal(chosenPlace({ targets: [{ id: 'everything' }], except: [{ id: 'porch' }] }), null, 'one with a part taken out is not that place');
  assert.equal(chosenPlace({ targets: null, except: null }), null, 'Everything as no targets');
  assert.equal(chosenPlace(null), null);
  assert.equal(chosenPlace(undefined), null);
});

test('reopened on a chosen strip, the list opens the nearest place that holds it, not Everything', () => {
  const s = (id: string) => ({ id });
  const rows = [
    { id: 'everything', strips: [s('a'), s('b'), s('c'), s('d')] },
    { id: 'shed', strips: [s('a'), s('b'), s('c')] },
    { id: 'shed-eave', strips: [s('a'), s('b')] },
    { id: 'tower', strips: [s('d')] },
    { id: 'tower-again', strips: [s('d')] },
  ];
  assert.equal(parentOfChosen(rows, 'run:a'), 'shed-eave', 'the one with the fewest strips');
  assert.equal(parentOfChosen(rows, 'run:c'), 'shed');
  assert.equal(parentOfChosen(rows, 'run:d'), 'tower', 'on a tie, the first in the list');
  assert.equal(parentOfChosen(rows, 'run:z'), null, 'a strip no row holds');
  assert.equal(parentOfChosen(rows, 'shed'), null, 'a place, not a strip, opens nothing');
  assert.equal(parentOfChosen(rows, null), null);
  assert.equal(parentOfChosen([], 'run:a'), null);
  assert.deepEqual(rows.map((r) => r.id), ['everything', 'shed', 'shed-eave', 'tower', 'tower-again'], 'the list is left in its order');
});

test('a search finds a place by its name, by its other names, and by the places inside it, each said as such (FX1, D19)', () => {
  const site = {
    ...(SITE as object),
    places: (SITE as { places: { id: string }[] }).places.map((p) => (p.id === 'eave' ? { ...p, also: ['Doorstep'] } : p)),
  } as never;
  const found = (q: string) => placeRows(site, null, q).map((r) => [r.name, placeSub(r, true)]);
  assert.deepEqual(found('door'), [
    ['Shed eave', 'Also called Doorstep · Fence · 20 lights'],
    ['Fence', 'Has Shed eave · 2 places · 60 lights'],
  ], 'its other name first, then the zone that holds it; never Everything for holding it');
  assert.deepEqual(found('loft'), [['Loft eave', 'Fence · Not wired yet · 40 lights'], ['Fence', 'Has Loft eave · 2 places · 60 lights']]);
});

test('the places that hold the chosen one, nearest first, Everything last (FX1c, PT12)', () => {
  assert.deepEqual(holders(SITE, 'eave').map((p) => p.id), ['fence', 'all']);
  assert.deepEqual(holders(SITE, 'run:gate').map((p) => p.id), ['yard', 'all'], 'a strip: the place it is in, then Everything');
  assert.deepEqual(holders(SITE, 'fence').map((p) => p.id), ['all']);
  assert.deepEqual(holders(SITE, 'all'), [], 'Everything is held by nothing');
  assert.deepEqual(holders(SITE, null), []);
});
