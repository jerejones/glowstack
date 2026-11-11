// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chips, defaultFilter, matches, noMatch, pick, type Described } from './looks.ts';

const look = (id: string, more: Partial<Described> = {}): Described => ({
  id, name: id.replace(/-/g, ' '), pattern: 'solid', favorite: false, source: 'config', travel: 'flow', thumb: '',
  line: '', tags: [], main: [], travel_kind: 'flow', moves: false, see_through: { mode: 'off', amount: 1, gaps: false }, described: false, ...more,
});

const LOOKS = [
  look('hearth-glow', { favorite: true, tags: ['calm'] }),
  look('cinder-walk', { tags: ['lively', 'holidays'] }),
  look('lantern-show', { show: true, tags: ['holidays'] }),
];

test('chips: favorites when there are any, all, each tag once, shows, build your own', () => {
  assert.deepEqual(chips(LOOKS, 4).map((c) => c.label), ['Favorites', 'All', 'Calm', 'Lively', 'Holidays', 'Shows', 'Build your own']);
  assert.deepEqual(chips([look('a')], 0).map((c) => c.label), ['All']);
});

test('the first chip chosen is Favorites, else All', () => {
  assert.equal(defaultFilter(LOOKS).kind, 'favorites');
  assert.equal(defaultFilter([look('a')]).kind, 'all');
});

test('a search finds by name and tag, every word', () => {
  assert.ok(matches(LOOKS[1] as Described, 'CINDER'));
  assert.ok(matches(LOOKS[1] as Described, 'cinder holidays'));
  assert.ok(!matches(LOOKS[1] as Described, 'cinder calm'));
  assert.ok(matches(LOOKS[0] as Described, '  '));
});

test('pick filters by chip and search', () => {
  assert.deepEqual(pick(LOOKS, { kind: 'tag', tag: 'holidays' }, '').map((l) => l.id), ['cinder-walk', 'lantern-show']);
  assert.deepEqual(pick(LOOKS, { kind: 'shows' }, '').map((l) => l.id), ['lantern-show']);
  assert.deepEqual(pick(LOOKS, { kind: 'favorites' }, 'comet'), []);
  assert.deepEqual(pick(LOOKS, { kind: 'build' }, ''), []);
});

test('no match says what was searched and offers the wider search', () => {
  assert.deepEqual(noMatch({ kind: 'favorites' }, 'xmas ', 31), {
    title: 'No favorites match “xmas”', line: 'You searched your favorites. There are 31 looks in all.', wider: 'Search all 31 looks',
  });
  assert.equal(noMatch({ kind: 'all' }, 'xmas', 31).wider, null);
});
