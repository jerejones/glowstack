// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { getConnection, getLink, retryDelay, setConnection, subscribeConnection } from './connection.ts';

test('retries come 1 to 10 seconds apart, backing off', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 20].map(retryDelay), [1000, 2000, 4000, 8000, 10000, 10000, 10000]);
  assert.equal(retryDelay(-1), 1000);
});

test('the connection starts connecting and tells every reader when it changes', () => {
  assert.deepEqual(getConnection(), { kind: 'connecting' });
  let told = 0;
  const stop = subscribeConnection(() => told++);
  setConnection({ kind: 'lost', server: null, since: 1 });
  assert.equal(getConnection().kind, 'lost');
  assert.equal(told, 1);
  stop();
  setConnection({ kind: 'connecting' });
  assert.equal(told, 1, 'a reader that stopped listening hears nothing');
});

test('the shells read one small shape: what the connection is, and since when it was lost', () => {
  setConnection({ kind: 'connecting' });
  assert.deepEqual(getLink(), { kind: 'connecting', since: null });
  const server = { version: 'x', boot: 'b', gen: 1, practice: true, started: '' };
  setConnection({ kind: 'open', server });
  const open = getLink();
  assert.deepEqual(open, { kind: 'open', since: null });
  setConnection({ kind: 'open', server: { ...server, gen: 2 } });
  assert.equal(getLink(), open, 'the same answer is the same object, so nothing redraws');
  setConnection({ kind: 'lost', server, since: 42 });
  assert.deepEqual(getLink(), { kind: 'lost', since: 42 });
  setConnection({ kind: 'connecting' });
});
