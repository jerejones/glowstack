// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barTopAtFirst, cardForm, fitStage, heldRoom, houseDark, pictureSays, spansMeet, favoritesRow, fold, onTheHouse, percent, stack, timeLeft } from './tonight.ts';
import type { LibraryLook } from '../api/types.gen.ts';

test('up to three looks are full cards; beyond that the newest two, and the rest fold', () => {
  for (const n of [0, 1, 2, 3]) assert.deepEqual(fold(Array.from({ length: n }, (_, i) => i)), { full: Array.from({ length: n }, (_, i) => i), folded: [] });
  assert.deepEqual(fold([1, 2, 3, 4, 5]), { full: [1, 2], folded: [3, 4, 5] });
  assert.equal(fold(Array.from({ length: 12 }, (_, i) => i)).folded.length, 10);
});

test('the stack as drawn: full cards joined by "on top of", the folded lines under "on top of N more"', () => {
  const words = (n: number) => stack(Array.from({ length: n }, (_, i) => i)).map((x) => `${x.kind}${x.over ? ` (${x.over})` : ''}`);
  assert.deepEqual(words(1), ['card']);
  assert.deepEqual(words(2), ['card', 'card (on top of)']);
  assert.deepEqual(words(3), ['card', 'card (on top of)', 'card (on top of)']);
  assert.deepEqual(words(5), ['card', 'card (on top of)', 'line (on top of 3 more)', 'line', 'line']);
  assert.deepEqual(words(0), []);
});

test('the time a look has left', () => {
  const now = Date.parse('2026-11-10T20:00:00Z');
  const at = (ms: number) => new Date(now + ms).toISOString();
  const clock = () => '9:00 am';
  assert.equal(timeLeft(null, now, clock), null);
  assert.equal(timeLeft(at(20_000), now, clock), 'ending now');
  assert.equal(timeLeft(at(9 * 60_000 - 1000), now, clock), '9 min left');
  assert.equal(timeLeft(at(60 * 60_000), now, clock), '1 h left');
  assert.equal(timeLeft(at(80 * 60_000), now, clock), '1 h 20 min left');
  assert.equal(timeLeft(at(13 * 3600_000), now, clock), 'ends at 9:00 am');
});

test('the heading counts the looks once some fold', () => {
  assert.equal(onTheHouse(3), 'On the house');
  assert.equal(onTheHouse(5), 'On the house · 5 looks');
});

test('percent', () => {
  assert.equal(percent(1), '100%');
  assert.equal(percent(0.604), '60%');
  assert.equal(percent(2), '100%');
});

const look = (id: string, favorite: boolean): LibraryLook => ({
  id, name: id, pattern: 'solid', favorite, source: 'config', travel: 'flow', thumb: '1',
  line: '', tags: [], main: [], travel_kind: 'flow', moves: false, see_through: { mode: 'off', amount: 1, gaps: false }, described: false,
});

test('the favorites row: the favorites, or the first six looks with "Choose favorites"', () => {
  assert.deepEqual(favoritesRow([look('a', false), look('b', true)]), { title: 'Favorites', looks: [look('b', true)], choose: false });
  const none = favoritesRow(Array.from({ length: 9 }, (_, i) => look(String(i), false)));
  assert.equal(none.title, 'Looks');
  assert.equal(none.looks.length, 6);
  assert.ok(none.choose);
  assert.deepEqual(favoritesRow(null), { title: 'Looks', looks: [], choose: true });
});

test('a card says in one line when its look cannot show', () => {
  assert.deepEqual(cardForm({ showing: 'all', not_showing: null }), { kind: 'card' });
  assert.deepEqual(cardForm({ showing: 'hidden', not_showing: { step: 'look', cause: 'covered', text: 'hidden under Aurora' } }), { kind: 'hidden', text: 'hidden under Aurora' });
  // Covered in part still shows: a card.
  assert.deepEqual(cardForm({ showing: 'part', not_showing: { step: 'look', cause: 'covered', text: 'hidden under Aurora' } }), { kind: 'card' });
  assert.deepEqual(cardForm({ showing: 'all', not_showing: { step: 'strips', cause: 'not_wired', text: "6 strips aren't wired yet" } }), { kind: 'unwired' });
  assert.deepEqual(cardForm({ showing: 'all', not_showing: { step: 'dimmers', cause: 'zone_dimmer', text: 'Porch is at 0%' } }), { kind: 'amber', text: 'Porch is at 0%' });
});

test("Tonight's one line under the house speaks for all that is on, in decision 20's words (FX1, D27; FX1c, PT13)", () => {
  // An invented site: six strips; a, b working, c and d not wired; e needs repair, f to be replaced.
  const strip = (id: string, first: number, condition: 'working' | 'not_wired' | 'repair' | 'replace') => ({ id, first, last: first + 9, condition });
  const strips = [strip('a', 0, 'working'), strip('b', 10, 'working'), strip('c', 20, 'not_wired'), strip('d', 30, 'not_wired'), strip('e', 40, 'repair'), strip('f', 50, 'replace')];
  const on = (...spans: [number, number][]) => ({ place: { spans } });
  assert.equal(houseDark([], strips, [], 'all'), null, 'nothing on');
  assert.equal(houseDark([on([0, 19])], strips, [], 'all'), null, 'all it covers can light: nothing to say');
  assert.deepEqual(houseDark([on([0, 9]), on([20, 39])], strips, [], 'all'), { says: "2 strips aren't wired yet, so part of what's on stays dark.", mark: 'not_wired', to: 'all' }, 'counted across every look on, not the top one alone');
  assert.deepEqual(houseDark([on([20, 59])], strips, [], 'all'), { says: "4 strips can't light, so part of what's on stays dark.", mark: 'not_wired', to: 'all' }, 'more than one reason: one count, no list; the mark the commonest reason\'s');
  assert.deepEqual(houseDark([on([0, 19])], strips, [{ id: 'b', answers: false }], 'all'), { says: "1 strip isn't answering, so what part of what's on shows is not known.", mark: 'unanswered', to: 'all' }, 'not known is never said dark');
  assert.equal(houseDark([on([20, 29])], strips, [], null), null, 'no whole-house place to lead to');
});

test('"on top of" joins a card to the one above only where their places meet (FX1, D17)', () => {
  const l = (id: string, spans: [number, number][]) => ({ id, spans });
  const over = stack([l('a', [[0, 9]]), l('b', [[20, 29]]), l('c', [[0, 99]])], (x, y) => spansMeet(x.spans, y.spans)).map((r) => r.over);
  assert.deepEqual(over, [null, null, 'on top of'], 'apart: nothing joins them; the whole house is under the one above it');
});

test('the picture on Tonight gives up height so the newest card is whole above the tab bar, down to a floor (FX1b, P8)', () => {
  assert.equal(fitStage({ stageTop: 100, below: 200, barTop: 760 }), 260, 'room enough: its full height');
  assert.equal(fitStage({ stageTop: 100, below: 450, barTop: 760 }), 202, 'less room: the newest card ends 8 px above the bar');
  assert.equal(fitStage({ stageTop: 100, below: 700, barTop: 760 }), 120, 'never under its floor');
});

test('the picture is named by what is on and what stays dark, in the line\'s words (FX1c, PT28)', () => {
  assert.equal(pictureSays([], null), 'The house, drawn from its lights: nothing is on.');
  assert.equal(pictureSays([{ name: 'Ember', where: 'Porch' }], null), 'The house, drawn from its lights. On it: Ember on Porch.');
  const dark = "2 strips aren't wired yet, so part of what's on stays dark.";
  assert.equal(
    pictureSays([{ name: 'Ember', where: 'Porch' }, { name: 'Drift', where: 'Fence' }], dark),
    `The house, drawn from its lights. On it: Ember on Porch; Drift on Fence. ${dark}`,
  );
  const six = ['A', 'B', 'C', 'D', 'E', 'F'].map((name) => ({ name, where: 'Yard' }));
  assert.equal(pictureSays(six, null), 'The house, drawn from its lights. On it: A on Yard; B on Yard; C on Yard; D on Yard; and 2 more looks.');
  assert.match(pictureSays(six.slice(0, 5), null), /and 1 more look\.$/);
});

test("the tab bar's top on the first screen is the same however far Tonight is scrolled when it is measured (T-frame)", () => {
  // A window 844 px tall, a bar 84 px tall stuck at its foot: 760 on the first screen, scrolled or not.
  assert.equal(barTopAtFirst({ top: 760, height: 84 }, 0, 844), 760, 'at the top');
  assert.equal(barTopAtFirst({ top: 760, height: 84 }, 343, 844), 760, 'scrolled 343 px, the bar still at the foot: never 760 + 343');
  // A page that ends above the window's foot: the bar stands where the page ends.
  assert.equal(barTopAtFirst({ top: 600, height: 84 }, 0, 844), 600, 'a short page, at the top');
  assert.equal(barTopAtFirst({ top: 500, height: 84 }, 100, 844), 600, 'a short page, scrolled to its end');
  assert.equal(barTopAtFirst(null, 343, 844), 844, 'no bar: the window\'s foot');
});

// A window 932 px tall, the screen from 0 with the tab bar's 84 px after it in the flow.
const at = (scrollY: number, docHeight = 1003) => heldRoom({ scrollY, innerHeight: 932, screenTop: 0, after: 84, docHeight });

test('the page is held as long as what is on screen needs, and no longer (T-frame, review 1, M3)', () => {
  assert.equal(at(0), 848, 'at the top: the first screen, under the bar');
  assert.equal(at(71), 919, "scrolled to the end: the screen keeps the page's end where the window ends");
  // Another hand shortens the screen by 70 px: what holdEnd set at 71 keeps the page 1003 long, so the scroll stays.
  assert.equal(at(71) + 84, 1003, 'the page as long as before');
  assert.equal(at(30), 878, 'scrolling up gives the room back as it goes out of sight');
  assert.equal(at(200), 919, 'past the end (an overscroll): no more than the end needs');
  assert.equal(heldRoom({ scrollY: 0, innerHeight: 932, screenTop: 1000, after: 84, docHeight: 2000 }), 0, 'never below nothing');
});
