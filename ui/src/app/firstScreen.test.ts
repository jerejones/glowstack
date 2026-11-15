// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heldRoom } from './firstScreen.ts';

// A window 932 px tall, the screen from 0 with the tab bar's 84 px after it in the flow.
const at = (scrollY: number, docHeight = 1003) => heldRoom({ scrollY, innerHeight: 932, screenTop: 0, after: 84, docHeight });

test('the page is held as long as what is on screen needs, and no longer (T-frame, review 1, M3)', () => {
  assert.equal(at(0), 848, 'at the top: the first screen, under the bar');
  assert.equal(at(71), 919, "scrolled to the end: the screen keeps the page's end where the window ends");
  // Another hand shortens the screen by 70 px: what holdEnd set at 71 keeps the page 1003 long, so the scroll stays.
  assert.equal(at(71) + 84, 1003, 'the page as long as before');
  assert.equal(at(30), 878, 'scrolling up gives the room back as it goes out of sight');
  assert.equal(at(200), 919, 'past the end (an overscroll): no more than the end needs');
  assert.equal(heldRoom({ scrollY: 0, innerHeight: 932, screenTop: 1000, after: 84, docHeight: 2000 }), 0, 'never below nothing');
});
