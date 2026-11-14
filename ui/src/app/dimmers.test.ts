// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dimmerRows, loweredBy, offLine } from './dimmers.ts';

// The clock reads the line's own moment, in UTC; anything else is a wrong argument.
const clock = (ms: number) => (ms === Date.parse('2031-02-04T20:17:00Z') ? '8:17 pm' : `not the line's moment: ${ms}`);

test('a dimmer at 0% says who set it and when, or that it is not known', () => {
  assert.equal(offLine({ by: { kind: 'automation', label: 'Home Assistant' }, at: '2031-02-04T20:17:00Z' }, clock), 'Off · by Home Assistant, 8:17 pm');
  assert.equal(offLine({ by: null, at: null }, clock), 'Off · who set it is not known');
  assert.equal(offLine({ by: { kind: 'cli', label: 'Command line' }, at: null }, clock), 'Off · by Command line');
});

test('rows: the whole house, then each zone with the looks showing in it', () => {
  const rows = dimmerRows(
    {
      house: { level: 1, by: null, at: null },
      zones: [
        { zone: 'porch', name: 'Porch', level: 0.7, by: null, at: null },
        { zone: 'shed', name: 'Shed', level: 0, by: null, at: null },
      ],
    },
    {
      zones: [
        { id: 'porch', name: 'Porch', place: 'porch', strips: [], columns: [] },
        { id: 'shed', name: 'Shed', place: 'shed', strips: [], columns: [] },
      ],
      places: [
        { id: 'porch', name: 'Porch', lights: 10, spans: [[0, 9]], strips: [], partial: [], zones: [] },
        { id: 'shed', name: 'Shed', lights: 10, spans: [[10, 19]], strips: [], partial: [], zones: [] },
      ],
    },
    [
      { showing: 'all', place: { spans: [[0, 4]], targets: [], except: [], name: '', lights: 5 } },
      { showing: 'part', place: { spans: [[0, 19]], targets: [], except: [], name: '', lights: 20 } },
      { showing: 'hidden', place: { spans: [[5, 9]], targets: [], except: [], name: '', lights: 5 } },
    ],
    clock,
  );
  assert.deepEqual(
    rows.map((r) => [r.zone, r.name, r.sub, r.off]),
    [
      ['', 'Whole house', '', false],
      ['porch', 'Porch', '2 looks showing', false],
      ['shed', 'Shed', 'Off · who set it is not known', true],
    ],
  );
});

test('a card says which dimmers under 100% lower its look, and only those covering it (FX1b, P35)', () => {
  const d = { house: { level: 0.61, by: null, at: null }, zones: [{ zone: 'z1', name: 'Porch', level: 0.4, by: null, at: null }, { zone: 'z2', name: 'Shed', level: 0.5, by: null, at: null }] } as never;
  const zones = [{ zone: 'z1', spans: [[0, 9]] as [number, number][] }, { zone: 'z2', spans: [[20, 29]] as [number, number][] }];
  assert.equal(loweredBy([[0, 4]], d, zones), 'Whole house at 61%, Porch at 40%');
  assert.equal(loweredBy([[40, 49]], { house: { level: 1, by: null, at: null }, zones: [] } as never, zones), null, 'all at 100%: nothing said');
});
