// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Tests that hold a request (decision 28, item 5; review 4 of WP8, M2): a
// browser test holds the answer, never the request. A command held before
// the server sees it ages against the server's freshness deadline, which
// no page clock moves, so a read could fail on correct code. So every
// command interception goes through the harness's commandAnswer (and an
// asset's through holdAnswer): fetched at once, answered on release, or a
// refusal the server never sees. This holds every test file to it: none
// routes a command path itself, and none continues a request (a held
// request let go later reaches its server late). And a release waits for a
// fresh pong once the page's clock runs (review 5 of WP8, M3), which the
// harness can see only through its own paused: no test file stops or
// starts a page's clock itself.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const E2E = new URL('../e2e/', import.meta.url).pathname;

/** problems lists, for one test file's source, each route of a command path and each continue. */
export function problems(source: string): string[] {
  const out: string[] = [];
  source.split('\n').forEach((line, i) => {
    if (/\broute\(\s*[^,]*\bdo(\\?\/|\/)/.test(line)) out.push(`${i + 1}: a route of a command path: use commandAnswer (harness.mjs)`);
    if (/\.continue\(/.test(line)) out.push(`${i + 1}: a request continued: hold its answer instead (holdAnswer or commandAnswer, harness.mjs)`);
    if (/\bclock\.(pauseAt|resume)\(/.test(line)) out.push(`${i + 1}: the page's clock stopped or started by hand: use paused (harness.mjs)`);
  });
  return out;
}

test('the rule finds a command routed, a request continued, and a clock stopped by hand', () => {
  assert.equal(problems("await page.route(/\\/do\\/tryon\\.change$/, (r) => r.abort());").length, 1);
  assert.equal(problems("await page.route('**/do/look.change', refuse);").length, 1);
  assert.equal(problems('const go = async (r) => { await held; await r.continue(); };').length, 1);
  assert.equal(problems("await page.route(/\\/assets\\/x\\.js$/, (r) => r.fulfill({ status: 503 }));").length, 0, 'an asset routed is not a command');
  assert.equal(problems("const h = await commandAnswer(page, 'tryon.change', { hold: true });").length, 0);
  assert.equal(problems('await page.clock.pauseAt(now + 1000);').length, 1);
  assert.equal(problems('await page.clock.resume();').length, 1);
  assert.equal(problems('await page.clock.runFor(100);').length, 0, 'inside paused, runFor moves the stopped clock');
});

test('no test file routes a command path, continues a request or stops a clock; only the harness does', () => {
  const files = readdirSync(E2E, { recursive: true }).map(String).filter((f) => /\.mjs$/.test(f) && f !== 'harness.mjs');
  const bad = files.flatMap((f) => problems(readFileSync(join(E2E, f), 'utf8')).map((p) => `e2e/${f}:${p}`));
  assert.ok(files.length > 20, `read ${files.length} files`);
  assert.deepEqual(bad, []);
  // The harness itself fetches at once and fulfills: it continues nothing.
  assert.ok(!/\.continue\(/.test(readFileSync(join(E2E, 'harness.mjs'), 'utf8')), 'the harness continues nothing');
});
