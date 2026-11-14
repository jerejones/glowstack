// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placesOf } from './subject.ts';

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
