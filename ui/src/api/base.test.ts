// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { apiBase, apiURL, DEFAULT_API, pagePath } from './base.ts';

test('the API sits beside the mount', () => {
  assert.equal(apiBase(DEFAULT_API, 'http://h/v2/'), 'http://h/api/ui/v1/');
});

test('a deep path resolves through <base>, which points back at the mount', () => {
  // uiapi writes <base href="../../"> for /v2/look/12/more.
  const base = new URL('../../', 'http://h/v2/look/12/more').href;
  assert.equal(apiBase(DEFAULT_API, base), 'http://h/api/ui/v1/');
});

test('a proxy prefix is kept', () => {
  const base = new URL('../../', 'http://h/prefix/v2/look/12/more').href;
  assert.equal(apiBase(DEFAULT_API, base), 'http://h/prefix/api/ui/v1/');
});

test('a missing meta tag falls back to the default', () => {
  assert.equal(apiBase(null, 'http://h/v2/'), 'http://h/api/ui/v1/');
  assert.equal(apiBase('', 'http://h/v2/'), 'http://h/api/ui/v1/');
});

test('the root always ends in a slash and drops a query', () => {
  assert.equal(apiBase('../api/ui/v1?x=1', 'http://h/v2/'), 'http://h/api/ui/v1/');
});

test('paths join under the root, never at the host', () => {
  const root = 'http://h/prefix/api/ui/v1/';
  assert.equal(apiURL(root, 'server'), 'http://h/prefix/api/ui/v1/server');
  assert.equal(apiURL(root, '/server'), 'http://h/prefix/api/ui/v1/server');
  assert.equal(apiURL(root, 'looks/3/thumb.png'), 'http://h/prefix/api/ui/v1/looks/3/thumb.png');
});

test('pagePath is the path inside the mount', () => {
  assert.equal(pagePath('http://h/v2/', 'http://h/v2/'), '');
  assert.equal(pagePath('http://h/v2/kit', 'http://h/v2/'), 'kit');
  assert.equal(pagePath('http://h/v2/kit/?x=1', 'http://h/v2/'), 'kit');
  assert.equal(pagePath('http://h/prefix/v2/kit', 'http://h/prefix/v2/'), 'kit');
  assert.equal(pagePath('http://h/v2/look/12/more', 'http://h/v2/'), 'look/12/more');
  assert.equal(pagePath('http://h/elsewhere', 'http://h/v2/'), '');
  assert.equal(pagePath('http://h/v2/%6Bit', 'http://h/v2/'), 'kit');
  assert.equal(pagePath('http://h/v2/%E0%A4%A', 'http://h/v2/'), '%E0%A4%A'); // malformed: no throw
});
