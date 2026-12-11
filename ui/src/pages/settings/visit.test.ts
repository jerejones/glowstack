// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { inVisit, leftFor, visitGroup } from './visit.ts';

test("a visit to a look's settings is one group, from its first screen until the screen leaves them", () => {
  let n = 0;
  const id = () => `g${++n}`;
  const more = visitGroup('7', id);
  leftFor('look/7/setting?name=color');
  assert.equal(visitGroup('7', id), more, 'its color screen is the same visit');
  leftFor('look/7/setting?name=bands&band=2');
  leftFor('look/7/more');
  leftFor('look/7');
  assert.equal(visitGroup('7', id), more, 'More settings again, and Adjust, are the same visit');
  leftFor('');
  const again = visitGroup('7', id);
  assert.notEqual(again, more, 'back from Tonight is a new visit');
  assert.notEqual(visitGroup('8', id), again, 'another look is another visit');
  assert.equal(inVisit('look/7%2Fx/more', '7/x'), true);
  assert.equal(inVisit('looks', '7'), false);
});
