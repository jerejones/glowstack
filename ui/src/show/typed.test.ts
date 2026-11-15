// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { leave } from './typed.ts';

const parse = (s: string) => (/^\d+(\.\d+)?$/.test(s.trim()) ? Number(s) : null);

test('a typed field, by each way of leaving it (FX4, T3)', () => {
  for (const [name, typed, value, how, want] of [
    ['Enter applies, the text kept marked until the subject has it', '8', 10, 'enter', { apply: 8, typed: '8', bad: false }],
    ['Tab applies', '8', 10, 'tab', { apply: 8, typed: '8', bad: false }],
    ['a click elsewhere applies', '8', 10, 'away', { apply: 8, typed: '8', bad: false }],
    ['the panel going applies, to its own subject, and keeps nothing', '8', 10, 'unmount', { apply: 8, typed: null, bad: false }],
    ['Escape puts back the subject\'s value', '8', 10, 'escape', { apply: null, typed: null, bad: false }],
    ['nothing typed: nothing', null, 10, 'tab', { apply: null, typed: null, bad: false }],
    ['the same value: nothing applied, the subject\'s shown', '10', 10, 'tab', { apply: null, typed: null, bad: false }],
    ['unreadable, left by Tab: said at the field, not applied', 'soon', 10, 'tab', { apply: null, typed: 'soon', bad: true }],
    ['unreadable, the panel going: dropped, never applied', 'soon', 10, 'unmount', { apply: null, typed: null, bad: false }],
  ] as const) {
    assert.deepEqual(leave(typed, value, parse, how), want, name);
  }
});
