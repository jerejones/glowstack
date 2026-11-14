// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import type { HouseLook, Site } from '../../api/types.gen.ts';
import type { ControllerHealth, Health } from '../health.ts';
import { badgeOf, card, cornersLine, powerLines, controllersOf, dataIn, fedBy, inks, sentTo, showingNowLine, stripName, unassignedOf } from './wiring.ts';

const strip = (id: string, name: string, controller: number, first: number, last: number, extra: Record<string, unknown> = {}) =>
  ({ id, name, controller, first, last, lights: last - first + 1, condition: 'working', zone: 'porch', place: `run:${id}`,
    ladder: [{ place: `run:${id}`, name, strip: true }, { place: 'porch-rail', name: 'Porch rail' }, { place: 'porch', name: 'Porch', zone: 'porch' }, { place: 'everything', name: 'Everything', everything: true }], ...extra });

const SITE = {
  zones: [{ id: 'porch', name: 'Porch', place: 'porch' }],
  controllers: [
    { id: 'shed-low', name: 'Shed low', first: 0, lights: 1200, strips: [0, 1], at: { x: 1, y: 2, z: 3 }, outputs: [{ output: 1, start: 0, count: 720 }, { output: 2, start: 720, count: 480 }] },
    { id: 'porch', name: 'Porch', first: 1200, lights: 300, strips: [2, 3], at: null, outputs: [{ output: 1, start: 0, count: 300 }] },
    { id: 'unassigned-1', name: 'Unassigned 1', unassigned: true, first: 1500, lights: 100, strips: [4], at: null, outputs: [] },
    { id: 'hoops', name: 'Hoops', first: 1600, lights: 10, strips: [], at: null, outputs: [] },
  ],
  strips: [
    strip('shed-eave', 'Shed eave', 0, 0, 899), // across outputs 1 and 2
    strip('shed-ridge', 'Shed ridge', 0, 900, 1199, { reversed: true }),
    strip('hoop-a', 'Hoop', 1, 1200, 1249),
    strip('hoop-b', 'Hoop', 1, 1250, 1499, { condition: 'not_wired' }),
    strip('fence-x', 'Fence x', 2, 1500, 1599, { condition: 'not_wired' }),
  ],
} as unknown as Site;

const health = (states: Record<string, string>): Health =>
  ({ controllers: Object.entries(states).map(([id, state]) => ({ id, state, working: 2, power: null })), needs: [], strips: [], unassigned: { strips: [], lights: 0 }, frames: { fps: 0, target: 0, late: 0, late_hour: 0, hour: [] } }) as unknown as Health;

test('controllers are numbered in the config\'s order, stand-ins left out, and listed lighting first, then idle, then off', () => {
  const before = controllersOf(SITE, null);
  assert.deepEqual(before.map((c) => [c.id, c.number, c.color]), [['shed-low', 1, 1], ['porch', 2, 2], ['hoops', 3, 3]]);
  const after = controllersOf(SITE, health({ 'shed-low': 'powered_off', porch: 'lighting', hoops: 'idle' }));
  assert.deepEqual(after.map((c) => c.id), ['porch', 'hoops', 'shed-low']);
  assert.deepEqual(after.map((c) => c.number), [2, 3, 1], 'a controller keeps its number whatever its place in the list');
  assert.deepEqual(before[0]!.at, [1, 2, 3]);
  assert.deepEqual(unassignedOf(SITE), [4]);
});

test('ten colors, then they repeat and the number tells two apart', () => {
  const many = { controllers: Array.from({ length: 12 }, (_, i) => ({ id: `c${i}`, name: `C ${i}`, first: 0, strips: [], at: null })), strips: [] } as unknown as Site;
  assert.deepEqual(controllersOf(many, null).map((c) => c.color), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 1, 2]);
});

test("a controller's mark's shape (not its color)", () => {
  assert.deepEqual(['lighting', 'idle', 'powered_off', 'not_answering', null].map((s) => badgeOf(s as never)), ['filled', 'outline', 'dashed', 'dashed', 'dashed']);
});

test('each strip in its controller\'s ink; a chosen controller\'s at full strength and the rest stepped down; a strip with no controller has none', () => {
  const cs = controllersOf(SITE, null);
  const colors = [[10, 20, 30], [40, 50, 60], [70, 80, 90]] as const;
  assert.deepEqual(inks(SITE, cs, colors, null), [
    { rgb: [10, 20, 30], dim: false }, { rgb: [10, 20, 30], dim: false }, { rgb: [40, 50, 60], dim: false }, { rgb: [40, 50, 60], dim: false }, null,
  ]);
  assert.deepEqual(inks(SITE, cs, colors, 'porch').map((i) => i?.dim ?? null), [true, true, false, false, null]);
});

test('what feeds a strip: its controller, its outputs, the controller\'s own numbers from 0', () => {
  assert.deepEqual(
    (({ from, to, outputs }) => ({ from, to, outputs }))(fedBy(SITE, 0)!),
    { from: 0, to: 899, outputs: [{ output: 1, from: 0, to: 719 }, { output: 2, from: 720, to: 899 }] },
  );
  assert.deepEqual(fedBy(SITE, 3)!.outputs, [{ output: 1, from: 50, to: 299 }]);
  assert.equal(fedBy(SITE, 4), null);
  assert.equal(dataIn(SITE.strips![1]!), 900);
});

test('strips that share a name are numbered in the house\'s order', () => {
  assert.equal(stripName(SITE, 2), 'Hoop 1');
  assert.equal(stripName(SITE, 3), 'Hoop 2');
  assert.equal(stripName(SITE, 0), 'Shed eave');
});

test('the technical card: Fed by first, its numbers labeled; a strip with no controller says so', () => {
  const looks = [{ name: 'Red comet', brightness: 0.8, place: { spans: [[0, 10]] } }, { name: 'Warm white', brightness: 1, place: { spans: [[5, 950]] } }] as unknown as HouseLook[];
  const c = card(SITE, 0, looks, null);
  assert.deepEqual(c.map((l) => l.label), ['Fed by', 'Place', 'Lights', 'Corners', 'Power', 'Showing now'], 'the design\'s six, Fed by first');
  assert.equal(c[0]!.value, 'Shed low, output 1 and output 2');
  assert.equal(c[0]!.more, 'The controller’s lights 0 to 899 (its own numbers, from 0). Data comes in at its light 1 (the strip’s numbers, from 1).');
  assert.equal(c[1]!.value, 'Porch rail · Porch');
  assert.equal(c[2]!.value, '900 · working');
  assert.equal(c.at(-1)!.value, 'Red comet, at 80%, and 1 more under it');
  assert.equal(sentTo(looks, { first: 1000, last: 1100 }), null);
  assert.match(card(SITE, 1, looks, null)[0]!.more!, /its light 300, the end its numbers end at/);
  const none = card(SITE, 4, looks, null);
  assert.deepEqual([none[0]!.value, none[0]!.more, none.at(-1)!.value], ['No controller yet', 'No output yet', 'Nothing. It is not wired yet']);
});

test('badges are kept apart on screen: none covers another, each as near its controller as is free', async () => {
  const { apart } = await import('./wiring.ts');
  const placed = apart([{ x: 100, y: 100 }, { x: 105, y: 102 }, { x: 300, y: 300 }, { x: 98, y: 99 }], 30);
  assert.deepEqual(placed[0], { x: 100, y: 100 });
  assert.deepEqual(placed[1], { x: 135, y: 102 }, 'taken: a badge to the right');
  assert.deepEqual(placed[2], { x: 300, y: 300 });
  for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) {
    const a = placed[i]!, b = placed[j]!;
    assert.ok(Math.abs(a.x - b.x) >= 30 || Math.abs(a.y - b.y) >= 30, `${i} and ${j} overlap`);
  }
});

test('"Showing now" under each strip: what is sent, said as shown only where that is known (review 1, M1)', () => {
  const looks = [{ name: 'Red comet', brightness: 0.8, place: { spans: [[0, 10]] } }] as unknown as HouseLook[];
  const at = { first: 0, last: 20 };
  const line = (condition: string, ctl?: { light_unknown?: boolean }) => {
    const l = showingNowLine({ ...at, condition } as never, looks, ctl);
    return [l.value, l.more ?? null];
  };
  assert.deepEqual(line('working', { light_unknown: false }), ['Red comet, at 80%', null], 'its controller answers: what is sent shows');
  assert.deepEqual(line('working', { light_unknown: true }), ['Light state unknown', 'Its controller is not answering. Glowstack is sending it Red comet, at 80%.'], 'not answering: unknown, and what is sent said as sent');
  assert.deepEqual(line('repair'), ['It needs repair', 'Glowstack is sending it Red comet, at 80%.'], 'a condition, not a claim that it is all dark');
  assert.deepEqual(line('replace'), ['It is to be replaced', 'Glowstack is sending it Red comet, at 80%.']);
  assert.deepEqual(line('not_wired'), ['Nothing. It is not wired yet', null]);
  assert.deepEqual(showingNowLine({ first: 100, last: 120, condition: 'working' } as never, looks, undefined).value, 'Nothing is on it');
  // Through the card, for a strip whose controller's light state is unknown.
  const h = { controllers: [{ id: 'shed-low', light_unknown: true }] } as unknown as Health;
  assert.equal(card(SITE, 0, looks, h).at(-1)!.value, 'Light state unknown');
});

test('Corners from calibration: measured of how many, none on a straight strip, not known before the topic (review 1, S5)', () => {
  const progress = [{ run: 'shed-eave', group: 'left', measured: 2, total: 5 }, { run: 'hoop-a', group: 'straight', measured: 0, total: 0 }];
  assert.equal(cornersLine({ id: 'shed-eave' }, progress).value, '2 of 5 measured');
  assert.equal(cornersLine({ id: 'hoop-a' }, progress).value, 'None: it is straight');
  assert.equal(cornersLine({ id: 'shed-eave' }, null).value, 'Not known yet');
  assert.equal(card(SITE, 0, [], null, progress)[3]!.value, '2 of 5 measured');
});

test('Power: a strip\'s own figure only where its outputs feed it alone; otherwise not measured, the output said as the output\'s', () => {
  const ctl = (outs: [number, number][]) => ({ id: 'x', power: { known: true, outputs: outs.map(([output, drawn_ma]) => ({ output, drawn_ma, max_ma: 0, held: false })) } }) as unknown as ControllerHealth;
  // Shed eave fills outputs 1 and part of 2 (others' lights on output 2): not its own.
  const shared = powerLines(fedBy(SITE, 0), ctl([[1, 3000], [2, 1200]]));
  assert.deepEqual(shared.map((l) => [l.value, l.more]), [['Not measured for one strip', 'Its output, which feeds other strips too: 3 A on output 1, 1.2 A on output 2.']]);
  // A strip that is the whole of its one output: that output's current is its own.
  const alone = { ...SITE, controllers: [{ ...SITE.controllers![0]!, outputs: [{ output: 1, start: 0, count: 900 }, { output: 2, start: 900, count: 300 }] }, ...SITE.controllers!.slice(1)] } as unknown as Site;
  assert.deepEqual(powerLines(fedBy(alone, 1), ctl([[2, 2400]]))[0]!.value, '2.4 A');
  assert.equal(powerLines(null, undefined)[0]!.value, 'No output yet');
  assert.equal(powerLines(fedBy(SITE, 0), { id: 'x', power: null, light_unknown: true } as unknown as ControllerHealth)[0]!.value, 'No figure now: its controller is not answering');
});
