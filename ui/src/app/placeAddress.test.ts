// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { choiceOf, forOf, nameOf, sameAs } from './placeAddress.ts';

const place = (id: string, name: string, a: number, b: number) => ({ id, name, spans: [[a, b]] as [number, number][], lights: b - a + 1 });
const SITE = {
  places: [place('porch', 'Porch', 0, 39), place('porch-steps', 'Porch steps', 0, 29), place('shed-door', 'Shed door', 50, 59)],
  strips: [{ id: 'step-2', name: 'Step 2', place: 'run:step-2', first: 10, last: 19 }],
  groups: [],
  columns: [],
} as never;

test('the address keeps one place as its id, and a set whole', () => {
  assert.equal(forOf({ targets: ['porch'], except: [] }), 'porch');
  assert.equal(forOf(null), null);
  const set = { targets: ['porch', 'shed-door'], except: ['run:step-2'] };
  assert.equal(forOf(set), 'porch,shed-door,!run:step-2');
  assert.deepEqual(choiceOf(forOf(set)), set);
  assert.deepEqual(choiceOf('porch'), { targets: ['porch'], except: [] });
  assert.equal(choiceOf(''), null);
  assert.equal(choiceOf('!porch'), null, 'only an exception: nothing');
  assert.ok(sameAs(choiceOf('shed-door,porch'), choiceOf('porch,shed-door')));
  assert.ok(!sameAs(choiceOf('porch'), choiceOf('porch,!run:step-2')));
});

test('a set is named as the server names a look\'s place, the same on every screen', () => {
  assert.equal(nameOf('porch', SITE), 'Porch');
  assert.equal(nameOf('run:step-2', SITE), 'Step 2', 'a strip\'s own place by the strip\'s name');
  assert.equal(nameOf('porch,shed-door', SITE), 'Porch and Shed door');
  assert.equal(nameOf('porch,!run:step-2', SITE), 'Porch, except Step 2');
  assert.equal(nameOf(undefined, SITE), null);
});
