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
  // A system gesture abandons a drag: 'cancel', never 'end', so nothing it reached is committed (WP6 review 2, M1).
  assert.deepEqual(run([{ type: 'down', kind: 'touch' }, { type: 'touchmove' }, { type: 'move' }, { type: 'cancel' }]), ['none', 'none', 'start', 'cancel'], 'a system gesture abandons a drag');
});

test('a mouse drags once it moves', () => {
  assert.deepEqual(run([{ type: 'down', kind: 'mouse' }, { type: 'move', far: true }, { type: 'up' }]), ['none', 'start', 'end']);
});

// Review 2, R2: a mouse click that does not move is a tap, not a drag.
test('a mouse click is a tap; a mouse drag starts only once it has moved', () => {
  assert.deepEqual(run([{ type: 'down', kind: 'mouse' }, { type: 'up' }]), ['none', 'tap']);
  assert.deepEqual(run([{ type: 'down', kind: 'mouse' }, { type: 'move', far: false }, { type: 'up' }]), ['none', 'none', 'tap'], 'a hand that trembles a pixel still clicks');
  assert.deepEqual(run([{ type: 'down', kind: 'mouse' }, { type: 'move', far: false }, { type: 'move', far: true }, { type: 'move', far: true }, { type: 'up' }]), ['none', 'none', 'start', 'move', 'end']);
});
