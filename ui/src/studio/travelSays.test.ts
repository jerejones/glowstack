// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { motionLine, travelSays, type TravelWords } from './travelSays.ts';
import { motionOf } from '../kit/travels.ts';

const W: TravelWords = { movedByHand: 'Moved by hand', movedScreenOnly: 'This screen only', movedOnHouse: 'On the house now', placeOwn: "The place's own", gone: (id) => `${id}, deleted` };
const none = { saved: null, moved: false, gone: '' };
const saved = { ...none, saved: { id: 'ripple', name: 'Ripple', def: {} } };
const moved = { ...none, moved: true };

// S2, S4, S40: "this screen only" is said of a moved travel only while the look is this screen's try-on; once it is
// on the house the panel says so, plainly, and Save keeps the travel in the library (no item to name). The moved state
// is said once (the token), where it is once (the line under it); a token that is not moved says what it follows.
test('a moved travel is this screen only while tried, on the house after Put on, and Save is offered in both (S2, S4)', () => {
  const rows: [string, Parameters<typeof travelSays>[0], boolean, ReturnType<typeof travelSays>][] = [
    ['tried, moved', moved, true, { name: 'Moved by hand', follows: false, where: { words: 'This screen only', tone: 'screen' }, save: 'item' }],
    ['on the house, moved', moved, false, { name: 'Moved by hand', follows: false, where: { words: 'On the house now', tone: 'plain' }, save: 'library' }],
    ['saved', saved, false, { name: 'Ripple', follows: true, where: null, save: null }],
    ['saved, tried', saved, true, { name: 'Ripple', follows: true, where: null, save: null }],
    ['deleted', { ...none, gone: 'drift' }, true, { name: 'drift, deleted', follows: true, where: null, save: null }],
    ['the place’s own', none, false, { name: "The place's own", follows: true, where: null, save: null }],
  ];
  for (const [name, t, tried, want] of rows) assert.deepEqual(travelSays(t, tried, W), want, name);
});

// S25: each kind of travel says in a line how it moves, with the point it starts or spreads from when it names one.
test('each travel says how it moves (S25)', () => {
  const rows: [string, Record<string, unknown> | null, string][] = [
    ['flow', { origin: 'gate-w' }, 'Along the roofline, from Gate w'],
    ['flow', null, 'Along the roofline, from its start'],
    ['axis', null, 'Sweeps across the property in one direction'],
    ['radial', { center: 'shed-se' }, 'Spreads out in rings from Shed se'],
    ['radial', { center: [1, 2] }, 'Spreads out in rings from a point'],
    ['angular', null, 'Turns around a center, like a clock hand'],
    ['route', null, 'Along a drawn route, strip after strip'],
    ['index', null, 'In the order the lights are wired'],
    ['plan', null, 'Across the plan’s drawing, in its own order'],
    ['local', null, 'Each strip by itself, from its own start'],
  ];
  const name = (id: string) => id.charAt(0).toUpperCase() + id.slice(1).replace(/-/g, ' ');
  for (const [kind, def, want] of rows) assert.equal(motionOf(kind, def, name), want, kind);
});

test('FX2b, SB19: beside the token, how the travel moves; moved by hand, what was moved first', () => {
  assert.equal(motionLine('radial', 'Spreads out in rings from a point', false), 'Spreads out in rings from a point');
  assert.equal(motionLine('radial', 'Spreads out in rings from a point', true), 'Where it spreads from moved by hand. Spreads out in rings from a point');
  assert.equal(motionLine('axis', 'Sweeps across the property in one direction', true), 'Its direction moved by hand. Sweeps across the property in one direction');
  assert.equal(motionLine('local', 'Each strip by itself, from its own start', true), 'Each strip by itself, from its own start', 'a kind no hand moves says only how it moves');
});
