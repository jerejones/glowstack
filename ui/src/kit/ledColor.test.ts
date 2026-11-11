// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { colorName, colorWords, formatLed, fromWheel, hueName, onScreen, parseLed, toWheel, usesWhite, warmPercent, withWarm } from './ledColor.ts';

test('colors as the engine writes them', () => {
  assert.deepEqual(parseLed('#ff5a00'), { rgb: [255, 90, 0], w: null });
  assert.deepEqual(parseLed('#ff5a00/20'), { rgb: [255, 90, 0], w: 32 });
  assert.deepEqual(parseLed('#FF5A0020'), { rgb: [255, 90, 0], w: 32 });
  assert.deepEqual(parseLed('#f00'), { rgb: [255, 0, 0], w: null });
  assert.equal(parseLed('red'), null);
  assert.equal(parseLed('#ff5a00/2'), null);
  assert.equal(parseLed(12), null);
  assert.equal(formatLed({ rgb: [255, 90, 0], w: 32 }), '#ff5a00/20');
  assert.equal(formatLed({ rgb: [255, 90, 0], w: 0 }), '#ff5a00', '0% warm white leaves the white LED to the look');
  assert.equal(formatLed({ rgb: [255, 90, 0], w: null }), '#ff5a00');
});

test('warm white is an amount of the white LED, said in percent', () => {
  const red = parseLed('#ff0000')!;
  assert.equal(warmPercent(red), 0);
  assert.equal(usesWhite(red), false);
  const warm = withWarm(red, 10);
  assert.equal(formatLed(warm), '#ff0000/1a');
  assert.equal(warmPercent(warm), 10);
  assert.equal(usesWhite(warm), true);
  assert.equal(withWarm(warm, 0).w, null);
  assert.deepEqual(onScreen({ rgb: [0, 0, 0], w: 255 }), [255, 217, 168], 'the white LED alone is the warm ivory');
});

test('the wheel: red at the top, going clockwise; the middle is white', () => {
  assert.deepEqual(fromWheel({ hue: 0, sat: 1 }), [255, 0, 0]);
  assert.deepEqual(fromWheel({ hue: 120, sat: 1 }), [0, 255, 0]);
  assert.deepEqual(fromWheel({ hue: 240, sat: 1 }), [0, 0, 255]);
  assert.deepEqual(fromWheel({ hue: 77, sat: 0 }), [255, 255, 255]);
  for (const hue of [0, 30, 90, 200, 300]) {
    for (const sat of [0.25, 0.5, 1]) {
      const back = toWheel(fromWheel({ hue, sat }));
      assert.ok(Math.abs(back.hue - hue) < 1.5, `hue ${hue} came back ${back.hue}`);
      assert.ok(Math.abs(back.sat - sat) < 0.01, `sat ${sat} came back ${back.sat}`);
    }
  }
  assert.equal(toWheel([128, 0, 0]).sat, 1, 'brightness is dropped: the wheel has none');
});

test('naming a color: the hue, then how pale', () => {
  assert.equal(hueName(0), 'red');
  assert.equal(hueName(359), 'red');
  assert.equal(hueName(30), 'orange');
  assert.equal(hueName(55), 'yellow');
  assert.equal(hueName(120), 'green');
  assert.equal(hueName(230), 'blue');
  assert.equal(hueName(270), 'purple');
  assert.equal(colorName([255, 0, 0]), 'Red');
  assert.equal(colorName(fromWheel({ hue: 0, sat: 0.6 })), 'Red, a little pale');
  assert.equal(colorName(fromWheel({ hue: 30, sat: 0.3 })), 'Pale orange');
  assert.equal(colorName(fromWheel({ hue: 30, sat: 0.05 })), 'White');
  assert.equal(colorName([255, 255, 255]), 'White');
  assert.equal(colorName([60, 0, 0]), 'Dark red');
  assert.equal(colorName([0, 0, 0]), 'Dark');
  assert.equal(colorName([40, 40, 40]), 'Gray');
});

test('a color in words: its name, then the white LED', () => {
  const swatches = [{ value: '#ff0000', name: 'Red' }, { value: '#000000/ff', name: 'Warm white' }];
  assert.equal(colorWords(parseLed('#ff0000/1a')!, swatches), 'Red + 10% warm white');
  assert.equal(colorWords(parseLed('#ff0000')!, swatches), 'Red');
  assert.equal(colorWords(parseLed('#000000/ff')!, swatches), 'Warm white');
  assert.equal(colorWords(parseLed('#000000/80')!), '50% warm white');
  assert.equal(colorWords(parseLed('#000000')!), 'Dark');
  assert.equal(colorWords(parseLed('#ffd2b0')!), 'Pale orange');
});
