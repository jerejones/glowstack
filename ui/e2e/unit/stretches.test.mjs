// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The rendered summer read's oracle (stretches.mjs), with FX3c review 2's controls: the matched June split passes;
// a reply with a stretch left out, shifted dates, and a page looking from the day before (before noon) each do not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, drawnStretches, mustDraw, sameStretches } from '../stretches.mjs';

const why = 'sunset is not before 8:00 pm';
const june = [{ from: '2026-06-15', to: '2026-09-12', why }, { from: '2027-03-28', to: '2027-06-14', why }];
const drawnJune = `From Jun 15 to Sep 12 ${why}, so it does not run then. From Mar 28, 2027 to Jun 14, 2027 ${why}, so it does not run then.`;

test('the matched June split: drawn as the reply asks', () => {
  assert.equal(sameStretches(drawnStretches(drawnJune, '2026-06-15'), mustDraw(june, '2026-06-15')), null);
});

test('a reply with a stretch left out does not pass: the page drew both, the reply asks for one', () => {
  assert.notEqual(sameStretches(drawnStretches(drawnJune, '2026-06-15'), mustDraw(june.slice(0, 1), '2026-06-15')), null);
  // And a page that drew one stretch of a two-stretch reply is caught the other way round.
  assert.notEqual(sameStretches(drawnStretches(`From Jun 15 to Sep 12 ${why}, so it does not run then.`, '2026-06-15'), mustDraw(june, '2026-06-15')), null);
});

test('shifted dates do not pass, whatever their lengths', () => {
  const shifted = `From Jun 16 to Sep 13 ${why}, so it does not run then. From Mar 29, 2027 to Jun 15, 2027 ${why}, so it does not run then.`;
  assert.notEqual(sameStretches(drawnStretches(shifted, '2026-06-15'), mustDraw(june, '2026-06-15')), null);
});

test('looking from the day before (before noon, the page on the night that began then): the reply’s last date is past the year, so nothing is drawn', () => {
  assert.equal(mustDraw(june, '2026-06-14'), null);
  assert.equal(addDays('2026-06-14', 364), '2027-06-13');
});

test('across the year’s turn: a stretch in the next year is read with its years, one with none in the year looked from', () => {
  assert.deepEqual(drawnStretches(`From Dec 20, 2026 to Jan 4, 2027 ${why}, so it does not run then.`, '2026-11-14'), [{ from: '2026-12-20', to: '2027-01-04', why }]);
  assert.throws(() => drawnStretches('It runs on every day it is set for.', '2026-11-14'));
});
