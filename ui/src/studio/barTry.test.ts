// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { barGate, desired, finishes, NONE, type GateIn } from './barTry.ts';
import { barModel, namesOf } from './bar.ts';

const SITE = {
  everything: 'everything',
  places: [
    { id: 'everything', name: 'Everything', everything: true, spans: [[0, 999]], lights: 1000 },
    { id: 'shed', name: 'Shed', spans: [[0, 199]], lights: 200 },
    { id: 'shed-eave', name: 'Shed eave', spans: [[0, 99]], lights: 100 },
    { id: 'loft-eave', name: 'Loft eave', spans: [[100, 199]], lights: 100 },
    { id: 'porch', name: 'Porch', spans: [[200, 299]], lights: 100 },
  ],
  groups: [],
  zones: [{ id: 'porch', place: 'porch', name: 'Porch' }],
} as unknown as Parameters<typeof namesOf>[0];
const NAMES = namesOf(SITE, [{ id: 'hearth-glow', name: 'Hearth glow', favorite: false }], [{ id: 'busy-03', name: 'Hearth glow', spans: [[0, 99]] }], null);
const NOW = new Date(2026, 10, 14, 21, 0, 0);
const want = (text: string, pick: number | null = null) => desired(barModel({ text, pins: [], caret: text.length, pick }, NAMES).result, NOW);

test('desired: a look to put on is tried on whole; anything else wants none', () => {
  assert.deepEqual(want('hearth on porch for 10 min at 60%'), { look: 'hearth-glow', place: { targets: ['porch'], except: [] }, settings: { brightness: 0.6 }, lifetime: { for: '10 min' } });
  assert.deepEqual(want('porch white until 10pm'), { quick: 'white', place: { targets: ['porch'], except: [] }, lifetime: { until: new Date(2026, 10, 14, 22, 0, 0).toISOString() } });
  assert.deepEqual(want('hearth'), { look: 'hearth-glow', place: { targets: ['everything'], except: [] } }, 'no place: Everything');
  // A tie tries on its highlighted candidate.
  assert.deepEqual(want('hearth on eave').place, { targets: ['shed-eave'], except: [] });
  assert.deepEqual(want('hearth on eave', 1).place, { targets: ['loft-eave'], except: [] });
  for (const none of ['', 'porch', 'purpel', 'take off hearth', 'dim house to 40%', 'undo', 'hearth at 150%']) assert.deepEqual(want(none), NONE, none);
});

test('desired: a set chosen on the house (FX7) is what a look with no place typed is tried on, whole', () => {
  const set = { targets: ['porch', 'shed-eave'], except: ['run:porch-step'] };
  const names = namesOf(SITE, [{ id: 'hearth-glow', name: 'Hearth glow', favorite: false }], [], set, 'Porch, Shed eave, except Porch step', [[0, 99], [200, 289]]);
  const r = desired(barModel({ text: 'hearth', pins: [], caret: 6, pick: null }, names).result, NOW);
  assert.deepEqual(r, { look: 'hearth-glow', place: set });
  // A place typed is one place, as before.
  assert.deepEqual(desired(barModel({ text: 'hearth on porch', pins: [], caret: 15, pick: null }, names).result, NOW).place, { targets: ['porch'], except: [] });
});

const OPEN: GateIn = { resolved: true, newest: 7, slot: 7, idle: true, pending: false, putting: false, live: true, failed: null };

test('the gate: one row per condition that keeps Enter from putting on', () => {
  assert.deepEqual(barGate(OPEN), { ok: true });
  const rows: [string, Partial<GateIn>, string | null][] = [
    ['the reading is not a resolved look', { resolved: false }, null],
    ['the link is not live', { live: false }, null],
    ['the set was refused, lost, or could not be tried on', { failed: 'There is no look x.' }, 'There is no look x.'],
    ['a Put on is unanswered', { putting: true }, null],
    ['a change to what is waiting is unanswered', { pending: true }, null],
    ['the bar has a step waiting or in flight', { idle: false }, null],
    ['the slot was written by an older press', { slot: 6 }, null],
    ['the slot is empty (an older clear removed it)', { slot: null }, null],
    ['nothing pressed yet', { newest: 0, slot: 0 }, null],
  ];
  for (const [name, change, why] of rows) assert.deepEqual(barGate({ ...OPEN, ...change }), { ok: false, why }, name);
});

test('review 2, M1: an answer finishes only the opening that pressed it', () => {
  assert.equal(finishes(3, { open: true, opening: 3 }), true, 'the same opening, still open');
  assert.equal(finishes(3, { open: true, opening: 4 }), false, 'closed and opened again since: new work, left alone');
  assert.equal(finishes(3, { open: false, opening: 3 }), false, 'closed since');
});
