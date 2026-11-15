// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alsoLine, conditionLine, conditionShort, darkLine, overLine, raiseList, raiseWords, seconds, timeKey, timeWords, unlit, unwired, unwiredLine } from './tryon.ts';

const clock = () => '11:30 pm';

test('durations as either side writes them', () => {
  assert.equal(seconds('10m'), 600);
  assert.equal(seconds('1h'), 3600);
  assert.equal(seconds('7200 s'), 7200);
  assert.equal(seconds('90'), 90);
  assert.equal(seconds('soon'), null);
});

test('the time token', () => {
  assert.equal(timeKey(null), 'off');
  assert.equal(timeKey({}), 'off');
  assert.equal(timeKey({ for: '600 s' }), '10m');
  assert.equal(timeKey({ for: '1h' }), '1h');
  assert.equal(timeKey({ for: '2h' }), null);
  assert.equal(timeWords(null, clock), 'until I take it off');
  assert.equal(timeWords({ for: '10m' }, clock), '10 minutes');
  assert.equal(timeWords({ for: '2h' }, clock), '2 hours');
  assert.equal(timeWords({ until: '2026-11-10T23:30:00Z' }, clock), 'until 11:30 pm');
});

test('what it goes on top of', () => {
  // Each look where it is (FX1, D16), and "now" without naming the place again (D38).
  assert.equal(overLine([{ id: '1', name: 'Tide breath', place: 'Everything' }, { id: '2', name: 'Cinder walk', place: 'Fence' }], 'Fence'), 'Goes on top of Tide breath on Everything, and Cinder walk on Fence.');
  assert.equal(overLine([{ id: '1', name: 'White', place: 'Porch' }, { id: '2', name: 'White', place: 'Shed eave' }, { id: '3', name: 'Glitter', place: 'Everything' }], 'Everything'), 'Goes on top of White on Porch and Shed eave, and Glitter on Everything.');
  assert.equal(overLine([{ id: '1', name: 'Tide breath', place: 'Fence' }], 'Fence'), 'Goes on top of Tide breath on Fence.');
  assert.equal(overLine([], 'Porch'), 'Nothing else is on there now.');
});

test('the strips of a place that cannot light', () => {
  const strips = [
    { name: 'Eave', first: 0, last: 9, condition: 'working' as const },
    { name: 'Loft eave', first: 10, last: 19, condition: 'not_wired' as const },
    { name: 'Gate', first: 20, last: 29, condition: 'repair' as const },
  ];
  assert.deepEqual(unwired([[0, 12]], strips), ['Loft eave']);
  assert.deepEqual(unwired([[0, 29]], strips), ['Loft eave'], 'a strip needing repair is not "not wired yet"');
  assert.deepEqual(unlit([[0, 29]], strips), [{ name: 'Loft eave', condition: 'not_wired' }, { name: 'Gate', condition: 'repair' }]);
  assert.deepEqual(unwired([[0, 9]], strips), []);
  assert.equal(unwiredLine(['Loft eave']), "Loft eave isn't wired yet, so it stays dark.");
  assert.equal(unwiredLine(['A', 'B']), "A and B aren't wired yet, so they stay dark.");
  assert.equal(unwiredLine(['A', 'B', 'C', 'D']), "4 strips here aren't wired yet, so they stay dark.");
  assert.equal(unwiredLine([]), null);
  // Each by its own condition.
  assert.equal(conditionLine([{ name: 'Fence w2', condition: 'replace' }]), 'Fence w2 is to be replaced, so it stays dark.');
  assert.equal(conditionLine([{ name: 'Gate', condition: 'repair' }]), 'Gate needs repair, so it stays dark.');
  assert.equal(
    conditionLine([{ name: 'Loft eave', condition: 'not_wired' }, { name: 'Gate', condition: 'repair' }, { name: 'Arch', condition: 'replace' }]),
    "Loft eave isn't wired yet, Gate needs repair and Arch is to be replaced, so they stay dark.",
  );
  assert.equal(conditionLine([{ name: 'A', condition: 'repair' }, { name: 'B', condition: 'repair' }]), 'A and B need repair, so they stay dark.');
});

test('dimmers at 0% that hide the try-on, and the raise', () => {
  const porch = { zone: 'porch', name: 'Porch', from: 0, to: 0.8 };
  assert.equal(darkLine([porch]), "Porch is at 0% now, so this won't show.");
  assert.equal(darkLine([porch, { zone: '', name: '', from: 0, to: 1 }]), "Porch and the whole house are at 0% now, so this won't show.");
  assert.equal(darkLine(null), null);
  assert.equal(raiseWords([porch]), 'Raise Porch to 80%');
  // More than one: counted on the button, each named with its level under it; more than two counted in the line too.
  const house = { zone: '', name: '', from: 0, to: 1 };
  const fence = { zone: 'fence', name: 'West Fence', from: 0, to: 0.4 };
  assert.equal(raiseWords([porch, house]), 'Raise 2 dimmers');
  assert.deepEqual(raiseList([porch, house]), ['Porch to 80%', 'The whole house to 100%']);
  assert.deepEqual(raiseList([porch]), []);
  assert.equal(darkLine([porch, house, fence]), "3 dimmers are at 0% now, so this won't show.");
  assert.equal(alsoLine([porch, house, fence], [{ id: '1', name: 'Hearth glow', place: 'Porch' }]), 'Also on those dimmers: Hearth glow on Porch.');
  // Where the other looks are, never that they will be lit (decision 20).
  assert.equal(alsoLine([porch], [{ id: '1', name: 'Hearth glow', place: 'Shed' }]), 'Also on Porch: Hearth glow on Shed.');
  assert.equal(alsoLine([porch], [{ id: '1', name: 'Hearth glow', place: 'Porch' }, { id: '2', name: 'Quiet blue', place: 'Porch' }]), 'Also on Porch: Hearth glow and Quiet blue.');
  assert.equal(alsoLine([porch, { zone: '', name: '', from: 0, to: 1 }], [{ id: '1', name: 'Hearth glow', place: 'Porch' }]), 'Also on Porch and the whole house: Hearth glow on Porch.');
  assert.equal(alsoLine([porch], []), null);
  assert.equal(alsoLine([], [{ id: '1', name: 'Hearth glow', place: 'Shed' }]), null);
});

test('the time token\'s other branches: a time of day it cannot read, another length, a duration it cannot read', () => {
  assert.equal(timeKey({ until: '2026-11-10T23:30:00Z' }), null);
  assert.equal(timeWords({ until: 'whenever' }, clock), 'until a time');
  assert.equal(timeWords({ for: '20m' }, clock), '20 minutes');
  assert.equal(timeWords({ for: 'soon' }, clock), 'a while');
  assert.equal(seconds('1.5h'), 5400);
  assert.equal(seconds('2 min'), 120);
});

test('until a time: the sheet sends the time of day chosen, never a moment of the phone\'s reckoning', async () => {
  const { atOf, clockValue, tryOnName } = await import('./tryon.ts');
  assert.equal(atOf('23:30'), '23:30');
  assert.equal(atOf('7:05'), '07:05');
  assert.equal(atOf('25:00'), null);
  assert.equal(atOf('12:61'), null);
  assert.equal(atOf(''), null);
  // What the field shows is the moment the server chose, read back as a time of day.
  const at = new Date(2026, 10, 11, 23, 30);
  assert.equal(clockValue({ until: at.toISOString() }), '23:30');
  assert.equal(clockValue({ for: '10m' }), '');
  assert.equal(tryOnName([{ name: 'A' }]), 'A');
  assert.equal(tryOnName([{ name: 'A' }, { name: 'B' }]), 'A and B');
  assert.equal(tryOnName([{ name: 'A' }, { name: 'B' }, { name: 'C' }]), 'A and 2 more');
});

test('the time sheet: its sentence and the chosen row, or the try-on lost, or nothing tried on', async () => {
  const { timeSheet } = await import('./tryon.ts');
  const a = { item: 'a', lifetime: null };
  const b = { item: 'b', lifetime: { for: '10m' } };
  const c = { item: 'c', lifetime: { until: '2026-11-11T22:30:00Z' } };
  assert.deepEqual(timeSheet([a, b, c], 'b', null), { kind: 'look', look: b, chosen: '10m' });
  assert.deepEqual(timeSheet([a, b, c], undefined, null), { kind: 'look', look: a, chosen: 'off' });
  assert.deepEqual(timeSheet([a, b, c], 'c', null), { kind: 'look', look: c, chosen: 'at' });
  assert.deepEqual(timeSheet([a], 'gone', null), { kind: 'gone' }, 'an item no longer there is gone, never another (decision 31, addendum item 2)');
  assert.deepEqual(timeSheet([], undefined, 'Signal amber'), { kind: 'lost', name: 'Signal amber' });
  assert.deepEqual(timeSheet(null, 'a', null), { kind: 'none' });
});

test('conditionShort counts the strips that cannot light, by their one condition or as several (FX2b-room)', () => {
  assert.equal(conditionShort([]), null);
  assert.equal(conditionShort([{ name: 'Fence w2', condition: 'replace' }]), '1 strip here is to be replaced.');
  assert.equal(conditionShort([{ name: 'A', condition: 'not_wired' }, { name: 'B', condition: 'not_wired' }]), "2 strips here aren't wired yet.");
  assert.equal(conditionShort([{ name: 'A', condition: 'not_wired' }, { name: 'B', condition: 'repair' }, { name: 'C', condition: 'replace' }]), "3 strips here aren't working.");
});
