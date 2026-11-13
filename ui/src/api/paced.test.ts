// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { paced } from './paced.ts';

function clock() {
  let t = 0;
  const timers: { at: number; fn: () => void }[] = [];
  return {
    now: () => t,
    later: (fn: () => void, ms: number) => {
      const h = { at: t + ms, fn };
      timers.push(h);
      return h;
    },
    cancel: (h: unknown) => {
      const i = timers.indexOf(h as (typeof timers)[number]);
      if (i >= 0) timers.splice(i, 1);
    },
    advance(ms: number) {
      t += ms;
      for (const h of [...timers].sort((a, b) => a.at - b.at)) {
        if (h.at > t) continue;
        timers.splice(timers.indexOf(h), 1);
        h.fn();
      }
    },
  };
}

test('a drag sends under 30 a second, and always its last value', () => {
  const c = clock();
  const sent: number[] = [];
  const f = paced((v: number) => sent.push(v), c);
  for (let i = 1; i <= 100; i++) {
    f(i);
    c.advance(5); // 200 values a second
  }
  c.advance(100);
  assert.equal(sent[0], 1, 'the first is sent at once');
  assert.equal(sent[sent.length - 1], 100, 'the last is sent');
  assert.ok(sent.length <= Math.ceil(500 / 34) + 1, `${sent.length} sent in half a second`);
  for (let i = 1; i < sent.length; i++) assert.ok(sent[i]! > sent[i - 1]!, 'in order, never twice');
});

test('a value after a pause goes at once; stop drops what waits', () => {
  const c = clock();
  const sent: string[] = [];
  const f = paced((v: string) => sent.push(v), c);
  f('a');
  c.advance(1000);
  f('b');
  assert.deepEqual(sent, ['a', 'b']);
  f('c');
  f.stop();
  c.advance(100);
  assert.deepEqual(sent, ['a', 'b']);
});

test('flush sends the value held at once, and nothing after it; with none held it sends nothing (review 1, M7)', () => {
  const c = clock();
  const sent: string[] = [];
  const f = paced((v: string) => sent.push(v), c);
  f('a');
  f('b'); // held: inside the gap
  f.flush();
  assert.deepEqual(sent, ['a', 'b'], 'the held value went at once');
  c.advance(100);
  assert.deepEqual(sent, ['a', 'b'], 'and is not sent again when the gap ends');
  f.flush();
  assert.deepEqual(sent, ['a', 'b'], 'nothing held, nothing sent');
  f('c', true); // the end of a gesture: sent now, whatever the gap
  assert.deepEqual(sent, ['a', 'b', 'c']);
  f('d');
  f('e', true);
  assert.deepEqual(sent, ['a', 'b', 'c', 'e'], 'an end replaces what was held');
  c.advance(100);
  assert.deepEqual(sent, ['a', 'b', 'c', 'e']);
});
