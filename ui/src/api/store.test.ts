// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from './store.ts';
import type { Change, StateMessage } from './types.gen.ts';

const house = (ids: string[]) => ({ looks: ids.map((id) => ({ id })) }) as unknown as NonNullable<StateMessage['topics']['house']>;
const msg = (m: Partial<StateMessage>): StateMessage => ({ type: 'state', v: 1, gen: 0, epoch: 1, topics: {}, changes: [], touched: [], ...m });

test('the first message replaces everything; the store is Checking until the socket counts a pong', () => {
  const s = createStore();
  assert.equal(s.getSnapshot().status.kind, 'connecting');
  s.apply(msg({ first: true, v: 5, epoch: 1, session: 'S', screen: 's1', topics: { house: house(['1']), looks: { looks: [] } } }));
  let snap = s.getSnapshot();
  assert.deepEqual([snap.status.kind, snap.v, snap.epoch, snap.session, snap.screen], ['checking', 5, 1, 'S', 's1']);
  assert.ok(snap.topics.looks);
  // A reconnect: what the old socket left goes.
  s.apply(msg({ first: true, v: 9, epoch: 2, session: 'S', screen: 's1', topics: { house: house([]) } }));
  snap = s.getSnapshot();
  assert.equal(snap.topics.looks, undefined);
  assert.equal(snap.epoch, 2);
});

test('later messages replace only their topics, and say who changed what', () => {
  const s = createStore();
  s.apply(msg({ first: true, v: 5, topics: { house: house(['1']), looks: { looks: [] } } }));
  const seen: Change[][] = [];
  s.onChanges((c) => seen.push(c));
  let calls = 0;
  s.subscribe(() => calls++);
  const change: Change = { v: 6, at: 'now', by: { kind: 'cli', label: 'Command line' }, what: 'put_on', ids: ['2'], text: 'Command line put Solid on Porch' };
  s.apply(msg({ v: 6, topics: { house: house(['2', '1']) }, changes: [change] }));
  const snap = s.getSnapshot();
  assert.equal(snap.v, 6);
  assert.deepEqual(snap.topics.house?.looks?.map((l) => l.id), ['2', '1']);
  assert.ok(snap.topics.looks);
  assert.deepEqual(seen, [[change]]);
  assert.equal(calls, 1);
});

test('a message from an older socket, or an older v, is ignored', () => {
  const s = createStore();
  s.apply(msg({ first: true, v: 5, epoch: 2, topics: { house: house(['1']) } }));
  s.apply(msg({ v: 7, epoch: 1, topics: { house: house([]) } }));
  s.apply(msg({ v: 4, epoch: 2, topics: { house: house([]) } }));
  assert.deepEqual(s.getSnapshot().topics.house?.looks?.map((l) => l.id), ['1']);
  assert.equal(s.getSnapshot().v, 5);
});

test('lost, and back', () => {
  const s = createStore();
  s.apply(msg({ first: true }));
  s.setStatus({ kind: 'lost', since: 900 });
  assert.deepEqual(s.getSnapshot().status, { kind: 'lost', since: 900 });
  s.apply(msg({ first: true, epoch: 2 }));
  assert.equal(s.getSnapshot().status.kind, 'checking');
  s.setSessionLost(true);
  assert.equal(s.getSnapshot().sessionLost, true);
});
