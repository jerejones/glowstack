// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// inspect() and markTexts() run in the page, each on its own, so each
// carries its own copy of shownOf (which part of a text its overflow
// clips leave painted). The two must be the same code, or the words the
// sweep counts and the pixels it reads could disagree (F4c.2, guarantee
// 19). Runs without a browser, from scripts/check.sh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspect, markTexts } from './inspect.mjs';

const copy = (fn) => {
  const src = fn.toString();
  const a = src.indexOf('  const shownOf = ');
  assert.ok(a > 0, `${fn.name} has a shownOf`);
  const end = '\n  };\n';
  return src.slice(a, src.indexOf(end, a) + end.length);
};

test('inspect and markTexts decide what is painted with the same code', () => {
  assert.equal(copy(markTexts), copy(inspect));
});
