// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { aroundRow, inRowOf, movesOnOf, type AroundCue } from './around.ts';

const measure = (s: string) => [...s].length * 7;
// A show around of 12 minutes: a glow, the show opened (4:00 to 7:00), another show, and a cue that runs to the end.
const cues: AroundCue[] = [
  { key: 'c1', name: 'Dusk glow', at: 0, end: 240, isShow: false },
  { key: 'c2', name: 'Harvest', at: 240, end: 420, isShow: true },
  { key: 'c3', name: 'Shift', at: 450, end: 600, isShow: true },
  { key: 'c4', name: 'Drift', at: 600, end: 0, isShow: false },
];
const row = (o: Partial<Parameters<typeof aroundRow>[0]> = {}) => aroundRow({ cues, outerLength: 720, opened: 'c2', innerLength: 180, width: 720, measure, aShow: 'a show', ...o });

test('the whole show around across the row, said by its two ends; the opened cue at full strength with its times and its notch', () => {
  const r = row();
  assert.deepEqual([r.start, r.end], ['0:00', '12:00']);
  assert.deepEqual(r.blocks.map((b) => [b.key, b.x, b.w, b.opened]), [['c1', 0, 240, false], ['c2', 240, 180, true], ['c3', 450, 150, false], ['c4', 600, 120, false]]);
  assert.deepEqual(r.opened, { text: '4:00 to 7:00', notch: 330, at: 240, length: 180 });
  assert.equal(r.movesOnAt, null, 'the block as long as the show: nothing moves on early');
  assert.deepEqual(r.seams, []);
  // A show's plate says so; every name fits its block or is cut and tipped.
  assert.equal(r.blocks[1]?.label.text, 'Harvest a show');
  for (const b of r.blocks) if (b.label.text) assert.ok(measure(b.label.text) <= b.w - 16, b.key);
});

test('one show used twice: the opened one is the cue the trail names, not the first of that show', () => {
  const twice: AroundCue[] = [...cues, { key: 'c9', name: 'Harvest', at: 640, end: 700, isShow: true }];
  const r = aroundRow({ cues: twice, outerLength: 720, opened: 'c9', innerLength: 180, width: 720, measure, aShow: 'a show' });
  assert.deepEqual(r.blocks.filter((b) => b.opened).map((b) => b.key), ['c9']);
  assert.equal(r.opened?.text, '10:40 to 11:40');
});

test('a block shorter than the inner show: where the show around moves on; longer: the seams where it starts again', () => {
  assert.equal(row({ innerLength: 240 }).movesOnAt, 180);
  const long = row({ innerLength: 60 });
  assert.equal(long.movesOnAt, null);
  assert.deepEqual(long.seams, [300, 360], 'at 5:00 and 6:00, within the block that ends at 7:00');
  assert.deepEqual(row({ innerLength: 0 }).seams, [], 'an inner show that never ends has no seams');
  assert.equal(row({ innerLength: 0 }).movesOnAt, null);
});

test('the opened cue taken out of the show around: no block is opened and nothing is said', () => {
  const r = row({ opened: 'gone' });
  assert.equal(r.opened, null);
  assert.equal(r.blocks.some((b) => b.opened), false);
});

test('a show around that never ends is drawn past its last moment', () => {
  const r = row({ outerLength: 0 });
  assert.equal(r.end, '10:30', 'its last moment is 10:00 (the last start and the last end), drawn OPEN_TAIL past it');
  assert.equal(r.blocks.at(-1)?.x, 686, 'the cue that runs to the end starts at 10:00 of 10:30');
});

test('the row the opened cue plays in, and when the show around moves on (review 2, S5)', () => {
  const row = (c: { key: string }) => (c.key === 'c1' || c.key === 'c2' ? 'porch' : 'shed');
  assert.deepEqual(inRowOf(cues, 'c2', row).map((c) => c.key), ['c1', 'c2'], 'the opened cue\'s row alone');
  assert.deepEqual(inRowOf(cues, 'c3', row).map((c) => c.key), ['c3', 'c4']);
  assert.deepEqual(inRowOf(cues, 'gone', row).map((c) => c.key), ['c1', 'c2', 'c3', 'c4'], 'the cue taken out: all of them');
  assert.equal(movesOnOf({ at: 240, end: 420 }, 720, 300), 180, 'a 3-minute block around a 5-minute show moves on at 3:00');
  assert.equal(movesOnOf({ at: 240, end: 420 }, 720, 180), null, 'as long: no moving on');
  assert.equal(movesOnOf({ at: 240, end: 420 }, 720, 0), null, 'an inner show that never ends');
  assert.equal(movesOnOf({ at: 600, end: 0 }, 720, 300), 120, 'a cue that runs to the end: the span\'s end');
  assert.equal(movesOnOf(null, 720, 300), null);
});
