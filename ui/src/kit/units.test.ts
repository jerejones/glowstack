// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { feet, inUnit, others, sig, speedWords, inUnits, lights, line, meters, parse, seedOf, spoken, spokenSpeed, readLength, readWhole, stepLimits, typedDecimal, filled, fraction, shiftStep, spokenPercent } from './units.ts';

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

test('a speed in words: feet a second, two digits, a crawl by the inch, never a moving look as zero (FX1, D1, D15)', () => {
  const rows: [number, string][] = [
    [0, 'Stopped'],
    [0.04, '0.13 ft/s'],
    [-0.04, '0.13 ft/s'],
    [0.6, '2 ft/s'],
    [5, '16 ft/s'],
    [1 / 480, '1 in every 12 s'],
    [0.0001, '1 in every 254 s'],
  ];
  for (const [mps, want] of rows) assert.equal(speedWords(mps), want, String(mps));
  assert.equal(sig(0.0020833), 0.0021);
  assert.equal(sig(123.4), 120);
});

test('lengths and speeds as a person would say them', () => {
  assert.equal(spoken(3, 60), '3 meters, 10 feet, 180 lights');
  assert.equal(spoken(1.1, 60, 'lights'), '66 lights, 1.1 meters, 3 feet 7 inches');
  assert.equal(spoken(0.1, 60, 'lights'), '6 lights, 10 centimeters, 4 inches');
  assert.equal(spoken(1 / 60, 60, 'lights'), '1 light, 2 centimeters, 1 inch');
  assert.equal(spokenSpeed(0.6, ['toward the gate', 'toward the shed']), '2 feet a second, toward the shed');
  assert.equal(spokenSpeed(-2, ['toward the gate', 'toward the shed']), '6.6 feet a second, toward the gate');
  assert.equal(spokenSpeed(0.3048, ['back', 'on']), '1 foot a second, on');
  assert.equal(spokenSpeed(1 / 480, ['back', 'on']), '1 inch every 12 seconds, on');
  assert.equal(spokenSpeed(0, ['back', 'on']), 'Stopped');
  assert.equal(spokenPercent(0), '0 percent');
  assert.equal(spokenPercent(100, true), '100 percent, held back by the power supply');
  assert.equal(spokenPercent(60, false), '60 percent');
  assert.equal(spokenPercent(60, true, 'shows 48%'), '60 percent, held back by the power supply: shows 48%');
  assert.equal(spokenPercent(60, false, 'shows 48%'), '60 percent', 'what it shows is said only while held back');
});

test('a typed seed: a whole number from 0 to 65535, in up to five digits; anything else is none yet', () => {
  for (const [t, v] of [['0', 0], ['7', 7], [' 42 ', 42], ['65535', 65535], ['00012', 12]] as const) assert.equal(seedOf(t), v, t);
  for (const t of ['', ' ', '65536', '99999', '123456', '-1', '1.5', '1e3', '0x10', 'seed', '4 2']) assert.equal(seedOf(t), null, t);
});

// The stepper's and the length's editors (kit S1 and M2): what a typed number reads as, and each
// limit's line. That the line is linked to the disabled control is the sweep's (undescribed).
test('a stepper\'s typed number: a whole number within its least and most, or what is wrong', () => {
  assert.deepEqual(readWhole(' 24 ', 1, Infinity), { value: 24 });
  assert.deepEqual(readWhole('0', 1, Infinity), { error: '1 or more' });
  assert.deepEqual(readWhole('13', 1, 12), { error: 'From 1 to 12' });
  assert.deepEqual(readWhole('12', 1, 12), { value: 12 });
  for (const t of ['', '2.5', '-3', '1e2', 'ten']) assert.deepEqual(readWhole(t, 1, 12), { error: 'Type a whole number' }, t);
});

test('a stepper at a limit: that button off, the line says why; its own reason first', () => {
  assert.deepEqual(stepLimits(1, 1, Infinity, null, 'A band is at least 1 light'), { atMin: true, atMax: false, lessWhy: 'A band is at least 1 light', moreWhy: null, line: 'A band is at least 1 light' });
  assert.deepEqual(stepLimits(12, 1, 12, null, undefined, '12 bands is the most'), { atMin: false, atMax: true, lessWhy: null, moreWhy: '12 bands is the most', line: '12 bands is the most' });
  assert.deepEqual(stepLimits(5, 1, 12, null), { atMin: false, atMax: false, lessWhy: null, moreWhy: null, line: null });
  assert.equal(stepLimits(1, 1, 12, 'Lost touch with Glowstack', 'At least 1').line, 'Lost touch with Glowstack');
  assert.equal(stepLimits(0, 1, 12, null).lessWhy, 'At the least', 'a limit with no words of its own still says one');
  assert.equal(stepLimits(13, 1, 12, null).moreWhy, 'At the most');
});

test('a length typed in a unit: read in that unit, within its least and most, the error in that unit\'s words; lights are whole', () => {
  assert.deepEqual(readLength('4.5', 'm', 60, 0.5, 20), { value: 4.5 });
  assert.deepEqual(readLength('900', 'm', 60, 0.5, 20), { error: 'Between 50 cm and 20 m' });
  assert.deepEqual(readLength('90', 'ft', 60, 0.5, 20), { error: 'Between 1 ft 8 in and 66 ft' });
  assert.deepEqual(readLength('x', 'ft', 60, 0.5, 20), { error: 'Type a length in feet' });
  const twenty = readLength('20', 'ft', 60, 0.5, 20);
  assert.ok('value' in twenty && Math.abs(twenty.value - 6.096) < 1e-9, JSON.stringify(twenty));
  assert.deepEqual([typedDecimal('m'), typedDecimal('ft'), typedDecimal('lights')], [true, true, false], 'the phone\'s keyboard: decimal for meters and feet, whole for lights');
});

test('a length reads first in the unit its switch names, the others beside it (FX1b, P26, P27)', () => {
  assert.equal(inUnit(0.1, 60, 'ft'), '0.3 ft', 'feet in feet, never inches');
  assert.equal(inUnit(3.6576, 60, 'ft'), '12 ft');
  assert.equal(inUnit(0.25, 60, 'm'), '0.25 m');
  assert.equal(inUnit(0.5, 60, 'lights'), '30 lights');
  assert.equal(others(3, 60, 'ft'), '3 m · 180 lights');
});

test('fraction places a value along the track, clamped', () => {
  assert.equal(fraction(50, 0, 100), 0.5);
  assert.equal(fraction(-5, 0, 100), 0);
  assert.equal(fraction(105, 0, 100), 1);
  assert.equal(fraction(1, 1, 1), 0, 'an empty range');
  assert.equal(fraction(Number.NaN, 0, 1), 0);
});

test('a plain slider fills from its start; a signed one from zero to the thumb', () => {
  assert.deepEqual(filled(80, 0, 100, false), { lo: 0, hi: 0.8, zero: 0 });
  assert.deepEqual(filled(1, -2, 2, true), { lo: 0.5, hi: 0.75, zero: 0.5 });
  assert.deepEqual(filled(-2, -2, 2, true), { lo: 0, hi: 0.5, zero: 0.5 });
  assert.deepEqual(filled(0, -2, 2, true), { lo: 0.5, hi: 0.5, zero: 0.5 }, 'stopped fills nothing');
});

test('shiftStep: Shift and an arrow is a tenth of the range, clamped; anything else is not (review 1, S2)', () => {
  const k = (key: string, mods: Partial<{ shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean }> = {}) => ({ key, shiftKey: true, ctrlKey: false, altKey: false, metaKey: false, ...mods });
  assert.equal(shiftStep(k('ArrowLeft'), 55, 0, 100), 45);
  assert.equal(shiftStep(k('ArrowDown'), 55, 0, 100), 45);
  assert.equal(shiftStep(k('ArrowRight'), 55, 0, 100), 65);
  assert.equal(shiftStep(k('ArrowUp'), 95, 0, 100), 100, 'clamped');
  assert.equal(shiftStep(k('ArrowLeft'), 4, 0, 100), 0, 'clamped');
  assert.equal(shiftStep(k('ArrowLeft', { shiftKey: false }), 55, 0, 100), null, 'a plain arrow is the input\'s own step');
  assert.equal(shiftStep(k('ArrowLeft', { ctrlKey: true }), 55, 0, 100), null);
  assert.equal(shiftStep(k('Home'), 55, 0, 100), null);
});
