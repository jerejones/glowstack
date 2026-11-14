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

// The rule as the press's adapter (dragAdapter, decision 29): its next state and its effects, directly. Its
// endings in a press (a blur, a cancel, a second pointer) are the owner's table (press.test.ts).
import { dragAdapter, type DragCtx } from './arbiter.ts';
import type { Effect } from './press.ts';

/** A control's act that says what it was asked: one view effect naming the action, the point and the origin. */
const said: DragCtx<undefined> = { act: (a, p, from) => ({ effects: [{ do: 'view', view: `${a} ${p.x},${p.y} from ${from.x},${from.y}` }] }) };
const views = (fx: Effect[]) => fx.map((f) => (f.do === 'view' ? f.view : f.do));

test('the adapter: a mouse press prevents text selection; a right button is no drag', () => {
  const a = dragAdapter<undefined>();
  assert.deepEqual(a.down({ x: 0, y: 0, kind: 'mouse', button: 0 }, said)![1], [{ do: 'prevent' }]);
  assert.equal(a.down({ x: 0, y: 0, kind: 'mouse', button: 2 }, said), null);
});

test("the adapter: a mouse's slack is measured from its own press's down point; past it the drag starts, captured, from that point", () => {
  const a = dragAdapter<undefined>();
  let [s] = a.down({ x: 100, y: 100, kind: 'mouse', button: 0 }, said)!;
  let fx: Effect[];
  [s, fx] = a.on(s, { type: 'move', x: 103, y: 100 }, said);
  assert.deepEqual(views(fx), [], '3 px: still a click');
  [s, fx] = a.on(s, { type: 'move', x: 106, y: 100 }, said);
  assert.deepEqual(views(fx), ['capture', 'start 106,100 from 100,100']);
  // A new press (the same pointer id down again elsewhere, review 5 S2) has its own origin: its 3 px is a click.
  let [n] = a.down({ x: 10, y: 10, kind: 'mouse', button: 0 }, said)!;
  [n, fx] = a.on(n, { type: 'move', x: 13, y: 10 }, said);
  assert.deepEqual(views(fx), [], 'measured from the new down, not the old');
});

test('the adapter: a tap is a tap where it lifts on the control; let go off the control before a drag began, it is nothing (review 5, M3)', () => {
  const a = dragAdapter<undefined>();
  const [s] = a.down({ x: 100, y: 100, kind: 'mouse', button: 0 }, said)!;
  assert.deepEqual(views(a.on(s, { type: 'up', x: 101, y: 100, inside: true }, said)[1]), ['tap 101,100 from 100,100']);
  assert.deepEqual(views(a.on(s, { type: 'up', x: 400, y: 100, inside: false }, said)[1]), [], 'released outside: no tap');
  // A drag under way ends wherever it is let go (it holds the pointer's capture).
  let [d] = a.down({ x: 100, y: 100, kind: 'mouse', button: 0 }, said)!;
  [d] = a.on(d, { type: 'move', x: 120, y: 100 }, said);
  assert.deepEqual(views(a.on(d, { type: 'up', x: 400, y: 100, inside: false }, said)[1]), ['end 400,100 from 100,100']);
});

test('the adapter: a touch waits for the browser; once declined, its move starts the drag; what a start keeps is kept', () => {
  const keeps: DragCtx<number> = { act: (a, _p, _f, d) => (a === 'start' ? { effects: [], data: 7 } : { effects: [{ do: 'view', view: `${a} ${d}` }] }) };
  const a = dragAdapter<number>();
  let [s] = a.down({ x: 0, y: 0, kind: 'touch', button: 0 }, keeps)!;
  let fx: Effect[];
  [s, fx] = a.on(s, { type: 'move', x: 30, y: 0 }, keeps);
  assert.deepEqual(views(fx), [], 'undecided: nothing');
  [s] = a.on(s, { type: 'touchmove' }, keeps);
  [s, fx] = a.on(s, { type: 'move', x: 40, y: 0 }, keeps);
  assert.deepEqual(views(fx), ['capture']);
  [s, fx] = a.on(s, { type: 'move', x: 50, y: 0 }, keeps);
  assert.deepEqual(views(fx), ['move 7'], 'the data its start kept');
});
