// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { current } from './claim.ts';
import type { Why } from '../api/types.gen.ts';

const why = (version: string) => ({ version, shows: 'all', says: 'It isn’t dark: all of its lights are lit.' }) as unknown as Why;

test('a claim about light is shown only while it is for the house as it is now (WP4 review 2, R1 and R2)', () => {
  const got = { query: 'place=porch', claim: { kind: 'ok', why: why('1.4.2') } as const };
  assert.equal(current(got, 'place=porch', '1.4.2').kind, 'ok');
  // The house changed (a setting, a dimmer, a fix): the answer from before it is not shown, whatever it said.
  assert.deepEqual(current(got, 'place=porch', '1.5.2'), { kind: 'checking' });
  // Another place asked about: nothing of the last one's answer.
  assert.deepEqual(current(got, 'place=yard', '1.4.2'), { kind: 'checking' });
  // Not asked yet.
  assert.deepEqual(current(null, 'place=porch', '1.4.2'), { kind: 'checking' });
  // A failure or a gone look is what it is.
  assert.deepEqual(current({ query: 'look=7', claim: { kind: 'gone' } }, 'look=7', '1.5.2'), { kind: 'gone' });
});
