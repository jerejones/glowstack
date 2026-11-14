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

// S36 (FX2): the shortest way that is true, from the lights, whatever made the set: zones whole then places, or
// "X, except a, b" (X Everything, a zone or a group) where that names fewer things; a tie stays a list.
test('a set is written the shortest way that is true (S36)', () => {
  const pl = (id: string, name: string, spans: [number, number][], zone?: string) => ({ id, name, spans, ...(zone ? { zone } : {}) });
  const places = [
    { id: 'everything', name: 'Everything', spans: [[0, 79]] as [number, number][], everything: true },
    pl('shed', 'Shed', [[0, 19]], 'shed'),
    pl('eave', 'Eave', [[0, 9]]),
    pl('ridge', 'Ridge', [[10, 19]]),
    pl('fence', 'Fence', [[20, 39]], 'fence'),
    pl('cart-gate', 'Cart gate', [[20, 29]]),
    pl('long-run', 'Long run', [[30, 39]]),
    pl('porch', 'Porch', [[40, 69]], 'porch'),
    pl('steps', 'Steps', [[40, 49]]),
    pl('rail', 'Rail', [[50, 59]]),
    pl('posts', 'Posts', [[60, 69]]),
    pl('awning', 'Awning', [[70, 79]], 'awning'),
  ];
  const set = (...s: [number, number][]) => ({ targets: [{ id: 'x', name: 'x', listed: true }, { id: 'y', name: 'y', listed: true }], except: [{ id: 'z', name: 'z', listed: true }], name: 'the server’s', spans: s });
  const rows: [string, ReturnType<typeof set>, string][] = [
    ['everything less a whole zone: that zone, not its places', set([0, 39], [70, 79]), 'Everything, except Porch'],
    ['a tie stays a list', set([0, 39]), 'Shed and Fence'],
    ['a zone and a place: a list of two', set([0, 19], [20, 29]), 'Shed and Cart gate'],
    ['everything less one place', set([0, 39], [50, 79]), 'Everything, except Steps'],
    ['three places from three zones stay a list', set([0, 9], [20, 29], [40, 49]), 'Eave, Cart gate and Steps'],
    ['a zone less a place', set([40, 49], [60, 69]), 'Steps and Posts'],
    ['everything less two zones’ places', set([10, 19], [30, 79]), 'Everything, except Eave and Cart gate'],
  ];
  for (const [what, w, want] of rows) assert.equal(placeLine(w, { places }), want, what);
  assert.equal(placeLine(set([0, 39], [70, 79]), { places, joiner: 'commas' }), 'Everything, except Porch');
});
