// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { hasDots, isDashed, keyOf, sameLooks, stripLook } from './states.ts';

test('the six states, from condition, light and mode', () => {
  assert.equal(stripLook('working', true, true, 'live').state, 'lit');
  assert.equal(stripLook('working', true, false, 'live').state, 'off');
  assert.equal(stripLook('not_wired', null, false, 'live').state, 'not_wired');
  assert.equal(stripLook('not_wired', null, true, 'live').state, 'not_wired', 'the house never lights a strip that is not wired');
  assert.equal(stripLook('not_wired', null, true, 'tryOn').state, 'tried_on', 'a try-on shows how it would look');
  assert.equal(stripLook('not_wired', null, false, 'tryOn').state, 'not_wired', 'a try-on that does not reach it');
  assert.equal(stripLook('repair', true, true, 'live').state, 'repair');
  assert.equal(stripLook('replace', true, false, 'tryOn').state, 'replace');
});

test('a controller not answering is an outline over the strip\'s own state; not known is no outline', () => {
  assert.deepEqual(stripLook('working', false, true, 'live'), { state: 'lit', unanswered: true });
  assert.deepEqual(stripLook('not_wired', false, false, 'live'), { state: 'not_wired', unanswered: true });
  assert.equal(stripLook('working', null, true, 'live').unanswered, false);
});

test('shapes: dots for lit, off and tried on; a dashed line for the rest, tried on included', () => {
  assert.deepEqual(['lit', 'off', 'tried_on', 'not_wired', 'repair', 'replace'].map((s) => hasDots(s as never)), [true, true, true, false, false, false]);
  assert.deepEqual(['lit', 'off', 'tried_on', 'not_wired', 'repair', 'replace'].map((s) => isDashed(s as never)), [false, false, true, true, true, true]);
});

test('the key lists only what some strip shows, in a fixed order', () => {
  const looks = [stripLook('not_wired', false, false, 'live'), stripLook('working', null, true, 'live'), stripLook('replace', null, false, 'live')];
  assert.deepEqual(keyOf(looks), ['lit', 'not_wired', 'replace', 'unanswered']);
  assert.deepEqual(keyOf([]), []);
});

test('sameLooks', () => {
  const a = [stripLook('working', null, true, 'live')];
  assert.equal(sameLooks(a, [stripLook('working', true, true, 'live')]), true);
  assert.equal(sameLooks(a, [stripLook('working', false, true, 'live')]), false);
  assert.equal(sameLooks(a, []), false);
});
