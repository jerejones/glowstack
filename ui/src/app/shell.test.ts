// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseShell, DESKTOP_MIN, DESKTOP_MIN_HEIGHT, DESKTOP_QUERY, isPhone } from './shell.ts';

test('a phone below 900 px wide or 560 px tall, a desk from there', () => {
  assert.equal(DESKTOP_MIN, 900);
  assert.equal(DESKTOP_MIN_HEIGHT, 560);
  assert.equal(DESKTOP_QUERY, '(min-width: 900px) and (min-height: 560px)');
  for (const w of [320, 390, 768, 899]) assert.equal(chooseShell(w, 800), 'phone', `${w} px`);
  for (const w of [900, 1024, 1280, 2560]) assert.equal(chooseShell(w, 800), 'desktop', `${w} px`);
  assert.equal(chooseShell(1440, 559), 'phone', 'a short window');
  assert.equal(chooseShell(1440, 560), 'desktop');
});

test('a phone turned sideways stays a phone (decision 6)', () => {
  const phone = { touch: true, shortSide: 430 };
  assert.equal(chooseShell(932, 900, phone), 'phone', 'a large phone on its side');
  assert.equal(chooseShell(599, 900, { touch: true, shortSide: 599 }), 'phone');
  // A tablet's short side is 600 or more: the window decides, as for a desk.
  assert.equal(chooseShell(1024, 768, { touch: true, shortSide: 768 }), 'desktop');
  assert.equal(chooseShell(768, 1024, { touch: true, shortSide: 768 }), 'phone');
  // A mouse never makes a phone, however small the screen.
  assert.equal(chooseShell(1024, 768, { touch: false, shortSide: 500 }), 'desktop');
  assert.equal(isPhone(undefined), false);
});
