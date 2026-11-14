// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { match } from '../app/routes.ts';
import { baseOf, pathOfSub, sameSub, subOf } from './subRoute.ts';

const at = (path: string) => {
  const [p = '', q = ''] = path.split('?');
  return match(p.split('/').map(decodeURIComponent), q);
};

test('review 1, S3: what the panel has open is its address, both ways', () => {
  const cases: [string, ReturnType<typeof subOf>][] = [
    ['look/busy-01', null],
    ['look/busy-01/setting?name=see-through', { kind: 'setting', key: 'see-through', band: null }],
    ['look/busy-01/setting?name=colors&band=2', { kind: 'setting', key: 'colors', band: 2 }],
    ['look/busy-01/place', { kind: 'place' }],
    // S6, S18: a look's time is its own address, opening its time in its own panel.
    ['look/busy-01/time', { kind: 'time' }],
    ['try', null],
    ['try?setting=palette', { kind: 'setting', key: 'palette', band: null }],
    ['try/place', { kind: 'place' }],
    ['try/time', { kind: 'time' }],
  ];
  for (const [path, sub] of cases) {
    const m = at(path);
    assert.deepEqual(subOf(m), sub, path);
    const base = baseOf(m);
    assert.ok(base, path);
    assert.equal(pathOfSub(sub, base), path, `${path} round trip`);
  }
  // S10: the phone's addresses of a try-on's settings open the panel's own: a named setting, or its top.
  assert.deepEqual(subOf(at('try/setting?name=palette')), { kind: 'setting', key: 'palette', band: null });
  assert.deepEqual(baseOf(at('try/setting?name=palette')), { kind: 'try' });
  assert.equal(subOf(at('try/more')), null);
  assert.deepEqual(baseOf(at('try/more')), { kind: 'try' });
  // Elsewhere the panel's subs have no address; a band that is not one is none.
  assert.equal(baseOf(at('looks')), null);
  assert.deepEqual(subOf(at('look/x/setting?name=colors&band=-1')), { kind: 'setting', key: 'colors', band: null });
  assert.ok(sameSub({ kind: 'setting', key: 'a', band: null }, { kind: 'setting', key: 'a', band: null }));
  assert.ok(!sameSub({ kind: 'setting', key: 'a', band: 1 }, { kind: 'setting', key: 'a', band: null }));
  assert.ok(!sameSub(null, { kind: 'place' }));
});
