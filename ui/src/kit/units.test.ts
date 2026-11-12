// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { feet, inUnits, lights, line, meters, parse, seedOf, spoken, spokenSpeed } from './units.ts';
import { spokenPercent } from './range.ts';

test('the three units, as the design writes them', () => {
  assert.deepEqual(inUnits(3, 60), { m: '3 m', ft: '10 ft', lights: '180 lights' });
  assert.equal(line(1.1, 60, 'lights'), '66 lights · 1.1 m · 3 ft 7 in');
  assert.equal(line(0.3, 60, 'lights'), '18 lights · 30 cm · 1 ft');
  assert.equal(line(0.1, 60, 'lights'), '6 lights · 10 cm · 4 in');
});

test('each unit at its edges', () => {
  assert.equal(meters(0.4), '40 cm');
  assert.equal(meters(2.25), '2.3 m');
  assert.equal(meters(12.4), '12 m');
  assert.equal(feet(0.2), '8 in');
  assert.equal(feet(0.3048), '1 ft');
  assert.equal(feet(10), '33 ft');
  assert.equal(feet(1.75), '5 ft 9 in');
  assert.equal(feet(1.9), '6 ft');
  assert.equal(lights(1), '1 light');
  assert.equal(lights(1803), '1,803 lights');
});

test('a typed number is read in its unit, and nothing else is a length', () => {
  assert.equal(parse('3', 'm', 60), 3);
  assert.equal(Math.round((parse('10', 'ft', 60) ?? 0) * 1000) / 1000, 3.048);
  assert.equal(parse('180', 'lights', 60), 3);
  assert.equal(parse('2,5', 'm', 60), 2.5);
  assert.equal(parse('', 'm', 60), null);
  assert.equal(parse('-1', 'm', 60), null);
  assert.equal(parse('three', 'm', 60), null);
});

test('lengths and speeds as a person would say them', () => {
  assert.equal(spoken(3, 60), '3 meters, 10 feet, 180 lights');
  assert.equal(spoken(1.1, 60, 'lights'), '66 lights, 1.1 meters, 3 feet 7 inches');
  assert.equal(spoken(0.1, 60, 'lights'), '6 lights, 10 centimeters, 4 inches');
  assert.equal(spoken(1 / 60, 60, 'lights'), '1 light, 2 centimeters, 1 inch');
  assert.equal(spokenSpeed(0.6, ['toward the gate', 'toward the shed']), '0.6 meters a second, toward the shed');
  assert.equal(spokenSpeed(-2, ['toward the gate', 'toward the shed']), '2 meters a second, toward the gate');
  assert.equal(spokenSpeed(1, ['back', 'on']), '1 meter a second, on');
  assert.equal(spokenSpeed(0, ['back', 'on']), 'Stopped');
  assert.equal(spokenPercent(0), '0 percent');
  assert.equal(spokenPercent(100, true), '100 percent, held back by the power supply');
  assert.equal(spokenPercent(60, false), '60 percent');
});

test('a typed seed: a whole number from 0 to 65535, in up to five digits; anything else is none yet', () => {
  for (const [t, v] of [['0', 0], ['7', 7], [' 42 ', 42], ['65535', 65535], ['00012', 12]] as const) assert.equal(seedOf(t), v, t);
  for (const t of ['', ' ', '65536', '99999', '123456', '-1', '1.5', '1e3', '0x10', 'seed', '4 2']) assert.equal(seedOf(t), null, t);
});
