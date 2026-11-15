// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import type { Site, Why } from '../../api/types.gen.ts';
import type { Claim } from '../../app/claim.ts';
import type { ControllerHealth, Health } from '../health.ts';
import { stripList } from '../health.ts';
import { badgeOf, card, cornersLine, powerLines, controllersOf, dataIn, fedBy, inks, outputWords, placeOf, showingNowLine, stripName, unassignedOf } from './wiring.ts';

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

/** A light-path answer for a strip, as the server gives it (GET why?strip=). */
const why = (w: Partial<Why>): Claim => ({ kind: 'ok', why: { gen: 0, version: 'v1', kind: 'strip', id: 'x', name: 'X', shows: 'none', says: '', looks: [], lights: 300, lit: 0, unknown: 0, first: 1, steps: [], dark_strips: [], unknown_strips: [], ...w } as Why });

test('the technical card (FX3a, WS29): the design\'s six in its order, the view\'s line first, Fed by as the design writes it, no line explaining numbering', () => {
  const claim = why({ shows: 'all', lit: 900, lights: 900, looks: [{ id: 'a', name: 'Red comet', lights: 900, lit: 900, unknown: 0, shows: 'all', text: '' }] });
  const c = card(SITE, 0, claim, null);
  assert.deepEqual(c.map((l) => l.label), ['Fed by', 'Place', 'Lights', 'Corners', 'Power', 'Showing now'], 'Wiring: Fed by first');
  assert.deepEqual(card(SITE, 0, claim, null, null, { move: 'Power' }).map((l) => l.label), ['Power', 'Place', 'Fed by', 'Lights', 'Corners', 'Showing now'], 'another view: its line first, then the design\'s order');
  assert.equal(c[0]!.value, 'Shed low, output 1 and output 2 · lights 1 to 900');
  assert.equal(c[0]!.more, 'Its data comes in at its start.');
  assert.equal(c[1]!.value, 'Porch rail · Porch');
  assert.equal(c[2]!.value, '900 · working');
  assert.equal(c.at(-1)!.value, 'Red comet · 900 of 900 lights lit');
  assert.equal(card(SITE, 1, claim, null)[0]!.more, 'Its data comes in at its far end.');
  assert.ok(c.every((l) => !/own numbers|from 0|numbers, from 1/.test(`${l.value} ${l.more ?? ''}`)), 'no line explains the app\'s numbering');
  const none = card(SITE, 4, claim, null);
  assert.deepEqual([none[0]!.value, none[0]!.more, none.at(-1)!.value], ['No controller yet', 'No output yet', 'Nothing. It is not wired yet']);
  assert.equal(card(SITE, 0, why({ shows: 'none', looks: [], says: 'None of its lights is lit. The light stops at one step: No look covers this.' }), null).at(-1)!.value, 'No look is on this strip');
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

test('"Showing now" is the server\'s light path for the strip, never worked out here (review 2, M1)', () => {
  const working = { condition: 'working' } as never;
  const line = (c: Claim, ctl?: { light_unknown?: boolean }) => {
    const l = showingNowLine(working, c, ctl);
    return [l.value, l.more ?? null];
  };
  const comet = { id: 'a', name: 'Red comet', lights: 300, unknown: 0, text: '' };
  // Showing: the look the server says shows, and the lights it counts lit.
  assert.deepEqual(line(why({ shows: 'part', lit: 120, looks: [{ ...comet, lit: 120, shows: 'part' }], says: '120 of its 300 lights are lit.' })), ['Red comet · 120 of 300 lights lit', '120 of its 300 lights are lit.']);
  // A dimmer at 0%: nothing lit, and the step that holds it, in the server's words; no brightness of the look's.
  const zero = line(why({ shows: 'none', looks: [{ ...comet, lit: 0, shows: 'none' }], says: 'None of its lights is lit. The light stops at one step: Dimmers: the whole house is at 0%.' }));
  assert.deepEqual(zero, ['None of its lights is lit', 'None of its lights is lit. The light stops at one step: Dimmers: the whole house is at 0%.']);
  assert.ok(!/\d+%, and|at 100%/.test(zero.join(' ')), 'never a look at its asked brightness');
  // Held back by the power limit.
  assert.deepEqual(line(why({ shows: 'part', lit: 300, looks: [{ ...comet, lit: 300, shows: 'part' }], says: 'The power limit is holding these lights back.' })), ['Red comet · 300 of 300 lights lit', 'The power limit is holding these lights back.']);
  // Nothing on it.
  // Nothing covers it: the design's words (FX3a, WS29).
  assert.deepEqual(line(why({ shows: 'none', says: 'Nothing is on it.' })), ['No look is on this strip', null]);
  // Not sent (output left out): the server's words, no look said to be sent.
  assert.deepEqual(line(why({ shows: 'none', says: 'Glowstack is not sending to its controller.' })), ['No look is on this strip', 'Glowstack is not sending to its controller.']);
  // Its controller not answering: unknown, from health or from the server.
  assert.deepEqual(line(why({ shows: 'unknown', says: 'Its controller is not answering, so what it shows is not known.' })), ['Light state unknown', 'Its controller is not answering, so what it shows is not known.']);
  assert.deepEqual(line(why({ shows: 'all', lit: 300, looks: [{ ...comet, lit: 300, shows: 'all' }] }), { light_unknown: true })[0], 'Light state unknown');
  // No answer for the house as it is: checking, never what it said before; a failure says so.
  assert.equal(line({ kind: 'checking' })[0], 'Checking…');
  assert.equal(line({ kind: 'failed' })[0], 'Not known');
  // Not wired: nothing, whatever is asked.
  assert.equal(showingNowLine({ condition: 'not_wired' } as never, { kind: 'checking' }, undefined).value, 'Nothing. It is not wired yet');
});

test('Corners from calibration: measured of how many, none on a straight strip, not known before the topic (review 1, S5)', () => {
  const progress = [{ run: 'shed-eave', group: 'left', measured: 2, total: 5 }, { run: 'hoop-a', group: 'straight', measured: 0, total: 0 }];
  assert.equal(cornersLine({ id: 'shed-eave' }, progress).value, '2 of 5 measured');
  assert.equal(cornersLine({ id: 'hoop-a' }, progress).value, 'None: it is straight');
  assert.equal(cornersLine({ id: 'shed-eave' }, null).value, 'Not known yet');
  assert.equal(card(SITE, 0, { kind: 'checking' }, null, progress)[3]!.value, '2 of 5 measured');
});

test('Power: a strip\'s own figure only where its outputs feed it alone; otherwise not measured, the output said as the output\'s', () => {
  const ctl = (outs: [number, number][]) => ({ id: 'x', power: { known: true, outputs: outs.map(([output, drawn_ma]) => ({ output, drawn_ma, max_ma: 0, held: false })) } }) as unknown as ControllerHealth;
  // Shed eave fills outputs 1 and part of 2 (others' lights on output 2): not its own.
  const shared = powerLines(fedBy(SITE, 0), ctl([[1, 3000], [2, 1200]]));
  assert.deepEqual(shared.map((l) => [l.value, l.more]), [['Not measured for one strip', 'Its output, which feeds other strips too: 3.0 A on output 1, 1.2 A on output 2.']]);
  // A strip that is the whole of its one output: that output's current is its own.
  const alone = { ...SITE, controllers: [{ ...SITE.controllers![0]!, outputs: [{ output: 1, start: 0, count: 900 }, { output: 2, start: 900, count: 300 }] }, ...SITE.controllers!.slice(1)] } as unknown as Site;
  assert.deepEqual(powerLines(fedBy(alone, 1), ctl([[2, 2400]]))[0]!.value, '2.4 A');
  assert.equal(powerLines(null, undefined)[0]!.value, 'No output yet');
  assert.equal(powerLines(fedBy(SITE, 0), { id: 'x', power: null, light_unknown: true } as unknown as ControllerHealth)[0]!.value, 'No figure now: its controller is not answering');
});

test("Power (WP16): the engine's own estimate for the strip, said as an estimate, with its outputs' figures where it has two", () => {
  const ctl = { id: 'x', power: { known: true, outputs: [{ output: 1, drawn_ma: 3000, max_ma: 0, held: false }, { output: 2, drawn_ma: 1200, max_ma: 0, held: false }], strips: [{ strip: 0, drawn_ma: 3400 }] } } as unknown as ControllerHealth;
  const [line] = powerLines(fedBy(SITE, 0), ctl, 0);
  assert.deepEqual([line!.value, line!.more], ['3.4 A now', "Estimated from what its lights show, as its output's figure is. Its outputs: 3.0 A on output 1, 1.2 A on output 2."]);
  // No figure for that strip from the engine: as before, the output's said as the output's.
  assert.equal(powerLines(fedBy(SITE, 0), ctl, 5)[0]!.value, 'Not measured for one strip');
});

test("FX3a, WS30: a strip's Place is its place, never a group: a place of exactly this strip shares its rung, and a group above it is skipped", () => {
  const site = {
    zones: [{ id: 'z', name: 'Yard', place: 'yard' }],
    groups: [{ id: 'front-run', name: 'Front run', places: ['eave-front'] }],
    strips: [{ id: 's', name: 'Eave strip', zone: 'z', ladder: [
      { place: 'eave-front', name: 'Eave front', strip: true, named: true, lights: 10, also: [] },
      { place: 'front-run', name: 'Front run', lights: 30, also: [] },
      { place: 'yard', name: 'Yard', lights: 90, also: [] },
      { place: 'everything', name: 'Everything', everything: true, lights: 200, also: [] },
    ] }],
  } as unknown as Site;
  assert.equal(placeOf(site, 0), 'Eave front · Yard');
  // The strip's own rung with no place (not named) is not a place: the next place up is.
  const bare = structuredClone(site);
  bare.strips![0]!.ladder![0] = { place: 'run:s', name: 'Eave strip', strip: true, lights: 10, also: [] };
  bare.strips![0]!.ladder!.splice(1, 0, { place: 'eaves', name: 'Eaves', named: true, lights: 20, also: [] });
  assert.equal(placeOf(bare, 0), 'Eaves · Yard');
  // Review 1, S3: a one-strip place named as its strip is its place, told by its identity (named), never by its name.
  const same = structuredClone(site);
  same.strips![0]!.ladder![0] = { place: 'eave-place', name: 'Eave strip', strip: true, named: true, lights: 10, also: [] };
  assert.equal(placeOf(same, 0), 'Eave strip · Yard');
  // Health's long lists group by the same rule: by the place, never the group above it, and by the zone with no place.
  const many = structuredClone(site);
  many.strips = Array.from({ length: 14 }, (_, i) => ({ ...structuredClone(site.strips![0]!), id: `s${i}`, name: `Strip ${i}` }));
  many.strips[13]!.ladder = many.strips[13]!.ladder!.filter((r) => r.place !== 'eave-front');
  many.strips[13]!.ladder!.unshift({ place: 'run:s13', name: 'Strip 13', strip: true, lights: 10, also: [] });
  assert.deepEqual(stripList(many.strips.map((_, i) => i), many).map((g) => [g.name, g.items.length]), [['Eave front', 13], ['Yard', 1]]);
});

// FX5a, WR31: a strip on two outputs says them shortly in a list's row, so its name has the row's room.
test('FX5a, WR31: outputs in a row, shortly', () => {
  assert.equal(outputWords(SITE, 0), 'outputs 1, 2');
  const one = { ...SITE, controllers: [{ ...SITE.controllers![0]!, outputs: [{ output: 3, start: 0, count: 2000 }] }, ...SITE.controllers!.slice(1)] } as unknown as Site;
  assert.equal(outputWords(one, 0), 'output 3');
});
