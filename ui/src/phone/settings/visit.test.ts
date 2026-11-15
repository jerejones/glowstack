// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { changedIn, inVisit, leftFor, onVisit, visitChanged, visitGroup } from './visit.ts';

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

test('a visit that has changed the house offers its Undo on Adjust until it ends (FX1c, PT18)', () => {
  let heard = 0;
  const off = onVisit(() => heard++);
  leftFor('');
  visitGroup('9', () => 'g9');
  assert.equal(visitChanged('9'), false, 'nothing changed yet');
  changedIn('9');
  assert.equal(visitChanged('9'), true, 'a change done in the visit');
  leftFor('look/9/place');
  assert.equal(visitChanged('9'), true, "the look's list of places is the same visit");
  changedIn('8');
  assert.equal(visitChanged('8'), false, 'another look is not this visit');
  leftFor('');
  assert.equal(visitChanged('9'), false, 'back on Tonight: the visit is over');
  assert.ok(heard >= 3, 'each change to the visit is heard');
  off();
});
