// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The page loads at /v2/, at a deep path and behind a proxy under
// /prefix/, at both viewports, and every request it makes stays under the
// path it was served from (slice F1a). Since the router (slice F4a)
// pins <base> at boot, this also proves moving around keeps to the mount
// (ui/e2e/shells.test.mjs), and the socket stays under it too (F3b).
// Where Playwright has WebKit, the same runs there once.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { VIEWPORTS, chrome, playwright, proxy, startGlowstack, watch, webkit } from './harness.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

let gs, px;
before(async () => {
  if (skip) return;
  gs = await startGlowstack();
  px = await proxy(gs.url, '/prefix');
});
after(async () => {
  await px?.close();
  await gs?.stop();
});

// Each case: the page to open, and where every request must stay.
const cases = () => [
  { name: '/v2/', page: gs.url + '/v2/', under: [gs.url + '/v2/', gs.url + '/api/ui/v1/'] },
  { name: 'a deep path', page: gs.url + '/v2/look/12/more', under: [gs.url + '/v2/', gs.url + '/api/ui/v1/'] },
  { name: 'behind a proxy', page: px.url + '/prefix/v2/look/12/more', under: [px.url + '/prefix/'] },
  { name: 'the mount without its slash', page: px.url + '/prefix/v2', under: [px.url + '/prefix/'] },
  // An id with a slash in it, encoded: one path segment to the browser.
  { name: 'an encoded slash', page: gs.url + '/v2/place/a%2Fb', under: [gs.url + '/v2/', gs.url + '/api/ui/v1/'] },
  { name: 'an encoded slash behind a proxy', page: px.url + '/prefix/v2/place/a%2Fb/more', under: [px.url + '/prefix/'] },
];

async function check(browser, ctxOptions, c) {
  const ctx = await browser.newContext(ctxOptions);
  try {
    const page = await ctx.newPage();
    const seen = watch(page);
    await page.goto(c.page, { waitUntil: 'load' });
    // A screen's heading is drawn, and the app is connected: its session
    // and socket are up, so the gate is live (api/socket.ts).
    await page.locator('main h1').first().waitFor({ timeout: 10_000 });
    await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true', null, { timeout: 10_000 });
    assert.deepEqual(seen.errors, [], 'errors');
    const strays = seen.requests.filter((u) => !c.under.some((p) => u.startsWith(p)));
    assert.deepEqual(strays, [], 'requests outside ' + c.under.join(' or '));
    assert.ok(seen.requests.some((u) => u.endsWith('/api/ui/v1/sessions')), 'asked for a session');
    assert.ok(seen.requests.some((u) => /\/api\/ui\/v1\/ws\?session=/.test(u)), 'opened the socket, under the same path');
  } finally {
    await ctx.close();
  }
}

test('the page loads in Chrome wherever it is mounted', { skip }, async (t) => {
  const browser = await chrome(pw);
  try {
    for (const vp of VIEWPORTS) {
      for (const c of cases()) {
        await t.test(`${vp.name}: ${c.name}`, () => check(browser, vp, c));
      }
    }
  } finally {
    await browser.close();
  }
});

test('the page loads in WebKit behind a proxy', { skip }, async (t) => {
  const browser = await webkit(pw);
  if (!browser) {
    t.skip('Playwright has no WebKit installed');
    return;
  }
  try {
    await check(browser, VIEWPORTS[0], cases().find((c) => c.name === 'behind a proxy'));
  } finally {
    await browser.close();
  }
});
