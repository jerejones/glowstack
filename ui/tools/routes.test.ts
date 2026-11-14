// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { segments } from '../src/app/paths.ts';
import { match, ROUTES, VIEWS } from '../src/app/routes.ts';
import { concretePaths, normalize, NO_LOOK, NO_SHOW, UNKNOWN, type Raw, type Sources } from './routes.ts';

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
  assert.ok(paths.includes('look/busy-01/setting?name=see-through'), "a look's own screen for one setting: See-through, which every look has");
  assert.ok(paths.includes('shows/market'), 'the first show');
  assert.ok(paths.includes('try?look=lanterns&on=far-fence'), 'a try-on seeded from the query');
  assert.ok(!paths.some((p) => p.startsWith('try?') && p.includes('on=everything')), 'no whole-house try-on when the site names no whole house');
  assert.ok(concretePaths({ ...SRC, everything: 'everything' }).includes('try?look=lanterns&on=everything'), 'a try-on on the whole house, for its amber line on a dark house');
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

test('a site with no place is an error, not a short list', () => {
  assert.throws(() => concretePaths({ ...SRC, places: [] }), /no place/);
});

test('a site with no show, no saved look and no look on still lists every row', () => {
  const paths = concretePaths({ ...SRC, looks: [], saved: [], shows: [] });
  assert.ok(paths.includes(`shows/${NO_SHOW}`));
  assert.ok(paths.includes('try'));
  assert.ok(!paths.some((p) => p.startsWith('try?')), 'no try-on query with nothing to try on');
  const named = new Set(paths.map(routeOf));
  for (const r of ROUTES) assert.ok(named.has(r.name), `no path for route ${r.name}`);
});

// The shapes a real installation sends (F4c review 1, M1), with fictional
// names: presets with no name or an empty one, two with the same name,
// names and ids with spaces, a slash, a comma and letters outside ASCII,
// and lists the server leaves out.
const RAW: Raw = {
  site: {
    places: [{ id: 'porch', name: 'Porch' }, { id: 'shed/loft', name: 'Shed loft, upper' }, { id: 'gate', name: '' }],
    strips: [{ id: 'porch-rail', name: 'Porch rail' }, { id: 'fence-ä', name: 'Fence ä, west side' }],
  },
  layers: { layers: [{ id: 'l1', preset: 'unnamed' }, { id: 'l2', preset: 'café glow' }, { id: 'l3' }] },
  presets: {
    presets: [
      { id: 'unnamed' }, { id: 'blank', name: '   ' }, { id: 'twin-a', name: 'Twin' }, { id: 'twin-b', name: 'Twin' },
      { id: 'café glow', name: 'Café glow / warm' }, { id: 'nulled', name: null },
    ],
  },
  effects: { effects: [{ id: 'solid', name: 'Solid' }, { id: 'market show', show: true }] },
};

test('a preset, place or show with no name is called by its id, and nothing fails', () => {
  const src = normalize(RAW);
  assert.deepEqual(src.saved.map((p) => p.name), ['unnamed', 'blank', 'Twin', 'Twin', 'Café glow / warm', 'nulled']);
  assert.deepEqual(src.looks.map((l) => l.name), ['unnamed', 'Café glow / warm', 'l3']);
  assert.equal(src.places[2]?.name, 'gate');
  assert.deepEqual(src.shows, [{ id: 'market show', name: 'market show' }]);
  const paths = concretePaths(src);
  assert.ok(paths.includes('place/shed%2Floft'), 'an id with a slash stays one segment');
  assert.ok(paths.includes('look/l2'), 'the look on with the longest name');
  assert.ok(paths.includes('why/strip/fence-%C3%A4'));
  assert.ok(paths.includes('shows/market%20show'));
  assert.ok(paths.includes('try?look=caf%C3%A9+glow&on=shed%2Floft'));
  assert.ok(paths.every((p) => !p.includes(',')), 'no comma, so --csv stays one path per item');
  for (const p of paths.slice(0, -1)) assert.notEqual(routeOf(p), null, p);
});

test('a server that leaves every list out gives the empty site, which fails on its missing place', () => {
  const src = normalize({ site: {}, layers: {}, presets: {}, effects: {} });
  assert.deepEqual(src, { places: [], strips: [], looks: [], saved: [], shows: [] });
  assert.throws(() => concretePaths(src), /no place/);
});

test('ties go to the first, and length counts letters, not bytes', () => {
  const src = normalize({ ...RAW, site: { ...RAW.site, places: [{ id: 'a', name: 'ää' }, { id: 'b', name: 'abc' }, { id: 'c', name: 'xyz' }] } });
  assert.ok(concretePaths(src).includes('place/b'));
});

test('a route whose query keys are all left out is listed once, never as "path?" (no page is at that URL)', () => {
  const paths = concretePaths(SRC);
  assert.deepEqual(paths.filter((p) => p.endsWith('?')), []);
  assert.ok(paths.some((p) => p.startsWith('place/')), 'a place is still listed');
});

test('WP15 review 1, M4: Health\'s Controllers is listed with the busiest controller\'s row open, so an open row is measured', () => {
  const src = normalize({
    site: { places: [{ id: 'porch', name: 'Porch' }], strips: [{ id: 'porch-rail', name: 'Porch rail' }], controllers: [{ id: 'unassigned-1', unassigned: true, strips: [1, 2, 3, 4] }, { id: 'shed', strips: [0] }, { id: 'awning', strips: [1, 2] }] },
    layers: {}, presets: {}, effects: {},
  });
  assert.equal(src.controller, 'awning');
  assert.ok(concretePaths(src).includes('workshop/health/controllers?row=awning'));
  assert.ok(!concretePaths({ ...SRC }).some((p) => p.includes('?row=')), 'no controller, no open row');
});
