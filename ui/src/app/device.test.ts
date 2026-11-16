// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, MAX_NAME, parse, tabsFor, toolsAsked, tryFirstSays } from './device.ts';

test('stored settings: the defaults for anything missing or wrong', () => {
  assert.deepEqual(parse(null), DEFAULTS);
  assert.deepEqual(parse('not json'), DEFAULTS);
  assert.deepEqual(parse('[1]'), DEFAULTS);
  assert.deepEqual(parse('{"tools":false,"name":"Porch tablet","tryFirst":true}'), { tools: false, name: 'Porch tablet', tryFirst: true, leftPanel: true });
  // The studio's left column (FX10): shown unless it was hidden, and kept hidden across a reload.
  assert.equal(parse('{"leftPanel":false}').leftPanel, false);
  assert.equal(parse('{"leftPanel":"no"}').leftPanel, true);
  assert.deepEqual(parse('{"tools":"no","name":3}'), DEFAULTS);
  assert.equal(parse(JSON.stringify({ name: 'x'.repeat(100) })).name.length, MAX_NAME);
});

test('owner tools are on for a new phone; ?tools= turns them off or on', () => {
  assert.equal(DEFAULTS.tools, true);
  assert.equal(toolsAsked('?tools=off'), false);
  assert.equal(toolsAsked('?shell=phone&tools=on'), true);
  assert.equal(toolsAsked(''), undefined);
  assert.equal(toolsAsked('?tools=maybe'), undefined);
});

test('the Workshop\'s tab is in the bar only while owner tools are on (W1; a new phone has them)', () => {
  assert.deepEqual(tabsFor({ tools: true }), ['tonight', 'looks', 'workshop']);
  assert.deepEqual(tabsFor({ tools: false }), ['tonight', 'looks']);
  assert.deepEqual(tabsFor(DEFAULTS), ['tonight', 'looks', 'workshop']);
});

test('"Try changes on screen first" says what each setting does, Off as well as On (FX1c, PT25)', () => {
  assert.equal(tryFirstSays(false), 'Off: changes to a look that is on show on the house as you make them. On, a look’s arrow on Tonight tries it on this screen first, and Put on sends it to the house.');
  assert.equal(tryFirstSays(true), 'On: a look’s arrow on Tonight tries it on this screen first, and Put on sends it to the house. Off, changes to a look that is on show on the house as you make them.');
});
