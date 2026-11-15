// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { actAt, msToEnd, showTime, type ClockLine } from './playhead.ts';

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
    ['paused', line({ playing: false, rate: 0 }), t0, 120, false, null],
    ['the rehearsal loops', line({ loop: true }), t0, 120, false, null],
    ['the show loops', line(), t0, 120, true, null],
    ['a show that never ends', line(), t0, 0, false, null],
  ] as const) {
    assert.equal(msToEnd(c, length, loops, now), want, name);
  }
});
