// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { amount, choose, LEAST, reconcile, rowOf, rowWords, ROWS } from './seeThrough.ts';

test('the five rows, in the design order and words', () => {
  assert.deepEqual(ROWS.map((r) => r.name), ['Off', 'Mixes with it', 'Adds its light', 'Keeps the brighter', 'Tints it']);
  assert.equal(ROWS[2]!.says, 'The two add up: brightest where both are lit');
});

test('reading a look', () => {
  const solid = { leavesGaps: false };
  const sparkle = { leavesGaps: true };
  assert.equal(rowOf('replace', 1, solid), 'off');
  assert.equal(rowOf('replace', 1, sparkle), 'off');
  assert.equal(rowOf('over', 1, solid), 'off', 'over at full strength over every light covers');
  assert.equal(rowOf('over', 1, sparkle), 'over', 'a look that leaves gaps mixes with what is under it');
  assert.equal(rowOf('over', 0.5, solid), 'over');
  assert.equal(rowOf('add', 1, solid), 'add');
  assert.equal(rowOf('max', 0.3, solid), 'max');
  assert.equal(rowOf('multiply', 1, solid), 'multiply');
  assert.equal(rowOf('replace', 0.5, { leavesGaps: false, replaceBelowFull: 'over' }), 'over');
  assert.equal(rowOf('replace', 0.5, { leavesGaps: false, replaceBelowFull: 'off' }), 'off');
  assert.equal(rowOf('over', 1, { leavesGaps: null }), 'off', 'with no answer from the engine, a look reads as painting every light');
});

test('what a choice writes', () => {
  assert.deepEqual(choose('over', 0.4, 'off'), { blend: 'replace', opacity: 1 }, 'Off writes replace at full strength');
  assert.deepEqual(choose('off', 1, 'over'), { blend: 'over', opacity: 0.5 }, 'Mixes with it from Off sets 50%');
  assert.deepEqual(choose('off', 1, 'add'), { blend: 'add', opacity: 1 });
  assert.deepEqual(choose('off', 1, 'max'), { blend: 'max', opacity: 1 });
  assert.deepEqual(choose('off', 1, 'multiply'), { blend: 'multiply', opacity: 1 });
  assert.deepEqual(choose('over', 0.35, 'add'), { blend: 'add', opacity: 0.35 }, 'changing among the four keeps the amount');
  assert.deepEqual(choose('add', 0.7, 'over'), { blend: 'over', opacity: 0.7 });
  for (const from of ['off', 'over', 'add', 'max', 'multiply'] as const)
    for (const to of ['off', 'over', 'add', 'max', 'multiply'] as const) {
      const w = choose(from, 0.6, to);
      assert.ok(!(w.blend === 'replace' && w.opacity < 1), 'replace is never written below full strength');
    }
});

test('the slider: this look, from 5% to 100%', () => {
  assert.deepEqual(amount('over', 1), { blend: 'over', opacity: 1 });
  assert.deepEqual(amount('over', 0.01), { blend: 'over', opacity: LEAST });
  assert.deepEqual(amount('add', 0.333), { blend: 'add', opacity: 0.33 });
});

test("the row's words", () => {
  assert.deepEqual(rowWords('off', 'Hearth glow'), { value: 'Off', sub: null });
  assert.deepEqual(rowWords('over', 'Hearth glow'), { value: 'On', sub: 'Hearth glow shows through it' });
});

// Review 1, M5: the row chosen stays the person's only while the house
// agrees with it. A blend changed from elsewhere, or a choice refused,
// moves the row to what the house has.
test('the chosen row follows the house when the house disagrees with it', () => {
  const solid = { leavesGaps: false };
  assert.equal(reconcile('over', 'over', 1, solid), 'over', 'Mixes with it dragged to 100% stays chosen');
  assert.equal(reconcile('over', 'over', 0.4, solid), 'over');
  assert.equal(reconcile('off', 'replace', 1, solid), 'off');
  assert.equal(reconcile('off', 'over', 1, solid), 'off', 'over at full strength over every light is Off, as the house reads it');
  assert.equal(reconcile('over', 'add', 0.7, solid), 'add', 'another screen chose Adds its light');
  assert.equal(reconcile('add', 'over', 0.5, solid), 'over', 'a choice of Adds its light that was refused: the house still mixes');
  assert.equal(reconcile('max', 'replace', 1, solid), 'off');
});

// Review 2, R4: the row follows the whole reading, strength included, not
// the blend's name alone; only the person's own Mixes with it, dragged to
// 100%, stays chosen.
test('a change elsewhere to replace below full strength is Mixes with it, and back to full is Off', () => {
  const solid = { leavesGaps: false, replaceBelowFull: 'over' as const };
  assert.equal(reconcile('off', 'replace', 0.5, solid), 'over', 'Off, then replace at 50% from elsewhere: it mixes');
  assert.equal(reconcile('over', 'replace', 1, solid), 'off', 'and back to full: Off');
  assert.equal(reconcile('over', 'over', 1, solid), 'over', 'Mixes with it at 100%, the person own choice, stays');
  assert.equal(reconcile('add', 'add', 0.3, solid), 'add');
});
