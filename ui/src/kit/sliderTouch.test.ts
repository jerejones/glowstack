// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { touchTrack, valueAt } from './sliderTouch.ts';

function track(now = 50) {
  const sent: string[] = [];
  const feed = { change: (v: number) => sent.push(`change ${v}`), commit: (v: number) => sent.push(`commit ${v}`), cancel: () => sent.push('cancel') };
  // A 100 px track from 0, values 0 to 100.
  return { sent, g: touchTrack((x) => valueAt(x, 0, 100, 0, 100, 1), () => feed, () => now) };
}

test('an up-and-down scroll over the track sends nothing', () => {
  const { sent, g } = track();
  g.down(1, 50, 10);
  assert.equal(g.move(1, 51, 14), false);
  assert.equal(g.move(1, 53, 40), false);
  g.move(1, 70, 60);
  g.cancel(1);
  assert.deepEqual(sent, []);
});

test('the scroll lifted without a cancel still sends nothing', () => {
  const { sent, g } = track();
  g.down(1, 50, 10);
  g.move(1, 52, 40);
  g.up(1, 52);
  assert.deepEqual(sent, []);
});

test('a cancel before a sideways drag sends nothing', () => {
  const { sent, g } = track();
  g.down(1, 50, 10);
  g.move(1, 53, 12);
  g.cancel(1);
  assert.deepEqual(sent, []);
});

test('a sideways drag sends its steps, then its end', () => {
  const { sent, g } = track();
  g.down(1, 50, 10);
  assert.equal(g.move(1, 55, 11), false);
  assert.equal(g.move(1, 60, 12), true);
  assert.equal(g.move(1, 70, 14), false);
  g.up(1, 72);
  assert.deepEqual(sent, ['change 60', 'change 70', 'commit 72']);
});

test('a drag the browser cancels is abandoned', () => {
  const { sent, g } = track();
  g.down(1, 50, 10);
  g.move(1, 60, 10);
  g.cancel(1);
  assert.deepEqual(sent, ['change 60', 'cancel']);
});

test('a tap commits the value under it', () => {
  const { sent, g } = track();
  g.down(1, 30, 10);
  g.move(1, 32, 11);
  g.up(1, 32);
  assert.deepEqual(sent, ['commit 32']);
});

test('a tap on the current value sends nothing, while dragging out and back still commits', () => {
  const t1 = track(50);
  t1.g.down(1, 50, 10);
  t1.g.up(1, 50);
  assert.deepEqual(t1.sent, []);
  const t2 = track(50);
  t2.g.down(1, 50, 10);
  t2.g.move(1, 70, 10);
  t2.g.up(1, 50);
  assert.deepEqual(t2.sent, ['change 70', 'commit 50']);
});

test('another finger is ignored, including its down', () => {
  const { sent, g } = track();
  assert.equal(g.down(1, 30, 10), true);
  assert.equal(g.down(2, 80, 10), false);
  g.move(2, 80, 10);
  g.up(2, 80);
  assert.deepEqual(sent, []);
});

test('valueAt clamps and steps', () => {
  assert.equal(valueAt(-5, 0, 100, 0, 100, 1), 0);
  assert.equal(valueAt(150, 0, 100, 0, 100, 1), 100);
  assert.equal(valueAt(33, 0, 100, 0, 1, 0.1), 0.3);
  assert.equal(valueAt(50, 0, 100, -2, 2, 0.5), 0);
});
