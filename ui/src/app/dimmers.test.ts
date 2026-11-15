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

// FX1c, PT1: a zone's line says what the server measured for that zone (a look's cells and cover per column of the site)
// and whether its strips can light, never an overlap of places. An invented site: eight strips, one column each; the
// zones below each hold their own strips. A look's cells and cover are per column, in the site's order.
test('each zone\'s line, a table: showing, covered, unable to light, partly unable, not answering, nothing on it, at 0% (FX1c, PT1)', () => {
  const strip = (id: string, condition: 'working' | 'not_wired' | 'repair' | 'replace') => ({ id, condition }) as never;
  const site = {
    strips: [strip('a1', 'working'), strip('b1', 'working'), strip('c1', 'not_wired'), strip('c2', 'not_wired'), strip('d1', 'working'), strip('d2', 'repair'), strip('e1', 'working'), strip('f1', 'working')],
    columns: [0, 1, 2, 3, 4, 5, 6, 7].map((k) => ({ place: `col${k}`, name: `col${k}`, strips: [k] })),
    zones: [
      { id: 'lit', strips: [0] },
      { id: 'covered', strips: [1] },
      { id: 'unwired', strips: [2, 3] },
      { id: 'partly', strips: [4, 5] },
      { id: 'silent', strips: [6] },
      { id: 'empty', strips: [7] },
      { id: 'zero', strips: [0] },
    ],
  } as never;
  const states = ['a1', 'b1', 'c1', 'c2', 'd1', 'd2', 'f1'].map((id) => ({ id, answers: true })).concat([{ id: 'e1', answers: false }]);
  // One look on columns 0 to 6 (not 7), covered all of column 1; another wholly covered everywhere it is (column 1).
  const looks = [
    { cells: ['on', 'on', 'on', 'on', 'on', 'on', 'on', 'off'], covered: ['none', 'all', 'none', 'none', 'none', 'none', 'none', 'none'] },
    { cells: ['off', 'on', 'off', 'off', 'off', 'off', 'off', 'off'], covered: ['none', 'all', 'none', 'none', 'none', 'none', 'none', 'none'] },
  ] as never;
  const at = (zone: string, level = 0.8) => ({ zone, name: zone, level, by: null, at: null });
  const rows = dimmerRows(
    { house: { level: 1, by: null, at: null }, zones: [at('lit'), at('covered'), at('unwired'), at('partly'), at('silent'), at('empty'), at('zero', 0)] },
    site,
    looks,
    states,
    clock,
  );
  assert.deepEqual(
    rows.map((r) => [r.zone, r.sub, r.mark ?? null, r.off]),
    [
      ['', '', null, false],
      ['lit', '1 look showing', null, false],
      ['covered', 'Nothing showing', null, false],
      ['unwired', 'Not wired yet · 1 look on it', 'not_wired', false],
      ['partly', "1 look showing · 1 strip can't light", null, false],
      ['silent', 'Not known · not answering', 'unanswered', false],
      ['empty', 'Nothing showing', null, false],
      ['zero', 'Off · who set it is not known', null, true],
    ],
  );
  // Never "showing" where nothing can light, whatever is laid on it.
  for (const r of rows.filter((x) => x.mark)) assert.ok(!/showing/.test(r.sub), r.sub);
});

test('a card says which dimmers under 100% lower its look, and only those covering it (FX1b, P35)', () => {
  const d = { house: { level: 0.61, by: null, at: null }, zones: [{ zone: 'z1', name: 'Porch', level: 0.4, by: null, at: null }, { zone: 'z2', name: 'Shed', level: 0.5, by: null, at: null }] } as never;
  const zones = [{ zone: 'z1', spans: [[0, 9]] as [number, number][] }, { zone: 'z2', spans: [[20, 29]] as [number, number][] }];
  assert.equal(loweredBy([[0, 4]], d, zones), 'Whole house at 61%, Porch at 40%');
  assert.equal(loweredBy([[40, 49]], { house: { level: 1, by: null, at: null }, zones: [] } as never, zones), null, 'all at 100%: nothing said');
});
