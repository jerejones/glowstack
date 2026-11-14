// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The hold on this screen's try-on changes (lock.ts; review 5 of WP8, M1),
// as a table: each command that ends private work (a clear, a drop, a
// replacing start: ending; Put on: its own state, lockReason's first
// argument), unanswered, then each outcome by kind against the page's
// clock before and after the end's deadline (review 6, M1), and a change
// tried in each, through the panel's own guard (studio/tryEdit.ts).

import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIRM_MS, NOT_SENT, createCommands, type Outcome } from '../api/commands.ts';
import type { Sender, Values } from '../api/sender.ts';
import type { Phase } from '../kit/gesture.ts';
import { guarded } from '../studio/tryEdit.ts';
import { definite, ending, lockedFor, lockReason, setLockClock } from './lock.ts';
import { WORDS } from './tryWords.ts';

/** tried: a change tried now, through the panel's guard: what reached the sender, and the line it said. */
function tried(): { sent: [Values, Phase][]; line: string | null } {
  const sent: [Values, Phase][] = [];
  let line: string | null = null;
  const sender: Sender = { set: (v, p) => void sent.push([v, p]), leave() {}, idle: () => true };
  guarded(sender, { locked: () => lockedFor(), refused: (_k, why) => (line = why), sending() {} }).set({ brightness: 0.4 }, true);
  return { sent, line };
}

const settle = async () => {
  for (let i = 0; i < 3; i++) await Promise.resolve();
};

// The page's clock, as the lock reads it: the test moves it.
let t = 1000;
const timers: { at: number; fn: () => void }[] = [];
setLockClock({ now: () => t, later: (fn, ms) => timers.push({ at: t + ms, fn }) });
const advance = async (ms: number) => {
  t += ms;
  for (const h of timers.filter((x) => x.at <= t)) {
    timers.splice(timers.indexOf(h), 1);
    h.fn();
  }
  await settle();
};

// Each outcome by kind (review 6 of WP8, M1): when it arrives, ms after the press, and whether it says when the
// end was pressed. Definite outcomes free the hold as they arrive; an unconfirmed one holds it until CONFIRM_MS
// after the press, the end's last moment to be admitted and 1 s more, whenever it arrived.
const DONE = { kind: 'done', reply: { v: 1, text: '', ids: [], undo: null, undo_step: null } } as unknown as Outcome;
const OUTCOMES: { name: string; out: (pressed: number) => Outcome; after: number; definite: boolean }[] = [
  { name: 'done', out: () => DONE, after: 40, definite: true },
  { name: 'a refusal the server made', out: () => ({ kind: 'refused', code: 'busy', text: 'Busy.' }), after: 40, definite: true },
  { name: 'nothing sent (not live)', out: () => NOT_SENT, after: 0, definite: true },
  { name: 'a restart', out: () => ({ kind: 'restarted' }), after: 40, definite: true },
  { name: 'unconfirmed at once (the fetch rejected, not JSON, a 5xx)', out: (p) => ({ kind: 'unconfirmed', pressed: p }), after: 1, definite: false },
  { name: 'unconfirmed 3 s in', out: (p) => ({ kind: 'unconfirmed', pressed: p }), after: 3000, definite: false },
  { name: 'the confirm timeout', out: (p) => ({ kind: 'unconfirmed', pressed: p }), after: CONFIRM_MS, definite: false },
];

for (const end of ['tryon.clear', 'tryon.drop', 'a replacing tryon.start']) {
  for (const { name, out, after, definite: sure } of OUTCOMES) {
    test(`${end}: unanswered, a change is held and says why; ${name}: ${sure ? 'it goes at once' : 'held until CONFIRM_MS after the press'}`, async () => {
      assert.equal(lockedFor(), null, 'nothing held before');
      const pressed = t;
      let answer!: (o: Outcome) => void;
      void ending(new Promise<Outcome>((ok) => (answer = ok)));
      assert.equal(lockedFor(), WORDS.waitForEnd);
      const held = tried();
      assert.deepEqual(held.sent, [[{ brightness: 0.4 }, 'cancel']], 'the change is the gesture\'s cancel');
      assert.equal(held.line, WORDS.waitForEnd);
      await advance(after);
      answer(out(pressed));
      await settle();
      assert.equal(definite(out(pressed)), sure);
      if (!sure && after < CONFIRM_MS) {
        // Before the end's deadline: still held, to the last ms.
        await advance(pressed + CONFIRM_MS - 1 - t);
        assert.equal(lockedFor(), WORDS.waitForEnd, `${name}: held 1 ms before the deadline`);
        assert.deepEqual(tried().sent.map(([, p]) => p), ['cancel']);
        await advance(1);
      }
      assert.equal(lockedFor(), null, `${name}: the hold ends`);
      const free = tried();
      assert.deepEqual(free.sent, [[{ brightness: 0.4 }, true]]);
      assert.equal(free.line, null);
      await advance(10_000); // nothing left to fire
      assert.equal(timers.length, 0);
    });
  }
}

test('an unconfirmed outcome that does not say when it was pressed counts from the ending, no earlier', async () => {
  const from = t;
  let answer!: (o: Outcome) => void;
  void ending(new Promise<Outcome>((ok) => (answer = ok)));
  answer({ kind: 'unconfirmed' });
  await advance(CONFIRM_MS - 1);
  assert.equal(lockedFor(), WORDS.waitForEnd);
  await advance(1);
  assert.equal(t - from, CONFIRM_MS);
  assert.equal(lockedFor(), null);
});

test('two ends unanswered: the hold lasts until both are definite or past their deadlines', async () => {
  let a!: (o: Outcome) => void;
  let b!: (o: Outcome) => void;
  const pa = t;
  void ending(new Promise<Outcome>((ok) => (a = ok)));
  await advance(1000);
  const pb = t;
  void ending(new Promise<Outcome>((ok) => (b = ok)));
  a({ kind: 'unconfirmed', pressed: pa });
  b(DONE);
  await settle();
  assert.equal(lockedFor(), WORDS.waitForEnd, 'the first is unconfirmed, inside its window');
  await advance(pa + CONFIRM_MS - t);
  assert.equal(lockedFor(), null);
  assert.ok(pb > pa);
});

test('the rule: a Put on unanswered says so first; an end unanswered, its own words; nothing, nothing', () => {
  assert.equal(lockReason(true, 0), WORDS.waitForIt);
  assert.equal(lockReason(true, 2), WORDS.waitForIt);
  assert.equal(lockReason(false, 1), WORDS.waitForEnd);
  assert.equal(lockReason(false, 0), null);
});

// Review 6's probe (its schedule, on the real createCommands, ending, lockedFor and guarded), on the injected clock so
// nothing real is left pending (decision 22), and carried on through the deadline.
test("the reviewer's schedule on this clock: the real commands, clear's fetch rejected at once, the confirm timer never fired; held, then free at the deadline", async () => {
  let reject!: (e: Error) => void;
  const commands = createCommands({
    base: 'http://example.test/api/ui/v1/', storage: null,
    stamp: () => ({ n: 1, at: 100, ago: 0 }), session: () => ({ session: 's', epoch: 1, boot: 'b' }),
    fetch: () => new Promise((_ok, fail) => { reject = fail; }),
    setTimeout: () => 0, clearTimeout: () => {}, now: () => t,
  });
  const pressed = t;
  const outcome = ending(commands.send('tryon.clear', {}).outcome);
  assert.notEqual(lockedFor(), null);
  await advance(2);
  reject(new Error('proxy connection reset while its upstream request remains queued'));
  assert.deepEqual(await outcome, { kind: 'unconfirmed', pressed });
  await settle();
  assert.deepEqual(tried().sent, [[{ brightness: 0.4 }, 'cancel']], 'held inside the window');
  await advance(pressed + CONFIRM_MS - 1 - t);
  assert.deepEqual(tried().sent, [[{ brightness: 0.4 }, 'cancel']], 'held 1 ms before the deadline');
  await advance(1);
  assert.equal(lockedFor(), null);
  assert.deepEqual(tried().sent, [[{ brightness: 0.4 }, true]], 'it goes once the end can no longer be admitted');
});
