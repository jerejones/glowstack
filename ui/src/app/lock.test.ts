// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The hold on this screen's try-on changes (lock.ts; review 5 of WP8, M1),
// as a table: each command that ends private work (a clear, a drop, a
// replacing start: ending; Put on: its own state, lockReason's first
// argument), unanswered, answered, refused and unconfirmed, and a change
// tried in each, through the panel's own guard (studio/tryEdit.ts).

import test from 'node:test';
import assert from 'node:assert/strict';
import type { Outcome } from '../api/commands.ts';
import type { Sender, Values } from '../api/sender.ts';
import type { Phase } from '../kit/gesture.ts';
import { guarded } from '../studio/tryEdit.ts';
import { ending, lockedFor, lockReason } from './lock.ts';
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

const OUTCOMES: Record<string, Outcome> = {
  done: { kind: 'done', reply: { v: 1, text: '', ids: [], undo: null, undo_step: null } } as unknown as Outcome,
  refused: { kind: 'refused', code: 'busy', text: 'Busy.' },
  unconfirmed: { kind: 'unconfirmed' },
  restarted: { kind: 'restarted' },
};

for (const end of ['tryon.clear', 'tryon.drop', 'a replacing tryon.start']) {
  for (const [name, out] of Object.entries(OUTCOMES)) {
    test(`${end}: unanswered, a change is held and says why; ${name}, it goes`, async () => {
      assert.equal(lockedFor(), null, 'nothing held before');
      let answer!: (o: Outcome) => void;
      void ending(new Promise<Outcome>((ok) => (answer = ok)));
      assert.equal(lockedFor(), WORDS.waitForEnd);
      const held = tried();
      assert.deepEqual(held.sent, [[{ brightness: 0.4 }, 'cancel']], 'the change is the gesture\'s cancel');
      assert.equal(held.line, WORDS.waitForEnd);
      answer(out);
      await settle();
      assert.equal(lockedFor(), null, `${name}: the hold ends`);
      const free = tried();
      assert.deepEqual(free.sent, [[{ brightness: 0.4 }, true]]);
      assert.equal(free.line, null);
    });
  }
}

test('two ends unanswered: the hold lasts until both are answered', async () => {
  let a!: (o: Outcome) => void;
  let b!: (o: Outcome) => void;
  void ending(new Promise<Outcome>((ok) => (a = ok)));
  void ending(new Promise<Outcome>((ok) => (b = ok)));
  a(OUTCOMES.done!);
  await settle();
  assert.equal(lockedFor(), WORDS.waitForEnd, 'one still unanswered');
  b(OUTCOMES.unconfirmed!);
  await settle();
  assert.equal(lockedFor(), null);
});

test('the rule: a Put on unanswered says so first; an end unanswered, its own words; nothing, nothing', () => {
  assert.equal(lockReason(true, 0), WORDS.waitForIt);
  assert.equal(lockReason(true, 2), WORDS.waitForIt);
  assert.equal(lockReason(false, 1), WORDS.waitForEnd);
  assert.equal(lockReason(false, 0), null);
});
