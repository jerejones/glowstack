// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { segments } from './paths.ts';
import { documentTitle, fill, heading, match, parentPath, pathTo, ROUTES, screenKey, type Match } from './routes.ts';

const parts = (path: string) => segments('http://h/v2/' + path, 'http://h/v2/') ?? [];
const at = (path: string, search = ''): Match | null => match(parts(path), search);
const named = (path: string) => at(path)?.route.name;

// Every path in plan 3.4's route table, with the route that answers it.
const TABLE: [string, string][] = [
  ['', 'tonight'],
  ['place/porch', 'place'],
  ['light/120', 'light'],
  ['places', 'house-places'],
  ['look/12/place', 'look-place'],
  ['looks', 'looks'],
  ['looks/manage', 'looks-manage'],
  ['try', 'try'],
  ['try/place', 'try-place'],
  ['try/time', 'try-time'],
  ['try/more', 'try-more'],
  ['try/setting', 'try-setting'],
  ['look/12', 'look'],
  ['look/12/more', 'look-more'],
  ['look/12/setting', 'look-setting'],
  ['look/12/time', 'look-time'],
  ['look/12/eyes-up', 'eyes-up'],
  ['dimmers', 'dimmers'],
  ['why/look/12', 'why-look'],
  ['why/place/porch', 'why-place'],
  ['why/strip/porch-rail', 'why-strip'],
  ['shows/7', 'show'],
  ['workshop', 'workshop'],
  ['workshop/health/power', 'health'],
  ['workshop/calibrate', 'calibrate'],
  ['workshop/calibrate/strips', 'calibrate-strips'],
  ['workshop/calibrate/problem', 'calibrate-problem'],
  ['workshop/calibrate/menu', 'calibrate-menu'],
  ['workshop/views/wiring', 'view'],
  ['workshop/places', 'places'],
  ['workshop/travel', 'travel'],
  ['workshop/schedule', 'schedule'],
  ['device', 'device'],
  ['card', 'card'],
  ['kit', 'kit'],
];

test('every path in the route table answers', () => {
  for (const [path, name] of TABLE) assert.equal(named(path), name, path);
  assert.deepEqual(new Set(ROUTES.map((r) => r.name)), new Set(TABLE.map(([, n]) => n)), 'one row per route');
});

test('a trailing slash and a doubled one change nothing', () => {
  assert.equal(named('looks/'), 'looks');
  assert.equal(named('look//12'), 'look');
});

test('an unknown path, or a known one with a part too many or too few, is no page', () => {
  for (const path of ['nope', 'look', 'look/12/more/extra', 'place', 'why', 'why/look', 'workshop/health', 'workshop/views', 'shows', 'v2']) {
    assert.equal(at(path), null, path);
  }
});

test('parameters are decoded, one segment each', () => {
  assert.deepEqual(at('place/a%2Fb')?.params, { place: 'a/b' });
  assert.deepEqual(at('look/12/more')?.params, { look: '12' });
  assert.deepEqual(at('why/strip/porch%20rail')?.params, { strip: 'porch rail' });
  assert.deepEqual(at('place/%E0%A4%A')?.params, { place: '%E0%A4%A' }, 'a malformed escape never throws');
});

test('a route reads only its own query parameters', () => {
  assert.deepEqual(at('looks', '?for=porch&x=1')?.query, { for: 'porch' });
  assert.deepEqual(at('try', '?look=12&on=porch')?.query, { look: '12', on: 'porch' });
  assert.deepEqual(at('try', '?pattern=solid')?.query, { pattern: 'solid' });
  assert.deepEqual(at('device', '?tools=off')?.query, { tools: 'off' });
  assert.deepEqual(at('', '?for=porch')?.query, {});
});

test('fill and pathTo write paths that match back', () => {
  assert.equal(fill(''), '');
  assert.equal(fill('look/:look/more', { look: 'a/b' }), 'look/a%2Fb/more');
  assert.throws(() => fill('look/:look', {}), /no value for :look/);
  assert.equal(pathTo('looks', {}, { for: 'Porch rail' }), 'looks?for=Porch+rail');
  assert.throws(() => pathTo('nope'), /no route named nope/);
  for (const route of ROUTES) {
    const params = Object.fromEntries(Object.keys(route.params ?? {}).map((k) => [k, `x/${k} y`]));
    const path = pathTo(route.name, params);
    const [p, q = ''] = path.split('?');
    const m = at(p ?? '', q);
    assert.equal(m?.route.name, route.name, path);
    assert.deepEqual(m?.params, params, path);
  }
});

test('a sheet or task screen closes to its parent, with its own parameters', () => {
  const close = (path: string) => {
    const m = at(path);
    return m ? parentPath(m) : 'no page';
  };
  assert.equal(close('place/porch'), '');
  assert.equal(close('dimmers'), '');
  assert.equal(close('try'), 'looks');
  assert.equal(close('look/a%2Fb/more'), 'look/a%2Fb');
  assert.equal(close('look/12/eyes-up'), 'look/12');
  assert.equal(close('workshop/views/wiring'), 'workshop');
  assert.equal(close('looks'), null);
  for (const route of ROUTES) {
    if (route.phone === 'sheet' || route.phone === 'task') assert.notEqual(route.parent, undefined, route.name);
    if (route.parent !== undefined) assert.ok(ROUTES.some((r) => r.path === route.parent), `${route.name}'s parent is a route`);
  }
});

test('a sheet keeps the screen under it, so focus stays put as it opens and closes', () => {
  // A place and a light are one screen as it widens, so focus stays on the ladder.
  assert.equal(screenKey(at('place/porch'), 'place/porch'), screenKey(at('place/porch-rail'), 'place/porch-rail'));
  assert.equal(screenKey(at('light/12'), 'light/12'), screenKey(at('place/porch'), 'place/porch'));
  assert.notEqual(screenKey(at('place/porch'), 'place/porch'), screenKey(at(''), ''));
  assert.equal(screenKey(at('dimmers'), 'dimmers'), '');
  assert.notEqual(screenKey(at('looks'), 'looks'), screenKey(at(''), ''));
  assert.notEqual(screenKey(at('look/1'), 'look/1'), screenKey(at('look/2'), 'look/2'));
  assert.equal(screenKey(null, 'nope'), 'not-found:nope');
});

test('each page has a name in each shell, and the document title says it', () => {
  const name = (path: string, shell: 'phone' | 'desktop') => {
    const m = at(path);
    return m ? heading(m, shell) : 'no page';
  };
  assert.equal(name('', 'phone'), 'Tonight');
  assert.equal(name('', 'desktop'), 'Studio');
  assert.equal(name('device', 'phone'), 'This phone');
  assert.equal(name('device', 'desktop'), 'This device');
  assert.equal(name('workshop/views/wiring', 'phone'), 'Wiring');
  // FX3a, WS53: Health's first screen has one title at each of its addresses at a desk; the phone's Controllers is a detail.
  assert.equal(name('workshop', 'desktop'), 'Health');
  assert.equal(name('workshop/health/controllers', 'desktop'), 'Health');
  assert.equal(name('workshop/health/frames', 'desktop'), 'Frames');
  assert.equal(name('workshop/health/controllers', 'phone'), 'Controllers');
  assert.equal(name('workshop/views/nope', 'phone'), 'Views');
  assert.equal(name('workshop/views/constructor', 'phone'), 'Views');
  assert.equal(name('workshop/views/__proto__', 'desktop'), 'Views');
  assert.equal(documentTitle('Tonight'), 'Tonight · Glowstack');
  assert.equal(documentTitle('Glowstack'), 'Glowstack');
  for (const route of ROUTES) assert.ok(route.title.length > 0, route.name);
});

test('the phone has three tabs: Tonight, Looks and the Workshop (W1), whose screens keep its tab', () => {
  assert.deepEqual([...new Set(ROUTES.map((r) => r.tab).filter(Boolean))].sort(), ['looks', 'tonight', 'workshop']);
  assert.equal(at('workshop')?.route.phone, 'tab');
  for (const path of ['workshop/health/controllers', 'workshop/views/wiring']) {
    assert.equal(at(path)?.route.tab, 'workshop', path);
    assert.equal(at(path)?.route.phone, 'screen', path);
  }
  assert.equal(at('')?.route.phone, 'tab');
  assert.equal(at('looks')?.route.phone, 'tab');
  for (const path of ['shows/1', 'workshop/places', 'workshop/travel', 'workshop/schedule']) {
    assert.equal(at(path)?.route.phone, 'deskJob', path);
  }
  // FX3c, WS66: the Workshop's desk jobs on the phone mark the Workshop tab, as every other Workshop page does.
  for (const path of ['workshop/places', 'workshop/travel', 'workshop/schedule']) assert.equal(at(path)?.route.tab, 'workshop', path);
  assert.equal(at('shows/1')?.route.tab, undefined, 'a show is not the Workshop’s');
});

test('the card and the specimen have no shell', () => {
  assert.deepEqual(ROUTES.filter((r) => r.bare).map((r) => r.name), ['card', 'kit']);
});

test("a setting's own screen is named for the setting", () => {
  const m = (q: string) => heading(match(['look', '12', 'setting'], q)!, 'phone');
  assert.equal(m('?name=see-through'), 'See-through');
  assert.equal(m('?name=gradient.palette'), 'Palette');
  assert.equal(m('?name=bands&band=2'), 'Color');
  assert.equal(m('?name=mapping'), 'Travel');
  assert.equal(m(''), 'No setting named', 'with no setting named, it says so (FX1b, P33)');
});

