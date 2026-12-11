// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { current, whyOf } from './claim.ts';
import type { Why as WireWhy } from '../api/types.gen.ts';
import type { Why } from '../api/model.ts';

const why = (version: string) => ({ version, shows: 'all', says: 'It isn’t dark: all of its lights are lit.' }) as unknown as Why;

test('a claim about light is shown only while it is for the house as it is now (WP4 review 2, R1 and R2)', () => {
  const got = { query: 'place=porch', claim: { kind: 'ok', why: why('1.4.2') } as const };
  assert.equal(current(got, 'place=porch', '1.4.2').kind, 'ok');
  // The house changed (a setting, a dimmer, a fix): the answer from before it is not shown, whatever it said.
  assert.deepEqual(current(got, 'place=porch', '1.5.2'), { kind: 'checking' });
  // Another place asked about: nothing of the last one's answer.
  assert.deepEqual(current(got, 'place=yard', '1.4.2'), { kind: 'checking' });
  // Not asked yet.
  assert.deepEqual(current(null, 'place=porch', '1.4.2'), { kind: 'checking' });
  // A failure or a gone look is what it is.
  assert.deepEqual(current({ query: 'look=7', claim: { kind: 'gone' } }, 'look=7', '1.5.2'), { kind: 'gone' });
});

const wire = (w: Partial<WireWhy>): WireWhy => ({
  subject: 'layer', id: 'L1', lights: 10, showing: [], dark: 0, dead: 0, unwired: 0, dimmer: 1, power_scale: 1,
  controllers: [{ id: 'shed', reachable: true, sending: true }], reasons: [], known: true, ...w,
});

test('a look under another shows only where it is seen, and its path breaks at the look', () => {
  const w = whyOf(wire({ showing: [{ id: 'L2', name: 'Top', lights: 10 }] }), 'look', '1', { name: 'Warm' });
  assert.deepEqual([w.name, w.shows, w.lit, w.steps?.[w.first]?.step, w.steps?.[w.first]?.cause], ['Warm', 'none', 0, 'look', 'covered']);
  const part = whyOf(wire({ showing: [{ id: 'L2', lights: 4 }, { id: 'L1', name: 'Warm', lights: 6 }] }), 'look', '1');
  assert.deepEqual([part.name, part.shows, part.lit], ['Warm', 'part', 6]);
});

test('a dimmer at 0% darkens it all, and its step raises the dimmers at 0', () => {
  const dimmers = { house: { level: 1, by: null, at: null }, zones: [{ zone: 'porch', name: 'Porch', level: 0, by: null, at: null }, { zone: 'yard', name: 'Yard', level: 0.5, by: null, at: null }] };
  const w = whyOf(wire({ subject: 'zone', id: 'porch', showing: [{ id: 'L1', lights: 10 }], dimmer: 0 }), 'place', '1', { name: 'Porch', dimmers });
  assert.deepEqual([w.shows, w.lit], ['none', 0]);
  const st = w.steps?.[w.first];
  assert.equal(st?.step, 'dimmers');
  assert.deepEqual(st?.fix?.raises, [{ zone: 'porch', name: 'Porch', from: 0, to: 1 }]);
  // The same look with the dimmer up is all lit, and nothing stops it.
  const up = whyOf(wire({ subject: 'zone', id: 'porch', showing: [{ id: 'L1', lights: 10 }] }), 'place', '1');
  assert.deepEqual([up.shows, up.first], ['all', -1]);
});

test('one light is named as a light, and a dead one is dark for its strip', () => {
  const w = whyOf(wire({ subject: 'light', id: '42', lights: 1, showing: [{ id: 'L1', lights: 1 }], dead: 1 }), 'light', '1');
  assert.deepEqual([w.name, w.shows, w.lit, w.steps?.[w.first]?.step, w.steps?.[w.first]?.cause], ['Light 42', 'none', 0, 'strips', 'repair']);
});
