// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The one sender (sender.ts), on a clock of the test's own: one case a
// path. The pacing cases send straight through; the queue cases compose it
// with the real transport queue (commands.ts's newest) and an outcome the
// test holds and answers (WP5 review 4, M1). Then the specification, the
// table in sender.ts, one case per cell; then the gesture's owner in front
// of it (decision 27).

import test from 'node:test';
import assert from 'node:assert/strict';
import type { Newest, Outcome, Pressed } from './commands.ts';
import { createSender, type Values } from './sender.ts';
import { createSetting, FEED, type Binding, type Phase, type SettingOptions } from '../kit/setting.ts';
import { createPresses, type Adapter } from '../kit/press.ts';
import { IDLE as RANGE_IDLE, rangeStep, type RangeEvent } from '../kit/rangeGesture.ts';
import { createPressRepeat, HOLD_MS, REPEAT_MS } from '../kit/pressRepeat.ts';

/** clock is a pacing clock the test moves on by hand. */
function clock() {
  let t = 0;
  const timers: { at: number; fn: () => void }[] = [];
  return {
    pace: {
      gap: 34,
      now: () => t,
      later: (fn: () => void, ms: number) => {
        const h = { at: t + ms, fn };
        timers.push(h);
        return h;
      },
      cancel: (h: unknown) => void timers.splice(timers.indexOf(h as (typeof timers)[number]), 1),
    },
    advance(ms: number) {
      t += ms;
      for (const h of timers.filter((x) => x.at <= t)) {
        timers.splice(timers.indexOf(h), 1);
        h.fn();
      }
    },
    waiting: () => timers.length,
  };
}

/** make: a sender whose queue sends at once (nothing in flight). */
function make() {
  const c = clock();
  const sent: [string, Values][] = [];
  const press = (v: Values, key: string): Pressed => ({ id: key, fire: () => (sent.push([key, v]), { id: key, outcome: new Promise<Outcome>(() => {}) }) });
  const queue = (p: (v: Values) => Pressed) => Object.assign((v: Values) => void p(v).fire(), { retire() {}, ended() {}, idle: () => true }) as Newest<Values>;
  const s = createSender(press, { ...c.pace, queue });
  return { s, sent, advance: c.advance, waiting: c.waiting };
}

/** queued: a sender over the real newest, whose every command waits for the test to answer it. */
function queued() {
  const c = clock();
  const fired: Values[] = [];
  const answers: ((o: Outcome) => void)[] = [];
  const press = (v: Values): Pressed => ({
    id: String(fired.length),
    fire: () => {
      fired.push(v);
      return { id: String(fired.length), outcome: new Promise<Outcome>((ok) => answers.push(ok)) };
    },
  });
  const s = createSender(press, c.pace);
  /** answer answers the oldest command in flight, and lets its outcome run. */
  const answer = async (o: Outcome = { kind: 'refused', code: 'busy', text: 'held' } as Outcome) => {
    answers.shift()?.(o);
    for (let i = 0; i < 3; i++) await Promise.resolve();
  };
  return { s, fired, answer, advance: c.advance };
}

/**
 * held is a setting (kit/setting.ts) as a press's control feeds it: each press binds it anew; its steps,
 * its end (which ends that press), its abandonment; an end with no press under way is a completed change
 * (a key's step).
 */
function held(opts: () => SettingOptions<number>) {
  const s = createSetting<number>(opts);
  let b: Binding<number> | null = null;
  let gen = 0;
  const bound = () => (b ??= s[FEED].bind(++gen)!);
  return {
    get active() {
      return s.active;
    },
    shown: (v: number) => s.shown(v),
    move: (v: number) => bound().give(v, false),
    end: (v: number) => {
      if (!b) return s.complete(v);
      b.give(v, true);
      b.lapse('release');
      b = null;
    },
    cancel: () => {
      b?.lapse('abandon');
      b = null;
    },
    lapse: () => {
      b?.lapse('abandon');
      b = null;
    },
    down: () => {},
  };
}

test('a drag: the first step at once, the rest paced, the end at once in place of a held step', () => {
  const { s, sent, advance } = make();
  s.set({ speed: 1 }, false);
  s.set({ speed: 2 }, false); // held: under 34 ms since the last
  s.set({ speed: 3 }, true);
  advance(100);
  assert.deepEqual(sent, [['speed', { speed: 1 }], ['speed', { speed: 3 }]]);
});

test('an end that repeats the step just given is not sent again; one still held goes at once', () => {
  const { s, sent, advance } = make();
  s.set({ speed: 1 }, false);
  s.set({ speed: 1 }, true);
  assert.deepEqual(sent, [['speed', { speed: 1 }]], 'a key: its step, and its end not again');
  advance(100);
  s.set({ speed: 2 }, false);
  s.set({ speed: 3 }, false); // held
  s.set({ speed: 3 }, true);
  assert.deepEqual(sent.slice(1), [['speed', { speed: 2 }], ['speed', { speed: 3 }]], 'the held one, once, at the end');
  advance(100);
  assert.equal(sent.length, 3, 'and nothing after');
});

test('the same value ended by the next gesture is sent: a swatch pressed again after a change from elsewhere (review 2, R1)', () => {
  const { s, sent, advance } = make();
  s.set({ color: '#00ff40' }, true);
  advance(100);
  s.set({ color: '#00ff40' }, true);
  assert.equal(sent.length, 2);
});

test('an abandoned gesture is forgotten: the same value given again later is sent (review 3, M1)', () => {
  const { s, sent, advance } = make();
  s.set({ speed: 4 }, false);
  s.set({ speed: 4 }, 'cancel');
  advance(100);
  s.set({ speed: 4 }, true);
  assert.deepEqual(sent, [['speed', { speed: 4 }], ['speed', { speed: 4 }]]);
});

test('an abandoned gesture drops the value the pacer held back: nothing is sent later', () => {
  const { s, sent, advance, waiting } = make();
  s.set({ speed: 1 }, false);
  s.set({ speed: 2 }, false); // held
  s.set({ speed: 2 }, 'cancel');
  assert.equal(waiting(), 0);
  advance(100);
  assert.deepEqual(sent, [['speed', { speed: 1 }]]);
});

test('each setting has its own sender; settings sent together are one', () => {
  const { s, sent } = make();
  s.set({ speed: 1 }, false);
  s.set({ color: '#00ff40' }, false); // not held behind speed
  s.set({ opacity: 0.5, blend: 'over' }, true);
  assert.deepEqual(sent.map(([k]) => k), ['speed', 'color', 'blend+opacity']);
});

// The review's probe: a step in flight, the next waiting behind it, the gesture cancelled, then
// the reply to the first (a refusal, as the review held it): the waiting step is never sent.
test('an abandoned gesture retires the step waiting behind the command in flight, whatever the reply (review 4, M1)', async () => {
  const { s, fired, answer, advance } = queued();
  s.set({ brightness: 0.2 }, false); // in flight
  advance(40);
  s.set({ brightness: 0.8 }, false); // waits behind it
  s.set({ brightness: 0.8 }, 'cancel');
  assert.deepEqual(fired, [{ brightness: 0.2 }], 'cancelling sends nothing');
  await answer();
  assert.deepEqual(fired, [{ brightness: 0.2 }], 'and the reply sends nothing after it');
  s.set({ brightness: 0.5 }, true); // the next gesture
  assert.deepEqual(fired, [{ brightness: 0.2 }, { brightness: 0.5 }], 'the next gesture is sent');
});

test('an end the person let go of still goes, behind a later gesture abandoned', async () => {
  const { s, fired, answer, advance } = queued();
  s.set({ speed: 1 }, true); // in flight
  advance(40);
  s.set({ speed: 2 }, true); // an end, waiting
  advance(40);
  s.set({ speed: 3 }, false); // a step of the next gesture, in front of it
  s.set({ speed: 3 }, 'cancel');
  await answer();
  assert.deepEqual(fired, [{ speed: 1 }, { speed: 2 }], 'the end, never the abandoned step');
});

test('leaving retires the steps not yet sent, in the pacer and in the queue; an end let go of still goes', async () => {
  const { s, fired, answer, advance } = queued();
  s.set({ speed: 1 }, false); // in flight
  advance(40);
  s.set({ speed: 2 }, false); // waits behind it
  s.set({ speed: 3 }, false); // held by the pacer
  s.set({ color: '#00ff40' }, false); // another setting: in flight
  s.set({ color: '#0080ff' }, true); //  its end, waiting
  s.leave();
  advance(100);
  await answer();
  await answer();
  assert.deepEqual(fired, [{ speed: 1 }, { color: '#00ff40' }, { color: '#0080ff' }]);
});

// More cells of the table in sender.ts, as sequences; the whole table is held below, cell by cell.

test('a release at a new value replaces the step waiting behind the command in flight', async () => {
  const { s, fired, answer, advance } = queued();
  s.set({ brightness: 0.2 }, false); // in flight
  advance(40);
  s.set({ brightness: 0.5 }, false); // waits
  s.set({ brightness: 0.9 }, true); // the end, in its place
  await answer();
  assert.deepEqual(fired, [{ brightness: 0.2 }, { brightness: 0.9 }]);
});

test('a release repeating the step in flight sends nothing more', async () => {
  const { s, fired, answer } = queued();
  s.set({ brightness: 0.2 }, false); // in flight
  s.set({ brightness: 0.2 }, true); // released there
  await answer();
  assert.deepEqual(fired, [{ brightness: 0.2 }]);
});

// Review 2, M2, the reviewer's sequence: a step in flight, the next waiting, the release at the waiting value,
// leaving at once, then the reply. The released value is sent, once.
test('a release repeating the step waiting in the queue is that step made the end: it survives leaving (review 2, M2)', async () => {
  const { s, fired, answer, advance } = queued();
  s.set({ brightness: 0.2 }, false); // in flight
  advance(40);
  s.set({ brightness: 0.8 }, false); // handed to the queue: waits
  s.set({ brightness: 0.8 }, true); // released there: nothing held by the pacer
  s.leave();
  await answer();
  await answer();
  assert.deepEqual(fired, [{ brightness: 0.2 }, { brightness: 0.8 }]);
});

test('that end survives a later gesture abandoned before the reply', async () => {
  const { s, fired, answer, advance } = queued();
  s.set({ brightness: 0.2 }, false);
  advance(40);
  s.set({ brightness: 0.8 }, false);
  s.set({ brightness: 0.8 }, true); // the end, waiting
  advance(40);
  s.set({ brightness: 0.4 }, false); // a later gesture's step, waiting in front of it
  s.set({ brightness: 0.4 }, 'cancel'); // abandoned
  await answer();
  await answer();
  assert.deepEqual(fired, [{ brightness: 0.2 }, { brightness: 0.8 }]);
});

/**
 * drive feeds a range's events through its rule (rangeGesture.ts) to a control's setting (setting.ts), as
 * the press does: change is a step, end the end, cancel the abandonment.
 */
function drive(events: RangeEvent[], send: (v: number, phase: Phase) => void, release: boolean) {
  const g = held(() => ({ send, release }));
  let st = RANGE_IDLE;
  for (const e of events) {
    const [next, effects] = rangeStep(st, e, (x) => x);
    st = next;
    for (const f of effects) {
      if (f.do === 'change') g.move(f.value);
      else if (f.do === 'end') g.end(f.value);
      else if (f.do === 'cancel') g.cancel();
    }
  }
}
const touch = (rest: RangeEvent[]): RangeEvent[] => [{ type: 'down', id: 1, pointer: 'touch', button: 0, x: 1, disabled: false }, { type: 'touchmove' }, ...rest];

// Review 2, M1: a touch the system cancels after the slider owned it is abandoned all the way to the queue.
test('a system cancel after the slider owned the touch sends nothing more: a paced setting\'s waiting step is retired (review 2, M1)', async () => {
  const { s, fired, answer, advance } = queued();
  const g = held(() => ({ send: (v, p) => s.set({ speed: v }, p), release: false }));
  let st = RANGE_IDLE;
  const step = (e: RangeEvent) => {
    const [next, effects] = rangeStep(st, e, (x) => x);
    st = next;
    for (const f of effects) {
      if (f.do === 'change') g.move(f.value);
      else if (f.do === 'end') g.end(f.value);
      else if (f.do === 'cancel') g.cancel();
    }
  };
  for (const e of touch([{ type: 'move', id: 1, pointer: 'touch', x: 1 }])) step(e); // decided: the slider's; 1 in flight
  advance(40);
  step({ type: 'move', id: 1, pointer: 'touch', x: 2 }); // 2: waits behind it
  step({ type: 'cancel', id: 1, pointer: 'touch' }); // the system takes the touch
  await answer();
  await answer();
  assert.deepEqual(fired, [{ speed: 1 }], 'only the step sent before the cancel; the waiting one is retired, and no end');
});

test('a system cancel on a release-only setting sends nothing at all (review 2, M1)', () => {
  const sent: [number, Phase][] = [];
  drive(touch([{ type: 'move', id: 1, pointer: 'touch', x: 2 }, { type: 'move', id: 1, pointer: 'touch', x: 3 }, { type: 'cancel', id: 1, pointer: 'touch' }]), (v, p) => p !== 'claim' && sent.push([v, p]), true);
  assert.deepEqual(sent.filter(([, p]) => p !== 'cancel'), [], 'no step and no end reach the sender');
});

test('an ordinary release still commits, and a scroll taken before the slider owned the touch reports nothing', () => {
  const released: [number, Phase][] = [];
  drive(touch([{ type: 'move', id: 1, pointer: 'touch', x: 2 }, { type: 'up', id: 1, pointer: 'touch', x: 3 }]), (v, p) => p !== 'claim' && released.push([v, p]), true);
  assert.deepEqual(released, [[3, true]]);
  const scrolled: [number, Phase][] = [];
  drive(touch([{ type: 'cancel', id: 1, pointer: 'touch' }]), (v, p) => p !== 'claim' && scrolled.push([v, p]), true);
  assert.deepEqual(scrolled, []);
});

// The specification: the table in sender.ts, one case per cell (decision 27, item 4). Each state is
// built with the real sender and queue on the test's clock; the ending is given; "now" is what has
// fired at that moment (handed on is not fired); then every command is answered and the clock run
// out, and "fired" is everything sent. One setting (speed); a gesture in progress where the state has one.
type State = 'idle' | 'I' | 'Q' | 'E' | 'QE' | 'P' | 'PE' | 'P0' | 'PQE';
type Ending = 'release' | 'repeat' | 'cancel' | 'leave';
const STATES: Record<State, { says: string; build: (q: ReturnType<typeof queued>) => Promise<void>; last: number }> = {
  // a step fired and answered: nothing in flight or waiting
  idle: { says: 'nothing in flight or waiting', last: 5, build: async (q) => (q.s.set({ speed: 5 }, false), await q.answer()) },
  I: { says: 'I alone', last: 5, build: async (q) => q.s.set({ speed: 5 }, false) },
  Q: { says: 'Q behind I', last: 6, build: async (q) => (q.s.set({ speed: 5 }, false), q.advance(40), q.s.set({ speed: 6 }, false)) },
  // an earlier gesture's end waits; the next gesture has given nothing
  E: { says: 'E behind I', last: 2, build: async (q) => (q.s.set({ speed: 1 }, false), q.advance(40), q.s.set({ speed: 2 }, true), q.advance(40)) },
  QE: { says: 'Q behind I, an older E behind Q', last: 3, build: async (q) => (q.s.set({ speed: 1 }, false), q.advance(40), q.s.set({ speed: 2 }, true), q.advance(40), q.s.set({ speed: 3 }, false)) },
  // the pacer holds 7 (within its gap of the 6 handed on behind I)
  P: { says: 'P (I in flight, Q behind it)', last: 7, build: async (q) => (q.s.set({ speed: 5 }, false), q.advance(40), q.s.set({ speed: 6 }, false), q.s.set({ speed: 7 }, false)) },
  PE: { says: 'P while E waits behind I', last: 3, build: async (q) => (q.s.set({ speed: 1 }, false), q.advance(40), q.s.set({ speed: 2 }, true), q.s.set({ speed: 3 }, false)) },
  // review 4, S1: the pacer holds 2 while the transport is idle (1 answered inside the pacer's gap)
  P0: { says: 'P with nothing in flight', last: 2, build: async (q) => (q.s.set({ speed: 1 }, false), q.s.set({ speed: 2 }, false), await q.answer()) },
  // review 4, S1: an end 2 waits; the next gesture's step 3 is queued in front of it, and 4 is held by the pacer
  PQE: { says: 'P and Q in front of an older E', last: 4, build: async (q) => (q.s.set({ speed: 1 }, false), q.advance(40), q.s.set({ speed: 2 }, true), q.advance(40), q.s.set({ speed: 3 }, false), q.s.set({ speed: 4 }, false)) },
};
const R = 9;
// [what has fired at the moment of the ending, everything fired in the end]
const TABLE: Record<State, Record<Ending, [number[], number[]]>> = {
  idle: { release: [[5, R], [5, R]], repeat: [[5], [5]], cancel: [[5], [5]], leave: [[5], [5]] },
  I: { release: [[5], [5, R]], repeat: [[5], [5]], cancel: [[5], [5]], leave: [[5], [5]] },
  Q: { release: [[5], [5, R]], repeat: [[5], [5, 6]], cancel: [[5], [5]], leave: [[5], [5]] },
  E: { release: [[1], [1, R]], repeat: [[1], [1, 2]], cancel: [[1], [1, 2]], leave: [[1], [1, 2]] },
  QE: { release: [[1], [1, R]], repeat: [[1], [1, 3]], cancel: [[1], [1, 2]], leave: [[1], [1, 2]] },
  P: { release: [[5], [5, R]], repeat: [[5], [5, 7]], cancel: [[5], [5]], leave: [[5], [5]] },
  PE: { release: [[1], [1, R]], repeat: [[1], [1, 3]], cancel: [[1], [1, 2]], leave: [[1], [1, 2]] },
  P0: { release: [[1, R], [1, R]], repeat: [[1, 2], [1, 2]], cancel: [[1], [1]], leave: [[1], [1]] },
  PQE: { release: [[1], [1, R]], repeat: [[1], [1, 4]], cancel: [[1], [1, 2]], leave: [[1], [1, 2]] },
};
for (const [state, row] of Object.entries(TABLE) as [State, Record<Ending, [number[], number[]]>][]) {
  for (const [ending, [now, all]] of Object.entries(row) as [Ending, [number[], number[]]][]) {
    test(`the table: ${STATES[state].says}, then ${ending}: fires ${JSON.stringify(now)} at once, ${JSON.stringify(all)} in all`, async () => {
      const q = queued();
      await STATES[state].build(q);
      const v = STATES[state].last;
      if (ending === 'release') q.s.set({ speed: R }, true);
      else if (ending === 'repeat') q.s.set({ speed: v }, true);
      else if (ending === 'cancel') q.s.set({ speed: v }, 'cancel');
      else q.s.leave();
      assert.deepEqual(q.fired.map((f) => f.speed), now, 'at the ending');
      // A later gesture abandoned, and the screen leaving, take nothing let go of (review 2, M2).
      if (ending === 'repeat' || ending === 'release') {
        q.s.set({ speed: 4 }, 'cancel');
        q.s.leave();
      }
      for (let i = 0; i < 4; i++) {
        q.advance(100);
        await q.answer();
      }
      assert.deepEqual(q.fired.map((f) => f.speed), all, 'in all');
      assert.equal(q.s.idle(), true, 'nothing left held or waiting');
    });
  }
}

// WP6 review 3, R3-M1, the reviewer's probe: two steps, the second waiting behind the first in flight;
// the system cancels the pointer (or the window blurs); the reply to the first comes before anything else
// runs. The press (kit/press.ts) hears the ending in the same task and ends its setting, so the waiting
// step was retired before the reply: nothing more fires. The control itself says nothing (a wheel).
test('a system cancel reaches the sender before any answer can run: the waiting step is never sent (review 3, R3-M1)', async () => {
  for (const ending of ['pointercancel', 'blur'] as const) {
    const q = queued();
    const doc = new EventTarget();
    const win = new EventTarget();
    const presses = createPresses({ doc, win });
    const setting = createSetting<number>(() => ({ send: (n, p) => q.s.set({ angle: n }, p) }));
    const adapter: Adapter<null, null> = { down: () => [null, []], on: (st, e) => [st, e.type === 'move' ? [{ do: 'give', value: e.x, end: false }] : []] };
    const fire = (type: string, x = 0) => doc.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, pointerType: 'touch', buttons: 1, clientX: x, clientY: 0 }));
    fire('pointerdown');
    assert.ok(presses.claim(1, {}, () => true, { adapter, ctx: null, settings: [setting] }));
    fire('pointermove', 20); // in flight
    q.advance(40);
    fire('pointermove', 80); // waits behind it
    if (ending === 'blur') win.dispatchEvent(new Event('blur'));
    else fire('pointercancel');
    await q.answer(); // the reply, before any later turn
    await q.answer();
    assert.deepEqual(q.fired, [{ angle: 20 }], `${ending}: only the step sent before it`);
    presses.stop();
  }
});

// Decision 27's addendum, item 2 (review 4, R4-M2): a held stepper's ticks are completed steps. A tick queued
// behind one in flight, then the window blurs, then the reply: that tick is sent; no further tick is made.
test('a held stepper: a tick waiting behind the one in flight is sent after the hold is abandoned; no new tick is made', async () => {
  const q = queued();
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let now = 0;
  let next = 1;
  const clock = {
    setTimeout: (fn: () => void, ms: number) => (timers.push({ at: now + ms, fn, id: next }), next++),
    clearTimeout: (id: unknown) => {
      const k = timers.findIndex((t) => t.id === id);
      if (k >= 0) timers.splice(k, 1);
    },
  };
  const run = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const due = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers.splice(timers.indexOf(due), 1);
      now = due.at;
      due.fn();
    }
    now = end;
  };
  let width = 20;
  // The hold's press (kit/press.ts): its timer is the press's, on the test's clock; the window's blur ends it.
  const doc = new EventTarget();
  const win = new EventTarget();
  const presses = createPresses({ doc, win, clock });
  const token = {};
  doc.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1 }));
  assert.ok(presses.claim(1, token, () => true, { adapter: { down: () => [null, []], on: (st) => [st, []] }, ctx: null }));
  // Each tick is a whole value, handed to the sender as an end (Bands' rows: onChange(b, true)).
  const m = createPressRepeat<number>(() => q.s.set({ width: ++width }, true), () => 1, {
    setTimeout: (fn, ms) => presses.timer(token, fn, ms),
    clearTimeout: (t) => (t as (() => void) | null)?.(),
  });
  m.pressStart('mouse'); // 21: fires
  run(HOLD_MS); // 22: waits behind 21
  q.advance(HOLD_MS);
  assert.deepEqual(q.fired, [{ width: 21 }], 'one in flight, the next waiting');
  win.dispatchEvent(new Event('blur')); // the window blurs: the press ends, and its hold's timer with it
  run(10 * REPEAT_MS);
  await q.answer();
  await q.answer();
  assert.deepEqual(q.fired, [{ width: 21 }, { width: 22 }], 'the tick already made is sent; none after the blur');
});
