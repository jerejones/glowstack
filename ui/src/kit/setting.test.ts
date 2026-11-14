// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A setting's own rules (setting.ts): what it shows and what it sends, for
// a press's binding, a typed value and a completed change. Its endings in
// a press, against the real sender, are the owner's table (press.test.ts).

import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createSetting, derive, FEED, type Phase } from './setting.ts';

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

// S50 (FX2): a completed step's value is what the control shows until the server's value moves, so the next key
// steps from it; once the server moves (to it, or anywhere) the server's is shown; if it never moves, after a while.
test('a completed step is shown until the server moves (S50)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const sent: unknown[] = [];
  const s = createSetting<number>(() => ({ send: (v) => sent.push(v) }));
  assert.equal(s.shown(100), 100);
  s.complete(99);
  assert.equal(s.shown(100), 99, 'the server has not moved: the step is shown');
  s.complete(98);
  assert.equal(s.shown(100), 98, 'the next step from the one shown');
  assert.equal(s.shown(99), 98, 'an echo of the first step, between where the run began and its newest: still on its way');
  assert.equal(s.shown(98), 98, 'the newest answered: the server');
  assert.equal(s.shown(100), 100, 'and from then on, its value');
  s.complete(50);
  assert.equal(s.shown(100), 50);
  assert.equal(s.shown(30), 30, 'a value from elsewhere, outside the run: the server');
  s.complete(40);
  assert.equal(s.shown(30), 40);
  mock.timers.tick(5000);
  assert.equal(s.shown(100), 100, 'never moved (refused, lost): the server again, after a while');
  assert.deepEqual(sent, [99, 98, 50, 40]);
  mock.timers.reset();
});
