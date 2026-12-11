// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Effect, PressEvent } from '../kit/pointer.ts';
import { tapHold, tapHoldAdapter, type TapHoldState } from './tapHold.ts';

// The house's tap and hold as HouseCanvas drives them: the adapter's views go to tapHold's record, the hold's timer
// calls held.
function press(told: string[]) {
  const r = tapHold((hold) => told.push(hold ? 'hold' : 'tap'));
  const started = tapHoldAdapter.down({ x: 0, y: 0, kind: 'mouse', button: 0 }, null);
  assert.ok(started);
  let s: TapHoldState = started[0];
  const on = (e: PressEvent) => {
    const [next, effects] = tapHoldAdapter.on(s, e, null);
    s = next;
    for (const f of effects as Effect[]) if (f.do === 'view') r.view(f.view);
  };
  return { on, held: r.held };
}

test('tap and hold: a tap, a hold once and its release nothing more, a turn neither', () => {
  const told: string[] = [];
  press(told).on({ type: 'up', x: 0, y: 0, inside: true });
  assert.deepEqual(told, ['tap']);
  const h = press(told);
  h.held();
  h.on({ type: 'up', x: 0, y: 0, inside: true });
  assert.deepEqual(told, ['tap', 'hold'], 'the hold opens once; its release does nothing else');
  const t = press(told);
  t.on({ type: 'move', x: 40, y: 0 });
  t.held();
  t.on({ type: 'up', x: 40, y: 0, inside: true });
  assert.deepEqual(told, ['tap', 'hold'], 'a press that went far is the picture turning');
});

test('a release outside the picture is no tap, and a right button is no press', () => {
  const told: string[] = [];
  press(told).on({ type: 'up', x: 0, y: 0, inside: false });
  assert.deepEqual(told, []);
  assert.equal(tapHoldAdapter.down({ x: 0, y: 0, kind: 'mouse', button: 2 }, null), null);
});
