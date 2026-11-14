// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { check, needsSite, type Named } from './check.ts';
import { segments } from './paths.ts';
import { match, type Match } from './routes.ts';

const at = (path: string): Match => {
  const m = match(segments('http://h/v2/' + path, 'http://h/v2/') ?? []);
  if (!m) throw new Error('no route for ' + path);
  return m;
};

const SITE: Named = {
  places: [
    { id: 'everything', name: 'Everything' },
    { id: 'porch', name: 'Porch' },
  ],
  strips: [{ id: 'porch-rail', name: 'Porch rail', place: 'run:porch-rail' }],
};

test('only places and strips need the site document', () => {
  assert.equal(needsSite(at('place/porch')), true);
  assert.equal(needsSite(at('why/strip/porch-rail')), true);
  for (const path of ['', 'looks', 'look/12', 'workshop/views/wiring', 'shows/1']) assert.equal(needsSite(at(path)), false, path);
});

test('a place that exists gives its name; a strip is a place too', () => {
  assert.deepEqual(check(at('place/porch'), SITE), { ok: true, names: { place: 'Porch' } });
  assert.deepEqual(check(at('place/porch-rail'), SITE), { ok: true, names: { place: 'Porch rail' } });
  assert.deepEqual(check(at('why/strip/porch-rail'), SITE), { ok: true, names: { strip: 'Porch rail' } });
  assert.deepEqual(check(at('place/run:porch-rail'), SITE), { ok: true, names: { place: 'Porch rail' } }, 'a strip by its own place id');
});

test('an id that does not exist says which', () => {
  assert.deepEqual(check(at('place/shed'), SITE), { ok: false, param: 'place', id: 'shed' });
  assert.deepEqual(check(at('why/strip/porch'), SITE), { ok: false, param: 'strip', id: 'porch' }, 'a place is not a strip');
  assert.deepEqual(check(at('workshop/views/lens'), null), { ok: false, param: 'view', id: 'lens' });
  for (const id of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    assert.deepEqual(check(at('workshop/views/' + id), null), { ok: false, param: 'view', id }, 'what every object has is not a view');
    assert.deepEqual(check(at('workshop/health/' + id), null), { ok: false, param: 'tile', id }, 'nor a tile');
  }
  // Health's four tiles (W1), checked without the site.
  assert.deepEqual(check(at('workshop/health/power'), null), { ok: true, names: { tile: 'Power' } });
  assert.deepEqual(check(at('workshop/health/lamps'), null), { ok: false, param: 'tile', id: 'lamps' });
});

test('without the site, places and strips wait; views are checked anyway', () => {
  assert.deepEqual(check(at('place/shed'), null), { ok: true, names: {} });
  assert.deepEqual(check(at('workshop/views/wiring'), null), { ok: true, names: { view: 'Wiring' } });
});

test('a site whose lists are null finds nothing', () => {
  assert.equal(check(at('place/porch'), { places: null, strips: null }).ok, false);
});

test('ids the socket will bring are not checked here', () => {
  assert.deepEqual(check(at('look/12'), SITE), { ok: true, names: {} });
  assert.deepEqual(check(at('shows/7'), SITE), { ok: true, names: {} });
});
