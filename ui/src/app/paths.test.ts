// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeSegment, join, relative, resolve, segments } from './paths.ts';

const MOUNT = 'http://h/v2/';
const PROXIED = 'http://h/prefix/v2/';

test('segments is where a URL is inside the mount', () => {
  assert.deepEqual(segments('http://h/v2/', MOUNT), []);
  assert.deepEqual(segments('http://h/v2', MOUNT), []);
  assert.deepEqual(segments('http://h/v2/kit', MOUNT), ['kit']);
  assert.deepEqual(segments('http://h/v2/kit/?x=1#y', MOUNT), ['kit']);
  assert.deepEqual(segments('http://h/v2/look/12/more', MOUNT), ['look', '12', 'more']);
  assert.deepEqual(segments('http://h/prefix/v2/look/12/more', PROXIED), ['look', '12', 'more']);
  assert.deepEqual(segments('http://h/v2//looks//', MOUNT), ['looks']);
});

test('a URL outside the mount is null', () => {
  assert.equal(segments('http://h/elsewhere', MOUNT), null);
  assert.equal(segments('http://h/v2x/kit', MOUNT), null);
});

test('each segment is decoded on its own, so an encoded slash stays in its segment', () => {
  assert.deepEqual(segments('http://h/v2/%6Bit', MOUNT), ['kit']);
  assert.deepEqual(segments('http://h/v2/place/a%2Fb', MOUNT), ['place', 'a/b']);
  assert.deepEqual(segments('http://h/v2/place/a%2Fb/more', MOUNT), ['place', 'a/b', 'more']);
  assert.deepEqual(segments('http://h/v2/place/Porch%20rail', MOUNT), ['place', 'Porch rail']);
});

test('a malformed escape never throws: the segment stays as written', () => {
  assert.deepEqual(segments('http://h/v2/%E0%A4%A', MOUNT), ['%E0%A4%A']);
  assert.deepEqual(segments('http://h/v2/place/%zz/ok%20', MOUNT), ['place', '%zz', 'ok ']);
  assert.equal(decodeSegment('%'), '%');
});

test('join encodes each segment', () => {
  assert.equal(join([]), '');
  assert.equal(join(['place', 'a/b']), 'place/a%2Fb');
  assert.equal(join(['place', 'Porch rail?']), 'place/Porch%20rail%3F');
});

test('resolve stays under the mount, even for a leading slash', () => {
  assert.equal(resolve('looks', PROXIED), 'http://h/prefix/v2/looks');
  assert.equal(resolve('/looks', PROXIED), 'http://h/prefix/v2/looks');
  assert.equal(resolve('', PROXIED), 'http://h/prefix/v2/');
  assert.equal(resolve('./', PROXIED), 'http://h/prefix/v2/');
  assert.equal(resolve('looks?for=porch', MOUNT), 'http://h/v2/looks?for=porch');
});

test('relative is resolve backwards', () => {
  for (const to of ['', 'looks', 'place/a%2Fb', 'looks?for=porch', 'look/12/more']) {
    assert.equal(relative(resolve(to, PROXIED), PROXIED), to);
  }
  assert.equal(relative('http://h/elsewhere', MOUNT), null);
});
