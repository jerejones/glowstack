// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aboutPlace, hereWords, lightAt, sample, tapped } from './place.ts';
import type { Strip } from '../api/types.gen.ts';

const look = (id: string, spans: [number, number][], mode: 'off' | 'mixes' = 'off') => ({
  id, name: id, look: id, see_through: { mode, amount: 1, gaps: mode !== 'off' },
  place: { spans, targets: [], except: [], name: '', lights: 0 },
});

test('the core sample: what shows here, and what is underneath', () => {
  const place: [number, number][] = [[10, 19]];
  const rows = sample(place, [
    look('top', [[10, 19]]),
    look('under', [[0, 30]]),
    look('elsewhere', [[40, 50]]),
  ]);
  assert.deepEqual(rows.map((r) => [r.id, r.here]), [['top', 'showing'], ['under', 'hidden']]);
});

test('taken off just here: what was underneath shows', () => {
  // "top" now has a gap where the place is (its except), so "under" shows there.
  const rows = sample([[10, 19]], [look('top', [[0, 9], [20, 30]]), look('under', [[0, 30]])]);
  assert.deepEqual(rows.map((r) => [r.id, r.here]), [['under', 'showing']]);
});

test('a see-through look lets the one under it show through; part covered is part', () => {
  const rows = sample([[0, 9]], [look('sparkle', [[0, 9]], 'mixes'), look('half', [[0, 4]]), look('base', [[0, 9]])]);
  assert.deepEqual(rows.map((r) => [r.id, r.here]), [['sparkle', 'showing'], ['half', 'through'], ['base', 'part']]);
});

const strip = (id: string, rungs: string[]): Strip => ({
  id, name: id, place: rungs[0]!, controller: 0, spans: [[0, 9]], first: 0, last: 9, lights: 10, dead: 0, length: 1, condition: 'working', drawn: true, zone: 'z',
  ladder: rungs.map((r) => ({ place: r, name: r, also: [], lights: 10 })),
});

test('a tap chooses the strip; a tap again on it widens one rung, and stops at Everything', () => {
  const strips = [strip('a', ['run:a', 'eave', 'shed', 'everything']), strip('b', ['run:b', 'shed', 'everything'])];
  let now = { strip: null as string | null, place: null as string | null };
  const go = (i: number) => {
    const t = tapped(strips, i, now)!;
    now = t;
    return t.place;
  };
  assert.deepEqual([go(0), go(0), go(0), go(0), go(0)], ['run:a', 'eave', 'shed', 'everything', 'everything']);
  assert.equal(go(1), 'run:b');
  assert.equal(tapped(strips, null, now), null);
});

test('a light by its number along a strip, either way round', () => {
  const s = { first: 100, last: 109, lights: 10, reversed: false };
  assert.equal(lightAt(s, 1), 100);
  assert.equal(lightAt({ ...s, reversed: true }, 1), 109);
  assert.equal(lightAt(s, 11), null);
  assert.equal(lightAt(s, 0), null);
});

test('the line under a place', () => {
  assert.equal(aboutPlace({ lights: 1290, strips: ['Arch', 'Window loop'], zone: 'Porch' }), 'Arch and Window loop · 1,290 lights · part of Porch');
  assert.equal(aboutPlace({ lights: 5, strips: ['a', 'b', 'c'], zone: null }), '3 strips · 5 lights');
  // FX1c, PT35: one strip of the place's own name is not said again under the title.
  assert.equal(aboutPlace({ lights: 640, strips: ['Den'], zone: null, name: 'Den' }), '640 lights');
  assert.equal(aboutPlace({ lights: 640, strips: ['Den'], zone: 'Porch', name: 'Den' }), '640 lights · part of Porch');
  assert.equal(aboutPlace({ lights: 640, strips: ['Den rail'], zone: null, name: 'Den' }), 'Den rail · 640 lights', 'a strip of another name is said');
});

test('a look\'s line on a place: underneath only when hidden there, and the counts said once (FX1, D28, D29)', () => {
  const part = { shows: 'part', text: 'Shows on 1,250 of its 2,040 lights here.' };
  assert.equal(hereWords(1, 'hidden', { shows: 'none', text: 'Hidden here under the looks above.' }, false), 'Underneath, hidden for now.');
  assert.equal(hereWords(1, 'hidden', { shows: 'none', text: 'Hidden here under the looks above. 4 of them are not known: x.' }, false), 'Underneath, hidden for now. 4 of them are not known: x.');
  assert.equal(hereWords(1, 'through', { shows: 'all', text: 'Shows here.' }, false), 'Shows here.', 'a look shown through one above is not "underneath"');
  assert.equal(hereWords(0, 'showing', part, true), '', "the place's line under it speaks for its one look: nothing said twice (FX1c, PT3, PT6)");
  assert.equal(hereWords(0, 'showing', part, false), 'Shows on 1,250 of its 2,040 lights here.');
  assert.equal(hereWords(0, 'showing', null, false), 'Checking…');
});

test("a look on a place none of whose strips can light stays dark there, never \"not known\" (FX1c, PT5)", () => {
  const stays = { shows: 'unknown', text: "It stays dark: it is on strips that aren't connected yet." };
  assert.equal(hereWords(0, 'showing', stays, true), '', "the place's own line says it");
  assert.equal(hereWords(0, 'showing', stays, false), "It stays dark: it is on strips that aren't connected yet.");
});
