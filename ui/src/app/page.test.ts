// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { notFound, pageOf, pageTitle } from './page.ts';
import { documentTitle, match } from './routes.ts';

const SITE = { places: [{ id: 'porch', name: 'Porch' }], strips: [{ id: 'porch-rail', name: 'Porch rail' }] };
const at = (path: string, site: typeof SITE | null = SITE) => pageOf(match(path ? path.split('/') : []), path, site);

test('a page is named, a place by its own name once the site is known', () => {
  assert.equal(pageTitle(at('')), 'Tonight');
  assert.equal(pageTitle(at('place/porch')), 'Porch');
  assert.equal(pageTitle(at('place/porch', null)), 'A place', 'before the site arrives');
});

test('a path nothing matches, or an id the site does not have, is not found', () => {
  assert.deepEqual(at('no-such-page'), { kind: 'unknown', path: 'no-such-page' });
  assert.equal(at('place/gone').kind, 'missing');
  assert.equal(pageTitle(at('place/gone')), 'Not found');
  assert.equal(at('workshop/views/nothing').kind, 'missing', 'a view with no name');
});

test('not found says what is missing, by what the path named, and leads back to Tonight', () => {
  const words = (path: string) => {
    const p = at(path, SITE);
    assert.notEqual(p.kind, 'page', path);
    return notFound(p as Exclude<typeof p, { kind: 'page' }>);
  };
  const unknown = words('nope/at/all');
  assert.equal(unknown.title, 'There’s no page here');
  assert.match(unknown.line, /no page at “\/nope\/at\/all”/);
  assert.deepEqual([unknown.to, unknown.action], ['', 'Go to Tonight']);
  const place = words('place/no-such-place');
  assert.equal(place.title, 'There’s no such place');
  assert.match(place.line, /“no-such-place” isn’t a place on this house/);
  assert.equal(place.action, 'Go to Tonight');
  const view = words('workshop/views/lens');
  assert.equal(view.title, 'There’s no such view');
  assert.match(view.line, /no view called “lens”/);
  assert.equal(words('why/strip/gone').title, 'There’s no such strip');
});

// Every path in plan 3.4's table with its name, written out: the sweep holds each screen's drawn heading
// and title to pageOf's, and this holds pageOf's to these words, so a name changed in the route table is a
// failure here.
test('every path in the plan\'s table has its own name, and the document title says it', () => {
  const table: [string, string][] = [
    ['', 'Tonight'],
    ['place/porch', 'Porch'],
    ['looks', 'Looks'],
    ['looks?for=porch', 'Looks'],
    ['try?look=hearth-glow&on=porch', 'Not on the house yet'],
    ['look/1', 'Adjust'],
    ['look/1/more', 'More settings'],
    ['look/1/eyes-up', 'Eyes up'],
    ['dimmers', 'Dimmers'],
    ['why/look/1', 'Why is it dark?'],
    ['why/strip/porch-rail', 'Why is Porch rail dark?'],
    ['light/40', 'A light'],
    ['places', 'Places'],
    ['look/1/place', 'Change where it is'],
    ['shows/1', 'Show editor'],
    ['workshop', 'Workshop'],
    ['workshop/health/power', 'Power'],
    ['workshop/calibrate', 'Calibrate'],
    ['workshop/views/wiring', 'Wiring'],
    ['workshop/places', 'Places'],
    ['workshop/travel', 'Travel paths'],
    ['workshop/schedule', 'Schedule'],
    ['device', 'This device'],
    ['card', 'Glowstack'],
  ];
  const got: string[] = [];
  for (const [route, name] of table) {
    const [path = '', query = ''] = route.split('?');
    const page = pageOf(match(path ? path.split('/') : [], query), path, SITE);
    const title = documentTitle(pageTitle(page));
    const want = name === 'Glowstack' ? 'Glowstack' : `${name} · Glowstack`;
    if (pageTitle(page) !== name || title !== want) got.push(`/${route}: "${pageTitle(page)}", titled "${title}"; wanted "${name}", "${want}"`);
  }
  assert.deepEqual(got, []);
});

// WP4's pages are named by what they are about, as a place is (the sweep holds each screen's drawn
// heading and title to these): one light by its strip and its number along it, a strip's light path by
// the strip, a look's light path and its list of places by the look (the house topic's looks), and a
// look's light path once it is gone by that.
test('a light, a light path and a look\'s list of places are named by what they are about', () => {
  const site = { places: SITE.places, strips: [
    { id: 'porch-rail', name: 'Porch rail', spans: [[40, 49]] as [number, number][] },
    { id: 'arch', name: 'Arch', spans: [[59, 50]] as [number, number][] },
    // Over two outputs: 60–64 backwards, then 80–84.
    { id: 'eave', name: 'Eave', spans: [[64, 60], [80, 84]] as [number, number][] },
  ] };
  const looks = [{ id: '7', name: 'Hearth glow' }];
  const name = (path: string, l: typeof looks | null = looks) => pageTitle(pageOf(match(path.split('/')), path, site, l));
  assert.equal(name('light/40'), 'Porch rail · light 1');
  assert.equal(name('light/49'), 'Porch rail · light 10');
  assert.equal(name('light/50'), 'Arch · light 10', 'a reversed strip counts from its last light');
  assert.equal(name('light/60'), 'Eave · light 5', 'a strip numbers its lights along its spans');
  assert.equal(name('light/80'), 'Eave · light 6', 'across the outputs');
  assert.equal(name('light/70'), 'A light', 'a light between the spans is on no strip');
  assert.equal(name('why/strip/porch-rail'), 'Why is Porch rail dark?');
  assert.equal(name('why/look/7'), 'Why is Hearth glow dark?');
  assert.equal(name('look/7/place'), 'Hearth glow is on');
  assert.equal(name('why/look/8'), 'That look is no longer on');
  // Before the looks are known, the route's own name.
  assert.equal(name('why/look/7', null), 'Why is it dark?');
  assert.equal(name('look/7/place', null), 'Change where it is');
  assert.equal(pageTitle(pageOf(match(['light', '40']), 'light/40', null)), 'A light', 'before the site');
});

// WP6's: a look's own screen (Adjust) and Eyes up are named by the look, and once it is gone by that; the
// Stays on sheet over Adjust keeps its own title over a look that is on, and says the look is gone.
test('Adjust, Eyes up and Stays on are named by the look, or that it is no longer on', () => {
  const looks = [{ id: '7', name: 'Hearth glow' }];
  const name = (path: string, l: typeof looks | null = looks) => pageTitle(pageOf(match(path.split('/')), path, SITE, l));
  assert.equal(name('look/7'), 'Hearth glow');
  assert.equal(name('look/7/eyes-up'), 'Hearth glow');
  assert.equal(name('look/7/time'), 'Stays on');
  for (const gone of ['look/8', 'look/8/eyes-up', 'look/8/time']) assert.equal(name(gone), 'That look is no longer on', gone);
  assert.equal(name('look/7', null), 'Adjust', 'before the looks are known, the route\'s own name');
});
