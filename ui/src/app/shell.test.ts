// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseShell, DESKTOP_MIN, DESKTOP_QUERY, readOverride } from './shell.ts';

test('the phone shell below 900 px, the desktop from 900 px', () => {
  assert.equal(DESKTOP_MIN, 900);
  assert.equal(DESKTOP_QUERY, '(min-width: 900px)');
  for (const w of [320, 390, 768, 899]) assert.equal(chooseShell(w, null), 'phone', `${w} px`);
  for (const w of [900, 1024, 1279, 1280, 1440, 2560]) assert.equal(chooseShell(w, null), 'desktop', `${w} px`);
});

test('?shell= overrides the width', () => {
  assert.equal(chooseShell(1440, 'phone'), 'phone');
  assert.equal(chooseShell(390, 'desktop'), 'desktop');
  assert.equal(readOverride('?shell=phone'), 'phone');
  assert.equal(readOverride('?x=1&shell=desktop'), 'desktop');
  assert.equal(readOverride('?shell=auto'), null, 'auto clears it');
  assert.equal(readOverride(''), undefined, 'no word on it');
  assert.equal(readOverride('?shell=tablet'), undefined, 'an unknown shell is no word on it');
});
