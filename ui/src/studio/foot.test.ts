// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { footOf, type Foot, type FootFacts } from './foot.ts';

const facts = (f: Partial<FootFacts>): FootFacts => ({ waiting: 0, pending: false, onHouse: false, put: 'idle', held: false, dark: false, barLeftover: false, ...f });
const none: Foot = { note: null, sends: 'none', add: false, notice: null, dark: false, barLeftover: false, takeOff: false, discard: false, putOn: false, putOnHeld: false };

test('FX2d, SC6: the foot holds each thing once, by its state', () => {
  const rows: [string, Partial<FootFacts>, Partial<Foot>][] = [
    // A look that is on, nothing waiting: the one line, and Take off.
    ['a look that is on, nothing waiting', { onHouse: true }, { note: 'triedFirstTakeOff', takeOff: true }],
    // One thing waiting: its one line with Add a look, Take off above the buttons, Discard and Put on.
    ['a look that is on, a change waiting', { onHouse: true, waiting: 1 }, { sends: 'one', add: true, takeOff: true, discard: true, putOn: true }],
    ['several waiting', { onHouse: true, waiting: 3 }, { sends: 'list', add: true, takeOff: true, discard: true, putOn: true }],
    ['a new look', { waiting: 1 }, { sends: 'one', add: true, discard: true, putOn: true }],
    ['a new look with another added', { waiting: 2 }, { sends: 'list', add: true, discard: true, putOn: true }],
    ['Put on unanswered', { waiting: 1, put: 'putting', held: true }, { sends: 'one', add: true, discard: true, putOn: true, putOnHeld: true }],
    ['Put on refused (with or without a fix: the notice says it)', { waiting: 1, put: 'refused' }, { sends: 'one', add: true, notice: 'refused', discard: true, putOn: true }],
    ['not on after a check', { waiting: 1, put: 'notOn' }, { sends: 'one', add: true, notice: 'notOn', discard: true, putOn: true }],
    ['someone else holding it (an end unanswered)', { waiting: 1, held: true }, { sends: 'one', add: true, discard: true, putOn: true, putOnHeld: true }],
    ['a dimmer at zero would keep it dark', { waiting: 1, dark: true }, { sends: 'one', add: true, dark: true, discard: true, putOn: true }],
    ["the bar's look left behind", { waiting: 1, barLeftover: true }, { sends: 'one', add: true, barLeftover: true, discard: true, putOn: true }],
    // A first change unanswered and nothing yet to put on (review 5, S1): Discard alone, never Put on, and no line.
    ['a first change unanswered', { onHouse: true, pending: true }, { takeOff: true, discard: true }],
    ['a new look, nothing yet', {}, { note: 'triedFirst' }],
    // What Put on came to is said only while something waits (it ends with what it was about).
    ['a refusal with nothing left waiting', { put: 'refused' }, { note: 'triedFirst' }],
  ];
  for (const [what, f, want] of rows) assert.deepEqual(footOf(facts(f)), { ...none, ...want }, what);
});
