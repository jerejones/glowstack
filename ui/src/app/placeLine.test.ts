// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { joinNames, placeLine, sameSpans } from './placeLine.ts';

const ref = (id: string, name: string) => ({ id, name, listed: true });
const where = (on: [string, string][], off: [string, string][] = [], spans: [number, number][] = []) => ({
  targets: on.map(([i, n]) => ref(i, n)),
  except: off.map(([i, n]) => ref(i, n)),
  name: 'server words',
  spans,
});

test('a list is joined with "and" on the phone and commas in the stack', () => {
  assert.equal(joinNames([]), '');
  assert.equal(joinNames(['Porch']), 'Porch');
  assert.equal(joinNames(['Shed', 'Porch steps']), 'Shed and Porch steps');
  assert.equal(joinNames(['A', 'B', 'C']), 'A, B and C');
  assert.equal(joinNames(['A', 'B', 'C'], 'commas'), 'A, B, C');
});

test('one place is its name', () => {
  assert.equal(placeLine(where([['porch', 'Porch']])), 'Porch');
});

test('a set of places, and one with places taken out', () => {
  assert.equal(placeLine(where([['shed', 'Shed'], ['porch-steps', 'Porch steps']])), 'Shed and Porch steps');
  const desk = where([['fence', 'Fence']], [['cart-gate', 'Cart gate'], ['upper', 'Loft eave']]);
  assert.equal(placeLine(desk), 'Fence, except Cart gate and Loft eave');
  assert.equal(placeLine(desk, { joiner: 'commas' }), 'Fence, except Cart gate, Loft eave');
});

test('a set with exactly one named place’s lights is that place', () => {
  const places = [
    { name: 'Everything', spans: [[0, 99]] as [number, number][] },
    { name: 'Fence', spans: [[10, 19], [30, 39]] as [number, number][] },
  ];
  const w = where([['west', 'West fence'], ['east', 'East fence']], [], [[30, 39], [10, 19]]);
  assert.equal(placeLine(w, { places }), 'Fence');
  const all = where([['a', 'A']], [['b', 'B']], [[0, 49], [50, 99]]);
  assert.equal(placeLine(all, { places }), 'Everything');
  const other = where([['west', 'West fence'], ['east', 'East fence']], [], [[10, 19]]);
  assert.equal(placeLine(other, { places }), 'West fence and East fence');
});

test('a group counts as one thing, in its first member’s place', () => {
  const groups = [{ name: 'Gates', members: ['g1', 'g2'] }];
  assert.equal(placeLine(where([['shed', 'Shed'], ['g1', 'Gate one'], ['g2', 'Gate two']]), { groups }), 'Shed and Gates');
  assert.equal(placeLine(where([['shed', 'Shed'], ['g1', 'Gate one']]), { groups }), 'Shed and Gate one');
  assert.equal(placeLine(where([['fence', 'Fence']], [['g2', 'Gate two'], ['g1', 'Gate one']]), { groups }), 'Fence, except Gates');
});

test('with no parts it says the server’s words', () => {
  assert.equal(placeLine({ targets: null, except: null, name: 'Everything', spans: null }), 'Everything');
});

test('spans compare as sets of lights', () => {
  assert.ok(sameSpans([[0, 4], [5, 9]], [[0, 9]]));
  assert.ok(!sameSpans([[0, 4]], [[0, 5]]));
  assert.ok(sameSpans(null, []));
});
