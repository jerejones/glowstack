// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { IDLE, step, type Action, type Event } from './arbiter.ts';

const run = (events: Event[]): Action[] => {
  let s = IDLE;
  const out: Action[] = [];
  for (const e of events) {
    const [next, a] = step(s, e);
    s = next;
    out.push(a);
  }
  return out;
};

test('a touch the browser takes for its scroll reports nothing at all', () => {
  assert.deepEqual(run([{ type: 'down', kind: 'touch' }, { type: 'touchmove' }, { type: 'cancel' }, { type: 'up' }]), ['none', 'none', 'none', 'none']);
  // a finger that drifts sideways a little and then scrolls: still nothing before the browser decides
  assert.deepEqual(run([{ type: 'down', kind: 'touch' }, { type: 'move' }, { type: 'touchmove' }, { type: 'cancel' }]), ['none', 'none', 'none', 'none']);
});

test('a touch the browser declines is the control drag; a lift with no move is a tap', () => {
  assert.deepEqual(run([{ type: 'down', kind: 'touch' }, { type: 'touchmove' }, { type: 'move' }, { type: 'move' }, { type: 'up' }]), ['none', 'none', 'start', 'move', 'end']);
  assert.deepEqual(run([{ type: 'down', kind: 'touch' }, { type: 'up' }]), ['none', 'tap']);
  assert.deepEqual(run([{ type: 'down', kind: 'touch' }, { type: 'touchmove' }, { type: 'move' }, { type: 'cancel' }]), ['none', 'none', 'start', 'end'], 'a system gesture ends a drag where it stands');
});

test('a mouse drags at once', () => {
  assert.deepEqual(run([{ type: 'down', kind: 'mouse' }, { type: 'move' }, { type: 'up' }]), ['start', 'move', 'end']);
});
