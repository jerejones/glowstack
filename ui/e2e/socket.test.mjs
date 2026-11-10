// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The page's connection, in Chrome behind a proxy under /prefix/ (slice
// F3b), driving F4a's gate: a socket cut with no close frame comes back
// with the same session and a new epoch, "Reconnecting…" meanwhile; a link
// that goes silent with nothing closed is noticed within the contract's
// limit; a duplicated tab gets a session of its own; nothing logs at error
// level.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { VIEWPORTS, chrome, playwright, proxy, startGlowstack, watch } from './harness.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

let gs, px, browser;
before(async () => {
  if (skip) return;
  gs = await startGlowstack();
  px = await proxy(gs.url, '/prefix');
  browser = await chrome(pw);
});
after(async () => {
  await browser?.close();
  await px?.close();
  await gs?.stop();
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
  while (firsts.length < n) await page.waitForTimeout(20);
  return firsts[n - 1];
}

const lost = (page) => page.getByRole('status').filter({ hasText: 'Reconnecting to Glowstack…' }).first();

test('a cut socket reconnects with its session; a duplicated tab gets its own', { skip }, async () => {
  const ctx = await browser.newContext(VIEWPORTS[0]);
  try {
    const page = await ctx.newPage();
    const seen = watch(page);
    const firsts = sockets(page);
    await page.goto(px.url + '/prefix/v2/', { waitUntil: 'load' });
    const a = await connected(page, firsts, 1);
    assert.equal(a.epoch, 1);

    px.cut(); // no close frame: the server's socket is left hanging
    await lost(page).waitFor({ timeout: 5_000 });
    assert.equal(await page.locator('[data-gate]').first().getAttribute('data-live'), 'false');
    const b = await connected(page, firsts, 2);
    assert.deepEqual(b, { ...a, epoch: 2 }, 'same session, new epoch');

    // A duplicated tab carries the tab's sessionStorage.
    const saved = await page.evaluate(() => sessionStorage.getItem('glowstack.session'));
    const dup = await ctx.newPage();
    const dupFirsts = sockets(dup);
    await dup.addInitScript((s) => sessionStorage.setItem('glowstack.session', s), saved);
    await dup.goto(px.url + '/prefix/v2/', { waitUntil: 'load' });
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
  try {
    const page = await ctx.newPage();
    const firsts = sockets(page);
    await page.goto(px.url + '/prefix/v2/', { waitUntil: 'load' });
    const a = await connected(page, firsts, 1);
    px.freeze();
    const start = Date.now();
    await lost(page).waitFor({ timeout: 15_000 });
    const noticed = (Date.now() - start) / 1000;
    // The contract (F3b.8): lost after 4 s of silence, checked every
    // 0.25 s. The last message may have come up to a heartbeat (1 s)
    // before the freeze, so the lower bound is 3 s; the upper allows the
    // test's own polling and a busy machine.
    assert.ok(noticed >= 2.9 && noticed <= 6, `noticed after ${noticed} s`);
    assert.equal(await page.locator('[data-gate]').first().getAttribute('data-live'), 'false');
    px.thaw();
    await page.evaluate(() => dispatchEvent(new Event('online')));
    const b = await connected(page, firsts, 2);
    assert.equal(b.session, a.session, 'the same session');
    assert.ok(b.epoch > a.epoch, 'a new epoch');
  } finally {
    await ctx.close();
  }
  assert.doesNotMatch(gs.log(), /level=ERROR/);
});
