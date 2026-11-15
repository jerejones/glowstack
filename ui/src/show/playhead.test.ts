// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { actAt, msToEnd, showTime, type ClockLine, playheadKey } from './playhead.ts';

const since = '2026-11-14T10:00:00Z';
const t0 = Date.parse(since);
const line = (o: Partial<ClockLine> = {}): ClockLine => ({ playing: true, at: 10, since, rate: 1, loop: false, ...o });

test('the playhead follows the server’s line: paused stays, playing goes on at its rate, from the server’s time', () => {
  for (const [name, c, now, length, loops, want] of [
    ['paused', line({ playing: false, rate: 0 }), t0 + 5000, 120, false, 10],
    ['playing', line(), t0 + 5000, 120, false, 15],
    ['at twice the speed', line({ rate: 2 }), t0 + 5000, 120, false, 20],
    ['the page’s clock behind the server’s since', line(), t0 - 3000, 120, false, 10],
    ['held at the end', line({ at: 118 }), t0 + 5000, 120, false, 120],
    ['the rehearsal loops', line({ at: 118, loop: true }), t0 + 5000, 120, false, 3],
    ['the show loops', line({ at: 118 }), t0 + 5000, 120, true, 3],
    ['a show that never ends', line({ at: 118 }), t0 + 5000, 0, false, 123],
    ['a since that cannot be read', line({ since: 'never' }), t0 + 5000, 120, false, 10],
  ] as const) {
    assert.equal(Math.round(showTime(c, length, loops, now) * 1000) / 1000, want, name);
  }
});

test('the act a moment is in', () => {
  const acts = [{ at: 0 }, { at: 40 }, { at: 80 }];
  assert.equal(actAt(acts, 0), 0);
  assert.equal(actAt(acts, 39.9), 0);
  assert.equal(actAt(acts, 40), 1);
  assert.equal(actAt(acts, 200), 2);
  assert.equal(actAt([{ at: 5 }], 1), -1);
});

test('a rehearsal reaches the end of a show that does not loop: then the transport offers Play (FX4, T56)', () => {
  for (const [name, c, now, length, loops, want] of [
    ['playing, on its way', line({ at: 110 }), t0 + 5000, 120, false, 5000],
    ['at twice the speed', line({ at: 110, rate: 2 }), t0, 120, false, 5000],
    ['at its end', line({ at: 118 }), t0 + 5000, 120, false, 0],
    // WP21: sent again while held at its end, its since the server's now, read on an estimate of the server's time
    // two seconds behind (a pong read late): at its end, not two seconds from it.
    ['held at its end, sent again, the estimate behind', line({ at: 120 }), t0 - 2000, 120, false, 0],
    ['paused', line({ playing: false, rate: 0 }), t0, 120, false, null],
    ['the rehearsal loops', line({ loop: true }), t0, 120, false, null],
    ['the show loops', line(), t0, 120, true, null],
    ['a show that never ends', line(), t0, 0, false, null],
  ] as const) {
    assert.equal(msToEnd(c, length, loops, now), want, name);
  }
});

test('the playhead\'s Home, End, Page Up and Page Down (FX4b, TB35)', () => {
  const acts = [{ at: 0 }, { at: 30 }, { at: 75 }];
  for (const [name, key, now, length, a, want] of [
    ['Home: the start', 'Home', 42, 120, acts, 0],
    ['End: the end', 'End', 42, 120, acts, 120],
    ['Page Down: the next act', 'PageDown', 42, 120, acts, 75],
    ['Page Down from an act\'s start: the one after', 'PageDown', 30, 120, acts, 75],
    ['Page Down in the last act: the end', 'PageDown', 80, 120, acts, 120],
    ['Page Up: the act it is in, from inside it', 'PageUp', 42, 120, acts, 30],
    ['Page Up from an act\'s start: the act before', 'PageUp', 30, 120, acts, 0],
    ['Page Up in the first act: the start', 'PageUp', 10, 120, acts, 0],
    ['no acts: Page Down a tenth of the show, at least ten seconds', 'PageDown', 42, 300, [], 72],
    ['no acts, short show: ten seconds', 'PageDown', 5, 40, [], 15],
    ['no acts: Page Up, never before the start', 'PageUp', 4, 40, [], 0],
    ['any other key: nothing', 'ArrowLeft', 42, 120, acts, null],
  ] as const) assert.equal(playheadKey(key, now, length, a), want, name);
});
