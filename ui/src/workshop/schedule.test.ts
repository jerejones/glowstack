// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { AutomationChange, HouseLook, ScheduleNight, Site, TimedLook, TimedRun } from '../api/types.gen.ts';
import {
  addDays, axisOf, barsOf, daysOf, draftOf, formOf, formProblem, headOf, lengthWords, marksOf, nameSpot, newForm, nightNote, timeOf,
  layFlags, nightDateOf, rowFor, readClock, readPair, runWords, saveOf, statusOf, clockWords, timesOf, wall, whenOf,
} from './schedule.ts';

// A made-up site's clock: the large fictional site's zone (52° N, 5° E).
const Z = 'Europe/Amsterdam';
const at = (s: string) => Date.parse(s);

test('words about time are the house clock’s, and about the clock, not the page', () => {
  const now = at('2026-11-10T22:24:00+01:00');
  assert.equal(whenOf(at('2026-11-10T23:00:00+01:00'), now, Z), '11:00 pm');
  // After midnight the page is still the night before, but a start that day is a bare time when it is today.
  assert.equal(whenOf(at('2026-11-11T17:32:00+01:00'), at('2026-11-11T00:30:00+01:00'), Z), '5:32 pm');
  assert.equal(whenOf(at('2026-11-11T17:32:00+01:00'), now, Z), 'Wed at 5:32 pm');
  assert.equal(whenOf(at('2026-11-24T17:32:00+01:00'), now, Z), 'Tue, Nov 24 at 5:32 pm');
  assert.equal(whenOf(at('2026-11-11T00:00:00+01:00'), now, Z), 'Wed at midnight');
  assert.equal(headOf('2026-11-10'), 'Tue, Nov 10, noon to Wed, noon');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(wall(at('2026-11-10T12:00:00Z'), 'UTC').hour, 12);
});

test('the axis: every two hours by the clock, placed by elapsed time; 23 or 25 hours on a clock change', () => {
  const plain = axisOf(at('2026-11-10T12:00:00+01:00'), at('2026-11-11T12:00:00+01:00'), Z);
  assert.deepEqual(plain.map((t) => t.label), ['Noon', '2 pm', '4 pm', '6 pm', '8 pm', '10 pm', '12 am', '2 am', '4 am', '6 am', '8 am', '10 am']);
  assert.equal(plain[1]!.at, 2 / 24);
  // The night the clocks go forward (Mar 28 to 29, 2026): 23 hours, 2 am is absent.
  const spring = axisOf(at('2026-03-28T12:00:00+01:00'), at('2026-03-29T12:00:00+02:00'), Z);
  assert.deepEqual(spring.map((t) => t.label), ['Noon', '2 pm', '4 pm', '6 pm', '8 pm', '10 pm', '12 am', '4 am', '6 am', '8 am', '10 am']);
  assert.equal(spring[1]!.at, 2 / 23);
  // The night they go back (Oct 24 to 25, 2026): 25 hours, 2 am is there twice.
  const autumn = axisOf(at('2026-10-24T12:00:00+02:00'), at('2026-10-25T12:00:00+01:00'), Z);
  assert.equal(autumn.filter((t) => t.label === '2 am').length, 2);
  assert.equal(autumn[1]!.at, 2 / 25);
});

const SITE = {
  places: [
    { id: 'everything', name: 'Everything', everything: true, zones: ['shed', 'porch'] },
    { id: 'shed', name: 'Shed', zone: 'shed', zones: ['shed'] },
    { id: 'porch', name: 'Porch', zone: 'porch', zones: ['porch'] },
    { id: 'porch-steps', name: 'Porch steps', zones: ['porch'] },
    { id: 'under-roof', name: 'Under the roof', zones: ['shed', 'porch'] },
  ],
  groups: [{ id: 'group:way-in', name: 'Way in', places: ['porch-steps'] }, { id: 'group:both', name: 'Both', places: ['porch-steps', 'shed'] }],
  zones: [{ id: 'shed', place: 'shed', columns: [] }, { id: 'porch', place: 'porch', columns: [] }],
  strips: [],
} as unknown as Site;

test('a bar is in its zone’s row, or Everything’s when its place reaches across zones', () => {
  assert.equal(rowFor(SITE, 'porch-steps'), 'porch');
  assert.equal(rowFor(SITE, 'porch'), 'porch');
  assert.equal(rowFor(SITE, 'under-roof'), 'everything');
  assert.equal(rowFor(SITE, 'group:way-in'), 'porch');
  assert.equal(rowFor(SITE, 'group:both'), 'everything');
  assert.equal(rowFor(SITE, 'everything'), 'everything');
});

const run = (timed: string, start: string, end: string, status: TimedRun['status'] = 'upcoming'): TimedRun => ({ timed, date: '2026-11-10', start, end, status });

test('bars: cut to the page, never narrower than their least, overlapping ones a lane each; no bar for a run that does not run', () => {
  const night = {
    from: '2026-11-10T12:00:00+01:00', to: '2026-11-11T12:00:00+01:00',
    runs: [
      run('a', '2026-11-10T18:00:00+01:00', '2026-11-10T21:00:00+01:00', 'off'),
      run('b', '2026-11-10T20:00:00+01:00', '2026-11-10T20:03:00+01:00'),
      run('c', '2026-11-10T20:30:00+01:00', '2026-11-11T13:00:00+01:00'),
      run('d', '2026-11-10T22:00:00+01:00', '2026-11-10T23:00:00+01:00', 'switched_off'),
      run('e', '2026-11-10T17:00:00+01:00', '2026-11-10T18:00:00+01:00', 'missed'),
      { timed: 'f', date: '2026-11-10', start: null, end: null, status: 'waiting' } as TimedRun,
      run('g', '2026-11-10T19:00:00+01:00', '2026-11-10T19:30:00+01:00', 'does_not_run'),
    ],
  };
  const timed = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => ({ id, place: 'porch-steps' }));
  const bars = barsOf(SITE, night, timed, 0.02);
  assert.deepEqual(bars.map((b) => [b.timed, b.kind, b.lane, b.cutEnd]), [
    ['e', 'missed', 0, false],
    ['a', 'lit', 0, false], // e ends as a starts: one lane
    ['b', 'lit', 1, false],
    ['c', 'lit', 1, true], // b is 3 min, drawn at its least width, and c begins after it
    ['d', 'off', 0, false],
  ]);
  assert.equal(bars.find((b) => b.timed === 'c')!.to, 1);
});

test('a bar’s name: inside when it fits, after it when that is free, else on pointing only; its place only where that fits too', () => {
  const page = 1000;
  const a = { from: 0.1, to: 0.3, row: 'r', lane: 0 };
  const short = { from: 0.5, to: 0.502, row: 'r', lane: 0 };
  const next = { from: 0.53, to: 0.6, row: 'r', lane: 0 };
  assert.deepEqual(nameSpot(a, [a, short, next], 100, page), { spot: 'inside', full: true });
  assert.deepEqual(nameSpot(a, [a, short, next], 100, page, 300), { spot: 'inside', full: false });
  assert.deepEqual(nameSpot(short, [a, short, next], 80, page), { spot: 'none', full: false }); // 24 px, then 6 px to the next
  assert.deepEqual(nameSpot(short, [a, short], 80, page), { spot: 'after', full: true });
});

const timedLook = (more: Partial<TimedLook> = {}): TimedLook =>
  ({ id: 't1', rev: 'r1', look: 'hearth-glow', place: 'porch', start: { at: '21:30' }, end: { at: '23:00' }, days: ['mon'], brightness: null, on: true,
    armed: '2026-01-01T00:00:00Z', look_name: 'Hearth glow', place_name: 'Porch', text: '', next: null, ...more }) as TimedLook;
const NIGHT = { from: '2026-11-10T12:00:00+01:00' };
const NOW = at('2026-11-10T22:24:00+01:00');

test('what a timed look is doing, in Tonight’s words, from its run and the house', () => {
  const s = (t: TimedLook, r?: TimedRun, house: HouseLook[] = []) => {
    const x = statusOf(t, r, house, NIGHT, NOW, Z);
    return [x.words, x.warn, x.detail];
  };
  const on = run('t1', '2026-11-10T17:33:00+01:00', '2026-11-10T23:00:00+01:00', 'on');
  on.look = 'L1';
  const look = (more: Partial<HouseLook>) => ({ id: 'L1', showing: 'all', hidden_by: null, not_showing: null, ...more }) as HouseLook;
  assert.deepEqual(s(timedLook(), on, [look({})]), ['On now', false, null]);
  assert.deepEqual(s(timedLook(), on, [look({ showing: 'hidden', hidden_by: [{ id: 'L2', name: 'Standard night' }] as never })]), ['On, hidden', true, 'Hidden under Standard night']);
  assert.deepEqual(s(timedLook(), on, [look({ not_showing: { step: 'dimmers', cause: 'x', text: 'the dimmers are at 0%' } })]), ['On, not showing', true, 'Not showing: the dimmers are at 0%']);
  const ran = run('t1', '2026-11-10T19:00:00+01:00', '2026-11-10T22:00:00+01:00', 'off');
  ran.off = { at: '2026-11-10T22:00:00+01:00', by: { kind: 'schedule', label: 'Schedule' }, what: 'expire', text: '' };
  assert.deepEqual(s(timedLook(), ran), ['Ran 7:00 pm to 10:00 pm', false, null]);
  ran.off = { at: '2026-11-10T20:12:00+01:00', by: { kind: 'screen', label: 'Kitchen tablet' }, what: 'take_off', text: '' };
  assert.deepEqual(s(timedLook(), ran), ['Taken off at 8:12 pm', false, 'By Kitchen tablet']);
  assert.deepEqual(s(timedLook(), run('t1', '2026-11-10T23:30:00+01:00', '2026-11-11T01:00:00+01:00')), ['Starts at 11:30 pm', false, null]);
  const missed = run('t1', '2026-11-10T17:33:00+01:00', '2026-11-10T23:00:00+01:00', 'missed');
  missed.why = 'Glowstack was not running at 5:33 pm';
  assert.deepEqual(s(timedLook(), missed), ['Missed', true, 'Missed: Glowstack was not running at 5:33 pm']);
  assert.deepEqual(s(timedLook({ on: false })), ['Switched off', false, 'Off keeps it here and stops it starting.']);
  const next = { ...run('t1', '2026-11-13T21:30:00+01:00', '2026-11-13T23:00:00+01:00') };
  assert.deepEqual(s(timedLook({ next })), ['Next: Fri at 9:30 pm', false, null]);
  // Added after this page's start: it was not missed, and says when it first runs.
  assert.deepEqual(s(timedLook({ next, armed: '2026-11-10T22:20:00+01:00' })), ['First runs Fri at 9:30 pm', false, null]);
  // FX5c, WR21: added inside its own hours, now still inside them: the list says when it first runs; the panel says
  // why it is not on, once, in the clock's words (detail; review 1, N2), and where a look is put on now (inside). It
  // is decided by the clock, whichever page is shown (review 1, M3): read after noon on the next page, and on the
  // page that holds its first run, upcoming; never on a run that is on. Once its hours are over it is not said.
  const inside = run('t1', '2026-11-10T21:30:00+01:00', '2026-11-10T23:00:00+01:00', 'does_not_run');
  const addedInside = timedLook({ next, armed: '2026-11-10T22:20:00+01:00', inside });
  const why = 'Saved or switched on after its 9:30 pm start, so it first runs at the next one.';
  // An 11 am to 1 pm look saved at 11:30 am: at 12:15 pm the page that holds now begins at noon, after it was saved.
  const noonNext = run('t1', '2026-11-11T11:00:00+01:00', '2026-11-11T13:00:00+01:00');
  const savedBeforeNoon = timedLook({ start: { at: '11:00' }, end: { at: '13:00' }, next: noonNext, armed: '2026-11-10T11:30:00+01:00', inside: run('t1', '2026-11-10T11:00:00+01:00', '2026-11-10T13:00:00+01:00', 'does_not_run') });
  const afterNoon = { from: '2026-11-10T12:00:00+01:00' };
  const onNow = run('t1', '2026-11-10T21:30:00+01:00', '2026-11-10T23:00:00+01:00', 'on');
  const rows: [string, TimedLook, TimedRun | undefined, Pick<ScheduleNight, 'from'>, number, Partial<ReturnType<typeof statusOf>>][] = [
    ['added inside its own hours', addedInside, undefined, NIGHT, NOW, { words: 'First runs Fri at 9:30 pm', detail: why, inside: true, day: '2026-11-13', at: next.start }],
    ['on the page of its first run, upcoming', addedInside, { ...next, date: '2026-11-13' }, { from: '2026-11-13T12:00:00+01:00' }, NOW, { words: 'First runs Fri at 9:30 pm', detail: why, inside: true, day: '2026-11-13' }],
    ['read after noon, saved before it', savedBeforeNoon, undefined, afterNoon, at('2026-11-10T12:15:00+01:00'), { words: 'First runs Wed at 11:00 am', detail: 'Saved or switched on after its 11:00 am start, so it first runs at the next one.', inside: true, day: '2026-11-10' }],
    ['a run on now is not given the reason', addedInside, onNow, NIGHT, NOW, { words: 'On now', detail: null, inside: false }],
    ['its hours over since', addedInside, undefined, NIGHT, at('2026-11-10T23:05:00+01:00'), { words: 'First runs Fri at 9:30 pm', detail: null, inside: false, day: '2026-11-13' }],
    ['added before its start', timedLook({ next, armed: '2026-11-10T20:00:00+01:00' }), undefined, NIGHT, NOW, { words: 'First runs Fri at 9:30 pm', detail: null, inside: false }],
    ['armed before the page', timedLook({ next }), undefined, NIGHT, NOW, { words: 'Next: Fri at 9:30 pm', inside: false, day: '2026-11-13' }],
    ['a start after midnight is the page before', timedLook({ next: run('t1', '2026-11-14T00:30:00+01:00', '2026-11-14T01:00:00+01:00') }), undefined, NIGHT, NOW, { words: 'Next: Sat at 12:30 am', day: '2026-11-13' }],
    ['on tonight: no step', timedLook(), undefined, NIGHT, NOW, { day: null, inside: false }],
  ];
  for (const [name, t, r, night, now, want] of rows) {
    const got = statusOf(t, r, [], night, now, Z);
    for (const [k, v] of Object.entries(want)) assert.deepEqual(got[k as keyof typeof got], v, `${name}: ${k}`);
  }
  assert.deepEqual(s(timedLook({ start: { sunset: 0 }, problem: 'Set where the house is, to use sunset' })), ['Waiting: no location', true, 'Set where the house is, to use sunset']);
});

// FX5c review 1, M2: the page that holds a moment is its local date, or the date before when the house clock reads
// before noon (schedule.NightOf's rule), never twelve elapsed hours back: across both of 2026's clock changes in the
// test's zone. (Plant: twelve hours subtracted fails at "12:30 pm on the day the clock goes forward".)
test('the page that holds a moment, by the house clock’s date and hour', () => {
  const rows: [string, string, string][] = [
    ['an evening', '2026-11-10T21:30:00+01:00', '2026-11-10'],
    ['after midnight', '2026-11-11T00:30:00+01:00', '2026-11-10'],
    ['noon', '2026-11-11T12:00:00+01:00', '2026-11-11'],
    ['11:59 am', '2026-11-11T11:59:00+01:00', '2026-11-10'],
    ['12:30 pm on the day the clock goes forward', '2026-03-29T10:30:00Z', '2026-03-29'],
    ['11:30 am on the day the clock goes forward', '2026-03-29T09:30:00Z', '2026-03-28'],
    ['11:30 am on the day the clock goes back', '2026-10-25T10:30:00Z', '2026-10-24'],
    ['12:30 pm on the day the clock goes back', '2026-10-25T11:30:00Z', '2026-10-25'],
    ['in the hour said twice', '2026-10-25T00:30:00Z', '2026-10-24'],
  ];
  for (const [name, moment, page] of rows) assert.equal(nightDateOf(at(moment), Z), page, name);
});

test('a timed look’s times and days in the list, and the line beside Days', () => {
  assert.equal(timesOf({ start: { at: '16:30' }, end: { at: '20:00' } }), '4:30 pm to 8:00 pm');
  assert.equal(timesOf({ start: { sunset: -15 }, end: { at: '06:30' } }), '15 min before sunset to 6:30 am');
  assert.equal(timesOf({ start: { sunset: 0 }, end: { at: '23:00' } }), 'Sunset to 11:00 pm');
  assert.equal(timesOf({ start: { at: '20:00' }, end: { for: '3 min' } }), '8:00 pm, for 3 min');
  assert.equal(timesOf({ start: { at: '21:30' }, end: { at: '00:00' } }), '9:30 pm to midnight');
  assert.equal(timesOf({ start: { sunset: 90 }, end: { for: '1.5 h' } }), '1 h 30 min after sunset, for 1 h 30 min');
  assert.equal(daysOf(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']), 'Every day');
  assert.equal(daysOf(['thu', 'mon', 'tue', 'wed']), 'Mon to Thu');
  assert.equal(daysOf(['fri', 'sat']), 'Fri, Sat');
  assert.equal(nightNote({ start: { at: '02:00' }, days: ['wed', 'thu'] }), 'Starts at 2:00 am, so Wed is the night of Tue.');
  assert.equal(nightNote({ start: { at: '22:00' }, days: ['wed'] }), null);
  assert.equal(lengthWords(180), '3 h');
});

test('the home-automation row: changes less than a minute apart are one mark, its words the time and the kinds in order', () => {
  const c = (atS: string, what: AutomationChange['what'], more: Partial<AutomationChange> = {}): AutomationChange =>
    ({ at: atS, what, text: `Home Assistant ${what}`, looks: [], level: null, ...more }) as AutomationChange;
  const marks = marksOf([
    c('2026-11-10T17:33:05+01:00', 'dimmer', { zone: 'shed', level: 1 }),
    c('2026-11-10T17:33:01+01:00', 'put_on', { looks: ['Standard night'] }),
    c('2026-11-10T17:33:40+01:00', 'dimmer', { zone: 'porch', level: 1 }),
    c('2026-11-10T17:34:30+01:00', 'change', { looks: ['Standard night'] }), // 50 s after the one before: the same mark
    c('2026-11-10T22:00:00+01:00', 'dimmer', { zone: 'shed', level: 0.4 }),
    c('2026-11-10T22:00:10+01:00', 'dimmer', { zone: 'shed', level: 0 }),
    c('2026-11-10T23:10:00+01:00', 'take_off', { looks: ['Standard night'] }),
  ], Z);
  assert.deepEqual(marks.map((m) => m.words), [
    '5:33 pm · put on Standard night · changed Standard night · dimmers to 100%',
    '10:00 pm · a dimmer to 0%', // the level it ended at
    '11:10 pm · took off Standard night',
  ]);
  assert.equal(marks[0]!.detail, 'Home Assistant put_on; Home Assistant dimmer; Home Assistant dimmer; Home Assistant change');
  assert.deepEqual(marksOf([], Z), []);
});

test('Save sends the timed look the form says; the page’s new one is the server test’s (testdata/schedule-page-save.json)', () => {
  const f = { ...newForm('porch'), look: 'aurora-drift', startKind: 'at' as const, startAt: '18:00', endKind: 'for' as const, length: 60 };
  const want = JSON.parse(readFileSync(new URL('../../../internal/uiapi/testdata/schedule-page-save.json', import.meta.url).pathname, 'utf8'));
  assert.deepEqual(saveOf(f, null), want);
  // A change names the version it was made to.
  assert.deepEqual(saveOf(f, { id: 't3', rev: 'r9' }), { timed: 't3', expect: 'r9', draft: want.draft });
  // A form read back from what it saved is the same form.
  assert.deepEqual(draftOf(formOf(draftOf(f))), draftOf(f));
  assert.deepEqual(draftOf({ ...f, startKind: 'sunset', offset: -30, endKind: 'at', endAt: '06:30', days: ['sat', 'fri'] }),
    { look: 'aurora-drift', place: 'porch', start: { sunset: -30 }, end: { at: '06:30' }, days: ['fri', 'sat'], brightness: null });
  assert.equal(draftOf({ ...f, length: 90 }).end.for, '90 min');
});

test('Save is disabled with the reason until the timed look can be saved', () => {
  const f = newForm('porch');
  assert.equal(formProblem(f), 'Choose a look');
  assert.equal(formProblem({ ...f, look: 'x', days: [] }), 'Choose a day or more');
  assert.equal(formProblem({ ...f, look: 'x', endKind: 'for', length: 24 * 60 }), 'A length is under 24 hours');
  assert.equal(formProblem({ ...f, look: 'x', startKind: 'at', startAt: '22:00', endAt: '22:00' }), 'It needs to end at a different time');
  assert.equal(formProblem({ ...f, look: 'x' }), null);
});

test('review 1, M6: the panel’s heading is “On now” only for a run that is on', () => {
  const on = run('t1', '2026-11-10T17:33:00+01:00', '2026-11-10T23:00:00+01:00', 'on');
  on.look = 'L1';
  const house = [{ id: 'L1', showing: 'all', hidden_by: null, not_showing: null } as unknown as HouseLook];
  const missed = { ...run('t1', '2026-11-10T17:33:00+01:00', '2026-11-10T23:00:00+01:00', 'missed'), why: 'Glowstack was not running' };
  const waiting = { timed: 't1', date: '2026-11-10', start: null, end: null, status: 'waiting' } as TimedRun;
  const h = (t: TimedLook, r?: TimedRun) => statusOf(t, r, house, NIGHT, NOW, Z).heading;
  assert.equal(h(timedLook(), on), 'On now');
  assert.equal(h(timedLook(), missed), 'What it is doing');
  assert.equal(h(timedLook({ start: { sunset: 0 } }), waiting), 'What it is doing');
  assert.equal(h(timedLook({ start: { sunset: 0 }, problem: 'no location' })), 'What it is doing');
  assert.equal(h(timedLook({ on: false }), on), 'What it is doing');
});

test('review 1, M1: an open form keeps the version it was read from; another screen’s save under typed fields is a choice, never a mix', async () => {
  const { formAgainst } = await import('./schedule.ts');
  const base = timedLook({ rev: 'r1', place: 'porch', end: { for: '1 h' } });
  const typed = { form: { ...formOf(base), length: 90 }, base };
  assert.equal(formAgainst(base, null), 'shown');
  assert.equal(formAgainst(base, typed), 'editing');
  // B changes a field A did not touch (the place): A's typed length and B's place are not mixed.
  const theirs = timedLook({ rev: 'r2', place: 'shed', end: { for: '1 h' } });
  assert.equal(formAgainst(theirs, typed), 'moved');
  // Typed back to what it was read from: nothing typed, so it shows theirs.
  assert.equal(formAgainst(theirs, { form: formOf(base), base }), 'shown');
  // Save names the version the fields were read from.
  assert.equal(saveOf(typed.form, { id: 't1', rev: base.rev }).expect, 'r1');
});

test('review 1, M5: the page reads every time in the zone the server names, and says whose clock it is', async () => {
  const { zoneOf, zoneNote } = await import('./schedule.ts');
  assert.equal(zoneOf('America/Chicago'), 'America/Chicago');
  assert.equal(zoneOf('Local'), 'UTC'); // never this screen's own
  assert.equal(zoneOf(''), 'UTC');
  assert.equal(zoneNote('Europe/Amsterdam', 'site'), 'Times are the house’s clock (Europe/Amsterdam).');
  assert.equal(zoneNote('America/Chicago', 'server'), 'Times are Glowstack’s own clock (America/Chicago): no zone is set for the house.');
  // Review 2, R2-M3: a server whose zone has no name gives its own offset, fractional hours kept, and the page reads
  // its times in it and says so: 06:30 UTC is noon on a +05:30 server's clock.
  assert.equal(zoneNote('+05:30', 'server_offset'), 'Times are Glowstack’s own clock as it is now (UTC+05:30): its zone has no name, so a clock change is not followed.');
  assert.equal(timeOf(Date.parse('2026-11-10T06:30:00Z'), zoneOf('+05:30')), 'noon');
  // An event the server put at 6:00 pm in its zone reads 6:00 pm, whatever this process's own zone.
  assert.equal(timeOf(Date.parse('2026-11-10T18:00:00-06:00'), zoneOf('America/Chicago')), '6:00 pm');
  assert.equal(whenOf(Date.parse('2026-03-08T18:00:00-05:00'), Date.parse('2026-03-08T12:00:00-05:00'), 'America/Chicago'), '6:00 pm'); // the spring-forward day
});

test('WP18b: the day’s flags never overlap and never leave the page, for any two times, at any width', async () => {
  const { layFlags, FLAG_GAP } = await import('./schedule.ts');
  const sun = (x: number) => ({ key: 'sunset', x, width: 140, lead: 12 });
  const now = (x: number) => ({ key: 'now', x, width: 110, lead: 0 });
  const spans = (f: { x: number; width: number; lead: number }, o: { side: string; row: number }) =>
    ({ row: o.row, from: o.side === 'right' ? f.x - f.lead : f.x - f.width, to: o.side === 'right' ? f.x - f.lead + f.width : f.x });
  for (const page of [260, 700, 1600]) {
    const xs = [0, 12, 60, page / 2 - 30, page / 2, page / 2 + 1, page / 2 + 30, page - 120, page - 12, page];
    for (const a of xs) {
      for (const b of xs) {
        const flags = [sun(a), now(b)];
        const out = layFlags(flags, page);
        const [s, n] = flags.map((f, i) => spans(f, out[i]!));
        const label = `page ${page}, sunset at ${a}, now at ${b}: ${JSON.stringify(out)}`;
        assert.ok(s!.row !== n!.row || s!.to + FLAG_GAP <= n!.from || n!.to + FLAG_GAP <= s!.from, `overlap: ${label}`);
        if (page >= 260) for (const sp of [s!, n!]) if (sp.row === 0) assert.ok(sp.from >= 0 && sp.to <= page, `off the page: ${label}`);
      }
    }
  }
  // The design's rule first: apart, each to the right of its line on one row; touching, Now to the left of its line.
  assert.deepEqual(layFlags([sun(100), now(500)], 1600), [{ key: 'sunset', side: 'right', row: 0 }, { key: 'now', side: 'right', row: 0 }]);
  // Now 20 px right of the sun: neither side of its line is free on the first row (the sun's flag spans 488 to 628),
  // so it takes the second, to the right of its line.
  assert.deepEqual(layFlags([sun(500), now(520)], 1600), [{ key: 'sunset', side: 'right', row: 0 }, { key: 'now', side: 'right', row: 1 }]);
  // Now 200 px left of the sun, with room: each to the right of its own line, one row.
  assert.deepEqual(layFlags([sun(500), now(300)], 1600), [{ key: 'sunset', side: 'right', row: 0 }, { key: 'now', side: 'right', row: 0 }]);
  // Now 120 px left: its flag would reach the sun's line; laid out first (its line is first), it keeps the first
  // row, and the sun's goes to its left there if it can, else the second row.
  assert.deepEqual(layFlags([sun(500), now(380)], 1600), [{ key: 'sunset', side: 'right', row: 1 }, { key: 'now', side: 'right', row: 0 }]);
  // Near the day's end Now's flag would leave the page on the right: it goes to the left of its line, on the first row.
  assert.deepEqual(layFlags([sun(100), now(1550)], 1600), [{ key: 'sunset', side: 'right', row: 0 }, { key: 'now', side: 'left', row: 0 }]);
  // Equal times: one row each.
  const same = layFlags([sun(500), now(500)], 1600);
  assert.notEqual(same[0]!.row, same[1]!.row);
  // At the day's end, a flag goes to the left of its line.
  assert.equal(layFlags([now(1600)], 1600)[0]!.side, 'left');
  // The offer to set the location takes the room beside Now on the first row; Now keeps its place (FX3c, WS67, which
  // replaces WP18b's rule that moved Now off the offer).
  const offer = layFlags([{ key: 'offer', x: 0, width: 420, lead: 0, fixed: true }, now(200)], 1600);
  assert.equal(offer[0]!.row, 0);
  assert.deepEqual(offer[1], { key: 'now', side: 'right', row: 0 });
});

test('WP18b: the test seam’s fixed now, read from its words', async () => {
  const { pinOf, pinnedNow } = await import('./schedule.ts');
  assert.deepEqual(pinOf('from+60'), { from: 'from', minutes: 60 });
  assert.deepEqual(pinOf('sunset-20'), { from: 'sunset', minutes: -20 });
  assert.deepEqual(pinOf('sunset'), { from: 'sunset', minutes: 0 });
  assert.equal(pinOf('noon'), null);
  assert.equal(pinOf(undefined), null);
  const night = { from: '2026-11-10T12:00:00+01:00', sunset: '2026-11-10T16:50:00+01:00' };
  assert.equal(pinnedNow({ from: 'from', minutes: 60 }, night), Date.parse('2026-11-10T13:00:00+01:00'));
  assert.equal(pinnedNow({ from: 'sunset', minutes: -20 }, night), Date.parse('2026-11-10T16:30:00+01:00'));
  assert.equal(pinnedNow({ from: 'sunset', minutes: 0 }, { from: night.from, sunset: null }), null);
});

// FX3c, WS42: every sentence about when a timed look runs, from one function of its start, the location (or none),
// the server's check and the house's clock, read on the test's clock (a made-up afternoon at the fictional site).
test('WS42: when a timed look runs, said one way, never a backward range, nothing about sunset with no location', () => {
  const now = at('2026-11-14T15:00:00+01:00');
  const from = '2026-11-14';
  const sunset = { sunset: 0 };
  const clock = { at: '18:00' };
  const first = '2026-11-14T16:41:00+01:00';
  const later = (o: Partial<Parameters<typeof runWords>[0]>) => runWords({ start: sunset, located: true, first, skips: [], from, days: 365, ...o }, now, Z);
  const table: [string, ReturnType<typeof runWords>, ReturnType<typeof runWords>][] = [
    // No location: a start at sunset waits, and nothing else is said, whatever the check would say.
    ['no location, sunset', later({ located: false, first: null, skips: [{ from, to: '2027-11-13', why: 'Glowstack doesn’t know where the house is' }] }), { waiting: true, first: null, skips: null }],
    ['no location, a time of day', later({ start: clock, located: false, first: '2026-11-14T18:00:00+01:00' }), { waiting: false, first: 'First runs 6:00 pm', skips: 'It runs on every day it is set for.' }],
    // A location, and it runs on every day it is set for.
    ['every day', later({}), { waiting: false, first: 'First runs 4:41 pm', skips: 'It runs on every day it is set for.' }],
    // It misses a stretch of the year: its dates, first before last.
    ['a summer missed', later({ skips: [{ from: '2027-04-27', to: '2027-08-24', why: 'sunset is not before 8:00 pm' }] }), { waiting: false, first: 'First runs 4:41 pm', skips: 'From Apr 27, 2027 to Aug 24, 2027 sunset is not before 8:00 pm, so it does not run then.' }],
    // Across a new year: both years.
    ['across a new year', later({ skips: [{ from: '2026-12-20', to: '2027-01-04', why: 'sunset is not before 4:30 pm' }] }), { waiting: false, first: 'First runs 4:41 pm', skips: 'From Dec 20, 2026 to Jan 4, 2027 sunset is not before 4:30 pm, so it does not run then.' }],
    // The two nights the clocks change.
    ['the clock changes', later({ start: { at: '02:30' }, first: '2026-11-15T02:30:00+01:00', skips: [{ from: '2027-03-28', to: '2027-03-28', why: 'a clock change makes its start and end the same moment' }, { from: '2027-10-31', to: '2027-10-31', why: 'a clock change makes its start and end the same moment' }] }), { waiting: false, first: 'First runs Sun at 2:30 am', skips: 'On Mar 28, 2027 a clock change makes its start and end the same moment, so it does not run then. On Oct 31, 2027 a clock change makes its start and end the same moment, so it does not run then.' }],
    // Never in the year ahead: its own sentence, no range.
    ['never', later({ first: null, skips: [{ from, to: '2027-11-13', why: 'sunset is not before 3:00 pm' }] }), { waiting: false, first: null, skips: 'It does not run on any of its days in the year ahead: sunset is not before 3:00 pm.' }],
    // A range that ends before it begins, or lies outside the year looked at, is never written, and nothing is claimed.
    ['backward', later({ skips: [{ from, to: '2026-11-13', why: 'sunset is not before 8:00 pm' }] }), { waiting: false, first: 'First runs 4:41 pm', skips: null }],
    ['outside the year', later({ skips: [{ from: '2027-12-01', to: '2027-12-03', why: 'sunset is not before 8:00 pm' }] }), { waiting: false, first: 'First runs 4:41 pm', skips: null }],
    // Review 1, M3: looked at from inside the summer it skips, the year ahead holds two stretches, each its own.
    ['inside a summer missed', runWords({ start: sunset, located: true, first: '2026-09-13T19:58:00+02:00', skips: [{ from: '2026-06-15', to: '2026-09-12', why: 'sunset is not before 8:00 pm' }, { from: '2027-03-28', to: '2027-06-14', why: 'sunset is not before 8:00 pm' }], from: '2026-06-15', days: 365 }, at('2026-06-15T13:00:00+02:00'), Z), { waiting: false, first: 'First runs Sun, Sep 13 at 7:58 pm', skips: 'From Jun 15 to Sep 12 sunset is not before 8:00 pm, so it does not run then. From Mar 28, 2027 to Jun 14, 2027 sunset is not before 8:00 pm, so it does not run then.' }],
  ];
  for (const [name, got, want] of table) assert.deepEqual(got, want, name);
});

test('WS42: the list says a timed look tied to sunset waits while no location is set, whatever its run says', () => {
  const t = { id: 't1', on: true, start: { sunset: 0 }, end: { at: '22:00' }, problem: null, next: { start: '2026-11-14T16:41:00+01:00' }, armed: '2026-11-01T12:00:00+01:00' } as unknown as TimedLook;
  assert.equal(statusOf(t, undefined, [], NIGHT, NOW, Z, false).words, 'Waiting: no location');
  assert.notEqual(statusOf(t, undefined, [], NIGHT, NOW, Z, true).words, 'Waiting: no location');
});

test('WS16: a new timed look starts at a time of day while no location is set, and at sunset once one is', () => {
  assert.equal(newForm('porch', false).startKind, 'at');
  assert.equal(newForm('porch', true).startKind, 'sunset');
});

test('WS65: a time of day is read as a person writes it, and written as every time on the page is', () => {
  const table: [string, string | null][] = [
    ['6:30 pm', '18:30'], ['6pm', '18:00'], ['6 PM', '18:00'], ['6.30 p.m.', '18:30'], ['18:30', '18:30'], ['1830', '18:30'],
    ['630', '06:30'], ['6', '06:00'], ['12 am', '00:00'], ['12:15 pm', '12:15'], ['noon', '12:00'], ['Midnight', '00:00'], [' 9:05am ', '09:05'],
    ['24:00', null], ['13 pm', null], ['6:60', null], ['six', null], ['', null], ['0 am', null],
  ];
  for (const [typed, want] of table) assert.equal(readClock(typed), want, JSON.stringify(typed));
  assert.equal(clockWords('18:00'), '6:00 pm');
  assert.equal(clockWords('23:00'), '11:00 pm');
});

// Invented figures, none a real place's.
test('WS44: a pair pasted from a map is read in its common forms; nothing else is', () => {
  const table: [string, { latitude: number; longitude: number } | null][] = [
    ['12.5, -34.25', { latitude: 12.5, longitude: -34.25 }],
    ['12.5 -34.25', { latitude: 12.5, longitude: -34.25 }],
    ['12.5° N, 34.25° W', { latitude: 12.5, longitude: -34.25 }],
    ['N 12.5 W 34.25', { latitude: 12.5, longitude: -34.25 }],
    ['34.25W 12.5S', { latitude: -12.5, longitude: -34.25 }],
    [`12°30'0"N 34°15'0"W`, { latitude: 12.5, longitude: -34.25 }],
    ['-12.5;56.75', { latitude: -12.5, longitude: 56.75 }],
    ['95, 10', null], ['10, 190', null], ['12.5', null], ['north', null], ['12.5 N 34.25 N', null], ['', null],
    // Review 1, M5: the sign as written, minus zero included, on either figure; parts under 60; nothing malformed.
    [`-0°30'00" 34°15'00"`, { latitude: -0.5, longitude: 34.25 }],
    [`12°30'00" -0°15'00"`, { latitude: 12.5, longitude: -0.25 }],
    ['-0.5, -0.25', { latitude: -0.5, longitude: -0.25 }],
    ['(12.5, -34.25)', { latitude: 12.5, longitude: -34.25 }],
    ['+12.5, +34.25', { latitude: 12.5, longitude: 34.25 }],
    [`12°75'00"N 34°15'00"W`, null], [`12°30'60"N 34°15'00"W`, null], [`12.5°30'N 34°15'W`, null],
    ['-12.5 N, 34.25 W', null], ['https://maps.example/?q=12.5,-34.25', null],
  ];
  for (const [typed, want] of table) assert.deepEqual(readPair(typed), want, typed);
});

test('WS67: with no location, the offer to set it takes the room beside Now on the flags’ line; Now keeps its place', () => {
  // The offer (fixed, 300 px) at the line's start; Now at 100 px on a 1,000 px page: Now on the first row at its line,
  // the offer just after it, on the same row.
  const out = layFlags([{ key: 'offer', x: 0, width: 300, lead: 0, fixed: true }, { key: 'now', x: 100, width: 90, lead: 0 }], 1000);
  assert.deepEqual(out.find((o) => o.key === 'now'), { key: 'now', side: 'right', row: 0 });
  const offer = out.find((o) => o.key === 'offer')!;
  assert.equal(offer.row, 0);
  assert.ok((offer.at ?? 0) >= 190, `the offer after Now: ${JSON.stringify(offer)}`);
  // Now far along the line: the offer keeps its own place at the start.
  assert.deepEqual(layFlags([{ key: 'offer', x: 0, width: 300, lead: 0, fixed: true }, { key: 'now', x: 600, width: 90, lead: 0 }], 1000), [{ key: 'offer', side: 'right', row: 0 }, { key: 'now', side: 'right', row: 0 }]);
});

// Review 2, R2-M2: the list's words differ by status ("Starts at" tonight, "First runs", "Next:"); the moment they
// name is the status's at, the one the panel's own first run is compared with. A status naming no next run has none.
test('R2-M2: the moment each of the list’s statuses names', () => {
  const next = '2026-11-12T17:31:00+01:00';
  const t = { id: 't1', on: true, start: { sunset: 0 }, end: { at: '23:00' }, problem: null, next: { start: next }, armed: '2026-11-01T12:00:00+01:00' } as unknown as TimedLook;
  const upcoming = run('t1', '2026-11-10T17:33:00+01:00', '2026-11-10T23:00:00+01:00', 'upcoming');
  const s = statusOf(t, upcoming, [], NIGHT, NOW, Z);
  assert.match(s.words, /^Starts at /);
  assert.equal(s.at, upcoming.start, 'tonight’s run: its start');
  const armedLater = { ...t, armed: '2026-11-11T12:00:00+01:00' } as TimedLook;
  assert.match(statusOf(armedLater, undefined, [], NIGHT, NOW, Z).words, /^First runs /);
  assert.equal(statusOf(armedLater, undefined, [], NIGHT, NOW, Z).at, next);
  assert.match(statusOf(t, undefined, [], NIGHT, NOW, Z).words, /^Next: /);
  assert.equal(statusOf(t, undefined, [], NIGHT, NOW, Z).at, next);
  for (const st of ['off', 'missed', 'does_not_run'] as const) assert.equal(statusOf(t, run('t1', '2026-11-10T17:33:00+01:00', '2026-11-10T23:00:00+01:00', st), [], NIGHT, NOW, Z).at, null, st);
  assert.equal(statusOf(t, undefined, [], NIGHT, NOW, Z, false).at, null, 'waiting: no moment');
});

// FX5c, WR7: every save on the Schedule, when it is not done, says what was being done and what is so now; never
// "moved" (that is a row moved in a list, on Places). Refused: not done, the server's reason, what is still here.
// Not answered: not known yet, and where the published schedule will show it.
test('WR7: a Schedule save not done says what was being done, refused, not answered or restarted; done says nothing', async () => {
  const { saveWords } = await import('./saveWords.ts');
  const refused = { kind: 'refused', code: 'not_saved', text: 'The schedule could not be saved.', fix: 'Try again.' } as const;
  const lost = { kind: 'unconfirmed' } as const;
  const table: [Parameters<typeof saveWords>[0], string, string][] = [
    ['timed.add', 'The timed look was not added: The schedule could not be saved. Try again. What you entered is still here, and Save sends it again.', 'We couldn’t confirm the timed look was added. The list shows it if it was: if it is not there, close this and add it again.'],
    ['timed.change', 'The timed look was not changed: The schedule could not be saved. Try again. What you entered is still here, and Save sends it again.', 'We couldn’t confirm the timed look was changed. The list shows it as it is kept. What you entered is still here, and Save sends it again.'],
    ['timed.on', 'The timed look was not switched on: The schedule could not be saved. Try again.', 'We couldn’t confirm the timed look was switched on. Its switch shows what is kept.'],
    ['timed.off', 'The timed look was not switched off: The schedule could not be saved. Try again.', 'We couldn’t confirm the timed look was switched off. Its switch shows what is kept.'],
    ['timed.remove', 'The timed look was not removed: The schedule could not be saved. Try again.', 'We couldn’t confirm the timed look was removed. The list shows what is kept.'],
    ['locate', 'Where the house is was not set: The schedule could not be saved. Try again. What you entered is still here, and Save sends it again.', 'We couldn’t confirm where the house is was set. The day shows sunset once Glowstack has it. What you entered is still here, and Save sends it again.'],
  ];
  for (const [action, no, unknown] of table) {
    assert.equal(saveWords(action, refused), no, `${action} refused`);
    assert.equal(saveWords(action, lost), unknown, `${action} not answered`);
    assert.match(saveWords(action, { kind: 'restarted' })!, /^Glowstack restarted before it answered, so it isn’t known\. /, `${action} restarted`);
    assert.equal(saveWords(action, { kind: 'done', reply: {} as never }), null, `${action} done`);
    for (const out of [refused, lost, { kind: 'restarted' } as const]) assert.ok(!/\bmoved\b/.test(saveWords(action, out)!), `${action}: never "moved"`);
  }
});
