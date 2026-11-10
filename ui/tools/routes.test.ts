// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { segments } from '../src/app/paths.ts';
import { match, ROUTES, VIEWS } from '../src/app/routes.ts';
import { concretePaths, NO_LOOK, UNKNOWN, type Sources } from './routes.ts';

const SRC: Sources = {
  places: [{ id: 'porch', name: 'Porch' }, { id: 'far-fence', name: 'The fence past the far gate' }],
  strips: [{ id: 'porch-rail', name: 'Porch rail' }, { id: 'shed-eave-south', name: 'Shed eave south' }],
  looks: [{ id: 'busy-02', name: 'Warm white' }, { id: 'busy-01', name: 'A look with a much longer name' }],
  saved: [{ id: 'warm', name: 'Warm white' }, { id: 'lanterns', name: 'Lanterns past the gate' }],
  shows: [{ id: 'market', name: 'Night market' }, { id: 'almanac', name: 'Almanac' }],
};

const routeOf = (path: string) => {
  const [p, q = ''] = path.split('?');
  return match(segments('http://h/v2/' + p, 'http://h/v2/') ?? [], q)?.route.name ?? null;
};

test('every row of the route table is listed, with real ids', () => {
  const paths = concretePaths(SRC);
  const named = new Set(paths.map(routeOf));
  for (const r of ROUTES) assert.ok(named.has(r.name), `no path for route ${r.name}`);
  assert.ok(paths.includes('place/far-fence'), 'the place with the longest name');
  assert.ok(paths.includes('why/strip/shed-eave-south'), 'the strip with the longest name');
  assert.ok(paths.includes('look/busy-01/more'), 'the look on with the longest name');
  assert.ok(paths.includes('shows/market'), 'the first show');
  assert.ok(paths.includes('try?look=lanterns&on=far-fence'), 'a try-on seeded from the query');
  assert.ok(paths.includes('looks?for=far-fence'));
});

test('the hidden owner tools, every view and the not-found screen are listed', () => {
  const paths = concretePaths(SRC);
  assert.equal(paths[0], '');
  assert.ok(paths.includes('?tools=off'));
  assert.ok(paths.includes('device?tools=off'));
  for (const v of VIEWS) assert.ok(paths.includes('workshop/views/' + v), v);
  assert.equal(paths.at(-1), UNKNOWN);
  assert.equal(routeOf(UNKNOWN), null);
  assert.equal(new Set(paths).size, paths.length, 'no path twice');
});

test('with no look on, the look routes use an id that is not on', () => {
  const paths = concretePaths({ ...SRC, looks: [] });
  assert.ok(paths.includes(`look/${NO_LOOK}`));
  assert.ok(paths.includes(`why/look/${NO_LOOK}`));
});

test('a site with no place or no show is an error, not a short list', () => {
  assert.throws(() => concretePaths({ ...SRC, places: [] }), /no place/);
  assert.throws(() => concretePaths({ ...SRC, shows: [] }), /no show/);
});
