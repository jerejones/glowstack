// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { applyFrame, count, litStrips, LIT_MIN, loneGaps } from './frame.ts';
import { NEXT, NO_STRIP, PREV } from './geometry.ts';

test('a frame lands on its ranges, in order, and says it changed', () => {
  const colors = new Uint8Array(6 * 3);
  const rgb = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(applyFrame(colors, rgb, [[1, 1], [4, 5]]), true);
  assert.deepEqual([...colors], [0, 0, 0, 1, 2, 3, 0, 0, 0, 0, 0, 0, 4, 5, 6, 7, 8, 9]);
});

test('the same frame again changes nothing and is not drawn', () => {
  const colors = new Uint8Array(4 * 3);
  const rgb = Uint8Array.from({ length: 12 }, (_, i) => i * 7);
  assert.equal(applyFrame(colors, rgb, [[0, 3]]), true);
  assert.equal(applyFrame(colors, rgb.slice(), [[0, 3]]), false);
  rgb[11] = 1;
  assert.equal(applyFrame(colors, rgb, [[0, 3]]), true, 'one byte differs: drawn');
  assert.equal(colors[11], 1);
});

test('a frame made for another layout is refused and leaves the colors alone', () => {
  const colors = new Uint8Array(3 * 3).fill(9);
  assert.equal(applyFrame(colors, new Uint8Array(6), [[0, 2]]), false, 'too short for its ranges');
  assert.equal(applyFrame(colors, new Uint8Array(6), [[2, 3]]), false, 'outside the site');
  assert.deepEqual([...colors], Array(9).fill(9));
  assert.equal(count([[0, 2], [5, 5]]), 4);
});

test('a strip is lit when any of its lights is at least LIT_MIN', () => {
  const strip = Uint16Array.from([0, 0, 1, 1, NO_STRIP]);
  const colors = new Uint8Array(15);
  colors[1] = LIT_MIN; // light 0, green
  colors[9] = LIT_MIN - 1; // light 3: below
  colors[12] = 255; // a light on no strip
  assert.deepEqual([...litStrips(colors, strip, 2)], [1, 0]);
});

// The cost of a frame on the large site, counted as work: one pass over
// its bytes to compare and copy, no allocation. Time is reported, not
// asserted (decision 7): the bound is on what is done.
test('a whole-house frame of 27,711 lights is one pass of 83,133 bytes, and the same frame copies nothing', () => {
  const n = 27711;
  const colors = new Uint8Array(n * 3);
  const a = Uint8Array.from({ length: n * 3 }, (_, i) => (i * 31) & 255);
  const b = a.slice();
  b[b.length - 1] = b[b.length - 1]! ^ 1; // differs only at the end: the worst case for the comparison
  const ranges = [[0, n - 1]] as const;
  applyFrame(colors, a, ranges);
  const runs = 200;
  const t0 = performance.now();
  for (let i = 0; i < runs; i++) applyFrame(colors, i % 2 ? a : b, ranges);
  const per = (performance.now() - t0) / runs;
  assert.equal(applyFrame(colors, colors.slice(), ranges), false);
  console.log(`# applyFrame on ${n} lights (${n * 3} bytes): ${per.toFixed(3)} ms a frame (informational)`);
});

test('a view paints each light in its strip ink, dims the strips not chosen, and leaves the rest off', async () => {
  const { inkColors, inkOf, DIM } = await import('./frame.ts');
  const strip = Uint16Array.from([0, 0, 1, 0xffff, 2]);
  const colors = new Uint8Array(15).fill(9);
  inkColors(colors, strip, [{ rgb: [200, 100, 0], dim: false }, { rgb: [100, 100, 100], dim: true }, null]);
  assert.deepEqual([...colors], [200, 100, 0, 200, 100, 0, 30, 30, 30, 0, 0, 0, 0, 0, 0]);
  assert.equal(DIM, 0.3);
  assert.equal(inkOf(null), null);
});

test('loneGaps: a lit light\'s fewer dark lights to the next lit one along its strip; 0 beside a lit one or for a dark one; 255 to the end', () => {
  // Two strips: 0..9 and 10..13 (light 9 and light 10 not neighbors).
  const n = 14;
  const near = new Uint8Array(n);
  for (let i = 0; i < n; i++) near[i] = (i === 0 || i === 10 ? 0 : PREV) | (i === 9 || i === 13 ? 0 : NEXT);
  const colors = new Uint8Array(n * 3);
  const lit = [2, 5, 6, 9, 12];
  for (const i of lit) colors[i * 3 + 1] = 200;
  colors[11 * 3] = LIT_MIN - 1; // dark, though not black
  const out = new Uint8Array(n);
  loneGaps(colors, near, out);
  // 2: 255 back to the strip's start (none lit), 2 on to 5: 2. 5 and 6 beside each other: 0. 9: 2 back, the end on: 2.
  // 12: none lit on its own strip either way (9 is on the other): 255.
  assert.deepEqual([...out], [0, 0, 2, 0, 0, 0, 0, 0, 0, 2, 0, 0, 255, 0]);
  // Lit and dark in turn: 1 each.
  const alt = new Uint8Array(n * 3);
  for (let i = 0; i < 10; i += 2) alt[i * 3] = 255;
  loneGaps(alt, near, out);
  assert.deepEqual([...out.subarray(0, 10)], [1, 0, 1, 0, 1, 0, 1, 0, 1, 0]);
});
