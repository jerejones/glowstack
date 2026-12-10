// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { DESK_JOB_ALSO, deskJob, notAtDesk, notFound, pageOf, pageTitle } from './page.ts';
import { documentTitle, match, ROUTES } from './routes.ts';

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
  // A Workshop desk page leads back to the Workshop, which lists it (W6a, W7).
  assert.deepEqual(deskJob('Schedule', 'workshop/schedule'), { title: 'Schedule', line: 'This is done at a desk.', to: 'workshop', action: 'Back to the Workshop', also: DESK_JOB_ALSO['workshop/schedule'] });
});

// FX5c, WR22: each Workshop desk job says, in one line with its link, where the phone shows what the page is about;
// the Show editor, no Workshop page, says nothing more. (Plant: no line for Travel paths fails there.)
test('a Workshop desk job says where the phone shows the same thing', () => {
  const rows: [string, string, string, string][] = [
    ['Places', 'workshop/places', 'A place’s strips and its zone are shown in the Places view.', 'workshop/views/places'],
    ['Travel paths', 'workshop/travel?path=p1', 'A path’s strips and its length are shown in the Travel view.', 'workshop/views/travel'],
    ['Schedule', 'workshop/schedule?date=2026-11-10', 'A timed look that is on is tagged on Tonight; when one next runs is read at a desk.', ''],
  ];
  for (const [title, path, line, to] of rows) {
    const m = deskJob(title, path);
    assert.equal(m.line, 'This is done at a desk.', title);
    assert.equal(m.also?.line, line, title);
    assert.equal(m.also?.to, to, title);
  }
  assert.equal(deskJob('Show editor', 'shows/s1').also, undefined);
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
    ['why/strip/porch-rail', 'Why is Porch rail dark?', 'Why is Porch rail dark?'], // named by its strip, as a place is (WP4)
    // WP4's (the deleted shells case's rows): one light, the list of places, a look's list of places.
    ['light/40', 'A light', 'A light'],
    ['places', 'Places', 'Places'],
    ['look/1/place', 'Change where it is', 'Change where it is'],
    ['shows/1', 'Show editor', 'Show editor'],
    ['workshop', 'Workshop', 'Health'], // at a desk the Workshop opens on its Health page (W4)
    ['workshop/health/power', 'Power', 'Power'],
    ['workshop/calibrate', 'Calibrate', 'Calibrate'],
    ['workshop/views/wiring', 'Wiring', 'Wiring'],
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
  const name = (path: string, l: typeof looks | null = looks) => pageTitle(pageOf(match(path.split('/')), path, site, 'phone', l));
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
  assert.equal(pageTitle(pageOf(match(['light', '40']), 'light/40', null, 'phone')), 'A light', 'before the site');
});

test('review 1, S4: a view a later package builds at the desk says so there, with the way back to the studio', () => {
  const later = ROUTES.filter((r) => r.desk === 'later').map((r) => r.name).sort();
  // FX2, S10: a try-on's More settings and a named setting open the panel there, and Places the studio with the
  // place names in hand, and a place's light path opens in the panel (S1); only This device is later.
  assert.deepEqual(later, ['device']); // one light's card is the studio's (WP9 review 1, S1)
  assert.deepEqual(notAtDesk('Places', 'house-places'), { title: 'Places', line: 'This view is not built at the desk yet. A phone has it now.', to: '', action: 'Back to the studio' });
  // Review 2, S2: no promise of a view the phone has not built. Every 'later' route is one it has (WP4's
  // screens; This phone, Manage looks and a try-on's settings screens are WP7's).
  assert.equal(notAtDesk('x', 'nowhere').line, 'This view is not built at the desk yet.');
  for (const r of later.filter((x) => x !== 'device')) assert.match(notAtDesk('x', r).line, /A phone has it now/, r);
  // FX1b, WS22: This device at a desk says the setting is a phone's and what it does there, never that it is to come.
  const device = notAtDesk('This device', 'device');
  assert.ok(!/not built/.test(device.line), device.line);
  assert.match(device.line, /^Owner tools are a setting of a phone/);
  assert.equal(device.action, 'Back to the studio');
});

// WP6's: a look's own screen (Adjust) and Eyes up are named by the look, and once it is gone by that; the
// Stays on sheet over Adjust keeps its own title over a look that is on, and says the look is gone.
test('Adjust, Eyes up and Stays on are named by the look, or that it is no longer on', () => {
  const looks = [{ id: '7', name: 'Hearth glow' }];
  const name = (path: string, l: typeof looks | null = looks) => pageTitle(pageOf(match(path.split('/')), path, SITE, 'phone', l));
  assert.equal(name('look/7'), 'Hearth glow');
  assert.equal(name('look/7/eyes-up'), 'Hearth glow');
  assert.equal(name('look/7/time'), 'Stays on');
  for (const gone of ['look/8', 'look/8/eyes-up', 'look/8/time']) assert.equal(name(gone), 'That look is no longer on', gone);
  assert.equal(name('look/7', null), 'Adjust', 'before the looks are known, the route\'s own name');
});
