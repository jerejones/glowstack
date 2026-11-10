// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { linkReader } from './connection.ts';
import { createStore } from './store.ts';
import type { StateMessage } from './types.gen.ts';

const first = (epoch: number): StateMessage => ({ type: 'state', at: 1, first: true, v: epoch, gen: 0, epoch, session: 'S', screen: 's1', topics: {}, changes: [] });

test('the shells read the socket store: connecting, open, lost since when, open again', () => {
  const store = createStore();
  const getLink = linkReader(store);
  assert.deepEqual(getLink(), { kind: 'connecting', since: null });
  store.apply(first(1));
  const open = getLink();
  assert.deepEqual(open, { kind: 'open', since: null });
  store.apply({ type: 'state', at: 2, v: 2, gen: 0, epoch: 1, topics: {}, changes: [] });
  assert.equal(getLink(), open, 'a state message is not a new link: nothing redraws');
  store.setStatus({ kind: 'lost', since: 42, retryAt: 1042 });
  const lost = getLink();
  assert.deepEqual(lost, { kind: 'lost', since: 42 });
  store.setStatus({ kind: 'lost', since: 42, retryAt: 3042 });
  assert.equal(getLink(), lost, 'another try is the same loss');
  store.apply(first(2));
  assert.deepEqual(getLink(), { kind: 'open', since: null });
});
