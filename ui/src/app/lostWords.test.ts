// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lostWords } from './lostWords.ts';
import { WORDS } from '../words.ts';

const at = new Date(2026, 0, 1, 21, 38).getTime();

test('a screen that has had the house says how it looked, then why nothing can be changed, in its shell\'s words', () => {
  assert.deepEqual(lostWords({ kind: 'lost', since: at, tooMany: null, seen: true }, 'phone'), {
    lookedAt: 'This is how the house looked at 9:38 pm.',
    why: 'Nothing can be changed from this phone until it is back.',
  });
  assert.equal(lostWords({ kind: 'lost', since: at, tooMany: null, seen: true }, 'desktop').why, 'Nothing can be changed from this screen until it is back.');
});

test('a screen that never had the house says nothing of how it looked (the deleted socket case\'s "never had the house")', () => {
  assert.equal(lostWords({ kind: 'lost', since: at, tooMany: null, seen: false }, 'phone').lookedAt, null);
  assert.equal(lostWords({ kind: 'lost', since: null, tooMany: null, seen: true }, 'phone').lookedAt, null);
});

test('at the server\'s limit of screens, why is the server\'s own words', () => {
  const tooMany = 'Glowstack is already open on 16 screens, the most it serves at once. Close it on another screen; this one keeps trying.';
  const w = lostWords({ kind: 'lost', since: at, tooMany, seen: false }, 'phone');
  assert.deepEqual(w, { lookedAt: null, why: tooMany });
  assert.notEqual(w.why, WORDS.reconnectingWhy('phone'));
});
