// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { deskJob, notFound, pageOf, pageTitle } from './page.ts';
import { match } from './routes.ts';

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
