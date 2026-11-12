// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { pageOf, pageTitle } from './page.ts';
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
