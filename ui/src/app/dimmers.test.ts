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
test("each zone's line is the server's claim about it, worded: a table (FX1c, PT1; review 1, M1)", () => {
  const strip = (id: string, condition: 'working' | 'not_wired' | 'repair' | 'replace') => ({ id, condition }) as never;
  const site = {
    strips: [strip('a1', 'working'), strip('c1', 'not_wired'), strip('c2', 'not_wired'), strip('d1', 'working'), strip('d2', 'repair'), strip('e1', 'working')],
    zones: [
      { id: 'lit', strips: [0] },
      { id: 'covered', strips: [0] },
      { id: 'unwired', strips: [1, 2] },
      { id: 'partly', strips: [3, 4] },
      { id: 'mixedUnableOnly', strips: [3, 4] },
      { id: 'houseZero', strips: [0] },
      { id: 'lookZero', strips: [0] },
      { id: 'dark', strips: [0] },
      { id: 'silent', strips: [5] },
      { id: 'notMeasured', strips: [0] },
      { id: 'empty', strips: [0] },
      { id: 'noClaim', strips: [0] },
      { id: 'zero', strips: [0] },
    ],
  } as never;
  const states = ['a1', 'c1', 'c2', 'd1', 'd2'].map((id) => ({ id, answers: true })).concat([{ id: 'e1', answers: false }]);
  // What the server counted for each zone (house.zones): on it, showing there, not known there.
  const claim = (zone: string, on: number, showing: number, notKnown = 0) => ({ zone, on, showing, not_known: notKnown });
  const claims = [
    claim('lit', 1, 1),
    claim('covered', 1, 0), // wholly under another look
    claim('unwired', 1, 0),
    claim('partly', 1, 1), // lit on its working strip
    claim('mixedUnableOnly', 1, 0), // the review's case: a look only on the strip that needs repair
    claim('houseZero', 1, 0), // the whole house at 0%
    claim('lookZero', 1, 0), // the look at 0
    claim('dark', 1, 0), // Dark: black sent
    claim('silent', 1, 0, 1), // its working strip does not answer
    claim('notMeasured', 1, 0, 1), // not measured yet, its strips answering
    claim('empty', 0, 0),
    claim('zero', 1, 1),
  ];
  const at = (zone: string, level = 0.8) => ({ zone, name: zone, level, by: null, at: null });
  const names = ['lit', 'covered', 'unwired', 'partly', 'mixedUnableOnly', 'houseZero', 'lookZero', 'dark', 'silent', 'notMeasured', 'empty', 'noClaim'];
  const rows = dimmerRows({ house: { level: 1, by: null, at: null }, zones: [...names.map((z) => at(z)), at('zero', 0)] }, site, claims, states, clock);
  assert.deepEqual(
    rows.map((r) => [r.zone, r.sub, r.mark ?? null, r.off]),
    [
      ['', '', null, false],
      ['lit', '1 look showing', null, false],
      ['covered', 'Nothing showing', null, false],
      ['unwired', 'Not wired yet · 1 look on it', 'not_wired', false],
      ['partly', "1 look showing · 1 strip can't light", null, false],
      ['mixedUnableOnly', "Nothing showing · 1 strip can't light", null, false],
      ['houseZero', 'Nothing showing', null, false],
      ['lookZero', 'Nothing showing', null, false],
      ['dark', 'Nothing showing', null, false],
      ['silent', 'Not known · not answering', 'unanswered', false],
      ['notMeasured', 'Not known yet', 'unanswered', false],
      ['empty', 'Nothing showing', null, false],
      ['noClaim', '', null, false],
      ['zero', 'Off · who set it is not known', null, true],
    ],
  );
  // Never "showing" where the server counted nothing lit, whatever is laid on it.
  for (const r of rows) if (/showing/.test(r.sub) && !/^Nothing/.test(r.sub)) assert.ok(claims.find((c) => c.zone === r.zone)!.showing > 0, r.sub);
});

test('a card says which dimmers under 100% lower its look, and only those covering it (FX1b, P35)', () => {
  const d = { house: { level: 0.61, by: null, at: null }, zones: [{ zone: 'z1', name: 'Porch', level: 0.4, by: null, at: null }, { zone: 'z2', name: 'Shed', level: 0.5, by: null, at: null }] } as never;
  const zones = [{ zone: 'z1', spans: [[0, 9]] as [number, number][] }, { zone: 'z2', spans: [[20, 29]] as [number, number][] }];
  assert.equal(loweredBy([[0, 4]], d, zones), 'Whole house at 61%, Porch at 40%');
  assert.equal(loweredBy([[40, 49]], { house: { level: 1, by: null, at: null }, zones: [] } as never, zones), null, 'all at 100%: nothing said');
});
