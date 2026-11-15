// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The bar's sets under the one hold (review 2, M2; app/lock.ts, decision
// 28's addendum), as a table beside lock.test.ts's: each end that holds
// (a clear, a drop, a replacing start), answered each way, with a reading
// given while it is unanswered and a step still unsent when it is pressed.

import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIRM_MS, type Outcome, type Pressed } from '../api/commands.ts';
import type { TryOnBar } from '../api/types.gen.ts';
import { ending, setLockClock } from '../app/lock.ts';

// The lock's clock, by hand (as lock.test.ts): an unconfirmed end holds until CONFIRM_MS after its press.
let now = 0;
let timers: { at: number; fn: () => void }[] = [];
setLockClock({ now: () => now, later: (fn, ms) => timers.push({ at: now + ms, fn }) });
/** past moves the lock's clock past every end's deadline and runs what was due. */
function past() {
  now += CONFIRM_MS + 1;
  const due = timers.filter((x) => x.at <= now);
  timers = timers.filter((x) => x.at > now);
  for (const x of due) x.fn();
}
import { createBarTry } from './useBarTry.ts';

const look = (id: string): TryOnBar => ({ look: id, place: { targets: ['porch'], except: [] } });
const DONE = { kind: 'done', reply: { v: 1, text: '', ids: [], undo: null, undo_step: null } } as unknown as Outcome;

/** A bar sender whose presses are recorded and answered by hand. */
function rig() {
  const pressed: TryOnBar[] = [];
  const answers: ((o: Outcome) => void)[] = [];
  let seq = 0;
  let t = 0;
  const bar = createBarTry({
    // The pacer's clock always reads past its gap: each step goes as it is given (pacing is paced.test.ts's).
    pace: { now: () => (t += 1000) },
    press: (v): Pressed => {
      const id = `${++seq}-bar`;
      return {
        id,
        fire: () => {
          pressed.push(v);
          return { id, outcome: new Promise<Outcome>((ok) => answers.push(ok)) };
        },
      };
    },
  });
  // Watching the lock, as the studio's effect has it watch once mounted (useBarTry).
  bar.watch();
  return { bar, pressed, answers };
}

const settle = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

const OUTCOMES: Record<string, Outcome> = {
  done: DONE,
  refused: { kind: 'refused', code: 'busy', text: 'Busy.' },
  unconfirmed: { kind: 'unconfirmed' },
  restarted: { kind: 'restarted' },
};

for (const end of ['tryon.clear', 'tryon.drop', 'a replacing tryon.start']) {
  for (const [name, out] of Object.entries(OUTCOMES)) {
    test(`${end} unanswered: no bar set goes; ${name}, the reading the bar has goes once`, async () => {
      const { bar, pressed, answers } = rig();
      bar.show(look('a'));
      assert.deepEqual(pressed, [look('a')], 'unheld, a reading goes');
      (answers.shift() as (o: Outcome) => void)(DONE);
      await settle();
      let answer!: (o: Outcome) => void;
      void ending(new Promise<Outcome>((ok) => (answer = ok)));
      bar.show(look('b'));
      bar.show(look('c'));
      assert.deepEqual(pressed, [look('a')], 'held: nothing sent');
      answer(out);
      await settle();
      if (out.kind === 'unconfirmed') {
        assert.deepEqual(pressed, [look('a')], 'unconfirmed: held until the end\'s deadline');
        past();
        await settle();
      }
      assert.deepEqual(pressed, [look('a'), look('c')], `${name}: the reading the bar has now, once`);
      bar.close(false);
      bar.dispose();
    });
  }
}

test('a step still unsent when an end is pressed never goes; the reading goes once after its answer', async () => {
  const { bar, pressed, answers } = rig();
  bar.show(look('a')); // in flight
  bar.show(look('b')); // waits: behind the one in flight, or held by the pacer
  assert.deepEqual(pressed, [look('a')]);
  let answer!: (o: Outcome) => void;
  void ending(new Promise<Outcome>((ok) => (answer = ok)));
  (answers.shift() as (o: Outcome) => void)(DONE); // the one in flight answers while the end is unanswered
  await settle();
  assert.deepEqual(pressed, [look('a')], 'the waiting step was retired as the end was pressed');
  answer(DONE);
  await settle();
  assert.deepEqual(pressed, [look('a'), look('b')], 'then the reading the bar has, once');
  bar.close(false);
  bar.dispose();
});

test('closed while held: nothing goes when the end is answered', async () => {
  const { bar, pressed } = rig();
  let answer!: (o: Outcome) => void;
  void ending(new Promise<Outcome>((ok) => (answer = ok)));
  bar.show(look('a'));
  bar.close(false);
  answer(DONE);
  await settle();
  assert.deepEqual(pressed, []);
  bar.dispose();
});
