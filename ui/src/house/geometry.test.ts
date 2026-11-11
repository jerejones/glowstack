// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { bounds, DEAD, nextDead, NO_STRIP, parseGeometry, placed, spacing, stripIndex } from './geometry.ts';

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

test('a dead light is a gap at any thinning: the kept dot standing for it is left out', () => {
  // The renderer's rule: a light is a dot when index % s == 0 and nextDead >= s.
  const g = parseGeometry(table(row(16, 0, 0, [5]), 1));
  const nd = nextDead(g);
  const idx = stripIndex(g);
  for (const s of [1, 2, 4, 8]) {
    const dots = [...idx].filter((i, k) => i % s === 0 && nd[k]! >= s);
    const covered = new Set(dots.flatMap((d) => Array.from({ length: s }, (_, j) => d + j)));
    assert.equal(covered.has(5), false, `step ${s}: the dead light is drawn`);
  }
});

test('stripIndex counts from the start of each strip', () => {
  const g = parseGeometry(table([...row(3, 0), ...row(2, 1), { x: 0, y: 0, z: 0, strip: NO_STRIP }, { x: 0, y: 0, z: 0, strip: NO_STRIP }], 2));
  assert.deepEqual([...stripIndex(g)], [0, 1, 2, 0, 1, 0, 0]);
});
