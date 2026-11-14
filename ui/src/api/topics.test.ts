// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createTopicWants, topicsFor } from './topics.ts';
import { ALL_TOPICS } from './socket.ts';
import { createStore } from './store.ts';

test('a topic is watched while any screen wants it, and forgotten when the last lets go', () => {
  const log: string[] = [];
  const w = createTopicWants(() => log.push(`changed ${w.names().join(',')}`), (n) => log.push(`gone ${n}`));
  const a = w.want('health');
  const b = w.want('health');
  assert.deepEqual(w.names(), ['health']);
  a();
  a(); // a second call does nothing
  assert.deepEqual(w.names(), ['health'], 'still wanted by the second screen');
  b();
  assert.deepEqual(w.names(), []);
  assert.deepEqual(log, ['changed health', 'changed ', 'gone health']);
});

test('the watch is the defaults while nothing more is wanted, and the defaults and the Workshop topic after', () => {
  assert.equal(topicsFor([]), null);
  assert.deepEqual(topicsFor(['health']), [...ALL_TOPICS, 'health']);
});

test('the store forgets a dropped topic and keeps its version', () => {
  const s = createStore();
  s.apply({ type: 'state', v: 3, gen: 0, epoch: 1, first: true, topics: { health: { needs: [] } } as never, changes: null, touched: null });
  let told = 0;
  s.subscribe(() => told++);
  s.drop('health');
  assert.equal(s.getSnapshot().topics.health, undefined);
  assert.equal(s.getSnapshot().v, 3);
  assert.equal(told, 1);
  s.drop('health');
  assert.equal(told, 1, 'nothing to drop: nobody told');
});
