// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Site, Strip } from './model.ts';
import { adaptSite, handleOf, lightOf, pitchOf } from './site.ts';
import { columnsOf } from '../pages/stack/stack.ts';
import { zonesOf } from '../workshop/views/places.ts';
import { listed } from '../workshop/paths/paths.ts';
import type { Site as Wire } from './types.gen.ts';

const strip = (id: string, first: number, last: number, pitch: number): Strip => ({
  id, name: id.toUpperCase(), place: `run:${id}`, controller: 0, spans: [[first, last]], first, last, lights: last - first + 1,
  dead: 0, length: (last - first + 1) * pitch, pitch, condition: 'working', drawn: true, zone: 'porch', ladder: null,
});
const site = {
  gen: 4,
  strips: [strip('a', 0, 59, 1 / 60), strip('b', 60, 89, 1 / 30)],
  controllers: [{ id: 'c1', name: 'C1', first: 0, lights: 90, strips: [0, 1], at: null, outputs: [{ output: 1, start: 0, count: 60 }, { output: 2, start: 60, count: 30 }] }],
} as unknown as Site;

test('pitchOf is the most common strip pitch among the lights, as the engine resolves it', () => {
  assert.equal(pitchOf(site, [[0, 89]]), 1 / 60);
  assert.equal(pitchOf(site, [[50, 89]]), 1 / 30);
  assert.equal(pitchOf(site, [[200, 210]]), 0);
});

test('lightOf reads GET /lights/{pixel} as the screens do: strip by index, number from one, its output', () => {
  const l = lightOf({ light: 64, strip: 'b', offset: 4, zones: ['porch'], controller: 'c1', index: 64, dead: false, covering: [], showing: '', dimmer: 1, health: {} as never }, site);
  assert.deepEqual({ strip: l.strip, number: l.number, of: l.of, place: l.place, output: l.output, output_light: l.output_light }, { strip: 1, number: 5, of: 30, place: 'run:b', output: 2, output_light: 5 });
  assert.equal(lightOf({ light: 3, offset: -1, zones: [], controller: 'c1', index: 3, dead: true, covering: [], showing: '', dimmer: 1, health: {} as never }, site).strip, -1);
});

test('a strip on two outputs keeps each stretch\'s own range, the second run backward, and the controller its real outputs', () => {
  const w = {
    gen: 1, lights: 90, controllers: [{ id: 'c1', name: 'C1', host: '', lights: 90, base: 0, outputs: [{ output: 1, start: 0, count: 60 }, { output: 3, start: 60, count: 30 }] }],
    strips: [{ id: 'eave', name: 'Eave', controller: 'c1', lights: 90, length_m: 1.5, pitch: 1 / 60, condition: 'working', dead: 0, drawn: true, corners: [],
      spans: [{ controller: 'c1', first: 0, last: 59, k: 0, light: 0 }, { controller: 'c1', first: 89, last: 60, k: 1, light: 89 }] }],
    zones: [], travels: [],
  } as unknown as Wire;
  const s = adaptSite(w, []);
  const eave = s.strips![0]!;
  assert.deepEqual(eave.spans, [[0, 59], [89, 60]]);
  assert.deepEqual([eave.first, eave.last], [0, 89]);
  assert.deepEqual(s.controllers![0]!.outputs, [{ output: 1, start: 0, count: 60 }, { output: 3, start: 60, count: 30 }]);
  const l = lightOf({ light: 70, strip: 'eave', offset: 79, zones: [], controller: 'c1', index: 70, dead: false, covering: [], showing: '', dimmer: 1, health: {} as never }, s);
  assert.deepEqual([l.output, l.output_light], [3, 11]);
});

test('the travels that are paths are listed; each strip by itself, the wiring\'s order and the plan\'s are not', () => {
  const w = { gen: 1, lights: 0, controllers: [], strips: [], zones: [], travels: [] } as unknown as Wire;
  const lib = ['flow', 'route', 'angular', 'radial', 'axis', 'local', 'index', 'plan'].map((kind) => ({ id: `t-${kind}`, kind, saved: true, fields: { kind } }));
  const s = adaptSite(w, lib as never);
  assert.deepEqual(listed(s).map((t) => t.id), ['t-flow', 't-route', 't-angular', 't-radial', 't-axis']);
});

test('a place or strip named here says so, so the menu can offer the config\'s name back', () => {
  const w = {
    gen: 1, lights: 10, controllers: [{ id: 'c1', name: 'C1', host: '', lights: 10, base: 0, outputs: [] }],
    strips: [{ id: 'a', name: 'Porch', controller: 'c1', lights: 10, length_m: 1, pitch: 0.1, condition: 'working', dead: 0, drawn: true, corners: [], renamed: true,
      spans: [{ controller: 'c1', first: 0, last: 9, k: 0, light: 0 }] }],
    zones: [{ id: 'porch', name: 'Front porch', lights: 10, spans: [[0, 9]], includes: [], dimmer: false, renamed: true }, { id: 'yard', name: 'yard', lights: 0, spans: [], includes: [], dimmer: false }],
    travels: [],
  } as unknown as Wire;
  const s = adaptSite(w, []);
  assert.deepEqual(s.places!.map((p) => [p.id, !!p.renamed]), [['porch', true], ['yard', false]]);
  assert.equal(s.strips![0]!.renamed, true);
});

const houseWire = (zones: unknown[]) => {
  const st = (id: string, first: number, last: number) => ({ id, name: id.toUpperCase(), controller: 'c1', lights: last - first + 1, length_m: 1, pitch: 0.1, condition: 'working', dead: 0, drawn: true, corners: [], spans: [{ controller: 'c1', first, last, k: 0, light: first }] });
  return {
    gen: 1, lights: 30, controllers: [{ id: 'c1', name: 'C1', host: '', lights: 30, base: 0, outputs: [] }],
    strips: [st('a', 0, 9), st('b', 10, 19), st('c', 20, 29)], zones, travels: [], order: { places: ['side', 'front'] },
  } as unknown as Wire;
};
const z = (id: string, spans: [number, number][], more = {}) => ({ id, name: id, lights: spans.reduce((n, [a, b]) => n + b - a + 1, 0), spans, includes: [], dimmer: false, ...more });

test('each strip falls in one column, the smallest place of whole strips holding it, in the order given; each zone lists the columns it reaches', () => {
  const s = adaptSite(houseWire([z('front', [[0, 19]]), z('side', [[20, 29]]), z('street', [[0, 29]], { dimmer: true })]), []);
  assert.deepEqual(s.columns, [{ place: 'side', name: 'Side', strips: [2] }, { place: 'front', name: 'Front', strips: [0, 1] }]);
  assert.deepEqual(s.zones!.map((x) => [x.id, x.columns!.map((c) => c.place)]), [['street', ['side', 'front']]]);
  const { cols } = columnsOf(s);
  assert.deepEqual(cols.map((c) => [c.place, c.strips]), [['side', [2]], ['front', [0, 1]]]);
  assert.deepEqual(zonesOf(s)[0]!.places.map((p) => [p.id, p.strips]), [['side', [2]], ['front', [0, 1]]]);
  // A strip in no such place is a column of its own.
  const t = adaptSite(houseWire([z('front', [[0, 15]])]), []);
  assert.deepEqual(t.columns!.map((c) => [c.place, c.strips]), [['run:a', [0]], ['run:b', [1]], ['run:c', [2]]]);
});

test('the whole house is the place with every light, else one made for it', () => {
  const s = adaptSite(houseWire([z('front', [[0, 19]]), z('house', [[0, 29]])]), []);
  assert.equal(s.everything, 'house');
  assert.equal(s.places!.find((p) => p.id === 'house')!.everything, true);
  const t = adaptSite(houseWire([z('front', [[0, 19]])]), []);
  assert.equal(t.everything, 'all');
  assert.deepEqual(t.places!.at(-1), { id: 'all', name: 'Everything', everything: true, also: [], lights: 30, spans: [[0, 29]], strips: [0, 1, 2], partial: [], zones: [] });
  assert.equal(t.strips![0]!.ladder!.at(-1)!.place, 'all', 'the last rung up from a strip');
});

test('a travel\'s handle is drawn from its definition, with its two directions\' words', () => {
  const nodes = [{ id: 'n1', at: { x: 1, y: 2, z: 3 } }];
  assert.deepEqual(handleOf({ kind: 'flow', origin: 'n1' }, nodes), { kind: 'path', start: { node: 'n1', at: { x: 1, y: 2, z: 3 } }, forward: 'Away from the start', backward: 'Toward the start' });
  assert.deepEqual(handleOf({ kind: 'angular', center: 'n1', lap: 4 }, nodes), { kind: 'around', start: { node: 'n1', at: { x: 1, y: 2, z: 3 } }, lap: 4, angle: 0, forward: 'Counter-clockwise, seen from above', backward: 'Clockwise, seen from above' });
  const r = handleOf({ kind: 'route', points: ['n1', [0, 0, 0]], closed: false }, nodes);
  assert.deepEqual([r.kind, r.closed, r.points], ['route', false, [{ node: 'n1', at: { x: 1, y: 2, z: 3 } }, { at: { x: 0, y: 0, z: 0 } }]]);
  const a = handleOf({ kind: 'axis', direction: [0, 0, -1] }, nodes);
  assert.deepEqual([a.kind, a.upright, a.forward], ['arrow', true, 'Down']);
  assert.equal(handleOf({ kind: 'local' }, nodes).kind, 'none');
});
