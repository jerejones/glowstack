// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The page's connection, in Chrome behind a proxy under /prefix/ (slice
// F3b), driving F4a's gate: a socket cut with no close frame comes back
// with the same session and a new epoch, "Reconnecting…" meanwhile; a link
// that goes silent with nothing closed is noticed, on the page's clock, within the contract's
// limit; a duplicated tab gets a session of its own; nothing logs at error
// level.
import { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { VIEWPORTS, chrome, ownServers, playwright, prefixed, startGlowstack, stopClock, watch } from './harness.mjs';

// Its tests share the browser, each with a server of its own: they run side by side.
describe('the socket tests', { concurrency: 16 }, () => {
  const pw = playwright();
  const skip = pw ? false : 'PLAYWRIGHT is not set';

  // Each test has a server of its own, with a proxy under /prefix (gs.px): they run side by side.
  const { gs, test } = ownServers(async () => prefixed(await startGlowstack()));
  let browser;
  before(async () => {
    if (skip) return;
    browser = await chrome(pw);
  });
  after(async () => {
    await browser?.close();
  });

  /**
   * sockets records the first state message of each socket the page opens:
   * the session it is bound to, its public name and its epoch.
   */
  function sockets(page) {
    const firsts = [];
    page.on('websocket', (ws) => ws.on('framereceived', (f) => {
      if (typeof f.payload !== 'string') return;
      const m = JSON.parse(f.payload);
      if (m.type === 'state' && m.first) firsts.push({ session: m.session, screen: m.screen, epoch: m.epoch });
    }));
    return firsts;
  }

  /** connected waits for the gate to be live and the page's nth socket's first message. */
  async function connected(page, firsts, n) {
    await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true', null, { timeout: 20_000 });
    for (const until = Date.now() + 20_000; firsts.length < n; ) {
      if (Date.now() > until) throw new Error(`no socket number ${n} (${firsts.length} so far)`);
      await page.waitForTimeout(20);
    }
    return firsts[n - 1];
  }

  const lost = (page) => page.getByRole('status').filter({ hasText: 'Reconnecting to Glowstack…' }).first();

  // A link that goes silent is timing.test.mjs's stopped server (no answers, nothing closed), on
  // the page's clock. The server's limit of screens is internal/uiapi's TestTooManyScreens (the
  // 17th refused, 4429), socket.test.ts ("too many screens waits and says why") and
  // connection.test.ts (the bar in the server's words).
  test('a cut socket reconnects with its session; a duplicated tab gets its own', { skip }, async () => {
    const ctx = await browser.newContext(VIEWPORTS[0]);
    try {
      const page = await ctx.newPage();
      const seen = watch(page);
      const firsts = sockets(page);
      await page.goto(gs.px.url + '/prefix/v2/', { waitUntil: 'load' });
      const a = await connected(page, firsts, 1);
      assert.equal(a.epoch, 1);

      gs.px.cut(); // no close frame: the server's socket is left hanging
      await lost(page).waitFor({ timeout: 5_000 });
      assert.equal(await page.locator('[data-gate]').first().getAttribute('data-live'), 'false');
      const b = await connected(page, firsts, 2);
      assert.deepEqual(b, { ...a, epoch: 2 }, 'same session, new epoch');

      // A duplicated tab carries the tab's sessionStorage.
      const saved = await page.evaluate(() => sessionStorage.getItem('glowstack.session'));
      const dup = await ctx.newPage();
      const dupFirsts = sockets(dup);
      await dup.addInitScript((s) => sessionStorage.setItem('glowstack.session', s), saved);
      await dup.goto(gs.px.url + '/prefix/v2/', { waitUntil: 'load' });
      const c = await connected(dup, dupFirsts, 1);
      assert.notEqual(c.session, a.session, 'the duplicate has its own session');
      assert.notEqual(c.screen, a.screen);
      assert.equal(c.epoch, 1);
      assert.equal(firsts.length, 2, 'the first tab kept its socket');

      // The page's own errors: the cut socket is expected, nothing else.
      assert.deepEqual(seen.errors.filter((e) => !/websocket|ws\?session/i.test(e)), []);
    } finally {
      await ctx.close();
    }
    assert.doesNotMatch(gs.log(), /level=ERROR/);
  });

  test('the session says the shell the page shows: ?shell= and the socket agree', { skip }, async () => {
    for (const [vp, query, want] of [[VIEWPORTS[0], '', 'phone'], [VIEWPORTS[0], '?shell=desktop', 'desktop'], [VIEWPORTS[1], '?shell=phone', 'phone']]) {
      const ctx = await browser.newContext(vp);
      try {
        const page = await ctx.newPage();
        const asked = page.waitForRequest((r) => r.url().endsWith('/api/ui/v1/sessions'));
        await page.goto(gs.url + '/v2/' + query, { waitUntil: 'load' });
        assert.equal(JSON.parse((await asked).postData()).device, want, `${vp.viewport.width} px ${query}`);
      } finally {
        await ctx.close();
      }
    }
  });
});
