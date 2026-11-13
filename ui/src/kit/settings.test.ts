// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import type { Setting } from '../api/types.gen.ts';
import { covered, humanize, labelFor, lengthScale, read, readStops, releaseOnly, rowFor, scale, sections, speedScale, steady } from './settings.ts';

// The settings every look has, and three patterns, as the large fictional
// site's document gives them. catalog.test.ts walks the whole catalog,
// as the server gives it (testdata/catalog.json).
const COMMON: Setting[] = [
  { name: 'mapping', type: 'mapping', default: '' },
  { name: 'reverse', type: 'bool', default: false },
  { name: 'offset', type: 'length', default: '0', measure: 'flow' },
  { name: 'brightness', type: 'fraction', default: 1 },
  { name: 'opacity', type: 'fraction', default: 1 },
  { name: 'blend', type: 'enum', default: 'over', enum: ['replace', 'over', 'add', 'max', 'multiply'] },
  { name: 'white', type: 'enum', default: 'explicit', enum: ['explicit', 'none', 'brighter', 'accurate'] },
  { name: 'smooth', type: 'bool', default: true },
  { name: 'fade_in', type: 'duration' },
  { name: 'fade_out', type: 'duration' },
];

const CHASE: Setting[] = [
  { name: 'width', type: 'length', default: '0.2 m', measure: 'flow' },
  { name: 'spacing', type: 'length', default: '1 m', measure: 'flow' },
  { name: 'speed', type: 'speed', default: '0.5 m/s' },
  { name: 'colors', type: 'colors', default: ['#ffffff'] },
  { name: 'tail', type: 'length', default: '0 m', measure: 'flow' },
  { name: 'spill_tail', type: 'number', default: 1 },
  { name: 'background', type: 'color', default: '#000000' },
  { name: 'overlay', type: 'bool', default: false },
];

const BANDS: Setting[] = [
  { name: 'bands', type: 'list', default: [{ color: '#ffa000', width: '0.5 m' }], fields: [{ name: 'color', type: 'color' }, { name: 'width', type: 'length' }] },
  { name: 'speed', type: 'speed', default: '0 m/s' },
  { name: 'edge', type: 'enum', default: 'hard', enum: ['hard', 'soft'] },
];

const GLITTER: Setting[] = [
  { name: 'gradient.blend', type: 'enum', default: 'over', enum: ['replace', 'over', 'add', 'max', 'multiply'] },
  { name: 'gradient.opacity', type: 'fraction', default: 1 },
  { name: 'gradient.palette', type: 'palette', default: 'Rainbow' },
  { name: 'sparkle.blend', type: 'enum', default: 'over', enum: ['replace', 'over', 'add', 'max', 'multiply'] },
  { name: 'sparkle.opacity', type: 'fraction', default: 1 },
  { name: 'sparkle.density', type: 'density', default: '10 /m/s' },
  { name: 'sparkle.seed', type: 'seed', default: 0 },
];

const BURST: Setting[] = [
  { name: 'centers', type: 'list', default: [{ x: '0 m', y: '0 m', z: '0 m' }], fields: [{ name: 'x', type: 'length' }, { name: 'y', type: 'length' }, { name: 'z', type: 'length' }] },
  { name: 'rate', type: 'rate', default: '0.5 /s' },
  { name: 'mode', type: 'enum', default: 'trace', enum: ['trace', 'tide', 'aurora', 'orbit', 'weave', 'nova', 'ember'] },
];

test('every setting of a pattern and every look has exactly one row', () => {
  for (const own of [CHASE, BANDS, GLITTER, BURST]) {
    const names = [...own, ...COMMON].map((s) => s.name).sort();
    assert.deepEqual(covered(sections('A look', own, COMMON)).sort(), names);
  }
});

test('sections: the look own, its parts, then every look', () => {
  const s = sections('Red comet', CHASE, COMMON);
  assert.deepEqual(s.map((x) => x.title), ['Red comet', 'Every look']);
  const g = sections('Glitter', GLITTER, COMMON);
  assert.deepEqual(g.map((x) => x.title), ['Gradient', 'Sparkle', 'Every look']);
  assert.deepEqual(g[0]!.rows.map((r) => r.kind), ['seeThrough', 'palette'], "a part's blend and opacity are one See-through row");
  const show = sections('Night market', [{ name: 'act-1.dusk.color', type: 'color' }, { name: 'length', type: 'duration' }], []);
  assert.deepEqual(show.map((x) => x.title), ['Night market', 'Act 1 · Dusk']);
  const without = sections('Red comet', CHASE, COMMON, new Set(['brightness', 'speed']));
  assert.ok(!covered(without).includes('speed'), 'a setting another screen shows can be left out');
});

test('each kind has its one control', () => {
  const kinds = Object.fromEntries([...CHASE, ...BANDS, ...COMMON, ...BURST].map((s) => [s.name, rowFor(s).kind]));
  assert.equal(kinds['width'], 'length');
  assert.equal(kinds['speed'], 'speed');
  assert.equal(kinds['colors'], 'colors');
  assert.equal(kinds['bands'], 'bands');
  assert.equal(kinds['centers'], 'list');
  assert.equal(kinds['background'], 'color');
  assert.equal(kinds['overlay'], 'switch');
  assert.equal(kinds['edge'], 'segments');
  assert.equal(kinds['mode'], 'choices', 'more than four choices is a row that opens a list');
  assert.equal(kinds['white'], 'segments');
  assert.equal(kinds['brightness'], 'brightness');
  assert.equal(kinds['mapping'], 'travel');
  assert.equal(kinds['fade_in'], 'slider');
  assert.equal(kinds['rate'], 'slider');
});

test('names: the design words, else the setting own', () => {
  assert.equal(labelFor('fade_in'), 'Fades in over');
  assert.equal(labelFor('sparkle.density'), 'Sparkles');
  assert.equal(labelFor('white'), 'White LED');
  assert.equal(humanize('spill_tail'), 'Spill tail');
  assert.equal(humanize('act-01-ground'), 'Act 01 ground');
});

test('reading a value: the look own, else the default; the form is kept', () => {
  const rows = sections('Bands', BANDS, COMMON).flatMap((s) => s.rows);
  const row = (k: string) => rows.find((r) => r.key === k)!;
  const schema = [...BANDS, ...COMMON];
  assert.deepEqual(read(row('speed'), {}, schema, 60), { kind: 'number', value: 0 });
  assert.deepEqual(read(row('speed'), { speed: '1 px/4s' }, schema, 60).kind, 'number');
  assert.deepEqual(read(row('edge'), { edge: 'soft' }, schema, 60), { kind: 'text', value: 'soft' });
  assert.deepEqual(read(row('see-through'), { blend: 'add', opacity: 0.4 }, schema, 60), { kind: 'seeThrough', blend: 'add', opacity: 0.4 });
  assert.deepEqual(read(row('see-through'), {}, schema, 60), { kind: 'seeThrough', blend: 'over', opacity: 1 });
  assert.deepEqual(read(row('fade_in'), {}, schema, 60), { kind: 'number', value: 0, unset: true });
  assert.deepEqual(read(row('offset'), { offset: '6 px' }, schema, 60), { kind: 'length', value: { meters: 0.1, px: true, measure: '' } });
  assert.equal(read(row('speed'), { speed: 'fast' }, schema, 60).kind, 'unreadable');
});

test("a palette is a name, or the look's own stops, read exactly; anything else is unreadable (review 4, N1)", () => {
  const rows = sections('Glitter', GLITTER, COMMON).flatMap((x) => x.rows);
  const row = rows.find((r) => r.key === 'gradient.palette')!;
  const schema = [...GLITTER, ...COMMON];
  assert.deepEqual(read(row, { 'gradient.palette': 'Ember' }, schema, 60), { kind: 'text', value: 'Ember' });
  const own = [[0, '#401000'], [0.5, '#ff6a00'], [1, '#ffd27a']];
  assert.deepEqual(read(row, { 'gradient.palette': own }, schema, 60), { kind: 'stops', stops: [{ at: 0, color: '#401000' }, { at: 0.5, color: '#ff6a00' }, { at: 1, color: '#ffd27a' }] });
  for (const bad of [[], [[2, '#ff0000']], [[0, 7]], [[0]], { at: 0 }]) assert.equal(read(row, { 'gradient.palette': bad }, schema, 60).kind, 'unreadable', JSON.stringify(bad));
  assert.deepEqual(readStops([[0.25, '#00ff40']]), [{ at: 0.25, color: '#00ff40' }]);
});

// Review 1, M1: a slider's scale is fixed for the length of a gesture. A
// drag held at one place on the track gives one value however many moves
// it makes; near the end it stays inside the setting's own bounds.
test('a drag held still near the end of a slider does not run away', () => {
  const rows = sections('A look', [...CHASE, ...BURST, { name: 'spill_tail', type: 'number', default: 1 }], COMMON).flatMap((s) => s.rows);
  const row = (k: string) => rows.find((r) => r.key === k)!;
  /** One gesture: pressed, then twelve tiny moves at `at` of the track; the scale the slider uses is the steady one. */
  const drag = (bounds: (v: number) => { min: number; max: number }, start: number, at: number) => {
    let held: { min: number; max: number } | null = null;
    let v = start;
    const seen: number[] = [];
    for (let i = 0; i < 13; i++) {
      held = steady(held, bounds(v), v, i > 0);
      v = held.min + at * (held.max - held.min);
      seen.push(v);
    }
    return seen;
  };
  const cases: [string, (v: number) => { min: number; max: number }, number, number][] = [
    ['speed', (v) => ({ min: -speedScale(v).max, max: speedScale(v).max }), 0.1, 25],
    ['rate', (v) => scale(row('rate'), v), 0.5, 20],
    ['spill_tail', (v) => scale(row('spill_tail'), v), 1, 1000],
    ['tail', (v) => lengthScale(row('tail'), v), 0.5, 100],
  ];
  for (const [k, bounds, start, most] of cases) {
    for (const at of [0.85, 1]) {
      const seen = drag(bounds, start, at);
      assert.equal(new Set(seen.slice(1)).size, 1, `${k} at ${at}: one value for one place, got ${seen.map((x) => x.toFixed(3)).join(' ')}`);
      assert.ok(seen.at(-1)! <= most, `${k}: ${seen.at(-1)} is inside its bounds`);
    }
  }
  // Between gestures, a value set elsewhere outside the bounds brings new ones, still within the setting's.
  assert.deepEqual(steady({ min: -1, max: 1 }, { min: -10, max: 10 }, 4, false), { min: -10, max: 10 });
  assert.equal(speedScale(4000).max, 250, 'a speed is never offered past what the engine keeps continuous');
});

test('the settings that go to the house only when a drag ends: a sparkle decay and a burst rate', () => {
  const sparkle: Setting[] = [{ name: 'density', type: 'density' }, { name: 'decay', type: 'duration' }, { name: 'lifetime', type: 'duration' }];
  const burst: Setting[] = [{ name: 'rate', type: 'rate' }, { name: 'life', type: 'duration' }, { name: 'speed', type: 'speed' }];
  const glitter: Setting[] = [{ name: 'sparkle.density', type: 'density' }, { name: 'sparkle.decay', type: 'duration' }, { name: 'gradient.speed', type: 'speed' }];
  const show: Setting[] = [{ name: 'rate', type: 'number' }, { name: 'length', type: 'duration' }];
  const only = (list: Setting[]) => sections('A', list, []).flatMap((s) => s.rows).filter((r) => releaseOnly(r, list)).map((r) => r.key);
  assert.deepEqual(only(sparkle), ['decay']);
  assert.deepEqual(only(burst), ['rate']);
  assert.deepEqual(only(glitter), ['sparkle.decay']);
  assert.deepEqual(only(show), []);
});
