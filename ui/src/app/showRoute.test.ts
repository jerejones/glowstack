// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { match } from '../app/routes.ts';
import { NEW_SHOW, showOfRoute, showPath } from './showRoute.ts';

test('a saved show called "new" and the creation slot have routes of their own, each read back as itself (review 2, M2)', () => {
  const back = (path: string) => {
    const [p, q = ''] = path.split('?');
    const m = match((p as string).split('/').filter(Boolean).map(decodeURIComponent), q); // as app/paths.ts's segments reads a path
    assert.equal(m?.route.name, 'show', path);
    return { show: showOfRoute(m?.params.show ?? ''), in: m?.query.in ?? null };
  };
  assert.notEqual(showPath('new'), showPath(NEW_SHOW));
  for (const id of ['new', NEW_SHOW, 'night-market', 'new-2']) assert.deepEqual(back(showPath(id)), { show: id, in: null }, id);
  // Inside a show: the trail's `in` names the shows around, the creation slot among them.
  assert.deepEqual(back(showPath('new', { in: `${NEW_SHOW}:c1` })), { show: 'new', in: `${NEW_SHOW}:c1` });
  assert.deepEqual(back(showPath('almanac', { in: 'new:c2' })), { show: 'almanac', in: 'new:c2' });
});
