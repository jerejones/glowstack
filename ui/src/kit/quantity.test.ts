// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readAngle, readDensity, readDuration, readFraction, readLength, readNumber, readRate, readSpeed, split, writeDuration, writeLength } from './quantity.ts';

const near = (a: number | null | undefined, b: number) => assert.ok(a !== null && a !== undefined && Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test('a number and its unit are split as the engine splits them', () => {
  assert.deepEqual(split('1/60 m'), { num: '1/60', unit: 'm' });
  assert.deepEqual(split('20px'), { num: '20', unit: 'px' });
  assert.deepEqual(split('2 /s'), { num: '2', unit: '/s' });
  assert.deepEqual(split('2/s'), { num: '2', unit: '/s' });
  assert.deepEqual(split('1e-3 m'), { num: '1e-3', unit: 'm' });
  assert.deepEqual(split('0.5 /m/s'), { num: '0.5', unit: '/m/s' });
});

test('lengths, in meters, keeping the form they came in', () => {
  assert.deepEqual(readLength('0.5 m', 60), { meters: 0.5, px: false, measure: '' });
  assert.deepEqual(readLength('25 cm physical', 60), { meters: 0.25, px: false, measure: 'physical' });
  near(readLength('12 px', 60)?.meters, 0.2);
  assert.equal(readLength('12 px', 60)?.px, true);
  near(readLength('3 ft', 60)?.meters, 0.9144);
  assert.deepEqual(readLength(0, 60), { meters: 0, px: false, measure: '' });
  assert.deepEqual(readLength('0', 60), { meters: 0, px: false, measure: '' });
  near(readLength({ value: '1 m', measure: 'physical' }, 60)?.meters, 1);
  assert.equal(readLength('3 parsecs', 60), null);
  assert.equal(readLength('2', 60), null, 'a bare number other than 0 has no unit');
  assert.equal(writeLength(0.3, 60, { px: true, measure: '' }), '18 px');
  assert.equal(writeLength(0.25, 60, { px: false, measure: 'physical' }), '0.25 m physical');
  assert.equal(writeLength(1.23456, 60), '1.235 m');
});

test('speeds, durations, rates, densities', () => {
  near(readSpeed('0.02 m/s', 60), 0.02);
  near(readSpeed('-3 ft/min', 60), (-3 * 0.3048) / 60);
  near(readSpeed('1 px/8s', 60), 1 / 8 / 60);
  near(readSpeed('0 m/s', 60), 0);
  assert.equal(readSpeed('fast', 60), null);
  near(readDuration('250 ms'), 0.25);
  near(readDuration('5 s'), 5);
  near(readDuration('2 min'), 120);
  near(readDuration('1m30s'), 90);
  assert.equal(readDuration('-1 s'), null);
  assert.equal(writeDuration(0.25), '250 ms');
  assert.equal(writeDuration(2), '2 s');
  assert.equal(writeDuration(0), '0 s');
  near(readRate('2 /s'), 2);
  near(readRate('30 /min'), 0.5);
  near(readDensity('0.5 /m/s', 60), 0.5);
  near(readDensity('1 /px/s', 60), 60);
  near(readDensity('6 /m/s', 60), 6);
});

test('angles, fractions, numbers', () => {
  near(readAngle('90 deg'), 90);
  near(readAngle('0.25 turn'), 90);
  near(readAngle(45), 45);
  near(readFraction(0.4), 0.4);
  near(readFraction('40%'), 0.4);
  assert.equal(readFraction(1.4), null);
  near(readNumber('1/4'), 0.25);
  near(readNumber(3), 3);
  assert.equal(readNumber('x'), null);
});
