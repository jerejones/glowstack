// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeOf, placesOf } from './subject.ts';

test('a change goes to the house for a look that is on, to the try-on for a try-on\'s look, and nowhere else', () => {
  const v = { color: '#00ff00' };
  assert.deepEqual(changeOf({ kind: 'look', id: 'busy-01' }, v), { name: 'look.change', args: { look: 'busy-01', settings: v } });
  assert.deepEqual(changeOf({ kind: 'try', item: 'n3' }, v), { name: 'tryon.change', args: { item: 'n3', settings: v } });
});

test('each context has its own screens, and a band its own color screen', () => {
  const look = placesOf({ kind: 'look', id: 'busy-01' });
  assert.equal(look.more, 'look/busy-01/more');
  assert.equal(look.setting('color'), 'look/busy-01/setting?name=color');
  assert.equal(look.setting('colors', 2), 'look/busy-01/setting?name=colors&band=2');
  assert.equal(look.back, 'look/busy-01');
  const tried = placesOf({ kind: 'try', item: 'n3' });
  assert.equal(tried.more, 'try/more?item=n3');
  assert.equal(tried.setting('color'), 'try/setting?item=n3&name=color');
  assert.equal(tried.setting('colors', 0), 'try/setting?item=n3&name=colors&band=0');
  assert.equal(tried.back, 'try');
});
