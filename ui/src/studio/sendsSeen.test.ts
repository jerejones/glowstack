// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Whether what Put on sends is wholly in view (sendsSeen.ts, M2): every row inside every box that clips it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { wholly } from './sendsSeen.ts';

const b = (top: number, bottom: number, left = 0, right = 100) => ({ top, bottom, left, right });

test('a list is in view only when every row is inside every box that clips it, and the window', () => {
  const view = b(0, 768, 0, 1024);
  assert.equal(wholly([b(10, 30), b(30, 50)], [b(0, 200), view]), true);
  assert.equal(wholly([b(10, 30), b(190, 210)], [b(0, 200), view]), false, 'a row cut by the foot that scrolls');
  assert.equal(wholly([b(10, 30), b(300, 320)], [b(0, 400), b(0, 280), view]), false, "cut by an ancestor further out (the panel), though inside its own box");
  assert.equal(wholly([b(700, 790)], [b(0, 900), view]), false, 'below the window');
  assert.equal(wholly([b(10, 30, 90, 110)], [b(0, 200), view]), false, 'cut at the side');
  assert.equal(wholly([], [view]), false, 'no rows read: nothing seen');
  // FX10: a list not drawn (its part of the left column hidden while the bar's panel holds it) reads as boxes of no
  // size at the window's corner, inside every clip: it is not in view.
  assert.equal(wholly([b(0, 0, 0, 0), b(0, 0, 0, 0)], [b(0, 0, 0, 0), view]), false, 'a list not drawn is not seen');
  assert.equal(wholly([b(10.2, 30.4)], [b(10, 30)]), true, 'half a pixel of rounding is in view');
});

// B2: Put on's question's list has been seen whole once all of it was in view, or once scrolled to its end.
test("the question's list is seen whole when it all fits, or once read to its end, and stays seen", async () => {
  const { seenToEnd } = await import('./sendsSeen.ts');
  assert.equal(seenToEnd(false, { scrollTop: 0, clientHeight: 300, scrollHeight: 300 }), true, 'it all fits');
  assert.equal(seenToEnd(false, { scrollTop: 0, clientHeight: 300, scrollHeight: 900 }), false, 'longer than the room, at its start');
  assert.equal(seenToEnd(false, { scrollTop: 400, clientHeight: 300, scrollHeight: 900 }), false, 'halfway');
  assert.equal(seenToEnd(false, { scrollTop: 600, clientHeight: 300, scrollHeight: 900 }), true, 'at its end');
  assert.equal(seenToEnd(true, { scrollTop: 0, clientHeight: 300, scrollHeight: 900 }), true, 'scrolled back up: still seen');
});
