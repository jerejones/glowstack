// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The page in a second engine (slice F1a): where Playwright has WebKit,
// it loads behind a proxy under /prefix/ and every request it makes stays
// under the path it was served from. Our code against another engine's
// APIs, not the browser's own promise; where WebKit is not installed it
// starts nothing and is skipped.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { VIEWPORTS, playwright, proxy, startGlowstack, watch, webkit, goto } from './harness.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

let gs, px;
/** serve starts the server and its proxy, once a browser is there to load them. */
async function serve() {
  gs = await startGlowstack();
  px = await proxy(gs.url, '/prefix');
}
after(async () => {
  await px?.close();
  await gs?.stop();
});

// Each case: the page to open, and where every request must stay.
// (The mount itself resolves as the deep path does, which tests <base> the harder; an encoded slash
// served directly is the proxy's case without the prefix, and its decoding is routes.test.ts's.)
const cases = () => [
  { name: 'a deep path', page: gs.url + '/v2/look/12/more', under: [gs.url + '/v2/', gs.url + '/api/ui/v1/'] },
  { name: 'behind a proxy', page: px.url + '/prefix/v2/look/12/more', under: [px.url + '/prefix/'] },
  { name: 'the mount without its slash', page: px.url + '/prefix/v2', under: [px.url + '/prefix/'] },
  // An id with a slash in it, encoded: one path segment to the browser.
  { name: 'an encoded slash behind a proxy', page: px.url + '/prefix/v2/place/a%2Fb/more', under: [px.url + '/prefix/'] },
];

async function check(browser, ctxOptions, c) {
  const ctx = await browser.newContext(ctxOptions);
  try {
    const page = await ctx.newPage();
    const seen = watch(page);
    await goto(page, c.page, { waitUntil: 'load' });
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

// In Chrome: the phone's chain (tryon.test.mjs, C1) loads at a deep path behind the proxy and keeps
// every request under it; every URL the page writes is relative (tools/style.ts); <base> is uiapi's
// (TestBaseFor, TestBehindProxy). <base> always ./ was red in all three; an API path written from the
// host's root, in the style rule, C1 and here.

test('the page loads in WebKit behind a proxy', { skip }, async (t) => {
  const browser = await webkit(pw);
  if (!browser) {
    t.skip('Playwright has no WebKit installed');
    return;
  }
  try {
    await serve();
    await check(browser, VIEWPORTS[0], cases().find((c) => c.name === 'behind a proxy'));
  } finally {
    await browser.close();
  }
});
