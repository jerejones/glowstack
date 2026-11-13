// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLive } from './live.ts';
import type { Outcome, Pressed } from './commands.ts';

/** A fake server: each fired press waits until answered by hand. */
function rig() {
  let v = 10;
  let groups = 0;
  const sent: { value: number; group: string; answer: (out: Outcome) => void }[] = [];
  const live = createLive({
    press(value, group): Pressed {
      return {
        id: `${value}`,
        fire() {
          let answer!: (out: Outcome) => void;
          const outcome = new Promise<Outcome>((r) => (answer = r));
          sent.push({ value, group, answer });
          return { id: `${value}`, outcome };
        },
      };
    },
    version: () => v,
    newGroup: () => `g${++groups}`,
    changed: () => {},
  });
  const done = async (i: number, at: number) => {
    sent[i]!.answer({ kind: 'done', reply: { v: at, text: '', ids: [], undo: null } as never });
    await new Promise((r) => setTimeout(r, 0));
  };
  return { live, sent, done, setV: (x: number) => (v = x) };
}

test('a drag sends one value at a time, the newest waiting, all in one group', async () => {
  const { live, sent, done } = rig();
  live.set(10);
  live.set(20);
  live.set(30);
  assert.deepEqual(sent.map((s) => s.value), [10]);
  await done(0, 11);
  assert.deepEqual(sent.map((s) => s.value), [10, 30]);
  live.end(40);
  await done(1, 12);
  assert.deepEqual(sent.map((s) => s.value), [10, 30, 40]);
  assert.deepEqual(new Set(sent.map((s) => s.group)), new Set(['g1']));
});

test('the thumb keeps its value until the state holds the last change', async () => {
  const { live, done, setV } = rig();
  live.set(50);
  live.end(50);
  assert.equal(live.value(), 50);
  await done(0, 15); // the reply came; the state is still at 10
  assert.equal(live.value(), 50);
  setV(15);
  live.check();
  assert.equal(live.value(), null);
});

test('a refusal drops the thumb to the truth and says why', async () => {
  const { live, sent } = rig();
  live.set(70);
  live.end(70);
  sent[0]!.answer({ kind: 'refused', code: 'not_found', text: 'gone' });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(live.value(), null);
  assert.equal(live.failed()?.kind, 'refused');
});

test('each drag, and each key step, is its own undo group', async () => {
  const { live, sent, done } = rig();
  live.set(10);
  live.end(10);
  await done(0, 11);
  live.end(20); // a key's step
  await done(1, 12);
  live.set(30);
  live.end(30);
  await done(2, 13);
  assert.deepEqual(sent.map((s) => s.group), ['g1', 'g2', 'g3']);
});

test('a drag cut short (the link lost) ends at once: nothing more is sent, the server\'s value shows, and the next drag is a new step', async () => {
  const { live, sent, done } = rig();
  live.set(30);
  live.set(40); // waits behind 30
  assert.equal(live.value(), 40);
  live.cancel();
  assert.equal(live.dragging(), false, 'the drag is over');
  assert.equal(live.value(), null, "the server's value shows at once");
  await done(0, 11); // the change already in flight is answered
  assert.deepEqual(sent.map((s) => s.value), [30], 'the waiting value is dropped, never sent');
  assert.equal(live.value(), null);
  live.set(60);
  live.end(60);
  assert.notEqual(sent.at(-1)!.group, sent[0]!.group, 'a new drag after it is a new undo step');
});
