// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a settings screen sends (lookSender.ts), on a clock of the test's
// own: one case a path.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createLookSender, type Values } from './lookSender.ts';

function make() {
  let t = 0;
  const timers: { at: number; fn: () => void }[] = [];
  const sent: [string, Values][] = [];
  const s = createLookSender((key, v) => sent.push([key, v]), {
    gap: 34,
    now: () => t,
    later: (fn, ms) => {
      const h = { at: t + ms, fn };
      timers.push(h);
      return h;
    },
    cancel: (h) => timers.splice(timers.indexOf(h as (typeof timers)[number]), 1),
  });
  const advance = (ms: number) => {
    t += ms;
    for (const h of timers.filter((x) => x.at <= t)) {
      timers.splice(timers.indexOf(h), 1);
      h.fn();
    }
  };
  return { s, sent, advance, waiting: () => timers.length };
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

test('an abandoned gesture drops the value it held back: nothing is sent later', () => {
  const { s, sent, advance, waiting } = make();
  s.set({ speed: 1 }, false);
  s.set({ speed: 2 }, false); // held
  s.set({ speed: 2 }, 'cancel');
  assert.equal(waiting(), 0);
  advance(100);
  assert.deepEqual(sent, [['speed', { speed: 1 }]]);
});

test('leaving with a value held sends it as the screen goes, and nothing after (review 1, M7)', () => {
  const { s, sent, advance } = make();
  s.set({ speed: 1 }, false);
  s.set({ speed: 2 }, false); // held
  s.leave();
  assert.deepEqual(sent, [['speed', { speed: 1 }], ['speed', { speed: 2 }]]);
  advance(100);
  assert.equal(sent.length, 2);
});

test('each setting has its own sender; settings sent together are one', () => {
  const { s, sent } = make();
  s.set({ speed: 1 }, false);
  s.set({ color: '#00ff40' }, false); // not held behind speed
  s.set({ opacity: 0.5, blend: 'over' }, true);
  assert.deepEqual(sent.map(([k]) => k), ['speed', 'color', 'blend+opacity']);
});
