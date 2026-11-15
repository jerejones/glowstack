// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import assert from 'node:assert/strict';
import test from 'node:test';
import type { Site } from '../../api/types.gen.ts';
import { FIND, FIND_MOST, findStrips } from './find.ts';

const site = { strips: [{ name: 'Porch rail west' }, { name: 'Hoop' }, { name: 'Shed eave' }, { name: 'Hoop' }, { name: 'Porch step' }] } as unknown as Site;

// FX5a, WR12: a strip found by any part of its name, in any case, in the house's order; strips that share a name by their numbers.
test('FX5a, WR12: a strip is found by any part of its name, and strips that share one by their numbers', () => {
  assert.deepEqual(findStrips(site, 'porch'), { found: [{ strip: 0, name: 'Porch rail west' }, { strip: 4, name: 'Porch step' }], all: 2 });
  assert.deepEqual(findStrips(site, 'RAIL we'), { found: [{ strip: 0, name: 'Porch rail west' }], all: 1 });
  assert.deepEqual(findStrips(site, 'hoop'), { found: [{ strip: 1, name: 'Hoop 1' }, { strip: 3, name: 'Hoop 2' }], all: 2 });
  assert.deepEqual(findStrips(site, 'hoop 2'), { found: [{ strip: 3, name: 'Hoop 2' }], all: 1 });
  assert.deepEqual(findStrips(site, '  '), { found: [], all: 0 }, 'nothing typed finds nothing');
  assert.deepEqual(findStrips(site, 'gate'), { found: [], all: 0 });
  const many = { strips: Array.from({ length: 9 }, () => ({ name: 'Rung' })) } as unknown as Site;
  const r = findStrips(many, 'rung');
  assert.deepEqual([r.found.length, r.all, r.found[0]?.name], [FIND_MOST, 9, 'Rung 1']);
  assert.equal(FIND.more(r.found.length, r.all), 'The first 6 of 9: type more of the name.');
  assert.equal(FIND.none('gate '), 'No strip is named “gate”.');
});
