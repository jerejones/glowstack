// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { bounds, DEAD, neighbors, NEXT, nextDead, NO_STRIP, parseGeometry, placed, PREV, prevDead, spacing, stripLights, stripRanges } from './geometry.ts';

/** table writes a light table as uiapi's geometry.go does. */
export function table(lights: { x: number; y: number; z: number; strip: number; dead?: boolean }[], strips: number, gen = 7): ArrayBuffer {
  const buf = new ArrayBuffer(16 + 16 * lights.length);
  const v = new DataView(buf);
  'GSG1'.split('').forEach((c, i) => v.setUint8(i, c.charCodeAt(0)));
  v.setUint32(4, gen, true);
  v.setUint32(8, lights.length, true);
  v.setUint32(12, strips, true);
  lights.forEach((l, i) => {
    const o = 16 + i * 16;
    v.setFloat32(o, l.x, true);
    v.setFloat32(o + 4, l.y, true);
    v.setFloat32(o + 8, l.z, true);
    v.setUint16(o + 12, l.strip, true);
    v.setUint16(o + 14, l.dead ? DEAD : 0, true);
  });
  return buf;
}

const row = (n: number, strip: number, y = 0, dead: number[] = []) =>
  Array.from({ length: n }, (_, i) => ({ x: i * 0.1, y, z: 2, strip, dead: dead.includes(i) }));

test('the table reads as uiapi writes it: positions, strips, dead lights, NaN and no strip', () => {
  const lights = [...row(3, 0), { x: NaN, y: NaN, z: NaN, strip: 1 }, { x: 5, y: 5, z: 0, strip: NO_STRIP, dead: true }];
  const g = parseGeometry(table(lights, 2));
  assert.deepEqual([g.gen, g.count, g.strips], [7, 5, 2]);
  assert.equal(g.positions[3], Math.fround(0.1));
  assert.deepEqual([...g.strip], [0, 0, 0, 1, NO_STRIP]);
  assert.deepEqual([...g.flags], [0, 0, 0, 0, DEAD]);
  assert.deepEqual([0, 3, 4].map((i) => placed(g, i)), [true, false, true]);
  assert.deepEqual(bounds(g), [0, 0, 0, 5, 5, 2]);
});

test('a table that is not one is refused, saying why', () => {
  assert.throws(() => parseGeometry(new ArrayBuffer(4)), /too short/);
  const bad = table(row(2, 0), 1);
  new DataView(bad).setUint8(0, 0x58);
  assert.throws(() => parseGeometry(bad), /starts "XSG1"/);
  assert.throws(() => parseGeometry(table(row(2, 0), 1).slice(0, 40)), /says 2 lights but holds 1.5/);
});

test('no light placed: no box', () => {
  assert.equal(bounds(parseGeometry(table([{ x: NaN, y: 0, z: 0, strip: 0 }], 1))), null);
});

test('spacing is the pitch between neighbors on a strip, not across strips', () => {
  const g = parseGeometry(table([...row(10, 0), ...row(10, 1, 50)], 2));
  assert.ok(Math.abs(spacing(g) - 0.1) < 1e-6);
});

test('nextDead counts to the next dead light along the strip, and stops at its end', () => {
  const g = parseGeometry(table([...row(6, 0, 0, [3]), ...row(3, 1)], 2));
  assert.deepEqual([...nextDead(g)], [3, 2, 1, 0, 65535, 65535, 65535, 65535, 65535]);
});

test('prevDead counts back to the last dead light along the strip, and stops at its start', () => {
  const g = parseGeometry(table([...row(6, 0, 0, [3]), ...row(3, 1)], 2));
  assert.deepEqual([...prevDead(g)], [65535, 65535, 65535, 0, 1, 2, 65535, 65535, 65535]);
});

test('neighbors: the lights before and after on the same strip, both placed and not a break apart', () => {
  // Strip 0: four lights, the third unplaced; strip 1: two lights 0.1 m apart, then a third 2 m on (a break for it).
  const g = parseGeometry(table([
    ...row(4, 0),
    ...row(2, 1, 50),
    { x: 52, y: 0, z: 0, strip: 1 },
    { x: 0, y: 0, z: 0, strip: NO_STRIP },
  ], 2));
  g.positions[2 * 3] = NaN;
  assert.deepEqual([...neighbors(g)], [NEXT, PREV, 0, 0, NEXT, PREV, 0, 0]);
});

test('neighbors: each strip by its own spacing, so a strip of lights far apart beside dense ones is still a strip', () => {
  // Strip 0: twenty lights 0.1 m apart; strip 1: three lights 2 m apart, then one 30 m on (a break for it).
  const sparse = [0, 2, 4, 34].map((x) => ({ x, y: 50, z: 2, strip: 1 }));
  const g = parseGeometry(table([...row(20, 0), ...sparse], 2));
  assert.deepEqual([...neighbors(g)].slice(20), [NEXT, PREV | NEXT, PREV, 0]);
});

test('a strip over several outputs: its lights in strip order, backwards spans included', () => {
  // Output 2 of one controller backwards (14..10), then another controller's first output (30..34).
  const st = { spans: [[14, 10], [30, 34]] as [number, number][] };
  assert.deepEqual(stripLights(st), [14, 13, 12, 11, 10, 30, 31, 32, 33, 34], 'the n-th light is the strip\'s n-th, across the gap');
  assert.deepEqual(stripRanges(st), [[10, 14], [30, 34]]);
  // Outputs 1 and 3, skipping 2: nothing between them is the strip's.
  assert.deepEqual(stripLights({ spans: [[0, 2], [6, 7]] }), [0, 1, 2, 6, 7]);
  assert.deepEqual(stripLights({ spans: [[5, 5]] }), [5], 'one light');
  assert.deepEqual(stripLights({ spans: null }), [], 'no lights');
});
