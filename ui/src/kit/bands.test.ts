// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { add, fromColors, MOST_BANDS, move, moveEdge, moveTo, readBands, remove, setColor, setWidth, total, writeBands, type Band } from './bands.ts';

const FIVE: Band[] = [
  { color: '#ff6000', width: 24 },
  { color: '#000000', width: 6 },
  { color: '#ffb000', width: 18 },
  { color: '#000000', width: 6 },
  { color: '#8000ff', width: 12 },
];
const widths = (b: readonly Band[]) => b.map((x) => x.width);
const colors = (b: readonly Band[]) => b.map((x) => x.color);

test('a handle moves an edge: one grows, its neighbor shrinks, the repeat stays', () => {
  assert.deepEqual(widths(moveEdge(FIVE, 2, 'right', 3)), [24, 6, 21, 3, 12]);
  assert.deepEqual(widths(moveEdge(FIVE, 2, 'left', -2)), [24, 4, 20, 6, 12]);
  assert.deepEqual(widths(moveEdge(FIVE, 2, 'right', 50)), [24, 6, 23, 1, 12], 'never below 1');
  assert.deepEqual(widths(moveEdge(FIVE, 0, 'left', 2)), [22, 6, 18, 6, 14], "the first band's left edge is the last band's right");
  assert.equal(total(moveEdge(FIVE, 4, 'right', -7)), total(FIVE));
});

test('the stepper changes one band, so the repeat follows', () => {
  assert.deepEqual(widths(setWidth(FIVE, 2, 19)), [24, 6, 19, 6, 12]);
  assert.equal(setWidth(FIVE, 2, 0)[2]!.width, 1);
  assert.equal(total(setWidth(FIVE, 2, 19)), 67);
});

test('move left and right wrap at the ends; a drag puts a band anywhere', () => {
  const r = move(FIVE, 2, 1);
  assert.equal(r.at, 3);
  assert.deepEqual(colors(r.bands), ['#ff6000', '#000000', '#000000', '#ffb000', '#8000ff']);
  const wrapRight = move(FIVE, 4, 1);
  assert.equal(wrapRight.at, 0);
  assert.deepEqual(colors(wrapRight.bands), ['#8000ff', '#ff6000', '#000000', '#ffb000', '#000000']);
  const wrapLeft = move(FIVE, 0, -1);
  assert.equal(wrapLeft.at, 4);
  assert.deepEqual(colors(wrapLeft.bands), ['#000000', '#ffb000', '#000000', '#8000ff', '#ff6000']);
  assert.deepEqual(colors(moveTo(FIVE, 0, 3).bands), ['#000000', '#ffb000', '#000000', '#ff6000', '#8000ff']);
});

test('remove keeps one band; add follows the open band, else the last, up to twelve', () => {
  assert.deepEqual(remove(FIVE, 4), { bands: FIVE.slice(0, 4), open: 3 });
  assert.deepEqual(remove([FIVE[0]!], 0).bands, [FIVE[0]]);
  const after = add(FIVE, 2);
  assert.equal(after.at, 3);
  assert.deepEqual(after.bands[3], FIVE[2]);
  const none = add(FIVE, null);
  assert.equal(none.at, 5);
  assert.deepEqual(none.bands[5], { color: '#8000ff', width: 6 });
  let many = FIVE;
  while (many.length < MOST_BANDS) many = add(many, null).bands;
  assert.equal(add(many, 0).bands.length, MOST_BANDS);
});

test("the engine's bands, read as lights and written back in their form", () => {
  const read = readBands([{ color: '#ffd000', width: '12 px' }, { color: '#000000', width: '18 px' }], 60);
  assert.deepEqual(read!.bands.map((b) => [b.color, b.width]), [['#ffd000', 12], ['#000000', 18]]);
  assert.deepEqual(read!.form, { px: true, measure: '' });
  assert.deepEqual(writeBands(read!.bands, 60, read!.form), [{ color: '#ffd000', width: '12 px' }, { color: '#000000', width: '18 px' }]);
  const phys = readBands([{ color: '#ff0000', width: '25 cm physical' }], 60)!;
  assert.deepEqual(phys.bands.map((b) => [b.color, b.width]), [['#ff0000', 15]]);
  assert.deepEqual(writeBands([{ color: '#ff0000', width: 30 }], 60, phys.form), [{ color: '#ff0000', width: '0.5 m physical' }]);
  assert.equal(readBands('nope', 60), null);
  assert.deepEqual(fromColors(['#ffffff', '#ff0000']), [{ color: '#ffffff', width: 1 }, { color: '#ff0000', width: 1 }]);
});

// Review 1, M4: an edit changes only the field edited. Each band keeps its
// own width's unit, precision and mark, and anything else it holds.
const MIXED = [
  { color: '#ff0000', width: '24 px' },
  { color: '#00ff00', width: '0.123 m physical', soft: true },
  { color: '#0000ff', width: '0.456 m flow' },
];

test('read and written back untouched, a mixed list is exactly what it was', () => {
  const r = readBands(MIXED, 96)!;
  assert.deepEqual(writeBands(r.bands, 96, r.form), MIXED);
});

test('every band operation changes only what it changes, in each band own form', () => {
  const r = readBands(MIXED, 96)!;
  const w = (b: Band[]) => writeBands(b, 96, r.form);
  // a color: only that color
  assert.deepEqual(w(setColor(r.bands, 0, '#ffff00')), [{ ...MIXED[0], color: '#ffff00' }, MIXED[1], MIXED[2]]);
  assert.deepEqual(w(setColor(r.bands, 1, '#ffff00')), [MIXED[0], { ...MIXED[1], color: '#ffff00' }, MIXED[2]]);
  // the stepper: only that width, in its own unit and mark
  const stepped = w(setWidth(r.bands, 1, r.bands[1]!.width + 1));
  assert.deepEqual([stepped[0], stepped[2]], [MIXED[0], MIXED[2]]);
  assert.match(String(stepped[1]!.width), / m physical$/);
  assert.equal(stepped[1]!.soft, true);
  // a handle: the two widths on either side of the edge, each in its own form, nothing else
  const edged = w(moveEdge(r.bands, 0, 'right', 2));
  assert.equal(edged[0]!.width, '26 px');
  assert.match(String(edged[1]!.width), / m physical$/);
  assert.deepEqual(edged[2], MIXED[2]);
  // order, removal and a copy keep each entry whole
  assert.deepEqual(w(move(r.bands, 0, 1).bands), [MIXED[1], MIXED[0], MIXED[2]]);
  assert.deepEqual(w(moveTo(r.bands, 2, 0).bands), [MIXED[2], MIXED[0], MIXED[1]]);
  assert.deepEqual(w(remove(r.bands, 1).bands), [MIXED[0], MIXED[2]]);
  assert.deepEqual(w(add(r.bands, 1).bands), [MIXED[0], MIXED[1], MIXED[1], MIXED[2]]);
});
