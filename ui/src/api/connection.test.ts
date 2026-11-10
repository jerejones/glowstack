// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { getConnection, retryDelay, setConnection, subscribeConnection } from './connection.ts';

test('retries come 1 to 10 seconds apart, backing off', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 20].map(retryDelay), [1000, 2000, 4000, 8000, 10000, 10000, 10000]);
  assert.equal(retryDelay(-1), 1000);
});

test('the connection starts connecting and tells every reader when it changes', () => {
  assert.deepEqual(getConnection(), { state: 'connecting' });
  let told = 0;
  const stop = subscribeConnection(() => told++);
  setConnection({ state: 'lost', server: null, since: 1 });
  assert.equal(getConnection().state, 'lost');
  assert.equal(told, 1);
  stop();
  setConnection({ state: 'connecting' });
  assert.equal(told, 1, 'a reader that stopped listening hears nothing');
});
