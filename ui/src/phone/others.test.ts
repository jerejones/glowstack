// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { held, live, marks, tagOf, tagText, TAG_MS } from './others.ts';
import type { Change } from '../api/types.gen.ts';

const change = (what: string, ids: string[], by: Change['by']): Change => ({ v: 1, at: '', what, ids, by, text: '' });

test('own changes mark nothing; others mark the look or the dimmer they name', () => {
  const got = marks(
    [
      change('change', ['a'], { kind: 'screen', label: 'Phone 2', screen: 'Phone 2' }),
      change('change', ['b'], { kind: 'screen', label: 'Phone 3', screen: 'Phone 3' }),
      change('dimmer', ['porch'], { kind: 'automation', label: 'Home Assistant' }),
      change('dimmer', [''], { kind: 'cli', label: 'Command line' }),
      change('take_off', ['c'], { kind: 'cli', label: 'Command line' }),
      change('save_look', ['d'], { kind: 'cli', label: 'Command line' }),
    ],
    'Phone 2',
    5,
  );
  assert.deepEqual(got, [
    { kind: 'look', id: 'b', label: 'Phone 3', at: 5 },
    { kind: 'dimmer', id: 'porch', label: 'Home Assistant', at: 5 },
    { kind: 'dimmer', id: '', label: 'Command line', at: 5 },
  ]);
  assert.equal(tagText(got[1]!), 'Home Assistant · just now');
});

test('a tag lasts a minute, and the newest mark wins', () => {
  const a = { kind: 'look' as const, id: 'x', label: 'A', at: 0 };
  const b = { kind: 'look' as const, id: 'x', label: 'B', at: 10 };
  assert.equal(live([a, b], 20).get('look:x')?.label, 'B');
  assert.equal(live([a, b], 10 + TAG_MS).size, 0);
});

test('the whole house changed elsewhere arrives with no ids: it marks the whole house\'s dimmer', () => {
  const got = marks([change('dimmer', [], { kind: 'cli', label: 'Command line' })], 'Phone 2', 7);
  assert.deepEqual(got, [{ kind: 'dimmer', id: '', label: 'Command line', at: 7 }]);
});

test('E4: a new tag waits while a control is dragged, and the one shown before stays; it says who for a minute', () => {
  const old = { kind: 'look', id: '1', label: 'Command line', at: 1000 } as const;
  const fresh = { kind: 'look', id: '1', label: 'Home Assistant', at: 5000 } as const;
  assert.equal(held(old, fresh, true), old, 'a thumb is down: the old tag stays');
  assert.equal(held(null, fresh, true), null, 'a thumb is down: no new tag');
  assert.equal(held(old, fresh, false), fresh, 'the thumb is up: the new tag');
  assert.equal(tagOf(fresh, 5000 + TAG_MS - 1), 'Home Assistant');
  assert.equal(tagOf(fresh, 5000 + TAG_MS), null, 'after a minute, none');
  assert.equal(tagOf(null, 0), null);
});
