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

test('FX2b review 1, M2: a chosen row says its brightness beside the room of the value waiting, held, so a value waiting adds no line and widens none', () => {
  const was = rowWords('Warm white', { percent: 40, place: 'Eave', waiting: null, chosen: true });
  const now = rowWords('Warm white', { percent: 40, place: 'Eave', waiting: { percent: 70, place: 'Eave' }, chosen: true });
  assert.equal(was.percent, null);
  const seen = (r: typeof was) => r.lines.map((l) => l.parts.filter((p) => !p.held).map((p) => p.text).join(''));
  const drawn = (r: typeof was) => r.lines.map((l) => l.parts.map((p) => p.text).join(''));
  assert.deepEqual(seen(was), ['40% on the house', 'Eave']);
  assert.deepEqual(drawn(was), ['40% on the house · 100% waiting', 'Eave'], 'the widest value waiting held, not seen');
  assert.equal(now.lines.length, was.lines.length, 'the same lines: nothing above the strip moves');
  assert.deepEqual(seen(now), ['40% on the house · 70% waiting', 'Eave']);
  assert.ok(drawn(now)[0]!.length <= drawn(was)[0]!.length, 'no wider than the room held');
  assert.deepEqual(now.lines.flatMap((l) => l.parts).filter((p) => p.tone === 'cool').map((p) => p.text), ['70% waiting']);
  assert.deepEqual(was.lines.flatMap((l) => l.parts).filter((p) => p.held).map((p) => p.text), [' · ', '100% waiting']);
});

test('FX2b-room, read 3: a chosen row with a place waiting adds no line; it says the place waiting in its spoken name', () => {
  const was = rowWords('Warm white', { percent: 40, place: 'Eave', waiting: null, chosen: true });
  const now = rowWords('Warm white', { percent: 40, place: 'Eave', waiting: { percent: 40, place: 'Far west fence sections past the cart gate' }, chosen: true });
  assert.equal(now.lines.length, was.lines.length, 'no line added');
  assert.ok(now.trying, 'marked as a try-on');
  assert.match(now.label, /Waiting: Far west fence sections past the cart gate/);
  const other = rowWords('Warm white', { percent: 40, place: 'Eave', waiting: { percent: 40, place: 'Porch' } });
  assert.deepEqual(other.lines.map((l) => l.parts.map((p) => p.text).join('')), ['Eave', 'Waiting: Porch'], 'an unchosen row keeps its line');
});
