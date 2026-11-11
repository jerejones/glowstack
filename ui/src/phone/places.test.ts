// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeRows, placeSub } from './places.ts';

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

const looks = [{ id: '1', name: 'Tide breath', look: 'tide', place: { targets: null, except: null, name: 'Everything', spans: [[0, 99]], lights: 100 } }] as never;

test('Everything, then each zone with its places under it', () => {
  const rows = placeRows(SITE, looks);
  assert.deepEqual(rows.map((r) => `${'  '.repeat(r.depth)}${r.name}`), ['Everything', 'Fence', '  Shed eave', '  Loft eave', 'Yard']);
  const fence = rows[1]!;
  assert.equal(placeSub(fence, false), '2 places · 60 lights · Tide breath');
  assert.equal(placeSub(rows[2]!, false), '20 lights · Tide breath');
  assert.equal(placeSub(rows[3]!, false), 'Not wired yet · 40 lights');
});

test('a search is flat, with the zone in the second line', () => {
  const rows = placeRows(SITE, [], 'SHED');
  assert.deepEqual(rows.map((r) => [r.name, r.depth]), [['Shed eave', 0]]);
  assert.equal(placeSub(rows[0]!, true), 'Fence · 20 lights');
});

test('a place that cannot light says why, by its strips\' own condition', () => {
  const rows = placeRows(SITE, []);
  const yard = rows.find((r) => r.id === 'yard')!;
  assert.equal(yard.condition, 'mixed');
  assert.equal(placeSub(yard, false), "Can't light yet · 40 lights");
  assert.deepEqual(yard.strips.map((s) => [s.name, s.condition]), [['Gate', 'repair'], ['Arch', 'replace']]);
  const site = { ...(SITE as object), places: [{ id: 'gate', name: 'Gate', lights: 20, spans: [[60, 79]], strips: [2], partial: null, zones: null }] } as never;
  const gate = placeRows(site, [])[0]!;
  assert.equal(placeSub(gate, false), 'Needs repair · 20 lights');
  assert.deepEqual(gate.strips, [], 'a place of one strip does not open');
});

test('a place that names no zone sits under the zone whose lights hold its own', () => {
  const site = {
    ...(SITE as object),
    places: [...(SITE as { places: object[] }).places, { id: 'porch-steps', name: 'Fence posts', lights: 10, spans: [[40, 49]], strips: [], partial: null, zones: null }],
  } as never;
  const rows = placeRows(site, []);
  const i = rows.findIndex((r) => r.id === 'porch-steps');
  assert.equal(rows[i]?.depth, 1);
  assert.ok(i > rows.findIndex((r) => r.id === 'fence') && i < rows.findIndex((r) => r.id === 'yard'));
  assert.equal(placeRows(site, [], 'posts')[0]?.zone, 'Fence');
});
