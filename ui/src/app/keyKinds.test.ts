// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { houseKinds, kindStrips, placeKinds } from './keyKinds.ts';

test('a place lists only the kinds its own strips draw', () => {
  assert.deepEqual(placeKinds([{ condition: 'working' }, { condition: 'working' }]), ['lit', 'off']);
  assert.deepEqual(placeKinds([{ condition: 'repair', answers: false }]), ['repair', 'unanswered']);
  assert.deepEqual(placeKinds([]), []);
});

test("Tonight's key lists the house's kinds, the commonest first", () => {
  const strips = [{ condition: 'not_wired' as const }, { condition: 'not_wired' as const }, { condition: 'not_wired' as const }, { condition: 'working' as const }, { condition: 'repair' as const, answers: false }];
  assert.deepEqual(houseKinds(strips), ['not_wired', 'lit', 'off', 'repair', 'unanswered']);
});

test('the live condition and answer override the site', () => {
  const site = [
    { id: 'a', condition: 'working' as const },
    { id: 'b', condition: 'working' as const },
  ];
  assert.deepEqual(kindStrips(site, [{ id: 'b', condition: 'replace', answers: false }], [1]), [{ condition: 'replace', answers: false }]);
  assert.deepEqual(kindStrips(site, null), [
    { condition: 'working', answers: null },
    { condition: 'working', answers: null },
  ]);
});
