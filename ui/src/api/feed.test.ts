// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createFeed, takes } from './feed.ts';
import type { Frame } from './frames.ts';
import type { Watch } from './socket.ts';
import type { WatchingMessage } from './types.gen.ts';

const frame = (seq: number): Frame => ({ seq, own: false, paused: false, time: seq, rgb: new Uint8Array(3) });
const watching: WatchingMessage = { type: 'watching', gen: 3, topics: null, fps: 20, show: 'house', count: 1, ranges: [[0, 0]], unknown: null };

test('no picture, no frames asked for; a picture asks; hidden asks for none a second; the last picture gone, none', () => {
  const f = createFeed();
  const sent: Watch[] = [];
  f.attach((w) => sent.push(w));
  assert.equal(sent.length, 0, 'nothing asked for: nothing sent');
  const off = f.want(20, () => {});
  assert.deepEqual(sent.at(-1), { topics: null, frames: { fps: 20, show: 'house', areas: null } });
  f.setHidden(true);
  assert.deepEqual(sent.at(-1)?.frames, { fps: 0, show: 'house', areas: null });
  f.setHidden(false);
  const n = sent.length;
  f.setHidden(false);
  assert.equal(sent.length, n, 'nothing changed: nothing sent');
  off();
  assert.deepEqual(sent.at(-1), { topics: null, frames: null });
});

test('the rate is the fastest wanted, never above 20', () => {
  const f = createFeed();
  const sent: Watch[] = [];
  f.attach((w) => sent.push(w));
  f.want(5, () => {});
  const off = f.want(60, () => {});
  assert.equal(sent.at(-1)?.frames?.fps, 20);
  off();
  assert.equal(sent.at(-1)?.frames?.fps, 5);
});

test('frames go to every picture with what they hold, and the newest is kept for one that starts later', () => {
  const f = createFeed();
  f.attach(() => {});
  const got: number[] = [];
  f.want(20, (fr, w) => got.push(fr.seq * 10 + w.gen));
  f.frame(frame(1)); // nothing says what it holds yet: dropped
  f.watching(watching);
  f.frame(frame(2));
  assert.deepEqual(got, [23]);
  assert.equal(f.last()?.frame.seq, 2);
});

test("a picture of a try-on asks for this screen's own frames, and can show the house's while held", () => {
  const f = createFeed();
  const sent: Watch[] = [];
  f.attach((w) => sent.push(w));
  const off = f.want(20, () => {}, 'mine');
  assert.equal(sent.at(-1)?.frames?.show, 'mine');
  f.show(off, 'house');
  assert.equal(sent.at(-1)?.frames?.show, 'house');
  f.show(off, 'mine');
  assert.equal(sent.at(-1)?.frames?.show, 'mine');
  off();
  f.want(20, () => {});
  assert.equal(sent.at(-1)?.frames?.show, 'house');
});

test('decision 32: a picture of a show\'s rehearsal asks for it by name, and takes only frames of that show\'s rehearsal', () => {
  const f = createFeed();
  const sent: Watch[] = [];
  f.attach((w) => sent.push(w));
  const got: number[] = [];
  const off = f.want(20, (fr) => got.push(fr.seq), { rehearsal: 'almanac' });
  assert.deepEqual(sent.at(-1)?.frames, { fps: 20, show: 'rehearsal', of: 'almanac', areas: null });
  // Frames of the house (before the server's answer), or of another show's rehearsal, are not this picture's.
  f.watching(watching);
  f.frame(frame(1));
  f.watching({ ...watching, show: 'rehearsal', of: 'night-market' });
  f.frame(frame(2));
  f.watching({ ...watching, show: 'rehearsal', of: 'almanac' });
  f.frame(frame(3));
  assert.deepEqual(got, [3]);
  // The house's picture (the studio's) never takes a rehearsal's frame.
  const house: number[] = [];
  const h = f.want(20, (fr) => house.push(fr.seq));
  f.frame(frame(4));
  assert.deepEqual(house, [], 'a rehearsal frame is no house frame');
  h();
  off();
  assert.deepEqual(sent.at(-1)?.frames, null);
  for (const [show, w, want] of [
    [{ rehearsal: 'a' }, { ...watching, show: 'rehearsal', of: 'a' }, true],
    [{ rehearsal: 'a' }, { ...watching, show: 'rehearsal', of: 'b' }, false],
    [{ rehearsal: 'a' }, { ...watching, show: 'mine' }, false],
    ['mine', { ...watching, show: 'house' }, true],
    ['house', { ...watching, show: 'mine' }, true],
    ['house', { ...watching, show: 'rehearsal', of: 'a' }, false],
  ] as const) {
    assert.equal(takes(show, w as WatchingMessage), want, JSON.stringify([show, w.show, 'of' in w ? w.of : '']));
  }
});
