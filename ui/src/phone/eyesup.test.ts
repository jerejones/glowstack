// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import type { Setting } from '../api/types.gen.ts';
import { axisOf, brightnessAt, mainRate, problemLine, rateAt, rateValue, rateWords, stepRate, writeRateValue } from './eyesup.ts';

const s = (name: string, type: string, def?: unknown): Setting => ({ name, type, default: def }) as Setting;
const COMMON = [s('mapping', 'mapping'), s('brightness', 'fraction', 1), s('fade_in', 'duration'), s('fade_out', 'duration')];

// The catalog's shapes (the large fictional site's site document).
const CHASE = [s('speed', 'speed', '1 m/s'), s('colors', 'colors'), s('spacing', 'length'), ...COMMON];
const SPARKLE = [s('color', 'color'), s('density', 'density'), s('lifetime', 'duration', '0.1 s'), s('decay', 'duration', '0.6 s'), ...COMMON];
const BREATHE = [s('color', 'color'), s('period', 'duration', '4 s'), ...COMMON];
const NOISE = [s('colors', 'colors'), s('speed', 'speed', '0 m/s'), s('evolve', 'rate', '0.2 /s'), s('scale', 'length'), ...COMMON];
const BURST = [s('rate', 'rate', '1 /s'), s('speed', 'speed', '20 m/s'), s('life', 'duration', '1 s'), ...COMMON];
const GLITTER = [s('gradient.colors', 'colors'), s('gradient.speed', 'speed', '0.5 m/s'), s('sparkle.lifetime', 'duration'), s('sparkle.decay', 'duration', '0.5 s'), s('sparkle.density', 'density'), ...COMMON];
const SHOW = [s('length', 'duration', '60 s'), s('rate', 'number', 1), s('act.lanterns.speed', 'speed'), ...COMMON];
const SOLID = [s('color', 'color'), ...COMMON];

test('every look with a rate has one, by its main settings first', () => {
  assert.equal(mainRate(['speed', 'colors', 'spacing'], CHASE)?.key, 'speed');
  // Sparkle: the decay a WLED device's speed slider moves, and only on release.
  assert.deepEqual(pick(mainRate(['color', 'decay', 'density'], SPARKLE)), { key: 'decay', kind: 'down', release: true });
  assert.deepEqual(pick(mainRate(['color', 'period'], BREATHE)), { key: 'period', kind: 'down', release: false });
  assert.deepEqual(pick(mainRate(['colors', 'evolve', 'scale'], NOISE)), { key: 'evolve', kind: 'up', release: false });
  // Burst's rate is its main one when the look names it, and goes on release; else its speed.
  assert.deepEqual(pick(mainRate(['rate'], BURST)), { key: 'rate', kind: 'up', release: true });
  assert.deepEqual(pick(mainRate([], BURST)), { key: 'speed', kind: 'speed', release: false });
  // A pattern of parts: the shallowest speed.
  assert.equal(mainRate(['gradient.colors'], GLITTER)?.key, 'gradient.speed');
  // A show: its rate, before any cue's speed.
  assert.deepEqual(pick(mainRate([], SHOW)), { key: 'rate', kind: 'up', release: false });
  // A still color has none; the fades are never a speed.
  assert.equal(mainRate(['color'], SOLID), null);
});

const pick = (r: ReturnType<typeof mainRate>) => r && { key: r.key, kind: r.kind, release: r.release };

test('a speed drags through zero along the slider\'s curve, either way, within E2b\'s ends', () => {
  const r = mainRate(['speed'], CHASE)!;
  assert.equal(rateValue(r, { speed: '0.6 m/s' }, CHASE, 60), 0.6);
  // A whole width is half the slider (Stopped to an end, 2 m/s for 0.6), on the cube curve Adjust's slider uses.
  assert.equal(rateAt(r, 0.6, 0), 0.6);
  assert.equal(rateAt(r, 0.6, -Math.cbrt(0.3)), 0);
  assert.ok(rateAt(r, 0.6, -1) < 0, 'left of center is through zero');
  // Small moves give small changes (two significant digits: 0.1 m/s steps past 1 m/s), and no jump.
  let prev = rateAt(r, 0.6, -1);
  for (let f = -1; f <= 1.0001; f += 0.01) {
    const x = rateAt(r, 0.6, f);
    assert.ok(x >= prev && x - prev <= 0.11, `${f}: ${prev} to ${x}`);
    prev = x;
  }
  // The ends: the slider's, never past 25 m/s, and a firework's past that (200 from 100, the next drag further).
  assert.equal(rateAt(r, 20, 10), 25);
  assert.equal(rateAt(r, -20, -10), -25);
  assert.equal(rateAt(r, 100, 10), 200);
  assert.equal(rateAt(r, 200, 10), 250);
  assert.equal(writeRateValue(r, -0.4), '-0.4 m/s');
  assert.equal(rateWords(r, 0), 'Stopped');
  assert.equal(rateWords(r, -0.4), '1.3 ft/s');
});

test('a speed set in lights is read at the look\'s lights per meter, and a crawl is never zero (FX1, D1)', () => {
  const r = mainRate(['speed'], CHASE)!;
  // One light every 8 seconds at 60 a meter: about 2 mm a second, as Adjust reads it; not 0.125 "m/s".
  const crawl = rateValue(r, { speed: '1 px/8s' }, CHASE, 60)!;
  assert.ok(Math.abs(crawl - 1 / 480) < 1e-9, String(crawl));
  assert.equal(rateWords(r, crawl), '1 in every 12 s');
  // A key's step from a crawl stays a slow look, not fifty times faster.
  const up = stepRate(r, crawl, 1);
  assert.ok(up > crawl && up < 0.05, String(up));
});

test('right is faster for a rate and for a duration, which never reaches 0', () => {
  const period = mainRate(['period'], BREATHE)!;
  assert.ok(rateAt(period, 4, 0.5) < 4, 'right shortens the period');
  assert.ok(rateAt(period, 4, -0.5) > 4);
  assert.ok(rateAt(period, 4, 20) > 0, 'never 0, where Breathe jumps to full');
  assert.equal(writeRateValue(period, 2), '2 s');
  const evolve = mainRate(['evolve'], NOISE)!;
  assert.ok(rateAt(evolve, 0.2, 0.5) > 0.2);
  // A rate at 0 starts from somewhere a drag can move.
  assert.ok(rateAt(evolve, 0, 0.5) > 0);
  assert.equal(writeRateValue(evolve, 0.4), '0.4 /s');
  const show = mainRate([], SHOW)!;
  assert.equal(writeRateValue(show, 1.5), 1.5);
  assert.ok(stepRate(show, 1, 1) > 1 && stepRate(show, 1, -1) < 1);
});

test('brightness: the whole height is the whole range, up is brighter', () => {
  assert.equal(brightnessAt(62, 0), 62);
  assert.equal(brightnessAt(62, 0.1), 72);
  assert.equal(brightnessAt(62, -0.7), 0);
  assert.equal(brightnessAt(62, 2), 100);
});

test('a drag keeps the axis it began on', () => {
  assert.equal(axisOf(3, 4), null);
  assert.equal(axisOf(12, 3), 'x');
  assert.equal(axisOf(-3, 12), 'y');
});

test('the large line says what did not take: brightness first, then the rate; nothing when all took (review 1, S1)', () => {
  assert.equal(problemLine({}, 'speed'), null);
  assert.equal(problemLine({ speed: 'Refused.' }, 'speed'), 'Refused.');
  assert.equal(problemLine({ brightness: 'Too late.', speed: 'Refused.' }, 'speed'), 'Too late.');
  // Another setting's line is another screen's, and a look with no rate has only brightness.
  assert.equal(problemLine({ color: 'Refused.' }, 'speed'), null);
  assert.equal(problemLine({ speed: 'Refused.' }, null), null);
});

// The surface as the press's adapter (eyesAdapter, decision 29): its next state and its effects, directly. Its
// endings (a blur, a cancel, the question opening) are the owner's table (kit/press.test.ts).
import { eyesAdapter } from './eyesup.ts';

test('the adapter: nothing until the drag has gone far enough to say its axis; then captured, marked a drag, and each value to its setting', () => {
  const meta = mainRate(['speed'], CHASE)!;
  const ctx = { start: () => ({ w: 400, h: 800, bright: 50, rate: 1, meta }) };
  let [s, fx] = eyesAdapter.down({ x: 200, y: 400, kind: 'touch', button: 0 }, ctx)!;
  assert.deepEqual(fx, []);
  [s, fx] = eyesAdapter.on(s, { type: 'move', x: 200, y: 395 }, ctx);
  assert.deepEqual(fx, [], 'under 10 px: no axis yet, no value');
  [s, fx] = eyesAdapter.on(s, { type: 'move', x: 200, y: 320 }, ctx);
  assert.deepEqual(fx, [{ do: 'capture' }, { do: 'view', view: 'dragged' }, { do: 'give', to: 0, value: 60, end: false }], 'up 80 of 800: brightness 50 → 60');
  [s, fx] = eyesAdapter.on(s, { type: 'move', x: 300, y: 320 }, ctx);
  assert.deepEqual(fx, [{ do: 'give', to: 0, value: 60, end: false }], 'the axis is kept');
  assert.deepEqual(eyesAdapter.on(s, { type: 'up', x: 300, y: 240, inside: true }, ctx)[1], [{ do: 'give', to: 0, value: 70, end: true }]);
  // Sideways: the speed, its setting 1.
  let [x] = eyesAdapter.down({ x: 200, y: 400, kind: 'touch', button: 0 }, ctx)!;
  [x, fx] = eyesAdapter.on(x, { type: 'move', x: 240, y: 400 }, ctx);
  assert.deepEqual(fx.map((f) => (f.do === 'give' ? f.to : f.do)), ['capture', 'view', 1]);
  assert.equal(eyesAdapter.down({ x: 0, y: 0, kind: 'mouse', button: 2 }, ctx), null, 'a right button is no drag');
});
