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

  test('a link that goes silent, with nothing closed, is noticed and comes back', { skip }, async () => {
    const ctx = await browser.newContext(VIEWPORTS[1]);
    // Silence is counted in the page's time, which the test moves (Playwright's
    // clock), never in a busy machine's.
    await ctx.clock.install();
    try {
      const page = await ctx.newPage();
      const firsts = sockets(page);
      await page.goto(gs.px.url + '/prefix/v2/', { waitUntil: 'load' });
      const a = await connected(page, firsts, 1);
      await stopClock(page);
      gs.px.freeze();
      let noticed = 0;
      while (noticed < 10_000 && !(await lost(page).count())) {
        await page.clock.runFor(250);
        noticed += 250;
      }
      // The contract (F3b.8): Checking 3 s after the newest answered ping
      // was sent, Lost 1.5 s later, checked every 0.25 s. With the clock
      // stopped before the freeze, that ping went at most 0.5 s before it.
      assert.ok(noticed >= 4000 && noticed <= 4750, `noticed after ${noticed} ms of the page's time`);
      assert.equal(await page.locator('[data-gate]').first().getAttribute('data-live'), 'false');
      gs.px.thaw();
      await page.clock.resume();
      await page.evaluate(() => dispatchEvent(new Event('online')));
      // Back: either on the same socket, whose pings are answered again, or
      // on a new one with the same session.
      await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true', null, { timeout: 20_000 });
      const b = firsts.at(-1);
      assert.equal(b.session, a.session, 'the same session');
      assert.ok(firsts.length === 1 || b.epoch > a.epoch, 'a new socket has a new epoch');
    } finally {
      await ctx.close();
    }
    assert.doesNotMatch(gs.log(), /level=ERROR/);
  });

  test('at the server\'s limit of screens, the bar says so in its words, and controls stay off', { skip }, async () => {
    // Sixteen other screens, each a socket with its own session.
    const others = [];
    for (let i = 0; i < 16; i++) {
      const s = await (await fetch(gs.url + '/api/ui/v1/sessions', { method: 'POST', body: JSON.stringify({ device: 'desktop', name: '' }) })).json();
      const ws = new WebSocket(gs.url.replace('http', 'ws') + '/api/ui/v1/ws?session=' + s.session);
      await new Promise((ok, fail) => { ws.onmessage = ok; ws.onerror = fail; });
      others.push(ws);
    }
    const ctx = await browser.newContext(VIEWPORTS[0]);
    try {
      const page = await ctx.newPage();
      await page.goto(gs.url + '/v2/', { waitUntil: 'load' });
      const line = page.getByRole('status').filter({ hasText: 'already open on 16 screens' }).first();
      await line.waitFor({ timeout: 10_000 });
      const text = await line.innerText();
      assert.match(text, /Close it on another screen; this one keeps trying\./);
      assert.doesNotMatch(text, /looked at/, 'this screen never had the house');
      assert.equal(await page.locator('[data-gate]').first().getAttribute('data-live'), 'false');
      // A screen leaves: this one gets in on its next try.
      others.pop().close();
      await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true', null, { timeout: 15_000 });
    } finally {
      await ctx.close();
      for (const ws of others) ws.close();
    }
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
