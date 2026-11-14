// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHeldKeys } from './heldKey.ts';

test('a held key belongs to the subject it went down on', () => {
  const A = { id: 'a' };
  const B = { id: 'b' };
  const A2 = { id: 'a' }; // what took A's place when A was removed: another object
  for (const [name, steps] of [
    ['held on A: every repeat acts', [['down', A, false, true], ['down', A, true, true], ['down', A, true, true]]],
    ['first down on A, focus to B, repeat: nothing, and nothing on A again', [['down', A, false, true], ['down', B, true, false], ['down', A, true, false]]],
    ['let go, then down on B: acts', [['down', A, false, true], ['down', B, true, false], ['up'], ['down', B, false, true], ['down', B, true, true]]],
    ['A removed while held: nothing on what took its place', [['down', A, false, true], ['down', A2, true, false]]],
    ['a repeat with no first press seen here: nothing', [['down', B, true, false]]],
  ] as const) {
    const h = createHeldKeys<object>();
    steps.forEach((st, i) => {
      if (st[0] === 'up') return h.up('ArrowRight');
      assert.equal(h.down('ArrowRight', st[2], st[1]), st[3], `${name}, step ${i}`);
    });
  }
  // K2b, item 4 (review 2, N2): A, then B, then A again between two repeats, the focus changes seen as they happen:
  // the sequence ended at the first change, and coming back does not revive it; a fresh press acts.
  const f = createHeldKeys<object>();
  assert.ok(f.down('ArrowRight', false, A));
  f.moved(); // focus to B
  f.moved(); // focus back to A
  assert.equal(f.down('ArrowRight', true, A), false, 'a repeat after focus left and came back');
  f.up('ArrowRight');
  assert.ok(f.down('ArrowRight', false, A), 'a fresh press acts');
  // Each key is its own: a held Space does not end a held arrow.
  const h = createHeldKeys<object>();
  assert.ok(h.down('ArrowRight', false, A));
  assert.ok(h.down(' ', false, B));
  assert.ok(h.down('ArrowRight', true, A));
});
