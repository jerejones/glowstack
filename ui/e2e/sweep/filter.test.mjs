// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Choosing some routes for the inner loop (SWEEP_ROUTES, cli.mjs --routes)
// never turns the sweep off by a typo: every item must match a route, and
// a run with no route fails. Runs without a browser, from scripts/check.sh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterRoutes, sweep } from './sweep.mjs';

const ROUTES = ['/v2/', '/v2/looks', '/v2/look/busy-01', '/v2/look/busy-01/more', '/v2/kit'];

test('no list keeps every route', () => {
  assert.deepEqual(filterRoutes(ROUTES, undefined), ROUTES);
});

test('exact paths and prefixes, with or without the mount', () => {
  assert.deepEqual(filterRoutes(ROUTES, 'looks,/v2/kit'), ['/v2/looks', '/v2/kit']);
  assert.deepEqual(filterRoutes(ROUTES, 'look/*'), ['/v2/look/busy-01', '/v2/look/busy-01/more']);
});

test('an item that matches nothing fails, prefix or exact, and names itself', () => {
  assert.throws(() => filterRoutes(ROUTES, 'no-such-route*'), /no route matches \/v2\/no-such-route\*/);
  assert.throws(() => filterRoutes(ROUTES, 'looks,lokos'), /no route matches \/v2\/lokos/);
});

test('an empty list fails rather than measuring nothing', () => {
  assert.throws(() => filterRoutes(ROUTES, ''), /names no route/);
  assert.throws(() => filterRoutes(ROUTES, ' , '), /names no route/);
});

test('a sweep of no routes fails before opening anything', async () => {
  await assert.rejects(sweep(null, 'http://127.0.0.1:1', []), /no routes/);
});
