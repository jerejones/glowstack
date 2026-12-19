// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import type { RehearsalClock } from '../api/model.ts';
import { msToEnd, showTime, wireTime } from '../api/rehearsal.ts';
import { actAt, playheadKey } from './playhead.ts';

const line = (o: Partial<RehearsalClock> = {}): RehearsalClock => ({
  playing: true, at: 10, since: 1000, rate: 1, speed: 1, loop: false, hold: true, ...o,
});

test('the playhead advances at the effective rate and follows the renderer at the end', () => {
  assert.equal(showTime(line({ playing: false }), 120, 6000), 10);
  assert.equal(showTime(line(), 120, 6000), 15);
  assert.equal(showTime(line({ rate: 2 }), 120, 6000), 20);
  assert.equal(showTime(line(), 120, 500), 10);
  assert.equal(showTime(line({ at: 118 }), 120, 6000), 120);
  assert.equal(showTime(line({ at: 118, hold: false }), 120, 6000), 120);
  assert.equal(wireTime(line({ at: 118, hold: false }), 120, 6000), 123);
  assert.equal(showTime(line({ at: 118, loop: true }), 120, 6000), 3);
  assert.equal(showTime(line({ at: 118, loop: true }), 0, 6000), 123);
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
  assert.equal(msToEnd(line({ at: 110 }), 120, 6000), 5000);
  assert.equal(msToEnd(line({ at: 110, rate: 2 }), 120, 1000), 5000);
  assert.equal(msToEnd(line({ at: 118 }), 120, 6000), 0);
  assert.equal(msToEnd(line({ at: 118, hold: false }), 120, 6000), 0);
  assert.equal(msToEnd(line({ at: 120 }), 120, 500), 0);
  assert.equal(msToEnd(line({ playing: false }), 120, 1000), null);
  assert.equal(msToEnd(line({ rate: 0 }), 120, 1000), null);
  assert.equal(msToEnd(line({ loop: true }), 120, 1000), null);
  assert.equal(msToEnd(line(), 0, 1000), null);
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
