// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import type { PathView, Site } from '../../api/model.ts';
import {
  cardFirst, decode, keepApart, twoLengths, noneShowsFrom, marks, mostSqueezed, mostStretched, OFF, oneIs, paintLevels, paintSteps, pathMeters, pathOf, pathViewOf, ramp, rangeWords, scaleWords, stepMeters, stretchRange, stretchRows, times, TOP,
  type RGB,
} from './path.ts';

const STOPS: [RGB, RGB, RGB] = [[0, 0, 0], [100, 100, 100], [200, 200, 200]];

function pv(over: Partial<PathView> = {}): PathView {
  return {
    gen: 1, travel: 'p', kind: 'flow', laps: false, lap: 0, from: 0, to: 52.3, levels: '', steps: '', strips: [], unreached: [], pieces: [], start: { x: 0, y: 0, z: 0 },
    near: { light: 0, distance: 0, at: { x: 0, y: 0, z: 0 } }, far: { light: 9, distance: 52.3, at: { x: 9, y: 0, z: 0 } }, gaps: [], joins: [], meters: [3, 11, 30, 96, 180], length: 320, even: false,
    ...over,
  } as PathView;
}

test('one way to write a distance and a stretch', () => {
  for (const [m, want] of [[0, '0 ft'], [0.01, '0 ft'], [3.14, '10.3 ft'], [47, '154.2 ft'], [52.34, '171.7 ft']] as const) assert.equal(pathMeters(m), want, String(m));
  for (const [x, want] of [[0.336, '×0.34'], [2.8, '×2.8'], [1, '×1'], [12.4, '×12'], [21, 'over ×20']] as const) assert.equal(times(x), want, String(x));
  assert.equal(stretchRange([0.34, 2.8]), '×0.34 to ×2.8');
  assert.equal(stretchRange([1, 1]), '×1');
  // W5a, S10: a strip across the lap's start reads as two ranges, the higher first.
  assert.equal(rangeWords([[47, 50], [0, 2.6]]), '154.2 to 164.0 ft and 0 to 8.5 ft');
  assert.equal(rangeWords([[18.2, 23.9]]), '59.7 to 78.4 ft');
});

test('the less-to-more scale blends evenly through its three colors, and a light off the path has no answer', () => {
  assert.deepEqual(ramp(0, STOPS), [0, 0, 0]);
  assert.deepEqual(ramp(0.5, STOPS), [100, 100, 100]);
  assert.deepEqual(ramp(1, STOPS), [200, 200, 200]);
  assert.deepEqual(ramp(2, STOPS), [200, 200, 200], 'past the end: the lightest');
  const out = paintLevels(Uint8Array.of(0, TOP, OFF), STOPS);
  assert.deepEqual([...out], [0, 0, 0, 200, 200, 200, 0, 0, 0]);
});

test("Stretch's marks are spaced by the step: further apart the more stretched", () => {
  // Ten lights 0.1 m apart on one strip: squeezed (step 0, every 0.12 m) against stretched (step 4, every 0.79 m).
  const pos = new Float32Array(30);
  for (let i = 0; i < 10; i++) pos[i * 3] = i * 0.1;
  const strip = new Uint16Array(10);
  const lit = (s: number) => {
    const out = paintSteps(new Uint8Array(10).fill(s), strip, pos, [[10, 0, 0], [0, 10, 0], [0, 0, 10]]);
    return [...Array(10).keys()].filter((i) => out[i * 3]! + out[i * 3 + 1]! + out[i * 3 + 2]! > 0).length;
  };
  assert.ok(lit(0) > lit(2) && lit(2) > lit(4), `marks: squeezed ${lit(0)}, even ${lit(2)}, stretched ${lit(4)}`);
  assert.equal(lit(4), 2);
});

test("the key's scale is said in the path's words, with one figure when the ends are equal (W5a, S3)", () => {
  assert.equal(scaleWords(pv()), 'Distance along the path, from 0 ft (darker) to its end, 171.6 ft (lighter)');
  assert.equal(scaleWords(pv({ kind: 'route', laps: true, lap: 26, to: 26 })), 'Distance along the path, from 0 ft (darker) to one lap, 85.3 ft (lighter)');
  assert.equal(scaleWords(pv({ kind: 'axis', from: 0.8, to: 7.7 })), 'Distance along the path, from the nearest light, 2.6 ft (darker), to the farthest, 25.3 ft (lighter)');
  assert.equal(scaleWords(pv({ kind: 'axis', from: 4, to: 4 })), 'Every light at 13.1 ft: the path reaches them all at once');
});

test('the words on the house: start, end, joins, gaps of 1 m or more; across the property its nearest and farthest', () => {
  const flow = marks(pv({ joins: [{ at: { x: 1, y: 0, z: 0 }, distance: 17.4 }], gaps: [{ from: { x: 2, y: 0, z: 0 }, to: { x: 3, y: 0, z: 0 }, length: 1.6 }, { from: { x: 4, y: 0, z: 0 }, to: { x: 5, y: 0, z: 0 }, length: 0.4 }] }));
  assert.deepEqual(flow.map((m) => m.text), ['Start · 0 ft', 'End · 171.6 ft', '57.1 ft', 'Gap · 5.2 ft gap']);
  const across = marks(pv({ kind: 'axis', start: null, near: { light: 3, distance: 0.8, at: { x: 0, y: 0, z: 0 } }, far: { light: 7, distance: 7.7, at: { x: 1, y: 0, z: 0 } } }));
  assert.deepEqual(across.map((m) => m.text), ['Nearest · 2.6 ft', 'Farthest · 25.3 ft']);
  assert.deepEqual(marks(pv({ kind: 'route', laps: true, lap: 26 })).map((m) => m.text), ['Start · one lap, 85.3 ft']);
});

test('where two written distances would touch, the one nearer the start is kept', () => {
  const keep = keepApart([
    { x: 0, y: 0, w: 50, h: 20, order: 2 },
    { x: 30, y: 5, w: 50, h: 20, order: 1 },
    { x: 200, y: 0, w: 50, h: 20, order: 3 },
  ]);
  assert.deepEqual(keep, [false, true, true]);
});

test('Stretch: rows furthest from ×1 first; the most stretched and squeezed, five at most; what ×1 is (W5a, S5)', () => {
  const p = pv({
    kind: 'angular', laps: true, lap: 36, strips: [
      { strip: 0, ranges: [[0, 1]], stretch: [0.9, 1.1], runs: 'with' },
      { strip: 1, ranges: [[1, 2]], stretch: [0.34, 2.8], runs: 'with' },
      { strip: 2, ranges: [[2, 3]], stretch: [1.4, 3.7], runs: 'with' },
    ],
  });
  assert.deepEqual(stretchRows(p).map((r) => [r.strip, r.value]), [[2, '×1.4 to ×3.7'], [1, '×0.34 to ×2.8'], [0, '×0.9 to ×1.1']]);
  assert.deepEqual(mostStretched(p).map((r) => r.strip), [2, 1]);
  assert.deepEqual(mostSqueezed(p).map((r) => r.strip), [1]);
  assert.match(oneIs(p), /Measured the way the pattern travels, not along the strip\. One turn of this path is 118\.1 ft of pattern, so it is even 18\.8 ft from the middle\./);
  assert.ok(!/the way the pattern travels/.test(oneIs(pv())), 'along the roofline the stretch is along the strip');
  assert.match(oneIs(pv({ kind: 'radial', even: true })), /Nothing on this path is stretched or squeezed\. Strips a pattern reaches all at once are marked in Travel\./);
  assert.deepEqual(stepMeters(pv()).map((s) => s.meters), ['10 ft', '36 ft', '98 ft', '315 ft', '591 ft']);
});

test("the card's first line in Travel and Stretch, and a strip not on the path", () => {
  const p = pv({ strips: [{ strip: 4, ranges: [[18.2, 23.9]], stretch: [1, 1], runs: 'against' }] });
  assert.deepEqual(cardFirst('travel', p, 4, { name: 'Shed roofline' }), { label: 'On the path', value: '59.7 to 78.4 ft along Shed roofline', more: 'Its data runs against the path' });
  assert.equal(cardFirst('stretch', p, 4, { name: 'Shed roofline' }).value, '×1');
  assert.equal(cardFirst('travel', p, 5, null).value, 'Not on this path');
});

test('a view opens on the path asked for, else the one chosen last here, else the first; a travel that is not a path, or no longer fits, is not one', () => {
  const site = { travels: [{ id: 'each', path: false }, { id: 'a', path: true }, { id: 'broken', path: true, fallback: { kind: 'local', problem: 'x' } }, { id: 'b', path: true }] } as unknown as Site;
  assert.equal(pathOf(site, 'b', 'a')?.id, 'b');
  assert.equal(pathOf(site, 'gone', 'b')?.id, 'b');
  assert.equal(pathOf(site, undefined, null)?.id, 'a');
  assert.equal(pathOf(site, 'broken', null)?.id, 'a');
  assert.equal(pathOf(site, 'each', null)?.id, 'a');
});

test('FX3a, WS27 and WS51: the path\'s length and the strip it reaches are named apart, and ×1 is said in the home unit', () => {
  assert.deepEqual(twoLengths({ laps: false, lap: 0, to: 26, length: 40 }), {
    path: '85.3 ft', strip: '131 ft',
    line: 'The path is 85.3 ft long, as Travel says; it reaches 131 ft of strip, since several strips can be at one distance along it.',
  });
  assert.match(twoLengths({ laps: true, lap: 26, to: 26, length: 40 }).line, /^The path is 85\.3 ft long a lap, as Travel says/);
  assert.match(oneIs(pv()), /^At ×1, one foot of the pattern is one foot on the house\./);
});

test('FX3a, WS28: a side says none of the path shows only when every piece is behind the house there (and then draws nothing of it)', () => {
  const behind = (z: number) => z < 0;
  assert.equal(noneShowsFrom([-1, -2], true, behind), true);
  assert.equal(noneShowsFrom([-1, 2], true, behind), false, 'one piece in front: the path shows');
  assert.equal(noneShowsFrom([-1, -2], false, behind), false, 'no other picture to tell behind by');
  assert.equal(noneShowsFrom([], true, behind), false, 'no pieces: nothing to say');
});

test('pathViewOf: the engine’s distance and stretch at each light make the Travel view’s scale, levels, strips and ends', () => {
  const site = {
    strips: [
      { spans: [[0, 4]], pitch: 1, length: 4 },
      { spans: [[5, 9]], pitch: 1, length: 4 },
    ],
    nodes: [{ id: 'n1', at: { x: 1, y: 2, z: 3 } }],
  } as unknown as Pick<Site, 'strips' | 'nodes'>;
  const u = [0, 1, 2, 3, 4, null, null, null, null, null];
  const piece = { strip: 0, from: { x: 0, y: 0, z: 0 }, to: { x: 4, y: 0, z: 0 }, mid: { x: 2, y: 0, z: 0 }, arrow: true };
  const gap = { from: { x: 4, y: 0, z: 0 }, to: { x: 5.2, y: 0, z: 0 }, length: 1.2 };
  const join = { at: { x: 4, y: 0, z: 0 }, distance: 4 };
  const v = pathViewOf(7, 'p', { kind: 'flow', origin: 'n1' }, { u, stretch: u.map((x) => (x === null ? null : 1)), pieces: [piece], gaps: [gap], joins: [join] }, site);
  assert.equal(v.gen, 7);
  assert.deepEqual([v.from, v.to], [0, 4]);
  assert.deepEqual([...decode(v.levels)], [0, 63, 125, 188, TOP, OFF, OFF, OFF, OFF, OFF]);
  assert.deepEqual([...decode(v.steps)], [2, 2, 2, 2, 2, OFF, OFF, OFF, OFF, OFF], 'even: the middle step');
  assert.deepEqual(v.strips, [{ strip: 0, ranges: [[0, 4]], stretch: [1, 1], runs: 'with' }]);
  assert.deepEqual(v.unreached, [1], 'a strip the path does not reach');
  assert.deepEqual([v.near?.light, v.far?.light], [0, 4]);
  assert.deepEqual(v.start, { x: 1, y: 2, z: 3 }, 'the origin node');
  assert.deepEqual(v.pieces, [piece]);
  assert.deepEqual(v.gaps, [gap]);
  assert.deepEqual(v.joins, [join]);
  assert.equal(v.even, true);
  assert.equal(v.length, 5);

  // Around a center, distances wrap at the lap: the scale is one lap.
  const a = pathViewOf(7, 'p', { kind: 'angular', lap: 2, center: [0, 0, 0] }, { u, stretch: null }, site);
  assert.equal(a.laps, true);
  assert.deepEqual([a.from, a.to], [0, 2]);
  assert.deepEqual([...decode(a.levels)].slice(0, 5), [0, 125, 0, 125, 0]);
  assert.deepEqual(a.start, { x: 0, y: 0, z: 0 });
});

test('pathViewOf: a strip across where a lap starts reads as two ranges; the engine’s ends and lap line pass through; an open route has an end', () => {
  const site = { strips: [{ spans: [[0, 4]], pitch: 1, length: 4 }], nodes: [{ id: 'n1', at: { x: 1, y: 2, z: 3 } }] } as unknown as Pick<Site, 'strips' | 'nodes'>;
  const near = { light: 2, distance: 0.1, at: { x: 1, y: 0, z: 0 } };
  const line = [{ x: 0, y: 0, z: 0 }, { x: 3, y: 0, z: 0 }];
  const closed = pathViewOf(1, 'p', { kind: 'route', lap: 10, points: [[0, 0, 0], [1, 0, 0]] }, { u: [8, 9, 0.1, 1, 2], stretch: null, near, lap_line: line }, site);
  assert.deepEqual(closed.strips, [{ strip: 0, ranges: [[8, 10], [0, 2]], stretch: [1, 1], runs: 'with' }]);
  assert.equal(closed.near, near);
  assert.deepEqual(closed.lap_line, line);
  assert.equal(closed.end, undefined, 'a lap has no end');
  const open = pathViewOf(1, 'p', { kind: 'route', closed: false, points: [[0, 0, 0], 'n1'] }, { u: [4, 3, 2, 1, 0], stretch: null }, site);
  assert.deepEqual(open.strips, [{ strip: 0, ranges: [[0, 4]], stretch: [1, 1], runs: 'against' }]);
  assert.deepEqual(open.end, { light: -1, at: { x: 1, y: 2, z: 3 }, distance: 4 });
});
