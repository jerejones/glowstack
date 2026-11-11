// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeRows, placeSub } from './places.ts';

const place = (id: string, name: string, lights: number, spans: [number, number][], more: object = {}) => ({
  id, name, lights, spans, strips: [] as number[], partial: null, zones: null, ...more,
});
const strip = (name: string, first: number, last: number, condition: 'working' | 'not_wired') => ({ name, first, last, condition });

const SITE = {
  places: [
    place('all', 'Everything', 100, [[0, 99]], { everything: true }),
    place('fence', 'Fence', 60, [[0, 59]], { zone: 'z1' }),
    place('eave', 'Shed eave', 20, [[0, 19]], { zone: 'z1', strips: [0] }),
    place('upper', 'Loft eave', 40, [[20, 59]], { zone: 'z1', strips: [1] }),
    place('yard', 'Yard', 40, [[60, 99]], { zone: 'z2' }),
  ],
  zones: [
    { id: 'z1', name: 'Fence', place: 'fence', strips: null, columns: null },
    { id: 'z2', name: 'Yard', place: 'yard', strips: null, columns: null },
  ],
  strips: [strip('Eave', 0, 19, 'working'), strip('Upper', 20, 59, 'not_wired')],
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
