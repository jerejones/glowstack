// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// How a pointer moves a slider (rangeGesture.ts): synthetic sequences for
// the mouse, a tap, a pen, a gesture refused or cut by the slider going
// disabled, and a key's step. The touch paths as Chrome orders their
// events are touchTraces.test.ts's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { IDLE, rangeStep, type RangeEffect, type RangeEvent } from './rangeGesture.ts';

/** valueAt for a slider whose value is x, from 0 to 100. */
const at = (x: number) => Math.max(0, Math.min(100, Math.round(x)));

/** run feeds the events in order and gives every effect, and the reports alone. */
export function run(events: readonly RangeEvent[]) {
  let s = IDLE;
  const effects: RangeEffect[] = [];
  for (const e of events) {
    const [next, out] = rangeStep(s, e, at);
    s = next;
    effects.push(...out);
  }
  const changes = effects.filter((f) => f.do === 'change').map((f) => (f as { value: number }).value);
  const ends = effects.filter((f) => f.do === 'end').map((f) => (f as { value: number }).value);
  return { effects, changes, ends, state: s };
}

const down = (x: number, pointer = 'touch', id = 1, disabled = false): RangeEvent => ({ type: 'down', id, pointer, button: 0, x, disabled });
const move = (x: number, pointer = 'touch', id = 1): RangeEvent => ({ type: 'move', id, pointer, x });
const up = (x: number, pointer = 'touch', id = 1): RangeEvent => ({ type: 'up', id, pointer, x });
const cancel = (pointer = 'touch', id = 1): RangeEvent => ({ type: 'cancel', id, pointer });
const touchmove: RangeEvent = { type: 'touchmove' };

test('a mouse sets the value under it on press, drags at once, and reports the end once, at its release', () => {
  const r = run([down(20, 'mouse'), move(30, 'mouse'), move(30, 'mouse'), move(50, 'mouse'), up(50, 'mouse')]);
  assert.deepEqual(r.changes, [20, 30, 50], 'each new value, once');
  assert.deepEqual(r.ends, [50], 'one end, at the release, with the last value');
  assert.deepEqual(r.effects.slice(0, 4), [{ do: 'focus' }, { do: 'capture' }, { do: 'prevent' }, { do: 'dragging', on: true }]);
  assert.deepEqual(r.effects.at(-2), { do: 'dragging', on: false });
  assert.deepEqual(r.state, IDLE);
});

test('a mouse moving with no press, or a right button, reports nothing', () => {
  assert.deepEqual(run([move(30, 'mouse'), up(30, 'mouse')]).effects, []);
  assert.deepEqual(run([{ type: 'down', id: 1, pointer: 'mouse', button: 2, x: 10, disabled: false }, move(30, 'mouse'), up(30, 'mouse')]).effects, []);
});

test('a touch reports nothing before the browser has decided: moves before its first touchmove are not a drag', () => {
  const r = run([down(40), move(41), move(42), move(43)]);
  assert.deepEqual(r.effects, []);
});

test('a touch the browser takes for its scroll (touchmove, then pointercancel) reports nothing, and its lift nothing either', () => {
  const r = run([down(40), move(41), touchmove, cancel(), move(45), up(45)]);
  assert.deepEqual(r.effects, []);
});

test('a touch the browser declines (touchmove, then pointermove) is the slider\'s: captured, and each value reported, the last at the lift', () => {
  const r = run([down(40), move(41), touchmove, move(30), move(20), up(10)]);
  assert.deepEqual(r.changes, [30, 20, 10]);
  assert.deepEqual(r.ends, [10]);
  assert.deepEqual(r.effects.slice(0, 3), [{ do: 'capture' }, { do: 'focus' }, { do: 'dragging', on: true }]);
});

test('a tap (no touchmove at all) takes focus, and reports and commits the value where it lifted', () => {
  const r = run([down(40), up(42)]);
  assert.deepEqual(r.effects, [{ do: 'focus' }, { do: 'change', value: 42 }, { do: 'end', value: 42 }]);
});

test('a pen that never shows a touchmove acts only where it lifts', () => {
  const r = run([down(40, 'pen'), move(50, 'pen'), move(60, 'pen'), up(60, 'pen')]);
  assert.deepEqual(r.changes, [60]);
  assert.deepEqual(r.ends, [60]);
});

// WP6 review 2, M1: a system gesture abandons the drag. It is answered with 'cancel', never an end, so
// nothing the drag reached is committed; a mouse's cancel mid-drag the same.
test('a cancel after the slider took the touch (a system gesture) abandons the drag: cancel, no end', () => {
  const r = run([down(40), touchmove, move(30), cancel()]);
  assert.deepEqual(r.changes, [30]);
  assert.deepEqual(r.ends, [], 'nothing committed');
  assert.deepEqual(r.effects.filter((f) => f.do === 'cancel').length, 1, 'the abandonment, once');
  assert.deepEqual(r.state, IDLE, 'and the slider owns nothing after it');
  const mouse = run([down(20, 'mouse'), move(30, 'mouse'), { type: 'cancel', id: 1, pointer: 'mouse' }]);
  assert.deepEqual([mouse.ends, mouse.effects.filter((f) => f.do === 'cancel').length], [[], 1], 'a mouse the same');
});

test('a press on a disabled slider is no gesture: nothing it does reports, even once enabled', () => {
  for (const pointer of ['mouse', 'touch']) {
    const r = run([down(40, pointer, 1, true), touchmove, move(30, pointer), up(20, pointer)]);
    assert.deepEqual(r.effects, [], pointer);
  }
});

test('disabled while a drag is under way: the drag is over, its pending value dropped, and nothing after reports', () => {
  const mouse = run([down(20, 'mouse'), move(30, 'mouse'), { type: 'disabled' }, move(60, 'mouse'), up(90, 'mouse')]);
  assert.deepEqual(mouse.changes, [20, 30]);
  assert.deepEqual(mouse.ends, [], 'no end: the value is dropped');
  const touch = run([down(40), touchmove, move(30), { type: 'disabled' }, move(60), up(90)]);
  assert.deepEqual(touch.changes, [30]);
  assert.deepEqual(touch.ends, []);
  assert.deepEqual(touch.state, IDLE);
});

test('another pointer\'s events are not this gesture\'s', () => {
  const r = run([down(40, 'touch', 1), touchmove, move(30, 'touch', 2), move(35, 'touch', 1), up(35, 'touch', 1)]);
  assert.deepEqual(r.changes, [35]);
  assert.deepEqual(r.ends, [35]);
});

test('a key\'s step (the input\'s change event) is a whole change: one end with its value', () => {
  assert.deepEqual(run([{ type: 'key', value: 79 }]).effects, [{ do: 'end', value: 79 }]);
});

// The rule as the press's adapter (rangeAdapter, decision 29): its next state and its effects, directly.
import { rangeAdapter } from './rangeGesture.ts';

test("the adapter: a mouse press gives the value under it at once and drags; its lift ends it", () => {
  const ctx = { at: (x: number) => x };
  const [s, fx] = rangeAdapter.down({ x: 30, y: 0, kind: 'mouse', button: 0 }, ctx)!;
  assert.deepEqual(fx, [{ do: 'focus' }, { do: 'capture' }, { do: 'prevent' }, { do: 'view', view: { dragging: true } }, { do: 'give', value: 30, end: false }]);
  const [m, mfx] = rangeAdapter.on(s, { type: 'move', x: 70, y: 0 }, ctx);
  assert.deepEqual(mfx, [{ do: 'give', value: 70, end: false }]);
  assert.deepEqual(rangeAdapter.on(m, { type: 'up', x: 70, y: 0, inside: true }, ctx)[1], [{ do: 'view', view: { dragging: false } }, { do: 'give', value: 70, end: true }]);
  assert.equal(rangeAdapter.down({ x: 30, y: 0, kind: 'mouse', button: 2 }, ctx), null, 'a right button is no gesture');
});

test('the adapter: a touch gives nothing until the browser has decided; a tap gives the value where it lifts, and ends it', () => {
  const ctx = { at: (x: number) => x };
  let [s, fx] = rangeAdapter.down({ x: 30, y: 0, kind: 'touch', button: 0 }, ctx)!;
  assert.deepEqual(fx, []);
  [s, fx] = rangeAdapter.on(s, { type: 'move', x: 60, y: 0 }, ctx);
  assert.deepEqual(fx, [], 'undecided');
  assert.deepEqual(rangeAdapter.on(s, { type: 'up', x: 42, y: 0, inside: true }, ctx)[1], [{ do: 'focus' }, { do: 'give', value: 42, end: false }, { do: 'give', value: 42, end: true }]);
});
