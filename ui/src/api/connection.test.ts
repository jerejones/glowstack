// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { linkReader } from './connection.ts';
import { createStore } from './store.ts';
import type { StateMessage } from './types.gen.ts';

const first = (epoch: number): StateMessage => ({ type: 'state', first: true, v: epoch, gen: 0, epoch, session: 'S', screen: 's1', topics: {}, changes: [], touched: [] });

test('the shells read the socket store: connecting, open, lost since when, open again', () => {
  const store = createStore();
  const getLink = linkReader(store);
  assert.deepEqual(getLink(), { kind: 'connecting', since: null, tooMany: null, seen: false });
  store.apply(first(1));
  assert.equal(getLink().kind, 'connecting', 'a new socket is Checking until a pong');
  store.setStatus({ kind: 'open' }); // the socket counted a pong
  const open = getLink();
  assert.deepEqual(open, { kind: 'open', since: null, tooMany: null, seen: true });
  store.apply({ type: 'state', v: 2, gen: 0, epoch: 1, topics: {}, changes: [], touched: [] });
  assert.equal(getLink(), open, 'a state message is not a new link: nothing redraws');
  store.setStatus({ kind: 'lost', since: 42 });
  const lost = getLink();
  assert.deepEqual(lost, { kind: 'lost', since: 42, tooMany: null, seen: true });
  store.setStatus({ kind: 'lost', since: 42 });
  assert.equal(getLink(), lost, 'another try is the same loss');
  store.apply(first(2));
  assert.equal(getLink().kind, 'connecting');
});

test('a screen Checking (no answer since its last uncertainty) is not open: nothing may be sent', () => {
  const store = createStore();
  const getLink = linkReader(store);
  store.apply(first(1));
  store.setStatus({ kind: 'checking' });
  assert.equal(getLink().kind, 'connecting');
  store.setStatus({ kind: 'open' });
  assert.equal(getLink().kind, 'open');
});

test('too many screens: the server\'s words, and a screen that never had the house says so', () => {
  const store = createStore();
  const getLink = linkReader(store);
  store.setStatus({ kind: 'lost', since: 7, tooMany: 'Glowstack is already open on 16 screens.' });
  assert.deepEqual(getLink(), { kind: 'lost', since: 7, tooMany: 'Glowstack is already open on 16 screens.', seen: false });
});
