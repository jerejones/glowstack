// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { footWords, ON_HOUSE_WORDS as W } from './onhouse.ts';

const at = { name: 'Everything' };
const look = (id: string, pattern: string, show_version?: string) => ({ id, pattern, show_version, place: at });
const base = { show: 'lamp-parade', name: 'Lamp parade', saved: 'v2', gate: null as string | null, looks: [] as ReturnType<typeof look>[], pending: false };

test('the foot says what the house has of the show the editor was opened for (FX4, T1)', () => {
  for (const [name, input, want] of [
    ['not on the house: Put on as the gate says', base, { why: null, busy: false, line: null, takeOff: null }],
    ['not on, the gate holding it', { ...base, gate: 'Save it first' }, { why: 'Save it first', busy: false, line: null, takeOff: null }],
    ['on the house as saved: no second copy, the line, Take it off', { ...base, looks: [look('l1', 'lamp-parade', 'v2')] }, { why: W.already('Lamp parade'), busy: false, line: W.on('Lamp parade', 'Everything'), takeOff: 'l1' }],
    ['on in another saved version: Put on returns, the line says "different", never which is older', { ...base, looks: [look('l1', 'lamp-parade', 'v1')] }, { why: null, busy: false, line: W.different('Lamp parade', 'Everything'), takeOff: 'l1' }],
    // Review 1, M3: saved v1 and put it on; changed and saved v2; a second screen put v2 on in v1's place; the library's
    // Undo took this screen's save back to v1, this screen keeping v2's changes unsaved. The house has the newer one.
    ['the house newer than the library, this screen\'s changes not saved', { ...base, saved: 'v1', unsaved: true, looks: [look('l1', 'lamp-parade', 'v2')] }, { why: null, busy: false, line: W.different('Lamp parade', 'Everything', true), takeOff: 'l1' }],
    ['the same, its changes thrown away: the pictures the version saved now', { ...base, saved: 'v1', unsaved: false, looks: [look('l1', 'lamp-parade', 'v2')] }, { why: null, busy: false, line: W.different('Lamp parade', 'Everything', false), takeOff: 'l1' }],
    ['on as saved, with changes here not saved: the pictures are those changes', { ...base, unsaved: true, looks: [look('l1', 'lamp-parade', 'v2')] }, { why: W.already('Lamp parade'), busy: false, line: W.on('Lamp parade', 'Everything', true), takeOff: 'l1' }],
    ['another show on the house, or a look of the same name that plays no show: nothing', { ...base, looks: [look('l1', 'kite-fair', 'v2'), look('l2', 'lamp-parade')] }, { why: null, busy: false, line: null, takeOff: null }],
    ['unanswered: busy, never pressed again', { ...base, pending: true }, { why: null, busy: true, line: null, takeOff: null }],
    ['a new show (never saved), something on the house of that id in some version', { ...base, saved: null, looks: [look('l1', 'lamp-parade', 'v1')], gate: 'Save it first' }, { why: 'Save it first', busy: false, line: W.different('Lamp parade', 'Everything'), takeOff: 'l1' }],
  ] as const) {
    assert.deepEqual(footWords(input as Parameters<typeof footWords>[0]), want, name);
  }
});

test('no line says which saved version is older: only "different" (review 1, M3)', () => {
  for (const unsaved of [false, true]) assert.ok(!/before|earlier|older|newer|new one/.test(W.different('Lamp parade', 'Everything', unsaved)));
});
