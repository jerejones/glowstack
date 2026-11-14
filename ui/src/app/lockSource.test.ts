// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The lock ends every gesture at its source (lock.ts's ending, putting.ts's
// putOn; WP7 review 7, N3), against the real owner, setting, sender and the
// panel's guard: the reviewer's schedule, a step queued behind the one in
// flight, the end pressed, the first answered before any render. In a file
// of its own: the lock's count is this module's, and the end here is held.

import test from 'node:test';
import assert from 'node:assert/strict';
import type { Outcome } from '../api/commands.ts';
import { createSender } from '../api/sender.ts';
import { createPresses, type Adapter } from '../kit/press.ts';
import { createSetting } from '../kit/setting.ts';
import { guarded } from '../studio/tryEdit.ts';
import { ending, lockedFor } from './lock.ts';

test("review 7, N3: a step already waiting behind the one in flight is retired at the lock's source, and the press ends there", async () => {
  const doc = new EventTarget();
  const win = new EventTarget();
  const presses = createPresses({ doc, win });
  const fired: { v: number; locked: boolean }[] = [];
  const answers: ((o: Outcome) => void)[] = [];
  const sender = guarded(
    createSender((v) => ({ id: 'x', fire: () => (fired.push({ v: v.brightness as number, locked: lockedFor() !== null }), { id: 'x', outcome: new Promise<Outcome>((ok) => answers.push(ok)) }) }), { gap: 0 }),
    { locked: () => lockedFor(), refused() {}, sending() {} },
  );
  const s = createSetting<number>(() => ({ send: (v, phase) => sender.set({ brightness: v }, phase) }));
  s.shown(1);
  const heard: unknown[] = [];
  const adapter: Adapter<null, null> = { down: () => [null, []], on: (st, e) => (heard.push(e), [st, e.type === 'move' ? [{ do: 'give', value: e.x, end: false }] : []]) };
  const fire = (type: string, x = 0) => doc.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: x }));
  fire('pointerdown');
  assert.ok(presses.claim(1, {}, () => true, { adapter, ctx: null, settings: [s] }));
  fire('pointermove', 0.6); // in flight
  fire('pointermove', 0.3); // waits behind it
  let endAnswer!: (o: Outcome) => void;
  void ending(new Promise<Outcome>((ok) => (endAnswer = ok))); // the end pressed: the lock's source
  assert.equal(s.active, false, 'the gesture ended at the source');
  answers.shift()?.({ kind: 'done' } as Outcome); // the first step answered, before any render
  for (let i = 0; i < 10; i++) await Promise.resolve();
  const n = heard.length;
  fire('pointermove', 0.2); // the pointer goes on
  assert.equal(heard.length, n, 'the press ended at the source: its adapter hears nothing more');
  assert.deepEqual(fired, [{ v: 0.6, locked: false }], 'only the step in flight before the end; nothing fired while the lock held');
  endAnswer({ kind: 'done' } as Outcome);
  presses.stop();
});
