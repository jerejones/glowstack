// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { deskJob, notFound, pageOf, pageTitle } from './page.ts';
import { documentTitle, match } from './routes.ts';

const SITE = { places: [{ id: 'porch', name: 'Porch' }], strips: [{ id: 'porch-rail', name: 'Porch rail' }] };
const at = (path: string, site: typeof SITE | null = SITE, shell: 'phone' | 'desktop' = 'phone') =>
  pageOf(match(path ? path.split('/') : []), path, site, shell);

test('a page is named in its shell, a place by its own name once the site is known', () => {
  assert.equal(pageTitle(at('')), 'Tonight');
  assert.equal(pageTitle(at('', SITE, 'desktop')), 'Studio');
  assert.equal(pageTitle(at('place/porch')), 'Porch');
  assert.equal(pageTitle(at('place/porch', null)), 'A place', 'before the site arrives');
});

test('a path nothing matches, or an id the site does not have, is not found', () => {
  assert.deepEqual(at('no-such-page'), { kind: 'unknown', path: 'no-such-page' });
  assert.equal(at('place/gone').kind, 'missing');
  assert.equal(pageTitle(at('place/gone')), 'Not found');
  assert.equal(at('workshop/views/nothing').kind, 'missing', 'a view with no name');
});

test('not found says what is missing, by what the path named, and leads back for the shell', () => {
  const words = (path: string, shell: 'phone' | 'desktop' = 'phone') => {
    const p = at(path, SITE, shell);
    assert.notEqual(p.kind, 'page', path);
    return notFound(p as Exclude<typeof p, { kind: 'page' }>, shell);
  };
  const unknown = words('nope/at/all');
  assert.equal(unknown.title, 'There’s no page here');
  assert.match(unknown.line, /no page at “\/nope\/at\/all”/);
  assert.deepEqual([unknown.to, unknown.action], ['', 'Go to Tonight']);
  const place = words('place/no-such-place', 'desktop');
  assert.equal(place.title, 'There’s no such place');
  assert.match(place.line, /“no-such-place” isn’t a place on this house/);
  assert.equal(place.action, 'Go to the studio');
  const view = words('workshop/views/lens');
  assert.equal(view.title, 'There’s no such view');
  assert.match(view.line, /no view called “lens”/);
  assert.equal(words('why/strip/gone').title, 'There’s no such strip');
});

test('a desk job on the phone says so and leads back to Tonight', () => {
  assert.deepEqual(deskJob('Show editor'), { title: 'Show editor', line: 'This is done at a desk.', to: '', action: 'Back to Tonight' });
});

// Every path in plan 3.4's table with the name each shell gives it, written out (the deleted shells
// case's ROUTES): the sweep holds each screen's drawn heading and title to pageOf's, and this holds
// pageOf's to these words, so a name changed in the route table is a failure here.
test('every path in the plan\'s table has its own name in each shell, and the document title says it', () => {
  const table: [string, string, string][] = [
    ['', 'Tonight', 'Studio'],
    ['place/porch', 'Porch', 'Porch'],
    ['looks', 'Looks', 'Looks'],
    ['looks?for=porch', 'Looks', 'Looks'],
    ['try?look=hearth-glow&on=porch', 'Not on the house yet', 'Trying on'],
    ['look/1', 'Adjust', 'Adjust'],
    ['look/1/more', 'More settings', 'More settings'],
    ['look/1/eyes-up', 'Eyes up', 'Eyes up'],
    ['dimmers', 'Dimmers', 'Dimmers'],
    ['why/look/1', 'Why is it dark?', 'Why is it dark?'],
    ['why/strip/porch-rail', 'Why is it dark?', 'Why is it dark?'],
    // WP4's (the deleted shells case's rows): one light, the list of places, a look's list of places.
    ['light/40', 'A light', 'A light'],
    ['places', 'Places', 'Places'],
    ['look/1/place', 'Change where it is', 'Change where it is'],
    ['shows/1', 'Show editor', 'Show editor'],
    ['workshop', 'Workshop', 'Workshop'],
    ['workshop/health/power', 'Health', 'Health'],
    ['workshop/calibrate', 'Calibrate', 'Calibrate'],
    ['workshop/views/wiring', 'The Wiring view', 'The Wiring view'],
    ['workshop/places', 'Places', 'Places'],
    ['workshop/travel', 'Travel paths', 'Travel paths'],
    ['workshop/schedule', 'Schedule', 'Schedule'],
    ['device', 'This phone', 'This device'],
    ['card', 'Glowstack', 'Glowstack'],
  ];
  const got: string[] = [];
  for (const [route, phone, desktop] of table) {
    const [path = '', query = ''] = route.split('?');
    for (const [shell, name] of [['phone', phone], ['desktop', desktop]] as const) {
      const page = pageOf(match(path ? path.split('/') : [], query), path, SITE, shell);
      const title = documentTitle(pageTitle(page));
      const want = name === 'Glowstack' ? 'Glowstack' : `${name} · Glowstack`;
      if (pageTitle(page) !== name || title !== want) got.push(`${shell} /${route}: "${pageTitle(page)}", titled "${title}"; wanted "${name}", "${want}"`);
    }
  }
  assert.deepEqual(got, []);
});
