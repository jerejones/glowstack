// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseShell, DESKTOP_MIN, DESKTOP_QUERY, isPhone, keepOverride, OVERRIDE_KEY, readOverride } from './shell.ts';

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

test('a phone turned sideways keeps the phone shell (decision 6)', () => {
  const phone = { touch: true, shortSide: 430 };
  assert.equal(chooseShell(932, null, phone), 'phone', 'a large phone on its side');
  assert.equal(chooseShell(430, null, phone), 'phone', 'upright');
  assert.equal(chooseShell(599, null, { touch: true, shortSide: 599 }), 'phone');
  // A tablet's short side is 600 or more: width decides, as for a desk.
  assert.equal(chooseShell(1024, null, { touch: true, shortSide: 768 }), 'desktop');
  assert.equal(chooseShell(768, null, { touch: true, shortSide: 768 }), 'phone');
  // A mouse never makes a phone, however small the screen.
  assert.equal(chooseShell(1024, null, { touch: false, shortSide: 500 }), 'desktop');
  assert.equal(isPhone(undefined), false);
  // An override still wins.
  assert.equal(chooseShell(932, 'desktop', phone), 'desktop');
});

test('?shell= is kept for the tab\'s session: moving around and a reload keep it, auto forgets it, a refusing storage keeps it until a reload', () => {
  const m = new Map<string, string>();
  const tab = () => ({ getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) });
  assert.equal(keepOverride('', tab), null, 'nothing asked, nothing kept: the width decides');
  assert.equal(keepOverride('?shell=phone', tab), 'phone');
  assert.equal(m.get(OVERRIDE_KEY), 'phone', 'kept for the session');
  assert.equal(keepOverride('', tab), 'phone', 'a reload, or another screen, without ?shell=');
  assert.equal(keepOverride('?shell=tablet', tab), 'phone', 'an unknown shell changes nothing');
  assert.equal(keepOverride('?shell=desktop', tab), 'desktop', 'a new word replaces it');
  assert.equal(keepOverride('', tab), 'desktop');
  assert.equal(keepOverride('?shell=auto', tab), null, 'auto goes back to the width');
  assert.equal(m.has(OVERRIDE_KEY), false, 'and forgets it');
  m.set(OVERRIDE_KEY, 'tablet');
  assert.equal(keepOverride('', tab), null, 'a kept value that is no shell is none');
  const refuses = () => ({ getItem: () => { throw new Error('refused'); }, setItem: () => { throw new Error('refused'); }, removeItem: () => { throw new Error('refused'); } });
  assert.equal(keepOverride('?shell=desktop', refuses), 'desktop', 'storage that refuses: the word asked still counts');
  assert.equal(keepOverride('?shell=auto', refuses), null);
  assert.equal(keepOverride('', refuses), null);
  const none = () => { throw new Error('no storage'); };
  assert.equal(keepOverride('?shell=phone', none), 'phone', 'no storage at all: the same');
});
