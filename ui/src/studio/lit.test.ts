// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import type { Site } from '../api/types.gen.ts';
import { litCount, litWords } from './lit.ts';

const strip = (first: number, last: number, unassigned = false, condition = 'working') => ({ id: `s${first}`, first, last, unassigned, condition }) as NonNullable<Site['strips']>[number];

test('what a frame lights, by strip and by light', () => {
  const site = { strips: [strip(0, 3), strip(4, 7), strip(8, 9), strip(10, 11, true)], lights: 12 };
  // Lights 0..9 sent; 1 and 9 lit, the rest dark.
  const rgb = new Uint8Array(10 * 3);
  rgb[1 * 3] = 255;
  rgb[9 * 3 + 2] = 1;
  const c = litCount(rgb, [[0, 9]], site);
  assert.deepEqual(c, { litIds: new Set(['s0', 's8']), strips: 2, ofStrips: 3, lights: 2, ofLights: 12 });
  // Ranges out of order and a gap.
  const two = new Uint8Array(4 * 3).fill(9);
  assert.deepEqual(litCount(two, [[8, 9], [0, 1]], site), { litIds: new Set(['s0', 's8']), strips: 2, ofStrips: 3, lights: 4, ofLights: 12 });
  // A strip not wired yet, or getting no output, lights nothing, whatever the frame holds.
  const half = { strips: [strip(0, 3), strip(4, 7, false, 'not_wired'), strip(8, 9)], lights: 10 };
  const lit = new Uint8Array(10 * 3).fill(5);
  assert.deepEqual(litCount(lit, [[0, 9]], half), { litIds: new Set(['s0', 's8']), strips: 2, ofStrips: 3, lights: 6, ofLights: 10 });
  assert.deepEqual(litCount(lit, [[0, 9]], half, [{ id: 's8', condition: 'working', answers: true, sending: false }]), { litIds: new Set(['s0']), strips: 1, ofStrips: 3, lights: 4, ofLights: 10 });
  assert.equal(litWords({ strips: 3, ofStrips: 11, lights: 2345, ofLights: 12345 }), '3 of 11 strips lit · 2,345 of 12,345 lights');
});

// S1: a chosen place says how many of its strips are dark and how many cannot light yet, from what was measured;
// nothing when all are lit or nothing was measured.
test('a place says how many of its strips are dark, from the frame (S1)', async () => {
  const { placeDark } = await import('./lit.ts');
  const strip = (id: string, condition = 'working') => ({ id, first: 0, last: 9, condition });
  const site = { strips: [strip('a'), strip('b'), strip('c', 'not_wired'), strip('d')] } as never;
  const lit = new Set(['a', 'b', 'd']);
  assert.equal(placeDark([0, 1, 3], site, lit), null, 'all lit');
  assert.equal(placeDark([0, 1], site, null), null, 'not measured');
  assert.deepEqual(placeDark([0, 1, 2, 3], site, lit), { words: "1 of its 4 strips can't light yet.", first: 'c' });
  assert.deepEqual(placeDark([0, 1, 2, 3], site, new Set(['a'])), { words: "2 of its 4 strips are dark, and 1 strip can't light yet.", first: 'b' });
  assert.deepEqual(placeDark([0, 1], site, new Set()), { words: 'All 2 of its strips are dark.', first: 'a' });
  assert.deepEqual(placeDark([2], site, new Set()), { words: "Its strip can't light yet.", first: 'c' });
  assert.deepEqual(placeDark([0], site, lit, [{ id: 'a', condition: 'repair' }] as never), { words: "Its strip can't light yet.", first: 'a' });
});
