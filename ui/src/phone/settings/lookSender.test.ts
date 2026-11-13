// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a settings screen sends (lookSender.ts), on a clock of the test's
// own: one case a path. The pacing cases send straight through; the queue
// cases compose it with the real transport queue (commands.ts's newest)
// and an outcome the test holds and answers (WP5 review 4, M1).

import test from 'node:test';
import assert from 'node:assert/strict';
import { newest, type Newest, type Outcome, type Pressed } from '../../api/commands.ts';
import { createLookSender, type Values } from './lookSender.ts';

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
  const s = createLookSender((key) => Object.assign((v: Values) => void sent.push([key, v]), { retire() {} }) as Newest<Values>, c.pace);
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
  const s = createLookSender(() => newest(press), c.pace);
  /** answer answers the oldest command in flight, and lets its outcome run. */
  const answer = async (o: Outcome = { kind: 'refused', code: 'busy', text: 'held' } as Outcome) => {
    answers.shift()?.(o);
    for (let i = 0; i < 3; i++) await Promise.resolve();
  };
  return { s, fired, answer, advance: c.advance };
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
