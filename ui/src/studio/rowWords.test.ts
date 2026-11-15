// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rowWords } from './rowWords.ts';

const cool = (w: ReturnType<typeof rowWords>) => w.lines.flatMap((l) => l.parts).filter((p) => p.tone === 'cool').map((p) => p.text);

test('rowWords: nothing waiting is the house values, nothing cool, no try-on mark', () => {
  const w = rowWords('Warm white', { percent: 40, place: 'Eave', waiting: null });
  assert.equal(w.percent, '40%');
  assert.deepEqual(w.lines.map((l) => l.parts.map((p) => p.text).join('')), ['Eave']);
  assert.deepEqual(cool(w), []);
  assert.equal(w.trying, false);
  assert.equal(w.label, 'Warm white, 40%, on Eave');
});

test('rowWords: a waiting brightness is said beside the house one, and only it is cool', () => {
  const w = rowWords('Warm white', { percent: 40, place: 'Eave', waiting: { percent: 70, place: 'Eave' } });
  assert.equal(w.percent, null, 'the bare percent is not shown when it is about to change');
  assert.deepEqual(w.lines.map((l) => l.parts.map((p) => p.text).join('')), ['40% on the house · 70% waiting', 'Eave']);
  assert.deepEqual(cool(w), ['70% waiting']);
  assert.equal(w.trying, true);
  assert.equal(w.label, 'Warm white, 40% on the house, 70% waiting, on Eave');
});

test('rowWords: a waiting place is its own cool line under the house place; the percent stays plain', () => {
  const w = rowWords('Warm white', { percent: 40, place: 'Eave', waiting: { percent: 40, place: 'Fence' } });
  assert.equal(w.percent, '40%');
  assert.deepEqual(w.lines.map((l) => l.parts.map((p) => p.text).join('')), ['Eave', 'Waiting: Fence']);
  assert.deepEqual(cool(w), ['Waiting: Fence']);
  assert.equal(w.label, 'Warm white, 40%, on Eave, Waiting: Fence');
});

test('rowWords: an edit that changes nothing still marks the row, with nothing cool', () => {
  const w = rowWords('Warm white', { percent: 40, place: 'Eave', waiting: { percent: 40, place: 'Eave' } });
  assert.equal(w.trying, true);
  assert.deepEqual(cool(w), []);
});

test('rowWords: see-through is said last, as the row said it before', () => {
  assert.equal(rowWords('Mist', { percent: 30, place: 'Ridge', waiting: null, sheer: true }).label, 'Mist, 30%, on Ridge, see-through');
});

test('FX2b review 1, M2: a chosen row says its brightness on a line of its own and holds the waiting line\'s place, so a value waiting adds no line', () => {
  const was = rowWords('Warm white', { percent: 40, place: 'Eave', waiting: null, chosen: true });
  const now = rowWords('Warm white', { percent: 40, place: 'Eave', waiting: { percent: 70, place: 'Eave' }, chosen: true });
  assert.equal(was.percent, null);
  assert.deepEqual(was.lines.map((l) => [l.parts.map((p) => p.text).join(''), l.held ?? false]), [['40% on the house', false], ['', true], ['Eave', false]]);
  assert.equal(now.lines.length, was.lines.length, 'the same lines: nothing above the strip moves');
  assert.deepEqual(now.lines.map((l) => l.parts.map((p) => p.text).join('')), ['40% on the house', '70% waiting', 'Eave']);
  assert.deepEqual(now.lines.flatMap((l) => l.parts).filter((p) => p.tone === 'cool').map((p) => p.text), ['70% waiting']);
});
