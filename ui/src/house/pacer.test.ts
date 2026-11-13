// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The house's frame pacer (pacer.ts) on a clock the test holds: what
// house.test.mjs saw as frames drawn per 500 ms of a page's time, and a
// held frame dropped on a commit or by its check, case by case.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPacer, SLOW_MS } from './pacer.ts';

interface Frame {
  v: number[];
  ok: () => boolean;
}

/** rig: a pacer on a fake clock, recording what it drew. draws says whether a frame would be drawn (its check, and new). */
function rig() {
  let t = 1000;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let ids = 0;
  const drawn: number[][] = [];
  const pacer = createPacer<Frame>(
    (f) => {
      if (!f.ok()) return false;
      drawn.push([...f.v]);
      return true;
    },
    (f) => ({ ...f, v: [...f.v] }),
    {
      now: () => t,
      setTimeout: (fn, ms) => {
        timers.push({ at: t + ms, fn, id: ++ids });
        return ids;
      },
      clearTimeout: (id) => {
        const i = timers.findIndex((x) => x.id === id);
        if (i >= 0) timers.splice(i, 1);
      },
    },
  );
  /** run lets ms pass, firing each timer due, in order. */
  const run = (ms: number) => {
    const end = t + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const next = timers[0];
      if (!next || next.at > end) break;
      timers.shift();
      t = next.at;
      next.fn();
    }
    t = end;
  };
  const yes = () => true;
  return { pacer, drawn, timers, run, frame: (v: number, ok = yes): Frame => ({ v: [v], ok }) };
}

test('without reduced motion every frame is drawn as it comes, and nothing is held', () => {
  const r = rig();
  for (const v of [1, 2, 3]) assert.equal(r.pacer.frame(r.frame(v), false), 'drawn');
  assert.deepEqual(r.drawn, [[1], [2], [3]]);
  assert.equal(r.timers.length, 0);
  assert.equal(r.pacer.held(), null);
});

test('under reduced motion: the first frame at once, then at most one every SLOW_MS, always the newest', () => {
  const r = rig();
  assert.equal(SLOW_MS, 500);
  assert.equal(r.pacer.frame(r.frame(1), true), 'drawn');
  r.run(100);
  assert.equal(r.pacer.frame(r.frame(2), true), 'held');
  assert.equal(r.pacer.frame(r.frame(3), true), 'replaced');
  r.run(200);
  assert.equal(r.pacer.frame(r.frame(4), true), 'replaced');
  assert.equal(r.timers.length, 1, 'one timer for whatever is held');
  assert.deepEqual(r.drawn, [[1]], 'nothing more before its time');
  r.run(199); // 499 ms after the first
  assert.deepEqual(r.drawn, [[1]]);
  r.run(1); // 500 ms after it: the newest held
  assert.deepEqual(r.drawn, [[1], [4]]);
  assert.equal(r.pacer.held(), null);
  // and on: frames for 1.5 s, one drawn per 500 ms
  for (let i = 0; i < 30; i++) {
    r.pacer.frame(r.frame(10 + i), true);
    r.run(50);
  }
  assert.deepEqual(r.drawn.slice(2), [[19], [29], [39]]);
});

test('the boundary: a frame exactly SLOW_MS after the last drawn is drawn at once; a millisecond sooner it is held for that millisecond', () => {
  const r = rig();
  r.pacer.frame(r.frame(1), true);
  r.run(SLOW_MS);
  assert.equal(r.pacer.frame(r.frame(2), true), 'drawn');
  r.run(SLOW_MS - 1);
  assert.equal(r.pacer.frame(r.frame(3), true), 'held');
  assert.equal(r.timers[0]!.at - (1000 + 2 * SLOW_MS - 1), 1, 'held for the one millisecond left');
  r.run(1);
  assert.deepEqual(r.drawn, [[1], [2], [3]]);
});

test('a frame held back is a copy: the caller\'s buffer, written again meanwhile, is not what is drawn', () => {
  const r = rig();
  r.pacer.frame(r.frame(1), true);
  const reused = r.frame(2);
  r.pacer.frame(reused, true);
  reused.v[0] = 99;
  r.run(SLOW_MS);
  assert.deepEqual(r.drawn, [[1], [2]]);
});

test('whether a held frame may be drawn is asked when its time comes: no, and it is dropped and the next is drawn at once; yes, and it is drawn', () => {
  const r = rig();
  let ok = true;
  r.pacer.frame(r.frame(1, () => ok), true);
  r.pacer.frame(r.frame(2, () => ok), true);
  ok = false; // a newer load started, or another site is in
  r.run(SLOW_MS);
  assert.deepEqual(r.drawn, [[1]], 'dropped by its check');
  ok = true;
  assert.equal(r.pacer.frame(r.frame(3), true), 'drawn', 'the wait ran from the last frame drawn, so the next comes at once');
  r.pacer.frame(r.frame(4, () => ok), true);
  r.run(SLOW_MS);
  assert.deepEqual(r.drawn, [[1], [3], [4]], 'held, and its check says yes: drawn');
});

test('a frame not drawn (its check said no, or it changed nothing) starts no wait', () => {
  const r = rig();
  r.pacer.frame(r.frame(1, () => false), true);
  assert.equal(r.pacer.frame(r.frame(2), true), 'drawn', 'nothing was drawn before it');
});

test('drop forgets the held frame and its timer: a commit, the link no longer live, dispose', () => {
  const r = rig();
  r.pacer.frame(r.frame(1), true);
  r.pacer.frame(r.frame(2), true);
  r.pacer.drop();
  assert.equal(r.pacer.held(), null);
  assert.equal(r.timers.length, 0);
  r.run(2 * SLOW_MS);
  assert.deepEqual(r.drawn, [[1]], 'the held frame was not drawn into the new site');
  r.pacer.drop(); // nothing held: nothing to do
  r.run(SLOW_MS);
  assert.equal(r.pacer.frame(r.frame(3), true), 'drawn');
  assert.deepEqual(r.drawn, [[1], [3]]);
});

// Review 1, finding 10: A drawn, B held under reduced motion, reduced motion
// turned off and C drawn at once; then B's timer drew B over C (A, C, B), so
// old colors flashed for a frame.
test('a frame drawn at once drops what is held: an older frame is never drawn after a newer one', () => {
  const r = rig();
  r.pacer.frame(r.frame(1), true);
  assert.equal(r.pacer.frame(r.frame(2), true), 'held');
  assert.equal(r.pacer.frame(r.frame(3), false), 'drawn');
  assert.equal(r.pacer.held(), null);
  assert.equal(r.timers.length, 0, 'its timer cleared');
  r.run(SLOW_MS * 2);
  assert.deepEqual(r.drawn, [[1], [3]]);

  // reduced motion still on, but the newer frame's time come (the timer late): the held one goes
  const s = rig();
  s.pacer.frame(s.frame(1), true);
  s.pacer.frame(s.frame(2), true);
  s.timers.length = 0; // the held frame's timer has not fired yet when its time comes
  s.run(SLOW_MS);
  assert.equal(s.pacer.frame(s.frame(3), true), 'drawn');
  assert.deepEqual(s.drawn, [[1], [3]]);
  assert.equal(s.pacer.held(), null);

  // the newer frame may not be drawn (its picture gone): the older, held for the same picture, is not drawn after it either
  const u = rig();
  u.pacer.frame(u.frame(1), true);
  u.pacer.frame(u.frame(2), true);
  u.pacer.frame(u.frame(3, () => false), false);
  u.run(SLOW_MS * 2);
  assert.deepEqual(u.drawn, [[1]]);

  // and held again after: paced from the last frame drawn, as before
  r.pacer.frame(r.frame(4), true);
  assert.deepEqual(r.drawn, [[1], [3], [4]]);
  assert.equal(r.pacer.frame(r.frame(5), true), 'held');
  r.run(SLOW_MS);
  assert.deepEqual(r.drawn, [[1], [3], [4], [5]]);
});
