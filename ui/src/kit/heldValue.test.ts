// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { IDLE, shown, step, type Held, type HeldEvent } from './heldValue.ts';

/** run applies events with the server's value changing between them, and gives what is shown after each. */
function run(events: (HeldEvent<number> | { server: number })[], server = 10): number[] {
  let h: Held<number> = IDLE;
  const out: number[] = [];
  for (const e of events) {
    if ('server' in e) server = e.server;
    else h = step(h, e);
    out.push(shown(h, server));
  }
  return out;
}

test("a control shows the server's value, except during its own gesture", () => {
  assert.deepEqual(run([{ server: 20 }]), [20], 'a change from elsewhere shows');
  assert.deepEqual(run([{ type: 'move', value: 50 }, { server: 20 }, { type: 'move', value: 60 }]), [50, 50, 60], 'during the gesture, its own value');
});

test('when the gesture ends, by any route, the server value shows at once', () => {
  for (const end of ['end', 'cancel', 'closed'] as const) {
    assert.deepEqual(run([{ type: 'move', value: 50 }, { type: end }]), [50, 10], `${end}: back to the server's until it says otherwise`);
    assert.deepEqual(run([{ type: 'move', value: 50 }, { type: end }, { server: 20 }]), [50, 10, 20], `${end}: and a later change from elsewhere shows`);
  }
});
