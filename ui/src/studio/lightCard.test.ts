// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Light } from '../api/types.gen.ts';
import { cardOf, lightFor } from './lightCard.ts';
import type { Lookup } from '../app/placeSet.ts';

const site = {
  strips: [{ id: 's-eave', name: 'Eave', first: 0, last: 59 }, { id: 's-fence', name: 'Fence', first: 60, last: 119 }],
  zones: [{ id: 'z-front', name: 'Front', place: 'front' }],
  controllers: [{ id: 'c1', name: 'Porch box', first: 0 }],
} as never;
const look: Lookup = { spans: () => null, name: (id) => ({ fence: 'Fence' })[id] ?? id, columns: [] };
const light: Light = { gen: 1, pixel: 71, strip: 1, strip_id: 's-fence', number: 12, of: 60, place: 'fence', zone: 'z-front', controller: 'c1', output: 2, index: 71, output_light: 12, position: 'measured', dead: false };
const where = (spans: [number, number][]) => ({ targets: [], except: [], name: '', spans, lights: 0 });

// One light's card (S1): what is known of it, and what is on it by membership, never what it shows (decision 20).
test("cardOf: the light's facts, the looks on the house on it top first, apart from what waits here, and its dimmers", () => {
  const card = cardOf(light, {
    site,
    look,
    house: [{ name: 'Top', place: where([[0, 119]]) }, { name: 'Eave only', place: where([[0, 59]]) }, { name: 'Bottom', place: where([[60, 80]]) }],
    mine: [{ name: 'Tried', place: where([[70, 72]]) }, { name: 'Dropped', place: where([[70, 72]]), gone: true }],
    dimmers: { house: { level: 0, by: null, at: null }, zones: [{ zone: 'z-front', name: 'Front', level: 0.5, by: null, at: null }] } as never,
  });
  assert.equal(card.title, 'Fence · light 12');
  assert.deepEqual(card.facts, [
    ['Strip', 'Fence, light 12 of 60'],
    ['Place', 'Fence'],
    ['Zone', 'Front'],
    ['Controller and output', 'Porch box, output 2, light 12'],
    ['Where it is', 'Measured'],
  ]);
  assert.deepEqual(card.onHouse, ['Top', 'Bottom'], 'on the house there, top first; a look elsewhere is not');
  assert.deepEqual(card.waiting, ['Tried'], 'waiting on this screen, apart; a dropped look is not');
  assert.deepEqual(card.dimmers, ['The house at 0%', 'Front at 50%'], 'its dimmers as they are: a look on it can be dark');
  assert.deepEqual(card.place, { id: 'fence', name: 'Fence' });
  assert.equal(card.strip, 's-fence');
});

// Review 2, S2 and S3: an absent light is told from one that could not be read; an answer is shown only for this
// light on the site's generation the card draws with, never one site's numbers with another's facts.
test('lightFor: this light, this generation, or still being read', () => {
  const at = (gen: number) => ({ ...light, gen });
  assert.equal(lightFor(null, 71, 1), null, 'nothing yet');
  assert.equal(lightFor({ pixel: 71, gen: 1, read: 'absent' }, 71, 1), 'absent');
  assert.equal(lightFor({ pixel: 71, gen: 1, read: 'failed' }, 71, 1), 'failed');
  assert.deepEqual(lightFor({ pixel: 71, gen: 1, read: at(1) }, 71, 1), at(1));
  assert.equal(lightFor({ pixel: 70, gen: 1, read: at(1) }, 71, 1), null, 'another light');
  assert.equal(lightFor({ pixel: 71, gen: 1, read: at(1) }, 71, 2), null, 'read for the site before a reload');
  assert.equal(lightFor({ pixel: 71, gen: 2, read: at(1) }, 71, 2), null, "the server's answer of another generation");
});
