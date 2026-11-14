// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afterTakeOff } from './tookOff.ts';

// A take-off's answer lets the row go only while the address still names the look it took off (review 1, S3).
test('afterTakeOff: the row let go only while the address names the look taken off', () => {
  const done = { kind: 'done', reply: { ids: [] } } as never;
  const table: [string, Parameters<typeof afterTakeOff>, { line?: string; letGo: boolean }][] = [
    ['off the house, its row still chosen: let go', ['a', null, done, { chosen: 'a', menuOpen: false }, 'u'], { letGo: true }],
    ['answered late, another row chosen since: the newer choice stays', ['a', null, done, { chosen: 'b', menuOpen: false }, 'u'], { letGo: false }],
    ['answered late, the row let go and nothing chosen since: nothing to let go', ['a', null, done, { chosen: null, menuOpen: false }, 'u'], { letGo: false }],
    ['off one place: it stays on the house, and chosen', ['a', 'porch', done, { chosen: 'a', menuOpen: false }, 'u'], { letGo: false }],
    ['a menu open since: left open', ['a', null, done, { chosen: 'a', menuOpen: true }, 'u'], { letGo: false }],
    ['refused: its words', ['a', null, { kind: 'refused', code: 'x', text: 'No.', fix: 'Try again.' }, { chosen: 'a', menuOpen: false }, 'u'], { line: 'No. Try again.', letGo: false }],
    ['unconfirmed: the unconfirmed line', ['a', null, { kind: 'unconfirmed' }, { chosen: 'a', menuOpen: false }, 'u'], { line: 'u', letGo: false }],
  ];
  for (const [what, args, want] of table) assert.deepEqual(afterTakeOff(...args), want, what);
});

// Review 2, S1: off one place, with this screen's change to the look waiting there only, the change is let go of
// (the server's trimEdit, its reply's dropped) and the person is told; the row stays chosen.
test('afterTakeOff: the change waiting, let go of, is said', () => {
  const dropped = { kind: 'done', reply: { ids: [], dropped: true } } as never;
  const names = { look: 'Northern veil', place: (id: string) => ({ 'shed-eave': 'Shed eave' })[id] ?? id };
  assert.deepEqual(afterTakeOff('a', 'shed-eave', dropped, { chosen: 'a', menuOpen: false }, 'u', names), {
    note: 'Northern veil is off Shed eave. The change to it waiting here was on Shed eave only, so it was let go of; what else waits here is kept.',
    letGo: false,
  });
  const kept = { kind: 'done', reply: { ids: [] } } as never;
  assert.deepEqual(afterTakeOff('a', 'shed-eave', kept, { chosen: 'a', menuOpen: false }, 'u', names), { letGo: false }, 'nothing let go of: nothing said');
});
