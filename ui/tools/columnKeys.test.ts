// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// FX2d (K-dense's review, N3): a list the stack draws per column is keyed by the column, never by its place: a place can
// be a column of two zones, and React then finds two children with one key. The browser files never caught it: they
// load the built page, whose React does not check keys, so its warning is seen only on the dev server. A lint over the
// stack's source, beside its unit case (stack.test.ts: a place in two zones is two columns, each with its own key).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('the stack keys nothing by a place', () => {
  const src = readFileSync(new URL('../src/studio/Stack.tsx', import.meta.url).pathname, 'utf8');
  const bad = src.split('\n').filter((l) => /\bkey=\{[^}]*\.place\b/.test(l)).map((l) => l.trim());
  assert.deepEqual(bad, []);
});
