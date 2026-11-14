// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Measured, Places and Power views' rules, and the phone list's rows
// inside rows (measured.ts, places.ts, power.ts, list.ts), as tables.

import test from 'node:test';
import assert from 'node:assert/strict';
import type { Site } from '../../api/types.gen.ts';
import type { ControllerHealth } from '../health.ts';
import { halo, pathTo, startOpen, toggle, type ListRow } from './list.ts';
import { cornersOf, measuredInk, measuredTitle, straightLine } from './measured.ts';
import { boxGap, LABEL_GAP, placeLabels, segGap, zoneMark, zonesOf } from './places.ts';
import { amps, clockWords, outputRows, powerInk, powerTop, powerTotal, share } from './power.ts';

// Two controllers: a (lights 0 to 99, outputs 1 and 2 of 50) and b (100 to 149, one output); a stand-in, c.
const SITE = {
  strips: [
    { id: 's0', name: 'Eave', controller: 0, first: 0, last: 39, lights: 40, condition: 'working', zone: 'z1' },
    { id: 's1', name: 'Ridge', controller: 0, first: 40, last: 99, lights: 60, condition: 'working', zone: 'z1' },
    { id: 's2', name: 'Rail', controller: 1, first: 100, last: 149, lights: 50, condition: 'working', zone: 'z2' },
    { id: 's3', name: 'Hoop', controller: 2, first: 150, last: 159, lights: 10, condition: 'not_wired', zone: 'z2' },
  ],
  controllers: [
    { id: 'a', name: 'A', first: 0, lights: 100, strips: [0, 1], at: null, outputs: [{ output: 1, start: 0, count: 50 }, { output: 2, start: 50, count: 50 }] },
    { id: 'b', name: 'B', first: 100, lights: 50, strips: [2], at: null, outputs: [{ output: 1, start: 0, count: 50 }] },
    { id: 'c', name: 'Unassigned', unassigned: true, first: 150, lights: 10, strips: [3], at: null, outputs: [{ output: 1, start: 0, count: 10 }] },
  ],
  zones: [
    { id: 'z1', name: 'Shed', place: 'shed', strips: [0, 1], columns: [{ place: 'eave', name: 'Eave', strips: [0] }, { place: 'ridge', name: 'Ridge', strips: [1] }] },
    { id: 'z2', name: 'Yard', place: 'yard', strips: [2, 3], columns: [{ place: 'rail', name: 'Rail', strips: [2] }] },
  ],
} as unknown as Site;

const STOPS = [[0, 0, 0], [100, 100, 100], [200, 200, 200]] as const;

test('Measured: corners where they are; a part takes the ink only between measured corners, or between one and an end', () => {
  const progress = [{ run: 's1', corners: [{ index: 50, source: 'measured' }, { index: 70, source: 'estimated' }, { index: 90, source: 'measured' }] }] as never;
  const corners = cornersOf(SITE, progress);
  assert.deepEqual(corners.map((c) => [c.light, c.measured]), [[50, true], [70, false], [90, true]]);
  const ink = measuredInk(SITE, corners, 160, [9, 9, 9]);
  const inked = (i: number) => ink[i * 3] === 9;
  assert.ok(inked(40) && inked(50), 'from the strip\'s start to its first corner, measured');
  assert.ok(!inked(60) && !inked(80), 'beside the estimated corner: estimated');
  assert.ok(inked(95) && inked(99), 'from the last corner, measured, to the end');
  assert.ok(!inked(10), 'a strip with no corners is drawn as estimated');
  assert.equal(measuredTitle({ measured: 41, total: 97 }), '41 of 97 corners measured');
  assert.equal(measuredTitle({ measured: 97, total: 97 }), 'Every corner is measured.');
  assert.equal(measuredTitle({ measured: 0, total: 97 }), '0 of 97 corners measured');
  assert.equal(straightLine(28), '28 straight strips');
});

test("Places: zones in the stack's order, eight colors, four shapes, the shapes shifted after eight", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 7, 8, 9].map((i) => { const m = zoneMark(i); return `${m.color}${m.shape[0]}`; }), ['1c', '2s', '3d', '4t', '5c', '8t', '1s', '2d']);
  const z = zonesOf(SITE);
  assert.deepEqual(z.map((x) => [x.name, x.color, x.places.map((p) => p.name), x.lights]), [['Shed', 1, ['Eave', 'Ridge'], 100], ['Yard', 2, ['Rail'], 60]]);
});

test('Places: names that would touch go in rows, each kept LABEL_GAP from every other and from the edges (W5b, the hint on lines)', () => {
  const labels = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, w: 90, h: 24, anchor: { x: 200 + (i % 3) * 10, y: 150 + i } }));
  const box = { w: 600, h: 400 };
  const out = placeLabels(labels, box);
  assert.equal(out.length, labels.length);
  const shown = out.filter((a) => a !== null);
  assert.ok(shown.length >= 3, `some names are shown: ${shown.length}`);
  for (const [i, a] of shown.entries()) {
    assert.ok(a.x >= LABEL_GAP - 0.01 && a.x + a.w <= box.w - LABEL_GAP + 0.01, `${a.id} inside the sides`);
    for (const b of shown.slice(i + 1)) {
      const apart = a.x + a.w + LABEL_GAP <= b.x + 0.01 || b.x + b.w + LABEL_GAP <= a.x + 0.01 || a.y + a.h + LABEL_GAP <= b.y + 0.01 || b.y + b.h + LABEL_GAP <= a.y + 0.01;
      assert.ok(apart, `${a.id} and ${b.id} keep ${LABEL_GAP} px`);
    }
  }
  // Every line keeps LABEL_GAP from every other line and every name but its own (review 1, S3).
  for (const a of shown) {
    if (!a.line) continue;
    for (const b of shown) {
      if (b === a) continue;
      assert.ok(boxGap(a.line, b) >= LABEL_GAP, `${a.id}'s line and ${b.id}'s name`);
      if (b.line) assert.ok(segGap(a.line, b.line) >= LABEL_GAP, `${a.id}'s and ${b.id}'s lines`);
    }
  }
  // Spread out, lined names are kept, and none is lost for a line that keeps its distance.
  const spread = placeLabels(Array.from({ length: 6 }, (_, i) => ({ id: `q${i}`, w: 90, h: 24, anchor: { x: 60 + i * 95, y: 30 + (i % 2) * 4 } })), box);
  assert.equal(spread.filter((a) => a === null).length, 0, JSON.stringify(spread));
  assert.equal(segGap({ x1: 0, y1: 0, x2: 10, y2: 10 }, { x1: 0, y1: 10, x2: 10, y2: 0 }), 0, 'crossing lines touch');
  assert.equal(boxGap({ x1: 0, y1: 0, x2: 0, y2: 10 }, { x: 5, y: 0, w: 4, h: 4 }), 5);
  // One alone sits beside its place, with no line.
  const alone = placeLabels([{ id: 'x', w: 80, h: 24, anchor: { x: 300, y: 200 } }], box)[0]!;
  assert.equal(alone.line, null);
});

const ctl = (id: string, power: Partial<NonNullable<ControllerHealth['power']>> | null, extra: Partial<ControllerHealth> = {}) =>
  ({ id, name: id.toUpperCase(), state: 'lighting', power: power && { known: true, drawn_ma: 0, max_ma: 0, held: false, outputs: [], strips: [], ...power }, last: null, ...extra }) as unknown as ControllerHealth;

test("Power's top is one figure real figures can reach (W5b, S7): each output's least of its limit, its controller's and its draw fully on; the largest of those", () => {
  // No limits anywhere: the most an output draws fully on.
  assert.equal(powerTop({ controllers: [ctl('a', { outputs: [{ output: 1, drawn_ma: 500, max_ma: 0, held: false, full_ma: 6000 }, { output: 2, drawn_ma: 0, max_ma: 0, held: false, full_ma: 9000 }] })] }), 9000);
  // A controller's limit only: it caps each of its outputs.
  assert.equal(powerTop({ controllers: [ctl('a', { max_ma: 4000, outputs: [{ output: 1, drawn_ma: 0, max_ma: 0, held: false, full_ma: 6000 }] })] }), 4000);
  // Outputs' own limits, under their full draw.
  assert.equal(powerTop({ controllers: [ctl('a', { max_ma: 20000, outputs: [{ output: 1, drawn_ma: 0, max_ma: 5500, held: false, full_ma: 26000 }, { output: 2, drawn_ma: 0, max_ma: 3000, held: false, full_ma: 9000 }] })] }), 5500);
  assert.equal(powerTop({ controllers: [ctl('a', null)] }), null);
  // An output above the top: its bar stops at the axis's end.
  assert.equal(share(7000, 5500), 1);
  assert.equal(share(2750, 5500), 0.5);
});

test("Power: stand-ins count for nothing, and a controller with no figures leaves its strips hairlines (W5b, S6)", () => {
  const a = ctl('a', { drawn_ma: 5500, outputs: [{ output: 1, drawn_ma: 5500, max_ma: 5500, held: true, full_ma: 6000 }, { output: 2, drawn_ma: 0, max_ma: 5500, held: false, full_ma: 6000 }] });
  const b = ctl('b', { known: false });
  const h = { controllers: [a, b] };
  assert.equal(powerTop(h), 5500, "b's no figures and the stand-in's outputs leave the top as a's");
  const ink = powerInk(SITE, h, 160, STOPS);
  assert.deepEqual([...ink.slice(0, 3)], [200, 200, 200], "a's output 1 at its limit: the top, the lightest");
  assert.deepEqual([...ink.slice(60 * 3, 60 * 3 + 3)], [0, 0, 0], "a's output 2 at 0 A: the darkest, which is drawn as no current");
  assert.deepEqual([...ink.slice(120 * 3, 120 * 3 + 3)], [0, 0, 0], "b has no figures: its strip a hairline");
  assert.deepEqual(powerTotal(h), { now: '5.5 A in all now', then: null }, 'with no supply limit set, no "of"');
  assert.deepEqual(outputRows(SITE, a).map((o) => [o.output, o.strips, o.value, o.held, o.then]), [[1, [0, 1], '5.5 A', true, false], [2, [1], '0.0 A', false, false]]);
  assert.equal(amps(8700), '8.7 A');
  // Not answering: its last figures, said as then.
  const then = ctl('a', null, { state: 'not_answering', last: { at: '2026-01-01T00:00:00Z', fps: 0, power: { known: true, drawn_ma: 900, max_ma: 2000, held: false, outputs: [{ output: 1, drawn_ma: 900, max_ma: 0, held: false, full_ma: 1000 }], strips: [] } } as never });
  // Every last figure is marked then, with its time, where it is read; the total of now leaves it out and says so (review 1, M5).
  const at = clockWords('2026-01-01T00:00:00Z');
  assert.deepEqual(powerTotal({ controllers: [then] }), { now: 'No controller with figures is answering', then: `Not in it: A, not answering, last drew 0.9 A, then, at ${at}` });
  assert.deepEqual(powerTotal({ controllers: [a, then] }), { now: '5.5 A in all now', then: `Not in it: A, not answering, last drew 0.9 A, then, at ${at}` }, 'now is the answering controllers only');
  assert.deepEqual(outputRows(SITE, then).map((o) => [o.value, o.then]), [[`0.9 A then, at ${at}`, true], ['No figure', true]]);
  assert.match(at, /^\d{1,2}:\d\d [ap]m$/);
  // Several not answering: each by name, with its own figure and time, never one figure for them all (review 2, R2-S1).
  const later = ctl('b', null, { state: 'not_answering', last: { at: '2026-01-01T00:20:00Z', fps: 0, power: { known: true, drawn_ma: 400, max_ma: 0, held: false, outputs: [], strips: [] } } as never });
  assert.deepEqual(powerTotal({ controllers: [then, later] }), {
    now: 'No controller with figures is answering',
    then: `Not in it: 2 controllers not answering, which last drew A 0.9 A, then, at ${at}; B 0.4 A, then, at ${clockWords('2026-01-01T00:20:00Z')}`,
  });
});

const ROWS: ListRow[] = [
  { id: 'z1', strips: [0, 1], rows: [{ id: 'p1', strips: [0, 1], rows: [{ id: 's0', strips: [0], strip: 0 }, { id: 's1', strips: [1], strip: 1 }] }] },
  { id: 'z2', strips: [2], rows: [{ id: 's2', strips: [2], strip: 2 }] },
];

test('the list: one row open at each level; the halo on the innermost open row, a strip alone on its own (W5b, S9)', () => {
  let open = toggle([], 0, 'z1');
  assert.deepEqual(halo(ROWS, open), [0, 1]);
  open = toggle(open, 1, 'p1');
  open = toggle(open, 2, 's1');
  assert.deepEqual(halo(ROWS, open), [1], "a strip's open row: that strip alone");
  open = toggle(open, 2, 's1');
  assert.deepEqual(halo(ROWS, open), [0, 1], 'closing it gives the halo back to the row above');
  assert.deepEqual(toggle(open, 0, 'z2'), ['z2'], 'opening a row closes the rows beside it and what was open inside');
  assert.deepEqual(pathTo(ROWS, 1), ['z1', 'p1', 's1'], 'a tap on a strip opens every row above its own, then its row');
  assert.deepEqual(halo(ROWS, pathTo(ROWS, 1)!), [1], 'and the halo ends on that strip');
  assert.deepEqual(startOpen([ROWS[0]!]), ['z1'], 'with one zone, its row starts open');
  assert.deepEqual(startOpen(ROWS), []);
});
