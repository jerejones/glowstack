// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { linkReader } from './connection.ts';
import { createStore } from './store.ts';

test('the shells read the socket store: connecting, open, lost since when, open again', () => {
  const store = createStore();
  const getLink = linkReader(store);
  assert.deepEqual(getLink(), { kind: 'connecting', since: null, seen: false });
  store.setStatus({ kind: 'open' });
  const open = getLink();
  assert.deepEqual(open, { kind: 'open', since: null, seen: true });
  store.setWire('site_gen', 2);
  assert.equal(getLink(), open, 'a topic is not a new link: nothing redraws');
  store.setStatus({ kind: 'lost', since: 42 });
  const lost = getLink();
  assert.deepEqual(lost, { kind: 'lost', since: 42, seen: true });
  store.setStatus({ kind: 'lost', since: 42 });
  assert.equal(getLink(), lost, 'another try is the same loss');
  store.setStatus({ kind: 'connecting' });
  assert.equal(getLink().kind, 'connecting');
  store.setStatus({ kind: 'open' });
  assert.equal(getLink().kind, 'open');
});
