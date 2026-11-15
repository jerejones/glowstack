// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The owner's table (decision 29; WP7 review 5): the one owner of a
// pointer (press.ts) on plain EventTargets, a recording adapter that would
// gladly give a value on every event, the real setting (setting.ts) and
// the real one sender (api/sender.ts over the real newest), every command
// it fires held unanswered until the test answers it. Each cell runs a
// stage, then an ending, then the pointer's later events, and asserts:
//
//   (a) what the adapter received after the ending (its calls, counted)
//   (b) what the setting shows (the server's value, once ended)
//   (c) what has fired once every held answer is given and the pacer's
//       clock has run out: only what the ending lets go
//
// Stages: down, unclaimed; claimed, nothing recognized; values given, one
// in flight and one waiting, held by the pacer or by the queue. Endings:
// the pointer's own release, its cancel, the window's blur, the control
// inert, the link lost, the control gone, the same id down again, a mouse
// move with no button down; and what is not an ending: a second pointer's
// down, move, lift and cancel, before and after recognition. Then an
// ending from inside an effect, an old binding against a newer one, a lost
// capture, and typing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPresses, escapePress, type Adapter, type Effect, type PressEvent } from './press.ts';
import { createSetting, FEED, type Phase } from './setting.ts';
import { membershipPress } from './members.ts';
import { createSender, under, type Lease } from '../api/sender.ts';
import type { Outcome, Pressed } from '../api/commands.ts';

/** A pacing clock the test moves by hand (the sender's and the owner's timers). */
function clock() {
  let t = 0;
  const timers: { at: number; fn: () => void }[] = [];
  const later = (fn: () => void, ms: number) => {
    const h = { at: t + ms, fn };
    timers.push(h);
    return h;
  };
  const cancel = (h: unknown) => {
    const i = timers.indexOf(h as (typeof timers)[number]);
    if (i >= 0) timers.splice(i, 1);
  };
  return {
    pace: { gap: 34, now: () => t, later, cancel },
    owner: { setTimeout: later, clearTimeout: cancel },
    advance(ms: number) {
      t += ms;
      for (const h of timers.filter((x) => x.at <= t)) {
        timers.splice(timers.indexOf(h), 1);
        h.fn();
      }
    },
    pending: () => timers.length,
  };
}

/** rig: a page (the owner on two EventTargets), one control feeding one setting through the real sender. */
function rig(opts: { onSend?: (v: number, phase: unknown) => void } = {}) {
  const c = clock();
  const doc = new EventTarget();
  const win = new EventTarget();
  const presses = createPresses({ doc, win, clock: c.owner });
  // The sender: every command it fires waits for the test's answer.
  const fired: number[] = [];
  const answers: ((o: Outcome) => void)[] = [];
  const press = (v: Record<string, unknown>): Pressed => ({
    id: String(fired.length),
    fire: () => {
      fired.push(v.level as number);
      return { id: String(fired.length), outcome: new Promise<Outcome>((ok) => answers.push(ok)) };
    },
  });
  const sender = createSender(press, c.pace);
  const setting = createSetting<number>(() => ({
    send: (v, phase) => {
      opts.onSend?.(v, phase);
      sender.set({ level: v }, phase);
    },
  }));
  // The adapter: records every event and gives a value on each move (a step) and on the up (the end).
  const calls: PressEvent[] = [];
  const adapter: Adapter<null, null> = {
    down: () => [null, []],
    on(s, e): [null, Effect[]] {
      calls.push(e);
      if (e.type === 'move') return [s, [{ do: 'give', value: e.x, end: false }]];
      if (e.type === 'up') return [s, [{ do: 'give', value: e.x, end: true }]];
      return [s, []];
    },
  };
  const token = {};
  const fire = (type: string, fields: Record<string, unknown>) => doc.dispatchEvent(Object.assign(new Event(type), fields));
  const r = {
    presses,
    setting,
    sender,
    fired,
    calls,
    token,
    doc,
    win,
    down(id = 1, x = 0, kind = 'touch', control: object = token, gives?: () => void) {
      fire('pointerdown', { pointerId: id, pointerType: kind, button: 0, buttons: 1, clientX: x, clientY: 0 });
      return presses.claim(id, control, () => true, { adapter, ctx: null, settings: [setting], ...(gives ? { gives } : {}) });
    },
    /** down with no control claiming it */
    downOnly(id = 1, x = 0, kind = 'touch') {
      fire('pointerdown', { pointerId: id, pointerType: kind, button: 0, buttons: 1, clientX: x, clientY: 0 });
    },
    move: (id = 1, x = 0, buttons = 1, kind = 'touch') => fire('pointermove', { pointerId: id, pointerType: kind, buttons, clientX: x, clientY: 0 }),
    up: (id = 1, x = 0) => fire('pointerup', { pointerId: id, clientX: x, clientY: 0 }),
    cancel: (id = 1) => fire('pointercancel', { pointerId: id }),
    blur: () => win.dispatchEvent(new Event('blur')),
    advance: c.advance,
    pending: c.pending,
    /** answerOne: the oldest held answer given, the clock not moved (the pacer's gap still running). */
    async answerOne() {
      answers.shift()?.({ kind: 'refused', code: 'busy', text: 'held' } as Outcome);
      for (let k = 0; k < 4; k++) await Promise.resolve();
    },
    /** settle: every held answer given, the pacer's clock run out, until nothing more fires. */
    async settle() {
      for (let i = 0; i < 20; i++) {
        c.advance(1000);
        const a = answers.shift();
        a?.({ kind: 'refused', code: 'busy', text: 'held' } as Outcome);
        for (let k = 0; k < 4; k++) await Promise.resolve();
        if (!a && answers.length === 0) break;
      }
    },
  };
  return r;
}

type Rig = ReturnType<typeof rig>;

/** The stages a press can be in when it ends. */
const STAGES: Record<string, (r: Rig) => void> = {
  'down, unclaimed': (r) => r.downOnly(1, 0),
  'claimed, nothing recognized': (r) => assert.ok(r.down(1, 0)),
  // 10 fires at once (in flight); 20 comes within the gap: the pacer holds it.
  'values given, one in flight, one held by the pacer': (r) => {
    assert.ok(r.down(1, 0));
    r.move(1, 10);
    r.move(1, 20);
  },
  // 10 fires at once (in flight); the gap passes; 30 goes to the queue and waits behind 10.
  'values given, one in flight, one waiting in the queue': (r) => {
    assert.ok(r.down(1, 0));
    r.move(1, 10);
    r.advance(40);
    r.move(1, 30);
  },
};

/** What fired at the stage itself, before any ending: the first step, when there is one. */
const FIRST: Record<string, number[]> = {
  'down, unclaimed': [],
  'claimed, nothing recognized': [],
  'values given, one in flight, one held by the pacer': [10],
  'values given, one in flight, one waiting in the queue': [10],
};

/** The endings that abandon: each, then the pointer's later events, must let nothing more go. */
const ABANDON: Record<string, (r: Rig) => void> = {
  'its own cancel on the document': (r) => r.cancel(1),
  'the window blurs': (r) => r.blur(),
  'the control goes inert': (r) => r.presses.abandonOn(r.token),
  'the link is lost': (r) => r.presses.abandonAll(),
  'the control is gone': (r) => r.presses.abandonOn(r.token),
  'the same id goes down again': (r) => r.downOnly(1, 500),
};

for (const [stage, run] of Object.entries(STAGES)) {
  for (const [ending, end] of Object.entries(ABANDON)) {
    test(`${stage}, then ${ending}: the adapter hears nothing more, the server's value shows, and only what had fired before fires`, async () => {
      const r = rig();
      run(r);
      end(r);
      const heard = r.calls.length;
      r.move(1, 80);
      r.move(1, 90);
      r.up(1, 90);
      assert.equal(r.calls.length, heard, `(a) the adapter heard nothing after the ending: ${JSON.stringify(r.calls.slice(heard))}`);
      assert.equal(r.setting.active, false, '(b) nothing held');
      assert.equal(r.setting.shown(-1), -1, "(b) the server's value shows");
      await r.settle();
      assert.deepEqual(r.fired, FIRST[stage], '(c) only what had fired before the ending');
    });
  }

  test(`${stage}, then its own release: the release is the adapter's last word, sent once, and nothing after`, async () => {
    const r = rig();
    run(r);
    r.up(1, 99);
    const heard = r.calls.length;
    r.move(1, 100);
    r.up(1, 100);
    assert.equal(r.calls.length, heard, '(a) nothing after its own release');
    assert.equal(r.setting.shown(-1), -1, '(b) the server shows');
    await r.settle();
    const claimed = stage !== 'down, unclaimed';
    assert.deepEqual(r.fired, claimed ? [...FIRST[stage]!, 99] : [], '(c) the end goes, in place of what waited');
  });

  test(`${stage}, then a second pointer goes down, moves, lifts and is cancelled: it takes nothing from the first`, async () => {
    const r = rig();
    run(r);
    const claimed = stage !== 'down, unclaimed';
    // The second pointer on the same control: refused while the first holds it (unclaimed, the control is free).
    if (claimed) assert.equal(r.down(2, 0), false, 'the second pointer cannot claim the control');
    else r.downOnly(2, 0);
    r.move(2, 70);
    r.up(2, 70);
    r.downOnly(3, 0);
    r.cancel(3);
    assert.ok(r.calls.every((e) => e.type !== 'up'), '(a) no lift of another pointer reached the adapter');
    r.move(1, 50);
    r.up(1, 60);
    await r.settle();
    assert.equal(r.setting.shown(-1), -1);
    if (claimed) assert.equal(r.fired.at(-1), 60, "(c) the first pointer's own release goes");
    else assert.deepEqual(r.fired, []);
  });
}

test('values given, then a mouse moves with no button down (its release unseen): abandoned, and only the first fired', async () => {
  const r = rig();
  assert.ok(r.down(1, 0, 'mouse'));
  r.move(1, 10, 1, 'mouse');
  r.move(1, 20, 1, 'mouse');
  const heard = r.calls.length;
  r.move(1, 30, 0, 'mouse'); // a hover: the button is up
  r.move(1, 40, 0, 'mouse');
  r.up(1, 40);
  assert.equal(r.calls.length, heard, '(a) the hover reached nothing (review 5, M3)');
  assert.equal(r.setting.active, false, '(b)');
  await r.settle();
  assert.deepEqual(r.fired, [10], '(c)');
});

test('review 5, M1: values given, the window blurs in the same call stack, no later pointer event: only the first fires when the answer comes', async () => {
  const r = rig();
  assert.ok(r.down(1, 0, 'mouse'));
  r.move(1, 25, 1, 'mouse');
  r.advance(40);
  r.move(1, 75, 1, 'mouse'); // waits behind 25
  r.blur();
  assert.equal(r.setting.shown(-1), -1, '(b)');
  await r.settle();
  assert.deepEqual(r.fired, [25], '(c) 75 never fires');
});

test("review 5, M2: before recognition a second pointer goes down; the first pointer's cancel still ends its own press", async () => {
  const r = rig();
  assert.ok(r.down(1, 0));
  r.downOnly(2, 0); // another finger, unclaimed
  r.move(1, 48);
  r.advance(40);
  r.move(1, 60); // waits behind 48
  r.up(2, 0); // the second finger's lift ends nothing of the first
  assert.equal(r.setting.active, true, 'the first is still under way');
  r.cancel(1);
  assert.equal(r.setting.active, false);
  await r.settle();
  assert.deepEqual(r.fired, [48], "the first's waiting value is retired by its own cancel");
});

test('review 5, S2: the same id down again starts a new press from its own point', () => {
  const r = rig();
  const downs: number[] = [];
  const adapter: Adapter<number, null> = { down: (d) => (downs.push(d.x), [d.x, []]), on: (s) => [s, []] };
  r.downOnly(1, 10);
  assert.ok(r.presses.claim(1, r.token, () => true, { adapter, ctx: null, settings: [] }));
  r.downOnly(1, 300); // its lift never seen
  assert.ok(r.presses.claim(1, r.token, () => true, { adapter, ctx: null, settings: [] }), 'the old press is over: the control can claim the new one');
  assert.deepEqual(downs, [10, 300], 'the new press starts from where it went down');
});

test('an ending from inside an effect: the press ends there, and no effect after it is carried out', async () => {
  let r: Rig;
  r = rig({ onSend: (v) => v === 10 && r.blur() }); // the first value's send blurs the window (focus moving away)
  const adapter: Adapter<null, null> = {
    down: () => [null, []],
    on: (s, e) => [s, e.type === 'move' ? [{ do: 'give', value: 10, end: false }, { do: 'view', view: 'dragging' }, { do: 'give', value: 20, end: false }] : []],
  };
  const drawn: unknown[] = [];
  r.downOnly(1, 0);
  assert.ok(r.presses.claim(1, r.token, () => true, { adapter, ctx: null, settings: [r.setting], view: (v) => drawn.push(v) }));
  r.move(1, 5);
  assert.equal(r.setting.active, false);
  assert.deepEqual(drawn, [], 'nothing after the ending is carried out, not even what the control draws');
  await r.settle();
  // 10's own send ended the press before 10 reached the queue: a step of a gesture no longer live is not sent
  // (api/sender.ts); 20, after the ending, is never even given.
  assert.deepEqual(r.fired, [], 'nothing of the ended gesture is sent');
});

test('an old binding cannot end a newer one on the same setting', async () => {
  const r = rig();
  const old = r.setting[FEED].bind(101)!;
  old.give(5, false);
  old.lapse('abandon'); // over
  const now = r.setting[FEED].bind(102)!;
  assert.ok(now, 'a new press may bind it once the old has ended');
  now.give(7, false);
  old.lapse('abandon'); // late, from the old press
  old.give(9, true);
  assert.equal(r.setting.shown(-1), 7, "the newer press's value still shows");
  now.give(8, true);
  await r.settle();
  assert.deepEqual(r.fired, [5, 8], "the old binding retired nothing of the newer, and gave nothing");
  assert.equal(r.setting[FEED].bind(103), null, 'the newer binding lives until its press ends');
  now.lapse('release');
  assert.notEqual(r.setting[FEED].bind(103), null);
});

test('one live binding: a second control cannot claim a setting a live press feeds', () => {
  const r = rig();
  assert.ok(r.down(1, 0));
  r.downOnly(2, 0);
  assert.equal(r.presses.claim(2, {}, () => true, { adapter: { down: () => [null, []], on: (s) => [s, []] }, ctx: null, settings: [r.setting] }), false);
});

test('no permit, or a press already claimed: no claim', () => {
  const r = rig();
  r.downOnly(1, 0);
  const adapter: Adapter<null, null> = { down: () => [null, []], on: (s) => [s, []] };
  assert.equal(r.presses.claim(1, {}, () => false, { adapter, ctx: null }), false, 'no permit');
  assert.ok(r.presses.claim(1, {}, () => true, { adapter, ctx: null }));
  assert.equal(r.presses.claim(1, {}, () => true, { adapter, ctx: null }), false, 'claimed already: the innermost control took it');
});

test("a lost capture the owner took ends the press; a capture it did not take, lost, does not", async () => {
  const r = rig();
  const el = new EventTarget() as unknown as Element;
  (el as unknown as { setPointerCapture: () => void }).setPointerCapture = () => {};
  const other = new EventTarget();
  const adapter: Adapter<null, null> = { down: () => [null, [{ do: 'capture' }]], on: (s, e) => [s, e.type === 'move' ? [{ do: 'give', value: e.x, end: false }] : []] };
  r.downOnly(1, 0);
  assert.ok(r.presses.claim(1, r.token, () => true, { adapter, ctx: null, settings: [r.setting], el }));
  r.move(1, 10);
  other.dispatchEvent(new Event('x'));
  r.doc.dispatchEvent(Object.assign(new Event('lostpointercapture'), { pointerId: 1 })); // the document's own target: not the owner's capture
  assert.equal(r.setting.active, true, 'a capture lost elsewhere (the implicit one) is not an ending');
  const lost = Object.assign(new Event('lostpointercapture', { bubbles: true }), { pointerId: 1 });
  Object.defineProperty(lost, 'target', { value: el });
  r.doc.dispatchEvent(lost);
  assert.equal(r.setting.active, false, "the owner's own capture lost while the press lives: abandoned");
  await r.settle();
  assert.deepEqual(r.fired, [10]);
});

test("a held press's timer stops when the press ends, whatever ends it", () => {
  const r = rig();
  const ticks: number[] = [] as number[];
  r.downOnly(1, 0);
  assert.ok(r.presses.claim(1, r.token, () => true, { adapter: { down: () => [null, []], on: (s) => [s, []] }, ctx: null }));
  assert.ok(r.presses.timer(r.token, () => ticks.push(1), 450) !== null);
  r.blur();
  r.advance(1000);
  assert.equal(ticks.length, 0);
  assert.equal(r.presses.timer(r.token, () => ticks.push(2), 10), null, 'no press: no timer');
});

test('a typed value: the window blur and the lost link abandon it; leaving the field ends it with the last', async () => {
  const r = rig();
  r.setting.type(3);
  r.blur();
  assert.equal(r.setting.active, false);
  r.setting.type(4);
  r.presses.abandonAll();
  assert.equal(r.setting.active, false);
  r.setting.type(5);
  r.setting.typed(true);
  await r.settle();
  // 3 fires at once; the blur retires nothing (3 is in flight); 4, held by the pacer, is retired by the lost
  // link; 5's end goes in place of its held step.
  assert.deepEqual(r.fired, [3, 5]);
});

test("an up is delivered as inside when it lands on the claimed element or its capture, and outside when it lands elsewhere", () => {
  const r = rig();
  const el = Object.assign(new EventTarget(), { contains: (n: unknown) => n === child }) as unknown as Element;
  const child = new EventTarget();
  const ups: boolean[] = [];
  const adapter: Adapter<null, null> = { down: () => [null, []], on: (s, e) => (e.type === 'up' && ups.push(e.inside), [s, []]) };
  const up = (target: EventTarget) => {
    const ev = Object.assign(new Event('pointerup'), { pointerId: 1, clientX: 0, clientY: 0 });
    Object.defineProperty(ev, 'target', { value: target });
    r.doc.dispatchEvent(ev);
  };
  r.downOnly(1, 0, 'mouse');
  assert.ok(r.presses.claim(1, r.token, () => true, { adapter, ctx: null, el }));
  up(child);
  r.downOnly(1, 0, 'mouse');
  assert.ok(r.presses.claim(1, r.token, () => true, { adapter, ctx: null, el }));
  up(new EventTarget()); // let go off the control (review 5, M3's release outside)
  assert.deepEqual(ups, [true, false]);
});

/**
 * list: two controls of one list value (ListEditor's X and Y of one center), each with a Setting of its own, each
 * sending the whole list under one sender key (`centers`), as the review's harness has them (review 6, M1).
 */
function list() {
  const c = clock();
  const doc = new EventTarget();
  const win = new EventTarget();
  const presses = createPresses({ doc, win, clock: c.owner });
  const fired: { x: number; y: number }[] = [];
  const answers: ((o: Outcome) => void)[] = [];
  const sender = createSender(
    (v) => ({
      id: String(fired.length),
      fire: () => {
        fired.push((v.centers as { x: number; y: number }[])[0]!);
        return { id: String(fired.length), outcome: new Promise<Outcome>((ok) => answers.push(ok)) };
      },
    }),
    c.pace,
  );
  let server = { x: 0, y: 0 };
  const field = (k: 'x' | 'y') => {
    const s = createSetting<number>(() => ({ send: (v, p) => sender.set({ centers: [{ ...server, [k]: v ?? server[k] }] }, p) }));
    s.shown(0);
    return s;
  };
  const x = field('x');
  const y = field('y');
  const tx = {};
  const ty = {};
  const adapter: Adapter<null, null> = { down: () => [null, []], on: (st, e) => [st, e.type === 'move' ? [{ do: 'give', value: e.x, end: false }] : e.type === 'up' ? [{ do: 'give', value: e.x, end: true }] : []] };
  const fire = (type: string, id: number, at = 0) => doc.dispatchEvent(Object.assign(new Event(type), { pointerId: id, pointerType: 'touch', buttons: 1, clientX: at, clientY: 0 }));
  return {
    x,
    y,
    fired,
    sender,
    setServer: (v: { x: number; y: number }) => (server = v),
    down: (id: number, token: object, s: typeof x) => (fire('pointerdown', id), presses.claim(id, token, () => true, { adapter, ctx: null, settings: [s] })),
    claimWith: (id: number, token: object, settings: (typeof x)[]) => (fire('pointerdown', id), presses.claim(id, token, () => true, { adapter, ctx: null, settings })),
    move: (id: number, at: number) => fire('pointermove', id, at),
    up: (id: number, at: number) => fire('pointerup', id, at),
    cancel: (id: number) => fire('pointercancel', id),
    tx,
    ty,
    advance: c.advance,
    async settle() {
      for (let i = 0; i < 20; i++) {
        c.advance(1000);
        const a = answers.shift();
        a?.({ kind: 'refused', code: 'busy', text: 'held' } as Outcome);
        for (let k = 0; k < 4; k++) await Promise.resolve();
        if (!a && answers.length === 0) break;
      }
    },
  };
}

test('review 6, M1: two Settings on one sender key: the second claim is refused, one gesture at a time per key', () => {
  const l = list();
  assert.ok(l.down(1, l.tx, l.x), 'X claims the key');
  assert.equal(l.down(2, l.ty, l.y), false, 'Y, another Setting writing the same key, is refused while X lives');
  l.move(2, 7);
  assert.equal(l.y.active, false, 'the second finger shows nothing');
});

test("review 6, M1, the review's first schedule: X steps, Y tries (refused), X is cancelled: Y retired nothing of X's and gave nothing", async () => {
  const l = list();
  assert.ok(l.down(1, l.tx, l.x));
  l.move(1, 2.9); // fired: X 2.9
  assert.equal(l.down(2, l.ty, l.y), false);
  l.advance(40);
  l.move(2, 7.1); // nothing: Y holds no key
  l.move(1, 3.5); // waits behind X 2.9
  l.cancel(1); // X abandoned: its waiting step is retired
  await l.settle();
  assert.deepEqual(l.fired, [{ x: 2.9, y: 0 }]);
  // Once X has ended, Y may claim: a fresh press.
  assert.ok(l.down(3, l.ty, l.y));
  l.move(3, 7.1);
  await l.settle();
  assert.deepEqual(l.fired.at(-1), { x: 0, y: 7.1 });
});

test("review 6, M1, the review's second schedule: both answers held, release Y then X: nothing of Y, and X's completed end is not lost", async () => {
  const l = list();
  assert.ok(l.down(1, l.tx, l.x));
  l.move(1, 2.9); // in flight, answer held
  assert.equal(l.down(2, l.ty, l.y), false);
  l.move(2, 7.1);
  l.up(2, 7.1); // Y's release: its press claimed nothing
  l.advance(40);
  l.up(1, 3.3); // X's release: its end waits behind 2.9
  await l.settle();
  assert.deepEqual(l.fired, [{ x: 2.9, y: 0 }, { x: 3.3, y: 0 }], "X's end goes; nothing of Y");
});

test('review 6, M1: at the sender, an old binding cannot end a newer one on the same key', async () => {
  const l = list();
  const old: Lease = { live: () => false, refused: false };
  const now: Lease = { live: () => true, refused: false };
  under(old, () => l.sender.set({ centers: [{ x: 1, y: 0 }] }, 'claim'));
  // old has ended (not live): a newer gesture may claim the key
  under(now, () => l.sender.set({ centers: [{ x: 0, y: 0 }] }, 'claim'));
  assert.equal(now.refused, false);
  under(now, () => l.sender.set({ centers: [{ x: 0, y: 7.1 }] }, false)); // fired
  l.advance(40);
  under(now, () => l.sender.set({ centers: [{ x: 0, y: 8.2 }] }, false)); // waits
  under(old, () => l.sender.set({ centers: [{ x: 1, y: 0 }] }, 'cancel')); // the old gesture's late cancel: retires nothing
  under(old, () => l.sender.set({ centers: [{ x: 9, y: 9 }] }, false)); // and its late step: gives nothing
  await l.settle();
  assert.deepEqual(l.fired, [{ x: 0, y: 7.1 }, { x: 0, y: 8.2 }], "the newer gesture's waiting step still goes; nothing of the old");
});

test('review 6, M1: a completed change (a key, a typed value) while a gesture holds the key goes as an end, and survives that gesture being abandoned', async () => {
  const l = list();
  assert.ok(l.down(1, l.tx, l.x));
  l.move(1, 2.9); // in flight
  l.advance(40);
  l.y.complete(4); // a key's step on Y: no gesture, no Lease; an end, waiting behind 2.9
  l.cancel(1); // X abandoned: it retires its own steps, never an end
  await l.settle();
  assert.deepEqual(l.fired, [{ x: 2.9, y: 0 }, { x: 0, y: 4 }]);
});

/** permitRig: one control whose permit the test voids, as a render that makes it inert does (review 6, S3). */
function permitRig() {
  const r = rig();
  let permit = true;
  r.downOnly(1, 0, 'touch');
  const adapter: Adapter<null, null> = { down: () => [null, []], on: (s, e) => (r.calls.push(e), [s, e.type === 'move' ? [{ do: 'give', value: e.x, end: false }] : []]) };
  assert.ok(r.presses.claim(1, r.token, () => permit, { adapter, ctx: null, settings: [r.setting] }));
  return { r, void: () => (permit = false) };
}

test('review 6, S3: the permit voided after values were given, before any effect runs: the waiting step never fires, and the next move reaches nothing', async () => {
  const { r, void: voidIt } = permitRig();
  r.move(1, 10); // fired
  r.advance(40);
  r.move(1, 20); // waits behind 10
  voidIt(); // the render that makes the control inert, uncommitted: nothing has been told
  await r.settle();
  assert.deepEqual(r.fired, [10], 'the waiting step, its gesture no longer live, is never sent');
  const heard = r.calls.length;
  r.move(1, 30);
  assert.equal(r.calls.length, heard, 'the adapter receives nothing more');
  assert.equal(r.setting.active, false, 'the delivery that found the permit void ended the press, and its setting');
});

test('review 6, S3: the permit voided with a step held by the pacer: the pacer never hands it on', async () => {
  const { r, void: voidIt } = permitRig();
  r.move(1, 10); // fired
  await r.answerOne(); // answered: nothing in flight, so the queue would send at once whatever it is handed
  r.move(1, 20); // held by the pacer (within its gap)
  voidIt();
  await r.settle();
  assert.deepEqual(r.fired, [10]);
});

test('review 6, S3: the link lost ends every press at the store\'s change, before its first subscriber is told', async () => {
  const { createStore } = await import('../api/store.ts');
  const r = rig();
  const store = createStore();
  store.setStatus({ kind: 'open' } as never);
  store.onLinkDown(() => r.presses.abandonAll());
  const seen: unknown[] = [];
  // A subscriber that reads the setting, and tries to give a value, while it is told.
  store.subscribe(() => {
    seen.push(r.setting.active);
    r.move(1, 99);
  });
  assert.ok(r.down(1, 0));
  r.move(1, 10); // fired
  r.advance(40);
  r.move(1, 20); // waits
  store.setStatus({ kind: 'lost', since: 0 } as never);
  assert.deepEqual(seen, [false], 'the press and its setting had ended before the subscriber was told');
  await r.settle();
  assert.deepEqual(r.fired, [10], 'the waiting step is retired; the subscriber\'s value reaches nothing');
});

test("review 6, S2: a press feeding two settings ends both before either is told (the review's boundary.ts)", async () => {
  const r = rig();
  const sent: [string, unknown, unknown][] = [];
  const a = createSetting<number>(() => ({ send: (v, p) => p !== 'claim' && sent.push(['a', v, p]) }));
  const b = createSetting<number>(() => ({ send: (v, p) => p !== 'claim' && sent.push(['b', v, p]) }));
  const adapter: Adapter<null, null> = { down: () => [null, []], on: (s, e) => [s, e.type === 'move' ? [{ do: 'give', value: e.x, end: false }, { do: 'give', to: 1, value: e.x + 1, end: false }] : []] };
  r.downOnly(1, 0);
  assert.ok(r.presses.claim(1, r.token, () => true, { adapter, ctx: null, settings: [a, b] }));
  r.move(1, 10);
  const seen: unknown[] = [];
  a.subscribe(() => seen.push({ bActive: b.active, bShown: b.shown(-1), sent: sent.map((x) => `${x[0]} ${x[2]}`) }));
  r.cancel(1);
  assert.deepEqual(seen, [{ bActive: false, bShown: -1, sent: ['a false', 'b false', 'a cancel', 'b cancel'] }], "from A's subscriber, B is already idle and its cancel already sent");
});

test("review 6, S1: the owner's own refusal of a second pointer on a control with a live press, with separate settings and with none", () => {
  const r = rig();
  const own = createSetting<number>(() => ({}));
  const other = createSetting<number>(() => ({}));
  const adapter: Adapter<null, null> = { down: () => [null, []], on: (s) => [s, []] };
  r.downOnly(1, 0);
  assert.ok(r.presses.claim(1, r.token, () => true, { adapter, ctx: null, settings: [own] }));
  r.downOnly(2, 0);
  assert.equal(r.presses.claim(2, r.token, () => true, { adapter, ctx: null, settings: [other] }), false, 'a setting of its own does not let a second pointer take the control');
  r.downOnly(3, 0);
  assert.equal(r.presses.claim(3, r.token, () => true, { adapter, ctx: null }), false, 'nor does feeding none');
  assert.equal(other.active || other[FEED].bind(9) === null, false, 'the refused claim bound nothing');
});

// One cell for each guard another guard would otherwise mask (review 6, S1): each fails with its guard alone
// planted out (the report lists them).

test('finish is once: a press ended twice tells its control once', () => {
  const r = rig();
  let ended = 0;
  r.downOnly(1, 0);
  assert.ok(r.presses.claim(1, r.token, () => true, { adapter: { down: () => [null, []], on: (st) => [st, []] }, ctx: null, ended: () => ended++ }));
  r.blur();
  r.cancel(1);
  r.presses.abandonOn(r.token);
  assert.equal(ended, 1);
});

test("finish stops the press's timers: none is left waiting on the clock", () => {
  const r = rig();
  r.downOnly(1, 0);
  assert.ok(r.presses.claim(1, r.token, () => true, { adapter: { down: () => [null, []], on: (st) => [st, []] }, ctx: null }));
  const before = r.pending();
  assert.ok(r.presses.timer(r.token, () => {}, 450) !== null);
  r.cancel(1);
  assert.equal(r.pending(), before, 'its timer was cleared, not left to find the press over');
});

test("a press's timer that comes due while its permit is void, before anything has ended it, does nothing", () => {
  const r = rig();
  let permit = true;
  const ticks: number[] = [];
  r.downOnly(1, 0);
  assert.ok(r.presses.claim(1, r.token, () => permit, { adapter: { down: () => [null, []], on: (st) => [st, []] }, ctx: null }));
  r.presses.timer(r.token, () => ticks.push(1), 450);
  permit = false; // an inert render, uncommitted: nothing has called finish
  r.advance(500);
  assert.equal(ticks.length, 0);
});

test('a press that is over cannot be claimed (a handler running after its ending)', () => {
  const r = rig();
  r.downOnly(1, 0);
  r.cancel(1);
  assert.equal(r.presses.claim(1, r.token, () => true, { adapter: { down: () => [null, []], on: (st) => [st, []] }, ctx: null }), false);
});

test("an adapter that says the pointer is not its gesture (a right button, a part that owns its touches): no claim, nothing bound", () => {
  const r = rig();
  r.downOnly(1, 0);
  assert.equal(r.presses.claim(1, r.token, () => true, { adapter: { down: () => null, on: (st) => [st, []] }, ctx: null, settings: [r.setting] }), false);
  r.downOnly(2, 0);
  assert.ok(r.down(2, 0, 'touch', {}), 'the setting is free for another press');
});

test('a claim one of whose settings is refused unbinds the others it had bound', () => {
  const l = list();
  assert.ok(l.down(1, l.tx, l.x)); // X holds the centers key
  const free = createSetting<number>(() => ({}));
  // Another control feeding a free setting and Y (refused: X holds its key).
  assert.equal(l.claimWith(2, {}, [free, l.y]), false);
  assert.notEqual(free[FEED].bind(77), null, 'the free setting was let go: another press can bind it');
});

/**
 * twoLooks: one control and its setting whose consumer's send closes over a sender, each look with its own
 * (review 7, M1): what a render's send points at may change, and a gesture's destination is still its claim's.
 * (A change of subject itself is another instance, decision 31: kit/subject.ts, and the walk in kit.test.mjs.)
 */
function twoLooks() {
  const c = clock();
  const doc = new EventTarget();
  const win = new EventTarget();
  const presses = createPresses({ doc, win, clock: c.owner });
  const fired: { look: string; level: number }[] = [];
  const answers: ((o: Outcome) => void)[] = [];
  const senderOf = (look: string) =>
    createSender((v): Pressed => ({ id: look, fire: () => (fired.push({ look, level: v.level as number }), { id: look, outcome: new Promise<Outcome>((ok) => answers.push(ok)) }) }), c.pace);
  const senders = { a: senderOf('a'), b: senderOf('b') };
  let shownLook: 'a' | 'b' = 'a';
  // The latest render's send: what a binding must not follow.
  // Each render's send closes over that render's sender, as the panel's does.
  const sendFor = (look: 'a' | 'b') => (v: number, phase: Phase) => senders[look].set({ level: v }, phase);
  const setting = createSetting<number>(() => ({ send: sendFor(shownLook) }));
  const calls: PressEvent[] = [];
  const adapter: Adapter<null, null> = { down: () => [null, []], on: (s, e) => (calls.push(e), [s, e.type === 'up' ? [{ do: 'give', value: e.x, end: true }] : e.type === 'move' ? [{ do: 'give', value: e.x, end: false }] : []]) };
  const token = {};
  const fire = (type: string, id: number, x = 0) => doc.dispatchEvent(Object.assign(new Event(type), { pointerId: id, pointerType: 'mouse', clientX: x, clientY: 0, buttons: type === 'pointerup' ? 0 : 1, button: 0 }));
  return {
    presses,
    setting,
    fired,
    calls,
    senders,
    claim: (id: number) => (fire('pointerdown', id), presses.claim(id, token, () => true, { adapter, ctx: null, settings: [setting] })),
    move: (id: number, x: number) => fire('pointermove', id, x),
    up: (id: number, x: number) => fire('pointerup', id, x),
    /** Only the latest render's send moves, with no identity change. */
    point(look: 'a' | 'b') {
      shownLook = look;
    },
    advance: c.advance,
    pending: c.pending,
    async settle() {
      for (let i = 0; i < 20; i++) {
        c.advance(1000);
        const a = answers.shift();
        a?.({ kind: 'done' } as Outcome);
        for (let k = 0; k < 4; k++) await Promise.resolve();
        if (!a && answers.length === 0) break;
      }
    },
  };
}

test("review 7, M1: a binding's destination is fixed at its claim: a later render's send is not the gesture's, even with no identity given", async () => {
  const t = twoLooks();
  assert.ok(t.claim(1));
  t.move(1, 40); // to a
  t.point('b'); // a render whose send points at b, with no word of a new destination (a consumer that gives none)
  t.advance(40);
  t.move(1, 41);
  t.up(1, 41);
  await t.settle();
  assert.deepEqual(t.fired, [{ look: 'a', level: 40 }, { look: 'a', level: 41 }], 'the gesture sends where it claimed');
});

test('review 7, M1: at the sender, a leased value on a key that lease never claimed is refused; its own claim is the only way in', async () => {
  const l = list();
  const lease: Lease = { live: () => true, refused: false };
  under(lease, () => l.sender.set({ centers: [{ x: 0, y: 5 }] }, false)); // no claim of this key: nothing
  under(lease, () => l.sender.set({ centers: [{ x: 0, y: 6 }] }, true));
  await l.settle();
  assert.deepEqual(l.fired, [], 'nothing fired for a lease that holds no key');
  under(lease, () => l.sender.set({ centers: [{ x: 0, y: 0 }] }, 'claim'));
  under(lease, () => l.sender.set({ centers: [{ x: 0, y: 7 }] }, false));
  await l.settle();
  assert.deepEqual(l.fired, [{ x: 0, y: 7 }], 'claimed, its values go');
  // A value with no Lease (a completed change, the command bar's own paced steps) is the caller's: it goes.
  l.sender.set({ centers: [{ x: 0, y: 8 }] }, false);
  await l.settle();
  assert.deepEqual(l.fired.at(-1), { x: 0, y: 8 });
});

test('review 7, M1: leave() with a lease live revokes it: nothing of that gesture is sent after, and its press ends at its next event', async () => {
  const r = rig();
  r.downOnly(1, 0, 'touch');
  const adapter: Adapter<null, null> = { down: () => [null, []], on: (s, e) => (r.calls.push(e), [s, e.type === 'move' ? [{ do: 'give', value: e.x, end: false }] : []]) };
  assert.ok(r.presses.claim(1, r.token, () => true, { adapter, ctx: null, settings: [r.setting] }));
  r.move(1, 10); // fires
  r.sender.leave(); // the screen goes, the press still down
  const heard = r.calls.length;
  r.advance(40);
  r.move(1, 20);
  r.up(1, 20);
  assert.equal(r.calls.length, heard, 'the press ended at its next event: the adapter heard nothing more');
  await r.settle();
  assert.deepEqual(r.fired, [10], 'nothing after leave()');
});

test('review 7, S1: an ending while the claim is being made (a blur from the claim of the key): the claim fails, nothing stays bound, the setting is claimed afresh', () => {
  const c = clock();
  const doc = new EventTarget();
  const win = new EventTarget();
  const presses = createPresses({ doc, win, clock: c.owner });
  const sender = createSender(() => ({ id: '0', fire: () => ({ id: '0', outcome: new Promise<Outcome>(() => {}) }) }), c.pace);
  let reenter = true;
  const phases: unknown[] = [];
  const s = createSetting<number>(() => ({
    send: (v, phase) => {
      phases.push(phase);
      sender.set({ level: v }, phase);
      if (phase === 'claim' && reenter) {
        reenter = false;
        win.dispatchEvent(new Event('blur'));
      }
    },
  }));
  s.shown(0);
  const other = createSetting<number>(() => ({ send: (v, phase) => sender.set({ other: v }, phase) }));
  const adapter: Adapter<null, null> = { down: () => [null, []], on: (st) => [st, []] };
  const fire = (type: string, id: number) => doc.dispatchEvent(Object.assign(new Event(type), { pointerId: id, pointerType: 'touch', clientX: 0, buttons: 1 }));
  fire('pointerdown', 1);
  assert.equal(presses.claim(1, {}, () => true, { adapter, ctx: null, settings: [other, s] }), false, 'the press ended inside its claim: not claimed');
  assert.equal(s.active, false);
  fire('pointerdown', 2);
  assert.equal(presses.claim(2, {}, () => true, { adapter, ctx: null, settings: [other, s] }), true, 'both settings, the one bound before the blur and the one bound inside it, are free again');
  presses.stop();
});


test("decision 31: typing, 11 in flight and 12 waiting, then the instance's lapse (its unmount), then 11 answered: 12 never fires", async () => {
  const r = rig();
  r.setting.type(11); // fires
  r.advance(40);
  r.setting.type(12); // waits behind 11
  r.setting.lapse(); // the instance goes: useSetting's layout cleanup
  await r.answerOne(); // 11 answered
  await r.settle();
  assert.deepEqual(r.fired, [11], 'nothing unfinished fires after the unmount');
  assert.equal(r.setting.active, false);
});

test('decision 31, item 4: a membership press (Remove) ends every press at its source before it sends: no step of a live press goes after it', async () => {
  const r = rig();
  r.downOnly(1, 0, 'touch');
  const adapter: Adapter<null, null> = { down: () => [null, []], on: (s, e) => (r.calls.push(e), [s, e.type === 'move' ? [{ do: 'give', value: e.x, end: false }] : []]) };
  assert.ok(r.presses.claim(1, r.token, () => true, { adapter, ctx: null, settings: [r.setting] }));
  r.move(1, 10); // fires
  r.advance(40);
  r.move(1, 20); // waits behind 10
  const sent: string[] = [];
  membershipPress(() => sent.push('removed'))(); // Remove pressed elsewhere on the list
  assert.deepEqual(sent, ['removed']);
  assert.equal(r.setting.active, false, 'the press ended at the membership press, before its send');
  const heard = r.calls.length;
  r.move(1, 30);
  assert.equal(r.calls.length, heard, 'its adapter hears nothing more');
  await r.settle();
  assert.deepEqual(r.fired, [10], 'the step waiting was retired, and nothing after it fired');
});

// Escape (WP20 review 1, M3): "Escape undoes one thing, the innermost first: a drag in progress". The one rule both
// desk dispatchers ask first (escapePress): a live claimed press ends abandoned through the owner, and its later
// events and its release reach nothing.
test('Escape, values given: the press ends; the adapter hears nothing after, and the release sends nothing', async () => {
  const r = rig();
  assert.ok(r.down(1, 0, 'mouse'));
  r.move(1, 25, 1, 'mouse');
  r.advance(40);
  r.move(1, 75, 1, 'mouse'); // a step waiting behind 25
  const heard = r.calls.length;
  assert.equal(escapePress(), true, 'Escape ended a drag');
  r.move(1, 90, 1, 'mouse');
  r.up(1, 90);
  assert.equal(r.calls.length, heard, 'the adapter hears nothing after Escape');
  await r.settle();
  assert.deepEqual(r.fired, [25], 'neither the waiting step nor the release fires');
  assert.equal(escapePress(), false, 'a second Escape finds no press: it goes on to the next thing');
  r.presses.stop();
});

test('Escape with a pointer down on nothing (no claim), or no pointer at all: nothing is ended, and Escape goes on', () => {
  const r = rig();
  assert.equal(escapePress(), false);
  r.downOnly(1, 0, 'mouse');
  assert.equal(escapePress(), false, 'an unclaimed press is not a gesture');
  assert.ok(r.presses.claim(1, r.token, () => true, { adapter: { down: () => [null, []], on: (st) => [st, []] }, ctx: null }), 'and it can still be claimed');
  r.presses.stop();
});

test("K2b, item 3: Escape at the document, a press live: the owner ends it and consumes the key; no press: the key goes on", async () => {
  const r = rig();
  r.downOnly(1, 0, 'mouse');
  const adapter: Adapter<null, null> = { down: () => [null, []], on: (s, e) => (r.calls.push(e), [s, e.type === 'move' ? [{ do: 'give', value: e.x, end: false }] : []]) };
  assert.ok(r.presses.claim(1, r.token, () => true, { adapter, ctx: null, settings: [r.setting] }));
  r.move(1, 10, 1, 'mouse'); // fires
  const beyond: string[] = [];
  r.doc.addEventListener('keydown', () => beyond.push('heard'), { capture: true }); // registered after the owner's
  const esc = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' });
  r.doc.dispatchEvent(esc);
  assert.equal(esc.defaultPrevented, true, 'consumed');
  assert.deepEqual(beyond, [], 'nothing after the owner heard that Escape');
  const heard = r.calls.length;
  r.move(1, 30, 1, 'mouse');
  r.up(1, 30);
  assert.equal(r.calls.length, heard, 'the press ended: its adapter hears nothing more');
  await r.settle();
  assert.deepEqual(r.fired, [10], 'nothing after the Escape');
  // No press live: the next Escape goes on to whatever is next (a sheet, a dialog).
  const next = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' });
  r.doc.dispatchEvent(next);
  assert.equal(next.defaultPrevented, false);
  assert.deepEqual(beyond, ['heard']);
});

// K2e review 1, M1: a claim's gives is told once, just before the press's first value, and never for a press that
// gives none: a touch the browser took for its scroll (its cancel, no value), a refused second pointer.
test("gives: told once before the first value; never for a press that gives none", async () => {
  const told: string[] = [];
  const r = rig({ onSend: (v, phase) => told.push(`send ${v} ${String(phase)}`) });
  const gives = () => told.push('gives');
  assert.ok(r.down(1, 0, 'touch', r.token, gives));
  assert.deepEqual(told.filter((x) => x === 'gives'), [], 'claimed: told nothing yet (the claim of the key is not a value)');
  r.cancel(1); // the browser took it for its scroll
  assert.deepEqual(told.filter((x) => x === 'gives'), [], 'a press that gave nothing is never told');
  await r.settle();
  told.length = 0;
  assert.ok(r.down(2, 0, 'touch', r.token, gives));
  assert.equal(r.down(3, 0, 'touch', r.token, gives), false, 'a second pointer takes nothing');
  r.move(2, 10);
  r.move(2, 20);
  r.up(2, 30);
  assert.deepEqual(told.filter((x) => x === 'gives' || /^send \d+ (false|true)$/.test(x)), ['gives', 'send 10 false', 'send 20 false', 'send 30 true'], 'told once, before the first value');
});
