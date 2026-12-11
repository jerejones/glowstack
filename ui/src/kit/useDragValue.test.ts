// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dragger, type Held, type Phase } from './useDragValue.ts';

function drag() {
  const sent: [number, Phase][] = [];
  let shown: Held<number> | null = null;
  const d = dragger<number>(
    () => ({ send: (v, p) => sent.push([v, p]) }),
    (h) => {
      shown = h;
    },
  );
  return { d, sent, shown: () => shown };
}

test('a release stays shown past an earlier step’s echo, until the server shows it', () => {
  const { d, sent, shown } = drag();
  d.change(40);
  d.change(80);
  d.commit(80);
  d.echo(40);
  assert.deepEqual(shown(), { v: 80, done: true });
  d.echo(80.0000001);
  assert.equal(shown(), null);
  assert.deepEqual(sent, [
    [40, false],
    [80, false],
    [80, true],
  ]);
});

test('a release the server never shows lets go when it settles', () => {
  const { d, shown } = drag();
  d.commit(80);
  d.echo(79);
  d.settle();
  assert.equal(shown(), null);
});

test('a change and a cancel in one tick send the cancel', () => {
  const { d, sent, shown } = drag();
  d.change(50);
  d.cancel();
  assert.deepEqual(sent, [
    [50, false],
    [50, 'cancel'],
  ]);
  assert.equal(shown(), null);
});

test('a cancel after a commit, or with nothing held, sends nothing', () => {
  const { d, sent } = drag();
  d.cancel();
  d.commit(10);
  d.cancel();
  assert.deepEqual(sent, [[10, true]]);
});
