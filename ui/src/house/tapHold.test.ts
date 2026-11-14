// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPresses } from '../kit/press.ts';
import { HOLD_MS } from './pick.ts';
import { tapHold, tapHoldAdapter } from './tapHold.ts';

// The house's tap and hold as the stage drives them (HouseStage.tsx): a claim of the owner's press with this adapter,
// and the hold's timer the press's own (review 2, M2). A manual clock: nothing waits on time.
function stage() {
  const doc = new EventTarget();
  const win = new EventTarget();
  const timers = new Map<number, () => void>();
  let n = 0;
  const clock = { setTimeout: (fn: () => void, _ms: number) => (timers.set(++n, fn), n), clearTimeout: (t: unknown) => void timers.delete(t as number) };
  const presses = createPresses({ doc, win, clock });
  const canvas = { id: 'canvas' } as unknown as Element;
  const told: string[] = [];
  const token = {};
  const fire = (type: string, x = 0, target: unknown = canvas) => {
    const e = Object.assign(new Event(type), { pointerId: 1, pointerType: 'mouse', button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: 0 });
    Object.defineProperty(e, 'target', { value: target });
    doc.dispatchEvent(e);
  };
  const press = () => {
    fire('pointerdown');
    const r = tapHold((hold) => told.push(hold ? 'hold' : 'tap'));
    assert.ok(presses.claim(1, token, () => true, { adapter: tapHoldAdapter, ctx: null, el: canvas, view: r.view }));
    presses.timer(token, r.held, HOLD_MS);
  };
  const elapse = () => {
    for (const [k, fn] of [...timers]) {
      timers.delete(k);
      fn();
    }
  };
  return { presses, fire, press, elapse, told, timers, win };
}

test('tap and hold: a tap, a hold once and its release nothing more, a turn neither', () => {
  const s = stage();
  s.press();
  s.fire('pointerup');
  assert.deepEqual(s.told, ['tap']);
  s.press();
  s.elapse();
  s.fire('pointerup');
  assert.deepEqual(s.told, ['tap', 'hold'], 'the hold opens once; its release does nothing else');
  s.press();
  s.fire('pointermove', 40);
  s.elapse();
  s.fire('pointerup', 40);
  assert.deepEqual(s.told, ['tap', 'hold'], 'a press that went far is the picture turning');
  s.presses.stop();
});

test("a hold's timer ends with its press: the window's blur, a cancel, a release outside, Escape (review 2, M2)", () => {
  const s = stage();
  // The reviewer's schedule: down on a light, the window blurs, the pointer comes up outside the picture.
  s.press();
  s.win.dispatchEvent(new Event('blur'));
  s.fire('pointerup', 0, { id: 'outside' });
  assert.equal(s.timers.size, 0, 'no timer is left behind');
  s.elapse();
  s.press();
  s.fire('pointercancel');
  s.elapse();
  s.press();
  s.fire('pointerup', 0, { id: 'outside' });
  s.elapse();
  s.press();
  s.presses.abandonClaimed();
  s.elapse();
  assert.deepEqual(s.told, [], 'nothing opens, and a release outside the picture is no tap');
  s.presses.stop();
});
