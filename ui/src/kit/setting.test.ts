// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A setting's own rules (setting.ts): what it shows and what it sends, for
// a press's binding, a typed value and a completed change. Its endings in
// a press, against the real sender, are the owner's table (press.test.ts).

import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createSetting, derive, FEED, lapseAll, type Answers, type Phase } from './setting.ts';

function rig(release = false) {
  const sent: [number, Phase][] = [];
  const order: string[] = [];
  const s = createSetting<number>(() => ({
    release,
    send: (v, p) => {
      if (p === 'claim') return; // a press's claim of its key: not a value (press.test.ts holds it, against the sender)
      sent.push([v, p]);
      order.push('send');
    },
  }));
  s.subscribe(() => order.push('told'));
  return { s, sent, order };
}

test("a press's values: each step is sent and shown, then its end; afterwards the server's value shows", () => {
  const { s, sent } = rig();
  const b = s[FEED].bind(1)!;
  b.give(10, false);
  assert.equal(s.shown(0), 10);
  b.give(20, false);
  b.give(30, true);
  assert.equal(s.shown(0), 0);
  b.lapse('release');
  assert.deepEqual(sent, [[10, false], [20, false], [30, true]]);
});

test('a setting that goes only on release: its steps are shown, not sent; the end is sent once', () => {
  const { s, sent } = rig(true);
  const b = s[FEED].bind(1)!;
  b.give(10, false);
  assert.equal(s.shown(0), 10);
  b.give(30, true);
  b.lapse('release');
  assert.deepEqual(sent, [[30, true]]);
});

test('a completed change (a key, a typed value applied, a choice): one end, no steps', () => {
  const { s, sent } = rig();
  s.complete(7);
  assert.deepEqual(sent, [[7, true]]);
  assert.equal(s.active, false);
});

test('abandoned, or released with a value never ended (a lift outside the slider, no end given): nothing of it is committed', () => {
  const a = rig();
  const b = a.s[FEED].bind(1)!;
  b.give(10, false);
  b.lapse('abandon');
  assert.deepEqual(a.sent, [[10, false], [10, 'cancel']]);
  const r = rig();
  const c = r.s[FEED].bind(1)!;
  c.give(10, false);
  c.lapse('release');
  assert.deepEqual(r.sent, [[10, false], [10, 'cancel']], 'a release that ended nothing retires what it held');
});

test('a lapse with nothing held sends nothing (an ordinary release came first)', () => {
  const { s, sent } = rig();
  const b = s[FEED].bind(1)!;
  b.give(5, true);
  b.lapse('abandon');
  s.lapse();
  assert.deepEqual(sent, [[5, true]]);
});

test('the sender is told before anything is drawn: an abandonment sends its cancel, then tells the subscribers', () => {
  const { s, order } = rig();
  const b = s[FEED].bind(1)!;
  b.give(1, false);
  order.length = 0;
  b.lapse('abandon');
  assert.deepEqual(order, ['send', 'told']);
});

test('a typed field: after an abandonment the next change is taken at once, with no key going down (a paste, dictation)', () => {
  const { s, sent } = rig();
  s.type(3);
  s.typed('cancel');
  s.type(4);
  assert.equal(s.shown(0), 4);
  s.typed(true);
  assert.deepEqual(sent, [[3, false], [3, 'cancel'], [4, false], [4, true]]);
});

test('typing is not a press: a press bound takes no typed value, and typing holds the setting from a press', () => {
  const { s } = rig();
  const b = s[FEED].bind(1)!;
  s.type(9);
  assert.equal(s.active, false, 'a press holds it');
  b.lapse('release');
  s.type(9);
  assert.equal(s[FEED].bind(2), null, 'typing holds it');
});

test('a part of a setting (the wheel of a color): its values made whole, one binding for all its parts', () => {
  const { s, sent } = rig();
  const part = derive<number, number>(s, (v) => v * 10);
  const b = part[FEED].bind(1)!;
  assert.equal(s[FEED].bind(2), null, 'the whole is bound by its part');
  b.give(2, false);
  b.give(3, true);
  part.complete(4);
  assert.deepEqual(sent, [[20, false], [30, true], [40, true]]);
});

test("leaving a typed field when no typing is under way ends nothing: a press's binding stays live", () => {
  const { s, sent } = rig();
  const b = s[FEED].bind(1)!;
  s.typed(true);
  s.typed('cancel');
  b.give(5, true);
  assert.deepEqual(sent, [[5, true]], "the press's end still goes");
});

// S50 (FX2): a completed change's value is shown until its own command is settled, so the next key steps from it.
// Which command is its own, and when it is settled, are the commands' and the store's facts (Answers); another
// hand's write is the state message's; nothing compares values, and nothing waits for a time.
function facts() {
  let n = 0;
  const answers = new Map<string, () => void>();
  const foreign = new Set<() => void>();
  const watched: (readonly string[] | undefined)[] = [];
  const a: Answers = {
    collect(fn) {
      const before = n;
      fn();
      return Array.from({ length: n - before }, (_, i) => `c${before + i + 1}`);
    },
    settled(id) {
      let cancelled = false;
      const outcome = new Promise<void>((resolve) => {
        answers.set(id, () => {
          if (!cancelled) resolve();
        });
      });
      return { outcome, cancel: () => (cancelled = true) };
    },
    onForeign(things, fn) {
      watched.push(things);
      foreign.add(fn);
      return () => foreign.delete(fn);
    },
  };
  return {
    a,
    /** A send pressed a command (the sender's queue makes one per value handed on). */
    pressed: () => n++,
    /** The command's answer is settled (done and in the store, refused, unconfirmed, restarted). */
    answer: async (id: string) => {
      answers.get(id)?.();
      await new Promise<void>((r) => setImmediate(() => r()));
    },
    /** A state message lists another hand's write of the value. */
    other: () => [...foreign].forEach((fn) => fn()),
    listening: () => foreign.size,
    watched,
  };
}

test('S50: a completed change is shown until its own command is settled; a run steps from what is shown', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const f = facts();
  const sent: unknown[] = [];
  const s = createSetting<number>(() => ({ send: (v) => (sent.push(v), f.pressed()), things: ['look:a/settings/brightness'] }), f.a);
  assert.equal(s.shown(100), 100);
  s.complete(99);
  assert.equal(s.shown(100), 99, 'not yet answered: the step is shown');
  s.complete(98);
  assert.equal(s.shown(100), 98, 'the next step is from the one shown');
  await f.answer('c1');
  assert.equal(s.shown(99), 98, "the first step's answer is not the newest's: the newest is still shown");
  mock.timers.tick(60_000);
  assert.equal(s.shown(99), 98, 'no clock: a long wait changes nothing');
  await f.answer('c2');
  assert.equal(s.shown(98), 98, 'the newest settled: the server, which holds it');
  assert.equal(s.shown(97), 97, 'and from then on the server');
  assert.equal(f.listening(), 0, 'nothing left listening');
  assert.deepEqual(f.watched.at(-1), ['look:a/settings/brightness'], 'another hand is looked for on what the value is');
  assert.deepEqual(sent, [99, 98]);
  mock.timers.reset();
});

test("S50: another hand's write inside the run ends the showing at once: the next key steps from its value", async () => {
  const f = facts();
  const sent: unknown[] = [];
  const s = createSetting<number>(() => ({ send: (v) => (sent.push(v), f.pressed()) }), f.a);
  s.shown(100);
  for (let v = 99; v >= 90; v--) s.complete(v);
  assert.equal(s.shown(100), 90);
  // Another screen's 95, between where the run began and its newest: a value says nothing of who wrote it.
  f.other();
  assert.equal(s.shown(95), 95, "the other hand's value, not this screen's");
  s.complete(s.shown(95) - 1);
  assert.equal(sent.at(-1), 94, 'the next key steps from 95');
  await f.answer('c10');
  assert.equal(s.shown(95), 94, "an answer of a command this one replaced ends nothing");
  await f.answer('c11');
  assert.equal(s.shown(94), 94);
});

test('S50: every ending of a completed value is explicit', async () => {
  const f = facts();
  const s = createSetting<number>(() => ({ send: (_v, p) => p === true && f.pressed() }), f.a);
  s.shown(50);
  s.complete(40);
  s.lapse();
  assert.equal(s.shown(50), 50, 'inert, the link lost, the window blurred, unmounted (lapse): the server');
  assert.equal(f.listening(), 0);
  s.complete(41);
  lapseAll();
  assert.equal(s.shown(50), 50, "the press's endings (blur, link lost) end it too");
  s.complete(42);
  s.type(43);
  assert.equal(s.shown(50), 43, 'typing begins: what it holds');
  s.typed('cancel');
  assert.equal(s.shown(50), 50, 'then the server, not the earlier completed value');
  s.complete(44);
  const b = s[FEED].bind(1);
  assert.ok(b);
  b.lapse('abandon');
  assert.equal(s.shown(50), 50, 'a press begins: the completed value is let go');
  const told: number[] = [];
  s.subscribe(() => told.push(s.version));
  s.complete(45);
  await f.answer('c5');
  assert.equal(s.shown(50), 50, 'refused or lost: settled, the server');
  assert.ok(told.length >= 2, 'told when it is shown, and when it ends');
});

test('S50: without the facts (a setting made outside useSetting), a completed change shows the server at once, as before', () => {
  const sent: unknown[] = [];
  const s = createSetting<number>(() => ({ send: (v) => sent.push(v) }));
  s.shown(10);
  s.complete(9);
  assert.equal(s.shown(10), 10);
  assert.deepEqual(sent, [9]);
});
