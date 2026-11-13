// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The test navigations rule, tried with each planted load and with what
// passes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { navigationProblems } from './navigation.ts';

test('a full page load outside leave is refused, whatever it is', () => {
  for (const load of ['await page.goto(url);', 'await other.page.reload();', 'await p.goBack();', 'await page.goForward({ waitUntil: "load" });']) {
    assert.equal(navigationProblems('e2e/x.test.mjs', load).length, 1, load);
  }
});

test('a load through leave or goto, the wrapper itself, the page\'s own and a comment pass', () => {
  const ok = [
    'await goto(page, url, { waitUntil: "load" });',
    'await leave(page, () => page.goBack());',
    'await leave(other.page, async () => other.page.reload());',
    'await page.evaluate(() => location.reload());',
    '// page.goto(url) is not made here',
  ].join('\n');
  assert.deepEqual(navigationProblems('e2e/x.test.mjs', ok), []);
  assert.deepEqual(navigationProblems('e2e/navigate.mjs', 'return leave(page, () => page.goto(url, opts));\nawait page.goto(u);'), []);
});

test('a leave around another page\'s load does not cover it', () => {
  assert.equal(navigationProblems('e2e/x.test.mjs', 'await leave(page, () => other.goBack());').length, 1);
});
