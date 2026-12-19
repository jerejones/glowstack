// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { healthOf, houseLook, houseOf, nightOf, powerOf, scheduleOf, seeThrough, topicsOf, whereOf } from './adapt.ts';
import { solid } from '../workshop/health.ts';
import { drawOf } from '../workshop/views/power.ts';
import type { Site } from './model.ts';
import type { Health, Layer, ScheduleState } from './types.gen.ts';

// Two places, each one strip on its own controller.
const SITE = {
  places: [
    { id: 'porch', name: 'Porch', spans: [[0, 9]] },
    { id: 'eave', name: 'Eave', spans: [[19, 10]] },
  ],
  strips: [
    { id: 'p', name: 'p', controller: 0, spans: [[0, 9]], condition: 'working' },
    { id: 'e', name: 'e', controller: 1, spans: [[10, 19]], condition: 'working' },
  ],
  controllers: [{ id: 'a' }, { id: 'b' }],
} as unknown as Site;

const layer = (id: string, position: number, target: string, occlusion = 'none', params: Record<string, unknown> = {}): Layer =>
  ({ id, name: id, target, position, occlusion, params, seed: 0, created: '', updated: '', pitch: 0 }) as Layer;

test('see-through reads the blend and opacity: over at full strength is Off', () => {
  assert.equal(seeThrough({}).mode, 'off');
  assert.deepEqual(seeThrough({ blend: 'over', opacity: 0.4 }), { mode: 'mixes', amount: 0.4, gaps: false });
  assert.equal(seeThrough({ blend: 'add' }).mode, 'adds');
  assert.equal(seeThrough({ blend: 'max' }).mode, 'brighter');
  assert.equal(seeThrough({ blend: 'multiply', opacity: 0.5 }).amount, 0.5);
  assert.equal(seeThrough({ blend: 'replace' }).mode, 'off');
});

test('a covered look names the looks above it that cover its lights, and not those that mix or are elsewhere', () => {
  const h = houseOf(SITE, [], {
    layers: [
      layer('top', 0, 'porch'),
      layer('mix', 1, 'porch', 'none', { blend: 'add' }),
      layer('away', 2, 'eave'),
      layer('under', 3, 'porch', 'all'),
    ],
  } as never);
  const under = h.looks!.find((l) => l.id === 'under')!;
  assert.deepEqual(under.hidden_by, [{ id: 'top', name: 'top' }]);
  assert.deepEqual(under.not_showing, { step: 'look', cause: 'covered', text: 'hidden under top' });
  assert.equal(h.looks!.find((l) => l.id === 'top')!.not_showing, null);
});

test('strips that cannot light say so: all of them is not showing, some is cant_light; a silent controller is cant_light', () => {
  const site = { ...SITE, strips: [{ ...SITE.strips![0]!, condition: 'not_wired' }, SITE.strips![1]!] } as Site;
  const h = houseOf(site, [], { layers: [layer('p', 0, 'porch'), { ...layer('both', 1, 'porch'), targets: ['porch', 'eave'] }] } as never);
  assert.deepEqual(h.looks![0]!.not_showing, { step: 'strips', cause: 'not_wired', text: "1 strip isn't wired yet" });
  assert.equal(h.looks![1]!.not_showing, null);
  assert.deepEqual(h.looks![1]!.cant_light, { step: 'strips', cause: 'not_wired', text: "1 strip isn't wired yet" });
  const health = { controllers: { b: { reachable: false } } } as unknown as Health;
  const q = houseOf(SITE, [], { layers: [layer('e', 0, 'eave')] } as never, health);
  assert.deepEqual(q.looks![0]!.cant_light, { step: 'controllers', cause: 'unanswered', text: "1 strip isn't answering" });
});

test("the schedule carries where the house is, its night and each entry's next run", () => {
  const s: ScheduleState = {
    entries: [{ id: 't1', look: 'warm', place: 'porch', start: 'sunset', end: '22:00', on: true, armed: true } as never],
    location: { latitude: 1, longitude: 2, time_zone: 'Etc/UTC' }, location_from: 'here', time_zone: 'Etc/UTC',
    night: { date: '2026-12-10', from: 'a', to: 'b', sunset: 's', runs: [], notes: { t1: { why: 'off tonight' } } },
    next: { t1: { timed: 't1', date: '2026-12-11', start: 'x', end: 'y', runs: true, status: 'upcoming' } },
  };
  const t = scheduleOf(SITE, [], s);
  assert.equal(t.location_from, 'here');
  assert.equal(t.time_zone_from, 'site');
  assert.deepEqual(t.night.runs, []);
  assert.equal(t.night.notes?.t1?.why, 'off tonight');
  assert.equal(t.timed![0]!.next?.status, 'upcoming');
  assert.equal(t.timed![0]!.place_name, 'Porch');
});

test("a look's values are its preset's settings beneath its own; its settings are only its own", () => {
  const preset = { id: 'warm', name: 'Warm', effect: 'solid', params: { brightness: 0.5, travel: 'roof', blend: 'add', speed: 2 } } as never;
  const h = houseLook(SITE, [preset], { ...layer('l', 0, 'porch', 'none', { speed: 3 }), preset: 'warm' });
  assert.deepEqual(h.settings, { speed: 3 });
  assert.deepEqual(h.values, { brightness: 0.5, travel: 'roof', blend: 'add', speed: 3 });
  assert.deepEqual([h.brightness, h.travel, h.see_through.mode], [0.5, 'roof', 'adds']);
});

test("'all' is the whole house: its place, else every light", () => {
  const site = { ...SITE, lights: 20, everything: 'house', places: [...SITE.places!, { id: 'house', name: 'House', spans: [[0, 19]] }] } as Site;
  assert.deepEqual([whereOf(site, ['all']).name, whereOf(site, ['all']).lights], ['House', 20]);
  const none = { ...SITE, lights: 20, everything: '' } as Site;
  assert.deepEqual(whereOf(none, ['all']), { targets: [{ id: 'all', name: 'Everything', listed: false }], except: [], name: 'Everything', spans: [[0, 19]], lights: 20 });
});

test('Take off here removes excluded lights from the place shown for a live layer', () => {
  const site = { ...SITE, lights: 20 };
  const look = houseLook(site, [], { ...layer('blue', 0, 'all'), except: ['eave'] });
  assert.deepEqual(look.place.spans, [[0, 9]]);
  assert.equal(look.place.lights, 10);
});

// Controller a's supply holds its lights at half; b's output 2 (its lights 15 to 19) at a quarter; c is expected off.
const POWER_SITE = {
  ...SITE,
  controllers: [
    { id: 'a', name: 'A', first: 0, lights: 10, outputs: [{ output: 1, start: 0, count: 10 }] },
    { id: 'b', name: 'B', first: 10, lights: 10, outputs: [{ output: 1, start: 0, count: 5 }, { output: 2, start: 5, count: 5 }] },
    { id: 'c', name: 'C', first: 20, lights: 0, outputs: [] },
  ],
} as unknown as Site;
const POWER = {
  controllers: [
    { id: 'a', max_ma: 100, requested_ma: 200, drawn_ma: 100, known: true, held: true, outputs: [{ output: 1, max_ma: 0, drawn_ma: 100, requested_ma: 200, full_ma: 400, held: false }] },
    { id: 'b', max_ma: 0, requested_ma: 50, drawn_ma: 35, known: true, held: false, outputs: [{ output: 2, max_ma: 5, drawn_ma: 5, requested_ma: 20, full_ma: 60, held: true }] },
  ],
};

test("power: each controller's draw and outputs reach its health, an output at its limit is a need, and a look held back says how it shows", () => {
  const h = healthOf(POWER_SITE, { controllers: { c: { reachable: false, expected_off: true } }, fps: 42 } as unknown as Health, POWER as never);
  const a = solid(h).controllers.find((c) => c.id === 'a')!;
  assert.deepEqual(drawOf(a), { power: { known: true, drawn_ma: 100, max_ma: 100, held: true, strips: [], outputs: [{ output: 1, drawn_ma: 100, max_ma: 0, held: false, full_ma: 400 }] }, then: false });
  assert.deepEqual(h.needs!.map((n) => [n.kind, n.controller]), [['at_limit', 'a'], ['at_limit', 'b']]);
  assert.deepEqual(h.controllers!.find((c) => c.id === 'c')!.state, 'powered_off', 'silent but expected off');
  assert.equal(h.frames.fps, 42);

  const looks = houseOf(POWER_SITE, [], { layers: [layer('p', 0, 'porch', 'none', { brightness: 0.8 }), layer('e', 1, 'eave')] } as never).looks!;
  const p = powerOf(POWER_SITE, looks, { power: POWER } as never)!;
  assert.deepEqual(p.controllers, [{ controller: 'a', scale: 0.5, at_limit: [0] }, { controller: 'b', scale: 1, at_limit: [2] }]);
  const [porch, eave] = p.looks!;
  assert.deepEqual(porch, { id: 'p', delivered: 0.4, held: { lights: 10, shows: 0.4, by: [{ controller: 'a', output: 0 }], reason: 'supply', text: 'You asked for 80%. The house shows 40%: the power supply is at its limit.' } });
  assert.equal(eave!.held!.lights, 5);
  assert.equal(eave!.held!.text, "You asked for 100%. Part of it shows 25%: a controller's output is at its limit.");
});

test('night preserves all six states, keeps explanations separate, and leaves unknown starts unclassified', () => {
  const run = { date: '2026-01-02', start: '2026-01-02T23:00:00Z', end: '2026-01-03T04:00:00Z', runs: true };
  const n = nightOf({
    date: run.date, from: '2026-01-02T12:00:00Z', to: '2026-01-03T12:00:00Z', sunset: null,
    runs: [
      { ...run, timed: 'a', status: 'upcoming' },
      { ...run, timed: 'b', status: 'on', look: 'L3' },
      { ...run, timed: 'c', status: 'off' },
      { ...run, timed: 'd', status: 'missed', why: 'No such look' },
      { ...run, timed: 'e' },
    ],
    notes: { f: { status: 'switched_off' }, g: { status: 'waiting', why: 'Set the location' } },
  });
  assert.deepEqual(n.runs?.map((r) => r.status), ['upcoming', 'on', 'off', 'missed', 'unknown']);
  assert.equal(n.runs?.[1]?.look, 'L3');
  assert.equal(n.runs?.[3]?.why, 'No such look');
  assert.equal(n.notes?.f?.status, 'switched_off');
  assert.deepEqual(n.notes?.g, { status: 'waiting', why: 'Set the location' });
  assert.deepEqual(n.automation, []);
});

test('house.version changes when any dimmer level changes so Why re-fetches', () => {
  const base = { house: { layers: [layer('p', 0, 'porch')] }, dimmers: { master: 0, zones: { porch: 1 } } } as never;
  const raised = { house: { layers: [layer('p', 0, 'porch')] }, dimmers: { master: 1, zones: { porch: 1 } } } as never;
  const zoned = { house: { layers: [layer('p', 0, 'porch')] }, dimmers: { master: 1, zones: { porch: 0.5 } } } as never;
  const v0 = topicsOf(base, SITE, false, {} as never).house!.version;
  const v1 = topicsOf(raised, SITE, false, {} as never).house!.version;
  const v2 = topicsOf(zoned, SITE, false, {} as never).house!.version;
  assert.notEqual(v0, v1);
  assert.notEqual(v1, v2);
});
