// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import type { Travel } from '../api/types.gen.ts';
import { travelTiles } from '../phone/adjust.ts';
import { deskTiles } from './deskTiles.ts';

const travel = (id: string, kind: Travel['kind'], path: boolean): Travel =>
  ({ id, name: id, kind, source: 'config', path, version: '', def: { kind }, handle: { kind: 'none', forward: '', backward: '' } }) as Travel;
const TRAVELS = [travel('plan', 'plan', false), travel('across', 'axis', true), travel('falling', 'axis', true), travel('each', 'local', false)];

test('at a desk the Sweep tile chooses a travel that can be aimed, where the phone takes the plan first', () => {
  const sweep = (tiles: ReturnType<typeof deskTiles>) => tiles.find((t) => t.icon === 'travel-sweep')?.travel?.id;
  assert.equal(sweep(travelTiles(TRAVELS, '', 'each')), 'plan', 'the phone’s choice, unchanged');
  assert.equal(sweep(deskTiles(TRAVELS, '', 'each')), 'across', 'the first that can be aimed');
  assert.equal(sweep(deskTiles(TRAVELS, 'falling', 'each')), 'falling', 'the look’s own first');
  assert.equal(sweep(deskTiles([travel('plan', 'plan', false)], '', 'each')), 'plan', 'none can be aimed: the phone’s choice');
  assert.equal(deskTiles(TRAVELS, '', 'each').find((t) => t.icon === 'travel-each')?.travel?.id, 'each', 'each strip by itself: as ever');
});
