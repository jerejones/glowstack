// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { merge, queue, type Change } from './editQueue.ts';

test('a later change goes over an earlier one, setting by setting', () => {
  assert.deepEqual(merge(null, { settings: { a: 1 } }), { settings: { a: 1 } });
  assert.deepEqual(merge({ settings: { a: 1, b: 2 } }, { settings: { a: 3 } }), { settings: { a: 3, b: 2 } });
  assert.deepEqual(merge({ settings: { a: 1 } }, { place: { targets: ['porch'], except: [] } }), { settings: { a: 1 }, place: { targets: ['porch'], except: [] } });
  assert.deepEqual(merge({ lifetime: { for: '10m' } }, { lifetime: {} }), { lifetime: {} });
});

test('one change in flight; what comes meanwhile waits, merged, and goes once', async () => {
  const sent: Change[] = [];
  const answers: (() => void)[] = [];
  const done: Change[] = [];
  const q = queue(
    (c) => {
      sent.push(c);
      return new Promise<string>((r) => answers.push(() => r('ok')));
    },
    (c) => done.push(c),
  );
  q.push({ settings: { brightness: 0.5 } });
  q.push({ settings: { brightness: 0.6 } });
  q.push({ settings: { speed: 2 } });
  q.push({ settings: { brightness: 0.7 } });
  assert.equal(sent.length, 1, 'the first goes at once; the rest wait');
  assert.equal(q.busy(), true);
  answers.shift()?.();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(sent, [{ settings: { brightness: 0.5 } }, { settings: { brightness: 0.7, speed: 2 } }], 'the waiting ones as one, the newest of each');
  answers.shift()?.();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(q.busy(), false);
  assert.equal(done.length, 2);
  q.push({ settings: { a: 1 } });
  assert.equal(sent.length, 3, 'idle again: the next goes at once');
});

test('a cancelled gesture’s waiting value is dropped; what was sent stays sent', async () => {
  const sent: Change[] = [];
  const answers: (() => void)[] = [];
  const q = queue((c) => {
    sent.push(c);
    return new Promise<string>((r) => answers.push(() => r('ok')));
  });
  q.push({ settings: { brightness: 0.5 } });
  q.push({ settings: { brightness: 0.6, speed: 1 } });
  q.forget(['brightness']);
  answers.shift()?.();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(sent, [{ settings: { brightness: 0.5 } }, { settings: { speed: 1 } }]);
  q.forget(['speed']);
  answers.shift()?.();
  await new Promise((r) => setTimeout(r, 0));
  q.push({ settings: { a: 1 } });
  q.forget(['a']);
  assert.equal(sent.length, 3, 'idle: it went at once, before the forget');
});
