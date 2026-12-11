// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lightsOf, lookupOf, minus, norm, without, withPlace, type PlaceSet } from './placeSet.ts';

// A small made-up site: four columns of ten lights, two zones, a group across them, a place that is part of a strip.
export const SITE = {
  places: [
    { id: 'all', name: 'Everything', spans: [[0, 39]] },
    { id: 'shed', name: 'Shed', spans: [[0, 19]] },
    { id: 'yard', name: 'Yard', spans: [[20, 39]] },
    { id: 'eave', name: 'Eave', spans: [[0, 9]] },
    { id: 'ridge', name: 'Ridge', spans: [[10, 19]] },
    { id: 'fence', name: 'Fence', spans: [[20, 29]] },
    { id: 'gate', name: 'Gate', spans: [[30, 39]] },
    { id: 'post', name: 'Post', spans: [[24, 26]] },
  ],
  groups: [{ id: 'g:front', name: 'Front', spans: [[10, 29]], places: ['ridge', 'fence'] }],
  strips: [],
  columns: [
    { place: 'eave', name: 'Eave', strips: [0] },
    { place: 'ridge', name: 'Ridge', strips: [1] },
    { place: 'fence', name: 'Fence', strips: [2] },
    { place: 'gate', name: 'Gate', strips: [3] },
  ],
} as unknown as Parameters<typeof lookupOf>[0];

const look = lookupOf(SITE);
const S = (targets: string[], except: string[] = []): PlaceSet => ({ targets, except });

test('ranges: norm merges, minus cuts', () => {
  assert.deepEqual(norm([[5, 9], [0, 4], [12, 14]]), [[0, 9], [12, 14]]);
  assert.deepEqual(minus([[0, 39]], [[10, 19], [30, 39]]), [[0, 9], [20, 29]]);
  assert.deepEqual(lightsOf(S(['all'], ['ridge']), look), [[0, 9], [20, 39]]);
});

test('without: a target held whole goes; else the place is excepted; the last place is none', () => {
  const rows: [PlaceSet, string, PlaceSet | null][] = [
    [S(['eave', 'ridge', 'fence']), 'ridge', S(['eave', 'fence'])],
    [S(['all']), 'gate', S(['all'], ['gate'])],
    [S(['shed', 'fence']), 'shed', S(['fence'])],
    [S(['all'], ['gate']), 'yard', S(['all'], ['gate', 'yard'])],
    [S(['eave']), 'eave', null], // the look would be on nothing: that is Take off
    [S(['all'], ['fence']), 'fence', null], // not on it: nothing to take off
  ];
  for (const [set, place, want] of rows) assert.deepEqual(without(set, place, look), want, `${JSON.stringify(set)} without ${place}`);
});

test('withPlace: an excepted place inside it is put back; a larger one is split by the columns; a new target else', () => {
  const rows: [PlaceSet, string, PlaceSet | null][] = [
    [S(['eave']), 'ridge', S(['eave', 'ridge'])],
    [S(['all'], ['ridge']), 'ridge', S(['all'])],
    [S(['all'], ['yard']), 'fence', S(['all'], ['gate'])], // "Everything, except Yard" put back on Fence: except Gate
    [S(['all'], ['g:front']), 'ridge', S(['all'], ['fence'])],
    [S(['shed']), 'ridge', null], // already there: no change that is a change still gives its own lights
  ];
  for (const [set, place, want] of rows) {
    const got = withPlace(set, place, look);
    if (want === null) {
      // Already on it: the same lights, so whatever it gives must light exactly the set.
      if (got) assert.deepEqual(lightsOf(got, look), lightsOf(set, look));
      continue;
    }
    assert.deepEqual(got, want, `${JSON.stringify(set)} with ${place}`);
  }
});

test('withPlace refuses what it cannot say exactly: an except reaching lights no column divides', () => {
  // Post is part of Fence; excepting Fence and putting back Gate is exact, but putting back part of Fence's
  // neighbour across an except of a group is checked against the lights it must give.
  const got = withPlace(S(['all'], ['post']), 'fence', look);
  assert.deepEqual(got, S(['all']));
  assert.equal(withPlace(S(['eave']), 'nowhere', look), null);
});

test("lookupOf: 'all' is the whole house's place, else every light", () => {
  const { places, ...rest } = SITE as { places: { id: string }[] };
  const site = { ...rest, places: places.filter((p) => p.id !== 'all'), everything: 'shed', lights: 40 } as unknown as Parameters<typeof lookupOf>[0];
  assert.deepEqual([lookupOf(site).spans('all'), lookupOf(site).name('all')], [[[0, 19]], 'Shed']);
  assert.deepEqual([lookupOf({ ...site, everything: '' }).spans('all'), lookupOf({ ...site, everything: '' }).name('all')], [[[0, 39]], 'Everything']);
  assert.deepEqual(look.spans('all'), [[0, 39]], 'a place called all is itself');
});
