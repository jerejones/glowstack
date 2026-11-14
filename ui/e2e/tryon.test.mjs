// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The phone's one chain to the fake controllers (C1; slices P3a, P3b, F3b,
// F4a, F1a), on the small site: two phones behind a proxy under /prefix. One loads at a deep
// path, its session says it is a phone, and the page's events reach its
// link; the other moves by its tabs without a reload, and tries a look on,
// changing every part of the sentence through its own control (one change
// refused, and shown so), while nothing reaches the fakes, the house or the
// first phone. Put on puts on exactly the sentence shown, the fakes show it,
// the first phone follows, and Undo takes it back. Every request of both
// stays under the prefix. The rules behind each step are unit and Go tests'
// (putting.test.ts, router, shell.test.ts, pageEvents.test.ts,
// internal/uiapi); this holds that the page wires them, once.
import { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { ROOT, VIEWPORTS, chrome, glowctlBin, ownServers, planAborted, planBlobs, playwright, prefixed, socketSwitch, startGlowstack, touchActions, watch, goto, leave } from './harness.mjs';

/**
 * topics opens one socket to a server as a screen of its own and keeps the newest copy of every topic:
 * { get(name), close() }. It sends nothing but the socket's own messages, so it changes nothing.
 */
async function topics(url) {
  const s = await (await fetch(url + '/api/ui/v1/sessions', { method: 'POST', body: JSON.stringify({ device: 'desktop', name: 'Test probe' }) })).json();
  const ws = new WebSocket(url.replace(/^http/, 'ws') + '/api/ui/v1/ws?session=' + s.session);
  const kept = {};
  let first;
  const ready = new Promise((ok) => (first = ok));
  ws.onmessage = (m) => {
    if (typeof m.data !== 'string') return;
    const d = JSON.parse(m.data);
    if (d.type === 'state') {
      Object.assign(kept, d.topics);
      first();
    }
  };
  await ready;
  return { get: (name) => kept[name], close: () => ws.close() };
}

// Its tests share the browser, each with a server of its own: they run side by side.
describe('the try-on', { concurrency: 16 }, () => {
  const pw = playwright();
  const skip = pw ? false : 'PLAYWRIGHT is not set';

  // C1 runs on the small site (examples/fictional): nothing in the chain needs size. Warm white (solid
  // #ff9a40) on the shed's eave: a working strip on a controller the fakes start.
  const SMALL = join(ROOT, 'examples/fictional');
  const LOOK = 'warm-white';
  const PLACE = 'shed-eave';
  // The amber line's try-on, on the large site: Quiet blue on the shed's ridge.
  const DARK_LOOK = 'quiet-blue';
  const DARK_ON = 'shed-ridge';

  // Each test has a server of its own: C1 the small site's, with fake controllers and a proxy under
  // /prefix (gs.px); the amber line the large site's, whose list of dimmers is the longest. gs is the
  // server of the test running now.
  const c1 = ownServers(async () => prefixed(await startGlowstack(SMALL, { fakes: true })));
  // WP4's case: the small site with its fakes, no proxy.
  const w4 = ownServers(() => startGlowstack(SMALL, { fakes: true }));
  const y2 = ownServers(() => startGlowstack());
  const gs = new Proxy({}, { get: (_, key) => { try { return c1.gs[key]; } catch { return y2.gs[key]; } } });
  let browser, site, small;
  const ctl = (...args) => execFileSync(glowctlBin(), ['--server', gs.url, ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
  const layers = async () => (await (await fetch(gs.url + '/api/v1/layers')).json()).layers;

  before(async () => {
    if (skip) return;
    browser = await chrome(pw);
    // each site's document, the same on every server of that site
    const [one, two] = await Promise.all([startGlowstack(), startGlowstack(SMALL)]);
    [site, small] = await Promise.all([one, two].map(async (s) => (await fetch(s.url + '/api/ui/v1/site')).json()));
    await Promise.all([one.stop(), two.stop()]);
  });
  after(async () => {
    await browser?.close();
  });

  /** ridge is the color the fake shows at the middle of the shed's eave. */
  async function ridge() {
    const strip = small.strips.find((s) => s.id === PLACE);
    const c = small.controllers[strip.controller];
    const res = await fetch(`http://127.0.0.1:${gs.fakeBase + strip.controller}/frame`);
    const ch = Number(res.headers.get('X-Channels')) || 3;
    const b = new Uint8Array(await res.arrayBuffer());
    const o = (Math.floor((strip.first + strip.last) / 2) - c.first) * ch;
    return [b[o] ?? 0, b[o + 1] ?? 0, b[o + 2] ?? 0];
  }
  // Warm by hue, not by level: the power limit may hold the lights back.
  const warm = ([r, g, b]) => r > 30 && r > 2.5 * b && g > b;
  const until = async (fn, what, ms = 15_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await fn()) return;
      await new Promise((ok) => setTimeout(ok, 200));
    }
    assert.fail(`timed out: ${what}`);
  };

  async function phone() {
    const ctx = await browser.newContext(VIEWPORTS[0]);
    const plans = await planBlobs(ctx); // the plan drawing's blobs, whose abort is allowed
    const page = await ctx.newPage();
    return { ctx, page, plans };
  }
  const live = (page) => page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true', null, { timeout: 20_000 });

  /** livePage: the gate open and a stamp a command could carry, as the page's clock stands. */
  const livePage = () => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true' && window.glowstack?.stamp?.() !== null;

  /**
   * paused runs fn with the page's clock stopped (Playwright's, installed on C1's phone before it loads, running
   * as real time does otherwise), then lets it run again (in finally): no timer of the page fires inside fn,
   * however long this process is held up. pauseAt needs a time ahead of the page's: it stops the clock, moves
   * every timer already overdue to that time and services each once (it does not replay missed intervals),
   * then pauses there, so the page's time first moves on by up to 1 s; a time that has gone past meanwhile is
   * refused with the clock already stopped, and read again. With live, fn starts only on a page that can act:
   * this phone's socket runs through the prefix proxy in this process, so while the process is held up and the
   * clock runs, no pong arrives (after 3000 ms without evidence the gate shuts, after 1500 ms of Checking the
   * link is Lost); a page not able to act is let run until it is, then stopped again. A staged answer inside fn
   * (a refusal, an abort, a held reply) therefore comes before the command's 5 s confirm timer, which does not
   * run (review 10, finding 2).
   */
  async function paused(page, fn, { live = false } = {}) {
    for (;;) {
      for (;;) {
        const now = await page.evaluate(() => Date.now());
        try {
          await page.clock.pauseAt(now + 1000);
          break;
        } catch (err) {
          if (!/to the past/.test(String(err))) throw err;
        }
      }
      if (!live || (await page.evaluate(livePage))) break;
      await page.clock.resume();
      await page.waitForFunction(livePage);
    }
    try {
      return await fn();
    } finally {
      await page.clock.resume();
    }
  }
  /** notices is what the screen's own notices say (role alert, outside the sentence's parts). */
  const notices = (page) => page.evaluate(() => [...document.querySelectorAll('[role="alert"]')].filter((e) => !e.closest('[data-sentence]')).map((e) => e.textContent.trim()).join(' | '));

  /**
   * reach presses until the page is at the route matching url: a condition,
   * not a moment. On a loaded machine the gate can go to Checking between
   * the wait for live and the press, and the press is dropped, as it should
   * be; a person would press again, and so does this.
   */
  async function reach(page, press, url) {
    await until(async () => {
      if (url.test(new URL(page.url()).pathname)) return true;
      await live(page);
      await press().catch(() => {});
      return await page.waitForURL(url, { timeout: 2_000 }).then(() => true, () => false);
    }, `the page reaches ${url}`, 30_000);
  }

  /** shown is the sentence as the screen shows it; held, the server's try-on as the page's store holds it, in the same terms. */
  const shown = (page) => page.evaluate(() => {
    const at = (p) => document.querySelector(`[data-part="${p}"]`);
    return { look: at('look')?.getAttribute('data-look') ?? null, place: at('place')?.getAttribute('data-place') ?? null, time: at('time')?.getAttribute('data-time') ?? null, bright: Number(at('bright')?.getAttribute('data-value')) };
  });
  const held = (page) => page.evaluate(() => {
    const l = window.glowstack.mine()?.tryon?.looks?.[0];
    if (!l) return null;
    const s = /^\s*(\d+)\s*(h|m|min|s)?/.exec(l.lifetime?.for ?? '');
    const secs = s ? Number(s[1]) * (s[2] === 'h' ? 3600 : s[2]?.startsWith('m') ? 60 : 1) : 0;
    return { look: l.look, place: (l.place.targets ?? []).map((t) => t.id).join(','), time: !l.lifetime || (!l.lifetime.for && !l.lifetime.until) ? 'off' : secs === 600 ? '10m' : secs === 3600 ? '1h' : '', bright: Math.round(l.brightness * 100) };
  });
  /** applied is the look Put on put on the house, in the same terms. */
  const applied = async (before) => {
    const l = (await layers()).find((x) => !before.includes(x.id));
    const secs = Number(/(\d+)/.exec(l?.lifetime?.for ?? '')?.[1] ?? 0);
    return l && { look: l.preset, place: (l.targets ?? [l.target]).join(','), time: !l.lifetime ? 'off' : secs === 600 ? '10m' : secs === 3600 ? '1h' : '', bright: Math.round((l.params?.brightness ?? 1) * 100) };
  };
  /** changes counts the try-on changes that left the page. */
  const changes = (page) => {
    if (!page.changes) {
      page.changes = { n: 0 };
      page.on('request', (r) => { if (/\/do\/tryon\.change$/.test(r.url())) page.changes.n++; });
    }
    return page.changes;
  };
  /** until it has sent a change: press (again, as a person would, if a moment of Checking dropped it). */
  const sends = async (page, press, what) => {
    const n = changes(page).n;
    await until(async () => {
      if (page.changes.n > n) return true;
      await live(page);
      await press().catch(() => {});
      await page.evaluate(() => 0);
      return page.changes.n > n;
    }, what, 30_000);
  };

  c1.test('two phones under a prefix: a try-on built part by part reaches nothing; Put on reaches the fakes and the other phone; Undo takes it back', { skip }, async () => {
    const base = gs.px.url + '/prefix/v2/';
    const { ctx, page, plans } = await phone();
    await ctx.clock.install(); // this phone's clock, so a read can stop it (paused)
    const other = await phone();
    const seen = watch(page);
    const otherSeen = watch(other.page);
    try {
      // The other phone loads at a deep path behind the proxy (a sheet over Tonight: the Dimmers sheet; a
      // place is a screen of its own, WP4's P5.1, read in the WP4 case below), and asks for a phone's session.
      const session = other.page.waitForRequest((r) => r.url().endsWith('/api/ui/v1/sessions'));
      await goto(other.page, `${base}dimmers`, { waitUntil: 'load' });
      assert.equal(JSON.parse((await session).postData()).device, 'phone', 'the session says the shell the page shows');
      await other.page.locator('dialog[open] h2').filter({ hasText: 'Dimmers' }).waitFor();
      // The screen stays under it: the sheet's parent, Tonight (the deleted shells case; routes.test.ts holds which screen).
      assert.deepEqual(await other.page.locator('main h1').allInnerTexts(), ['Tonight'], 'Tonight stays under the Dimmers sheet');
      // main.tsx hands the page's events to the link: pageshow makes it unsure until the hub answers again.
      const woke = await other.page.evaluate(async () => {
        while (window.glowstack.stamp() === null) await new Promise((ok) => setTimeout(ok, 20));
        dispatchEvent(new Event('pageshow'));
        return window.glowstack.stamp();
      });
      assert.equal(woke, null, 'pageshow woke the link');
      await other.page.waitForFunction(() => window.glowstack.stamp() !== null);
      // The sheet has focus on its title; Escape closes its route, and with no opener focus goes to the screen's heading.
      assert.equal(await other.page.evaluate(() => document.activeElement?.closest('dialog[open]') && document.activeElement.tagName), 'H2', 'focus on the sheet\'s title');
      await other.page.keyboard.press('Tab');
      assert.equal(await other.page.evaluate(() => document.activeElement?.closest('dialog[open]') && document.activeElement.getAttribute('aria-label')), 'Close', 'Tab goes from the sheet\'s title to its Close');
      await other.page.keyboard.press('Escape');
      await other.page.waitForURL(base);
      await other.page.waitForFunction(() => document.activeElement?.hasAttribute('data-heading') && document.activeElement.textContent === 'Tonight');
      await live(other.page);
      const before = await ridge();
      const stackBefore = (await layers()).map((l) => l.id).sort();
      assert.ok(!warm(before));

      // This phone moves by its tabs: no reload, the title and aria-current follow, focus on the new heading, Back and Forward.
      await goto(page, base, { waitUntil: 'load' });
      await live(page);
      await page.evaluate(() => (window.__stayed = true));
      const tabs = page.getByRole('navigation', { name: 'Tabs' });
      // The tab bar as the mockup places it: at the bottom of the window, 80 px tall, each tab 96 by 50.
      const bar = await tabs.boundingBox();
      assert.ok(Math.abs(bar.y + bar.height - 844) < 1 && Math.abs(bar.height - 80) < 1, `the tab bar is 80 px at the bottom (${bar.y} + ${bar.height})`);
      const tab = await tabs.getByRole('link', { name: 'Tonight' }).boundingBox();
      assert.deepEqual([Math.round(tab.width), Math.round(tab.height), Math.round(tab.y)], [96, 50, 771], 'tabs as the mockup places them');
      assert.deepEqual(await tabs.getByRole('link').allInnerTexts(), ['Tonight', 'Looks'], 'the tab bar: Tonight and Looks');
      assert.equal(await page.getByRole('main').count(), 1, 'one main');
      assert.equal(await page.getByRole('banner').count(), 0, 'no top bar on the phone');
      await reach(page, () => tabs.getByRole('link', { name: 'Looks', exact: true }).click({ timeout: 2_000 }), /\/prefix\/v2\/looks$/);
      assert.equal(await page.title(), 'Looks · Glowstack');
      assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Looks', 'focus is on the new heading');
      assert.equal(await tabs.getByRole('link', { name: 'Looks', exact: true }).getAttribute('aria-current'), 'page');
      await leave(page, () => page.goBack());
      await page.waitForURL(base);
      assert.equal(await page.title(), 'Tonight · Glowstack');
      assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Tonight');
      // Tonight's tab is current on Tonight, and Looks' is not (the deleted case read Tonight's: its path is the mount's, '').
      assert.deepEqual([await tabs.getByRole('link', { name: 'Tonight', exact: true }).getAttribute('aria-current'), await tabs.getByRole('link', { name: 'Looks', exact: true }).getAttribute('aria-current')], ['page', null], 'on Tonight, Tonight\'s tab is the current one');
      await leave(page, () => page.goForward());
      await page.waitForURL(base + 'looks');
      assert.equal(await page.evaluate(() => window.__stayed), true, 'no reload');

      // A try-on of Candy stripes, then every part changed through its own control.
      await live(page);
      await page.getByRole('row', { name: 'Try on Candy stripes' }).click();
      await page.getByText('Not on the house yet').waitFor();
      // The try-on's touches as the cascade gave them (kit.test.mjs reads the kit's; tools/kitcss.test.ts says why each):
      // the house's canvas and the hold button take every touch, the brightness strip's grip drags sideways.
      await page.locator('canvas').waitFor({ state: 'attached' });
      assert.deepEqual(await touchActions(page), ['<button> "Hold to see what\'s on now": none', "a range's grip: pan-y", "the house's canvas: none"], 'touch-action on the try-on, as computed');
      assert.equal(await page.getByRole('navigation').count(), 0, 'a task screen has the column to itself');
      // the place, from the list of places: a strip first, then the list reopened on it opens the place
      // that holds it, not Everything, and shows it chosen (PlacePicker); then the shed's eave
      await reach(page, () => page.getByRole('button', { name: /^Everything/ }).first().click({ timeout: 2_000 }), /\/try\/place$/);
      await live(page);
      await page.getByRole('button', { name: /^Show the strips of Shed$/ }).click();
      await sends(page, () => page.getByRole('button', { name: /^Tower/ }).click({ timeout: 2_000 }), 'a strip was sent');
      await reach(page, () => page.getByRole('button', { name: 'Close' }).first().click({ timeout: 2_000 }), /\/try$/);
      await reach(page, () => page.getByRole('button', { name: /^Tower/ }).first().click({ timeout: 2_000 }), /\/try\/place$/);
      const chosenStrip = page.locator('[aria-pressed="true"]').filter({ hasText: 'Tower' });
      await chosenStrip.waitFor();
      assert.notEqual(await page.locator('ul[aria-label^="The strips of"]').getAttribute('aria-label'), 'The strips of Everything', 'the nearest place opens, not Everything');
      assert.ok(await chosenStrip.isVisible(), 'the chosen strip is on screen');
      await sends(page, () => page.getByRole('button', { name: /^Shed eave/ }).click({ timeout: 2_000 }), 'the place was sent');
      await reach(page, () => page.getByRole('button', { name: 'Close' }).first().click({ timeout: 2_000 }), /\/try$/);
      // the time, refused once: the refusal is shown and the sentence is the server's; then taken
      const refuse = (route) => route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'stale', text: 'That change came too late, so nothing changed.', fix: 'Try again.' } }) });
      await page.route(/\/do\/tryon\.change$/, refuse, { times: 1 });
      const time = () => page.getByRole('button', { name: /until I take it off/ });
      await reach(page, () => time().click({ timeout: 2_000 }), /\/try\/time$/);
      await paused(page, async () => {
        await sends(page, () => page.getByRole('radio', { name: /^10 minutes/ }).or(page.getByRole('button', { name: /^10 minutes/ })).first().click({ timeout: 2_000 }), 'the time was sent');
        await page.locator('[data-sentence] [role="alert"]').filter({ hasText: 'came too late' }).waitFor();
      }, { live: true });
      await until(async () => JSON.stringify(await shown(page)) === JSON.stringify(await held(page)), 'the refused sentence is the server\'s');
      assert.equal((await shown(page)).time, 'off');
      if (!/\/try\/time$/.test(page.url())) await reach(page, () => time().click({ timeout: 2_000 }), /\/try\/time$/);
      await sends(page, () => page.getByRole('radio', { name: /^10 minutes/ }).or(page.getByRole('button', { name: /^10 minutes/ })).first().click({ timeout: 2_000 }), 'the time was sent again');
      if (!/\/try$/.test(page.url())) await reach(page, () => page.getByRole('button', { name: 'Close' }).first().click({ timeout: 2_000 }), /\/try$/);
      // the look, from its token (a new look starts at its own brightness): Looks, and another
      await reach(page, () => page.getByRole('button', { name: /^Candy stripes/ }).click({ timeout: 2_000 }), /\/looks$/);
      await reach(page, () => page.getByRole('row', { name: /^Try on Warm white/ }).click({ timeout: 2_000 }), /\/try$/);
      await until(async () => (await held(page))?.look === LOOK && (await shown(page)).look === LOOK, 'the look was changed');
      // the brightness, last, by its key: refused once (it has its own path, useBrightness, not changeTryOn's):
      // the refusal is shown and the strip is the server's value again; then a step down taken
      const slider = page.getByRole('slider', { name: /^Brightness of/ });
      const alert = page.locator('[data-sentence] [role="alert"]').filter({ hasText: 'came too late' });
      assert.equal(await alert.count(), 0, 'no refusal shown before the brightness is changed');
      const brightWas = (await held(page)).bright;
      await page.route(/\/do\/tryon\.change$/, refuse, { times: 1 });
      await paused(page, async () => {
        await sends(page, async () => { await slider.focus(); await page.keyboard.press('ArrowLeft'); }, 'the brightness was sent, to be refused');
        await alert.waitFor();
        await page.waitForFunction((was) => Number(document.querySelector('[data-part="bright"]')?.getAttribute('data-value')) === was, brightWas); // the strip, the server's again
      }, { live: true });
      assert.equal((await held(page)).bright, brightWas, 'the refused brightness changed nothing');
      // Then a step down taken, its answer held a moment: while it is unanswered, Put on waits (the deleted
      // sentence case: putOnHeld's rule is putting.test.ts's, this is TryOn handing it the edits).
      let answerChange;
      const changeAnswered = new Promise((ok) => (answerChange = ok));
      await page.route(/\/do\/tryon\.change$/, async (r) => { await changeAnswered; await r.continue(); }, { times: 1 });
      const putOnWaits = await paused(page, async () => {
        await sends(page, async () => { await slider.focus(); await page.keyboard.press('ArrowLeft'); }, 'the brightness was sent');
        const waits = await page.getByRole('button', { name: 'Put on the house', exact: true }).isDisabled();
        answerChange();
        return waits;
      }, { live: true });
      assert.equal(putOnWaits, true, 'Put on waits while a change to the sentence is unanswered');

      // This screen only: the fakes, the house and the other screen are as they were.
      await new Promise((ok) => setTimeout(ok, 1500));
      assert.ok(!warm(await ridge()), `the eave shows ${await ridge()} while only trying on`);
      assert.deepEqual((await layers()).map((l) => l.id).sort(), stackBefore);
      assert.equal(await other.page.locator('text=Trying on').count(), 0);

      // Put on puts on the sentence shown, every part.
      await until(async () => JSON.stringify(await shown(page)) === JSON.stringify(await held(page)), 'the sentence is the server\'s');
      const atPress = await shown(page);
      assert.deepEqual({ ...atPress, bright: atPress.bright < 100 }, { look: LOOK, place: `run:${PLACE}`, time: '10m', bright: true }, 'every part was changed');
      // Put on refused once (the deleted sentence case): the server's words are shown, the page stays on the
      // try-on, and every part can be changed again (refusedText and the settle are putting.test.ts's; this is
      // TryOn drawing Put on's refusal). Then the real Put on below.
      await page.route(/\/do\/tryon\.put_on$/, refuse, { times: 1 });
      // Settled once Put on is no longer putting (the press commits "Putting on…" before it returns, and the answer
      // ends it), or once the page has left the try-on: either ends the wait, so a wrong turn is named below.
      const afterRefusal = await paused(page, async () => {
        await page.getByRole('button', { name: 'Put on the house', exact: true }).click();
        await page.waitForFunction(() => { const b = [...document.querySelectorAll('button')].map((x) => x.textContent.trim()); return !/\/try$/.test(location.pathname) || (b.includes('Put on the house') && !b.some((t) => /^(Putting on|Checking)/.test(t))); });
        return { notice: await notices(page), at: new URL(page.url()).pathname, free: await page.evaluate(() => ['look', 'place', 'time', 'bright'].map((p) => { const at = document.querySelector(`[data-part="${p}"]`); const c = at?.closest('button') ?? at?.querySelector('input'); return !!c && !c.disabled && c.getAttribute('aria-disabled') !== 'true'; })) };
      }, { live: true });
      assert.match(afterRefusal.at, /\/try$/, 'Put on refused: still on the try-on');
      assert.match(afterRefusal.notice, /That change came too late, so nothing changed\./, 'Put on refused: the server\'s words');
      assert.deepEqual(afterRefusal.free, [true, true, true, true], 'Put on refused: every part can be changed again');
      // Put on whose request never arrives (the deleted case's "never arrived"; review 9, finding 8): with the page's
      // clock stopped it is Checking and says it could not confirm; let run, a ping answered after the press finds
      // the try-on still here, and it says it did not go on, with Try again (TryOn's checking and notOn notices;
      // which comes when is putting.test.ts's). The real Put on below is that Try again.
      await page.route(/\/do\/tryon\.put_on$/, (r) => r.abort('failed'), { times: 1 });
      const checking = await paused(page, async () => {
        await page.getByRole('button', { name: 'Put on the house', exact: true }).click();
        await page.waitForFunction(() => !/\/try$/.test(location.pathname) || [...document.querySelectorAll('button')].some((b) => /^Checking/.test(b.textContent.trim())));
        return { notice: await notices(page), at: await page.evaluate(() => location.pathname) };
      }, { live: true });
      await page.waitForFunction(() => !/\/try$/.test(location.pathname) || [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Try again'));
      const notOn = { notice: await notices(page), at: await page.evaluate(() => location.pathname) };
      assert.match(checking.notice, /We couldn't confirm Warm white went on\. Checking… Your try-on is still here\./, `Put on unanswered: the checking notice (at ${checking.at})`);
      assert.match(notOn.notice, /Warm white did not go on\. Your try-on is still here\. Try again puts it on once\./, `Put on unanswered: the did-not-go-on notice (at ${notOn.at})`);
      // From the press until its answer, every part's control is off (the deleted sentence cases, for each
      // part: each control is wired to the lock, lockedFor's rule is putting.test.ts's). The answer is held
      // until the four are read, then let go.
      let answer;
      const answered = new Promise((ok) => (answer = ok));
      await page.route(/\/do\/tryon\.put_on$/, async (r) => { await answered; await r.continue(); }, { times: 1 });
      const frozen = await paused(page, async () => {
        await page.getByRole('button', { name: 'Try again', exact: true }).click();
        await page.getByRole('button', { name: /^Putting on/ }).waitFor();
        const read = await page.evaluate(() => ['look', 'place', 'time', 'bright'].map((p) => {
          const at = document.querySelector(`[data-part="${p}"]`);
          const c = at?.closest('button') ?? at?.querySelector('input');
          return [p, !!c && (c.disabled || c.getAttribute('aria-disabled') === 'true')];
        }));
        answer();
        return read;
      }, { live: true });
      assert.deepEqual(frozen, [['look', true], ['place', true], ['time', true], ['bright', true]], 'every part is off from the press of Put on until its answer');
      await page.waitForURL(base, { timeout: 15_000 });
      await until(async () => warm(await ridge()), 'the eave turns warm white on the fake');
      assert.deepEqual(await applied(stackBefore), atPress, 'what went on is the sentence shown at the press');
      // The other phone follows; Undo says what it takes back.
      await other.page.getByText('Warm white on Shed eave').waitFor({ timeout: 10_000 });
      // A task screen (a look's own, Adjust: WP6), moved to in the same document: named by the look, the
      // column to itself, one Close, and Close leads back.
      const id = (await layers()).find((l) => !stackBefore.includes(l.id)).id;
      await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, 'look/' + encodeURIComponent(id));
      await page.locator('main h1').filter({ hasText: 'Warm white' }).waitFor();
      assert.equal(await page.getByRole('navigation').count(), 0, 'a task screen has the column to itself');
      assert.equal(await page.getByRole('button', { name: 'Close' }).count(), 1, 'a task screen has one Close');
      await page.getByRole('button', { name: 'Close' }).click();
      await page.waitForURL(base);
      const undo = page.getByRole('button', { name: /^Undo: Take Warm white off Shed eave/ });
      await undo.waitFor();
      // Undo's answers, drawn in its line (UndoButton's error; the words are undoing.ts's; review 9, finding 10):
      // a "changed" refusal says "That changed."; an undo whose request never arrives says it could not be
      // confirmed. Each read once Undo is no longer busy (its answer and its line are one commit). Then the real one.
      const undoLine = async () => {
        await page.waitForFunction(() => { const b = [...document.querySelectorAll('button')].find((x) => /^Undo: /.test(x.getAttribute('aria-label') ?? x.textContent.trim())); return !!b && !b.hasAttribute('data-pending'); });
        const id = await undo.getAttribute('aria-describedby');
        return id ? page.locator(`[id="${id}"]`).innerText() : '';
      };
      await page.route(/\/do\/undo$/, (r) => r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'changed', text: 'That changed.' } }) }), { times: 1 });
      // Each from the press to its line with the page's clock stopped: the staged answer comes before the
      // command's 5 s confirm timer however long this process takes to give it (review 10, finding 2).
      const changedLine = await paused(page, async () => { await undo.click(); return undoLine(); }, { live: true });
      await page.route(/\/do\/undo$/, (r) => r.abort('failed'), { times: 1 });
      const lostLine = await paused(page, async () => { await undo.click(); return undoLine(); }, { live: true });
      assert.equal(changedLine, 'That changed.', 'Undo refused as changed: its line');
      assert.equal(lostLine, "We couldn't confirm the undo. Check what is on before you undo again.", 'Undo unanswered: its line');
      await undo.click();
      await until(async () => (await layers()).length === stackBefore.length, 'the look is taken off');
      await until(async () => !warm(await ridge()), 'the eave is no longer lit');
      for (const [who, w, drawn] of [['this phone', seen, plans], ['the other phone', otherSeen, other.plans]]) {
        // (a blob: or data: URL is the page's own, made from what it fetched: the plan drawing's picture)
        assert.deepEqual(w.requests.filter((u) => !u.startsWith(gs.px.url + '/prefix/') && !/^(blob|data):/.test(u)), [], `${who}: every request stays under the prefix`);
        // (the plan drawing's blob, by its URL (planBlobs): HouseStage's svgImage revokes it once decoded,
        // and Chrome reports that request aborted when the revoke comes before its own bookkeeping; restart.test.mjs saw it)
        assert.ok(drawn.size > 0, `${who}: the page drew its plan from a blob, whose abort alone is allowed`);
        assert.deepEqual(w.errors.filter((e) => !/http 409: .*\/do\/(tryon\.change|tryon\.put_on|undo)$|status of 409 \(Conflict\)|^failed: \S+\/do\/(tryon\.put_on|undo) net::ERR_FAILED$|^console: Failed to load resource: net::ERR_FAILED$/.test(e) && !planAborted(e, drawn)), [], `${who}: no error but the refusal`);
      }
    } finally {
      await ctx.close();
      await other.ctx.close();
    }
  });

  // From a dark house (the amber line's words, Also on, the raise, then Put on): the words are
  // tryon.test.ts's ("dimmers at 0% that hide the try-on, and the raise"), what the raise sends is
  // putting.test.ts's, what the server says is on those zones internal/uiapi's; Put on reaching the
  // fakes is the lit house's case above. Each planted defect was red there.

  y2.test('on a dark house, the amber line and its raise fit the phone at 320, 390 and 430 px and 130% text, for one dimmer, two, and every one', { skip }, async () => {
    ctl('rm', '--all');
    try {
      // One dimmer (the shed's), two (and the whole house's), and every one, the whole house's too: a try-on on the whole house.
      const cases = [
        { name: 'one', dark: [site.zones.find((z) => z.id === 'shed')?.id ?? site.zones[0].id], master: false, on: DARK_ON },
        { name: 'two', dark: [site.zones.find((z) => z.id === 'shed')?.id ?? site.zones[0].id], master: true, on: DARK_ON },
        { name: 'every', dark: site.zones.map((z) => z.id), master: true, on: site.everything },
      ];
      for (const c of cases) {
        ctl('bri', c.master ? '0' : '1');
        for (const z of site.zones) ctl('bri', z.id, c.dark.includes(z.id) ? '0' : '1');
        const count = c.dark.length + (c.master ? 1 : 0);
        // One load a case; the width and the text size are changed in place, as the sweep's edges are.
        const ctx = await browser.newContext({ viewport: { width: 320, height: 844 }, hasTouch: true, isMobile: true });
        try {
          const page = await ctx.newPage();
          await goto(page, `${gs.url}/v2/try?look=${DARK_LOOK}&on=${encodeURIComponent(c.on)}`, { waitUntil: 'load' });
          await live(page);
          const raise = page.locator('[data-dark] button');
          await raise.waitFor();
          // One dimmer: the amber line's words and the raise's, as drawn (the deleted case; darkLine and
          // raiseWords are tryon.test.ts's, this is TryOn drawing them), and nothing about what will light.
          if (c.name === 'one') {
            const words = await page.locator('[data-dark] p').innerText();
            assert.match(words, /^Shed is at 0% now, so this won't show\./, 'the amber line, for the shed');
            assert.doesNotMatch(words, /also lights/i, 'nothing says what will light');
            assert.match(await raise.innerText(), /^Raise Shed to \d+%$/, 'the raise names the shed and its level');
            assert.equal(await page.getByRole('button', { name: /^Raise Shed to \d+%$/ }).count(), 1, 'the raise, by its accessible name');
            assert.equal(await page.getByText(/also lights/i).count(), 0, 'nothing on the page says what will light');
          }
          for (const width of [320, 390, 430]) {
            for (const text of [1, 1.3]) {
              await page.setViewportSize({ width, height: 844 });
              await page.evaluate((s) => { document.documentElement.style.fontSize = s === 1 ? '' : `${s * 100}%`; }, text);
              await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
              const at = `${c.name} at ${width} px, ${text * 100}%`;
              if (count > 1) assert.equal(await page.locator('[data-dark] li').count(), count, `${at}: each dimmer named under the raise`);
              const g = await page.evaluate(() => {
                const box = (e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
                const dark = document.querySelector('[data-dark]');
                return {
                  // The phone's width as it is seen, not innerWidth, which grows with an overflow.
                  width: Math.min(document.documentElement.clientWidth, window.visualViewport?.width ?? Infinity),
                  dark: box(dark),
                  words: box(dark.querySelector('p')),
                  button: box(dark.querySelector('button')),
                  list: dark.querySelector('ul') ? box(dark.querySelector('ul')) : null,
                  scroll: document.documentElement.scrollWidth,
                };
              });
              for (const [k, b] of Object.entries({ dark: g.dark, words: g.words, button: g.button, ...(g.list ? { list: g.list } : {}) })) {
                assert.ok(b.left >= 0 && b.right <= g.width + 0.5, `${at}: the ${k} is inside the phone's ${g.width} px (${Math.round(b.left)} to ${Math.round(b.right)})`);
              }
              assert.ok(g.scroll <= g.width + 0.5, `${at}: nothing goes sideways (${g.scroll} px of ${g.width})`);
              assert.ok(g.button.top >= g.words.bottom - 0.5, `${at}: the raise is below its words, not over them`);
              if (g.list) assert.ok(g.list.top >= g.button.bottom - 0.5, `${at}: what it sets is below the raise`);
            }
          }
          // One dimmer: the raise pressed, the amber line goes once the house shows the dimmer raised (the deleted
          // case; the next case sets the dimmers again, and the end puts them all back).
          if (c.name === 'one') {
            await raise.click();
            try {
              await page.waitForFunction(() => !document.querySelector('[data-dark]'));
            } catch (err) {
              assert.fail(`the raise pressed, and the amber line still says ${JSON.stringify(await page.locator('[data-dark]').innerText().catch(() => ''))} (${String(err).split('\n')[0]})`);
            }
          }
        } finally {
          await ctx.close();
        }
      }
    } finally {
      ctl('bri', '1');
      for (const z of site.zones) ctl('bri', z.id, '1');
    }
  });

  // WP4 (P4a, P4b, P5, P8; reviews 1 and 2): what a phone does with what is on, once each, on one page
  // load, against the fakes. The rules are unit and Go tests': the swipe (swipe.test.ts), a drag's
  // changes and its cut (live.test.ts), the card's forms (tonight.test.ts), others' tags (others.test.ts),
  // what a place and the light path draw of the server's claim (why.test.ts, claim.test.ts), the claims
  // themselves (internal/uiapi: why_test.go, review2_here_test.go). This holds that the page wires each
  // of them, and the values only a browser works out (touch-action, a target's size).
  w4.test('WP4: a card drags and swipes, a dimmer cut short shows the server\'s, the light path fixes a dimmer and says what is measured, a place says the server\'s words', { skip }, async () => {
    const g = w4.gs;
    const ctl4 = (...args) => execFileSync(glowctlBin(), ['--server', g.url, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
    const on = async () => (await (await fetch(g.url + '/api/v1/layers')).json()).layers;
    const why = async (q) => (await fetch(`${g.url}/api/ui/v1/why?${q}`)).json();
    const probe = await topics(g.url);
    const version = () => probe.get('house')?.version;
    /** measured is the server's answer for q once it is measured at the house's version now. */
    const measured = async (q) => {
      let w;
      await until(async () => {
        w = await why(q);
        return w.version === version() && w.shows !== 'unknown' && (w.looks ?? []).every((l) => l.shows !== 'unknown');
      }, `a measured answer for ${q}`);
      return w;
    };
    const eave = async () => {
      const strip = small.strips.find((s) => s.id === PLACE);
      const c = small.controllers[strip.controller];
      const res = await fetch(`http://127.0.0.1:${g.fakeBase + strip.controller}/frame`);
      const ch = Number(res.headers.get('X-Channels')) || 3;
      const b = new Uint8Array(await res.arrayBuffer());
      const o = (Math.floor((strip.first + strip.last) / 2) - c.first) * ch;
      return [b[o] ?? 0, b[o + 1] ?? 0, b[o + 2] ?? 0];
    };
    const id = /pushed layer (\S+):/.exec(ctl4('push', 'shed', 'solid', 'color="#ff9a40"', 'fade_in=0', 'fade_out=0'))?.[1];
    assert.ok(id, 'glowctl said which layer');
    const zone = small.zones.find((z) => z.place === 'everything' || z.id === 'front');
    const ctx = await browser.newContext(VIEWPORTS[0]);
    const link = await socketSwitch(ctx);
    // Every command the page asks for, in the page, as it asks: "nothing was sent" is read after the page's
    // own turns (turns), never after a wait for time.
    await ctx.addInitScript(() => {
      window.__asked = [];
      const f = window.fetch;
      window.fetch = function (input, ...rest) {
        const u = new URL(typeof input === 'string' ? input : input.url, location.href);
        if (/\/do\/[\w.]+$/.test(u.pathname)) window.__asked.push(u.pathname.split('/').pop());
        return f.call(this, input, ...rest);
      };
    });
    const page = await ctx.newPage();
    /** turns lets the page run what its events queued (two task turns and a frame), then says what it asked for. */
    const turns = () => page.evaluate(async () => {
      for (let i = 0; i < 2; i++) await new Promise((ok) => { const c = new MessageChannel(); c.port1.onmessage = () => ok(); c.port2.postMessage(0); });
      await new Promise((ok) => requestAnimationFrame(() => ok()));
      return window.__asked.slice();
    });
    const lost = async () => {
      await link.down();
      await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'false');
    };
    const relink = async () => {
      link.up();
      await page.evaluate(() => dispatchEvent(new Event('online')));
      await live(page);
    };
    /** contrast reads two computed colors' WCAG ratio, in the page. */
    const contrast = (a, b) => page.evaluate(([a, b]) => {
      const lum = (c) => c.match(/[\d.]+/g).slice(0, 3).map(Number).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
      return (x + 0.05) / (y + 0.05);
    }, [a, b]);
    const sent = [];
    page.on('request', (r) => {
      const m = /\/api\/ui\/v1\/do\/([\w.]+)$/.exec(new URL(r.url()).pathname);
      if (m && r.method() === 'POST') sent.push({ name: m[1], body: r.postDataJSON() });
    });
    const cdp = await ctx.newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
    const drag = async (x0, y0, x1, y1, { hold = false } = {}) => {
      await touch('touchStart', x0, y0);
      for (let k = 1; k <= 8; k++) await touch('touchMove', x0 + ((x1 - x0) * k) / 8, y0 + ((y1 - y0) * k) / 8);
      if (!hold) await touch('touchEnd');
    };
    try {
      await goto(page, g.url + '/v2/', { waitUntil: 'load' });
      await live(page);
      const card = page.locator(`li[data-look="${id}"]`);
      const strip = card.getByRole('slider', { name: /^Brightness of / });
      await strip.waitFor();

      // M1, as the browser gives it: the card pans up and down and takes sideways drags (its swipe), the strip's grip
      // drags sideways, and the strip owns its touches, so a drag on it never reaches the swipe (swipe.test.ts).
      const actions = await touchActions(page);
      assert.ok(actions.includes("a range's grip: pan-y"), `the strip's grip: ${actions}`);
      assert.ok(actions.some((a) => a.startsWith('<div') && a.endsWith(': pan-y') && !a.startsWith("a range's")), `the card's swipe: ${actions}`);
      assert.equal(await strip.evaluate((e) => !!e.closest('[data-own-touch]')), true, 'the strip owns its touches');

      // E3 and M1: a touch drag on the strip, from its track, changes the brightness and never takes the look off.
      const box = await strip.boundingBox();
      const y = box.y + box.height / 2;
      const n0 = sent.length;
      await drag(box.x + box.width * 0.9, y, box.x + box.width * 0.3, y);
      await until(async () => (await on()).find((l) => l.id === id)?.params?.brightness < 0.6, 'the drag reaches the house');
      const mine = sent.slice(n0);
      assert.deepEqual(mine.filter((c) => c.name === 'look.take_off'), [], 'a drag took the look off');
      assert.equal(new Set(mine.filter((c) => c.name === 'look.change').map((c) => c.body.group)).size, 1, 'one drag, one undo group');

      // E7: a swipe on the card's title line takes it off; Undo puts it back, and the fake shows it again.
      // It starts on that line left of the card's own controls there (its menu, and its arrow to Adjust),
      // which take their own touches: a swipe never starts on one.
      const title = await card.getByText('Solid', { exact: true }).first().boundingBox();
      const cardBox = await card.boundingBox();
      const ty = title.y + title.height / 2;
      const controls = await card.locator('[data-own-touch] a, [data-own-touch] button').evaluateAll((els, y) => Math.min(...els.map((e) => e.getBoundingClientRect()).filter((r) => r.top <= y && r.bottom >= y).map((r) => r.left)), ty);
      await drag(Math.min(cardBox.x + cardBox.width - 90, controls - 16), ty, cardBox.x + 30, ty);
      await until(async () => !(await on()).some((l) => l.id === id), 'the swipe takes the look off');
      await page.getByRole('button', { name: /^Undo: / }).click();
      await until(async () => (await on()).some((l) => l.id === id), 'Undo puts it back');
      await until(async () => warm(await eave()), 'the fake shows it again');

      // M2 (review 3, S3): a swipe begun live, in flight when the link drops, released once it is back, takes
      // nothing off (swipe.ts holds the rule; this is the card's gesture wired to it).
      const t2 = await card.getByText('Solid', { exact: true }).first().boundingBox();
      const c2 = await card.boundingBox();
      const y2 = t2.y + t2.height / 2;
      await drag(c2.x + c2.width - 90, y2, c2.x + c2.width - 150, y2, { hold: true });
      await lost();
      await relink();
      const asked = (await turns()).length;
      for (let k = 1; k <= 4; k++) await touch('touchMove', c2.x + c2.width - 150 - k * 50, y2);
      await touch('touchEnd');
      assert.deepEqual((await turns()).slice(asked).filter((c) => c === 'look.take_off'), [], 'a swipe cut by a lost link took the look off');
      assert.ok((await on()).some((l) => l.id === id), 'the look is still on');

      // S2: the whole house changed from the command line: the Dimmers pill says who.
      ctl4('bri', '0.8');
      await page.getByRole('heading', { name: /^On the house/ }).locator('xpath=..').getByText(/Command line · just now/).waitFor({ timeout: 10_000 });
      ctl4('bri', '1');

      // M3: a dimmer drag cut short by a lost link ends; once back, the row shows the server's value.
      await page.getByRole('button', { name: /^Dimmers/ }).click();
      const row = page.getByRole('slider', { name: `${zone.name} dimmer` });
      await row.waitFor();
      const r = await row.boundingBox();
      await drag(r.x + r.width * 0.95, r.y + r.height / 2, r.x + r.width * 0.5, r.y + r.height / 2, { hold: true });
      await until(async () => Number(await row.inputValue()) < 80, 'the thumb follows the drag');
      await link.down();
      await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'false');
      await touch('touchEnd');
      ctl4('bri', zone.id, '0.3');
      link.up();
      await page.evaluate(() => dispatchEvent(new Event('online')));
      await live(page);
      await until(async () => (await row.inputValue()) === '30', `the row shows the server's 30%, not ${await row.inputValue()}`);
      await page.getByRole('button', { name: 'Close' }).first().click();
      await page.waitForURL(g.url + '/v2/');

      // R1 and E9: the zone at 0%: the card's line is the server's. It opens the light path, whose words are the
      // server's measured answer; its fix sets the dimmer it shows (dimmer.set) and the path says "Checking…" until
      // a measurement after the fix, then what that says (R2), with no reload; the fake lights.
      const v0 = version();
      ctl4('bri', zone.id, '0');
      await until(async () => version() !== v0 && probe.get('house').looks.find((l) => l.id === id)?.not_showing, 'the server says why it is not showing');
      const ns = probe.get('house').looks.find((l) => l.id === id).not_showing;
      const amber = card.getByRole('link', { name: /^Not showing: / });
      await until(async () => (await amber.count()) === 1 && (await amber.innerText()).trim() === `Not showing: ${ns.text}`, `the card says "Not showing: ${ns.text}"`);
      await page.evaluate(() => (window.__same = true));
      await amber.click();
      const before = await measured(`look=${id}`);
      const says = page.locator('[data-claim][data-version]').first();
      await until(async () => (await says.count()) === 1 && (await says.innerText()).trim() === before.says, `the path says ${before.says}`);
      const fix = before.steps[before.first].fix;
      const at = version();
      const n1 = sent.length;
      await page.getByRole('button', { name: fix.text, exact: true }).click();
      await until(async () => version() !== at, 'the fix changes the house');
      const after = await measured(`look=${id}`);
      assert.equal(after.shows, 'all');
      await until(async () => (await says.getAttribute('data-version')) === after.version && (await says.innerText()).trim() === after.says, `the path says ${after.says}`);
      assert.deepEqual(sent.slice(n1).map((c) => [c.name, c.body.zone, c.body.level]), fix.raises.map((x) => ['dimmer.set', x.zone, x.to]), 'the fix sends the dimmers it shows');
      assert.equal(await page.evaluate(() => window.__same), true, 'no reload');
      // lit at all: the look's level, dragged above, times the dimmer as the fix set it
      await until(async () => (await eave()).some((c) => c > 0), 'the fake lights');

      // S2 (review 3): the card's menu, "Change where it is": the chosen row (the look's place), with the
      // keyboard's focus, pressed by Space with the pointer away, keeps a readable name and a visible ring;
      // with the link lost (disabled) its name stays readable. Read as computed.
      await page.getByRole('button', { name: 'Close' }).first().click();
      await page.waitForURL(g.url + '/v2/');
      await card.getByRole('button', { name: 'More for Solid' }).click();
      await page.getByRole('menuitem', { name: /^Change where it is/ }).click();
      await page.waitForURL(new RegExp(`/v2/look/${id}/place$`));
      const chosen = page.locator('button[aria-pressed="true"]').first();
      await chosen.waitFor();
      await page.mouse.move(0, 0);
      await chosen.focus();
      await page.keyboard.press('Shift'); // the keyboard's focus: focus-visible
      await page.keyboard.down(' ');
      await page.waitForFunction((e) => e.hasAttribute('data-pressed') && e.hasAttribute('data-focus-visible'), await chosen.elementHandle());
      // Each color read once the row's transitions have ended (a transition's middle is no state).
      const pressed = await chosen.evaluate(async (e) => { await Promise.all(e.getAnimations({ subtree: true }).map((a) => a.finished)); const s = getComputedStyle(e); return { bg: s.backgroundColor, name: getComputedStyle(e.querySelector('[class*="name"]')).color, ring: s.outlineColor, style: s.outlineStyle, width: parseFloat(s.outlineWidth) }; });
      const n3 = (await turns()).length;
      await page.keyboard.up(' ');
      assert.deepEqual((await turns()).slice(n3), [], 'Space on the chosen place sends nothing');
      assert.ok(pressed.style === 'solid' && pressed.width >= 2 && (await contrast(pressed.ring, pressed.bg)) >= 3, `chosen and pressed, the ring: ${JSON.stringify(pressed)}`);
      assert.ok((await contrast(pressed.name, pressed.bg)) >= 4.5, `chosen and pressed, the name: ${JSON.stringify(pressed)}`);
      await lost();
      await page.waitForFunction((e) => e.hasAttribute('data-disabled'), await chosen.elementHandle());
      const off = await chosen.evaluate(async (e) => { await Promise.all(e.getAnimations({ subtree: true }).map((a) => a.finished)); const s = getComputedStyle(e); return { bg: s.backgroundColor, name: getComputedStyle(e.querySelector('[class*="name"]')).color }; });
      assert.ok((await contrast(off.name, off.bg)) >= 4.5, `chosen with the link lost, the name: ${JSON.stringify(off)}`);
      await relink();
      await page.getByRole('button', { name: 'Close' }).first().click();
      await page.waitForURL(g.url + '/v2/');

      // R1 and P5: the list of places leads to a place; each look's line there is the server's claim over exactly
      // its lights, before and after a setting changes; the place's line is the server's.
      await page.getByRole('button', { name: 'Places', exact: true }).click();
      // The list by keyboard (review 3, S3): filtered, Tab to the row, Enter.
      await page.getByRole('textbox', { name: 'Search places' }).focus();
      await page.keyboard.type('Shed');
      const rowName = () => page.evaluate(() => document.activeElement?.querySelector('[class*="name"]')?.textContent ?? null);
      for (let k = 0; k < 8 && (await rowName()) !== 'Shed'; k++) await page.keyboard.press('Tab');
      assert.equal(await rowName(), 'Shed', 'Tab reaches the row the filter leaves');
      await page.keyboard.press('Enter');
      await page.waitForURL(/\/v2\/place\/shed$/);
      const here = page.locator(`li[data-look="${id}"] [data-claim]`);
      const shows = async (text) => {
        const w = await measured('place=shed');
        assert.equal(w.looks.find((l) => l.id === id)?.text, text, `the server says ${text}`);
        await until(async () => (await here.count()) === 1 && (await here.innerText()).trim() === text, `the place says ${text}`);
        return w;
      };
      await shows('Shows here.');
      ctl4('edit', id, 'color="#000000"');
      const black = await shows('Dark here.');
      await page.getByText(black.says, { exact: true }).waitFor();
      ctl4('edit', id, 'color="#ff9a40"');
      await shows('Shows here.');
      // Take off here (review 3, S3), on part of the shed: its command names the look and this place, and the
      // look stays on the rest.
      const northName = small.places.find((p) => p.id === 'shed-north').name;
      await page.evaluate((p) => { history.pushState({ glowstack: { idx: (history.state?.glowstack?.idx ?? 0) + 1, scroll: 0 } }, '', p); dispatchEvent(new PopStateEvent('popstate')); }, 'place/shed-north');
      const n4 = sent.length;
      await page.getByRole('button', { name: `Take Solid off ${northName}` }).click();
      await until(async () => sent.slice(n4).some((c) => c.name === 'look.take_off'), 'Take off here was sent');
      assert.deepEqual(sent.slice(n4).filter((c) => c.name === 'look.take_off').map((c) => [c.body.look, c.body.place]), [[id, 'shed-north']], 'Take off here names the look and this place');
      await until(async () => (probe.get('house')?.looks ?? []).find((l) => l.id === id)?.place?.except?.some((x) => x.id === 'shed-north'), 'the look stays on the rest of the shed');
      // Close is Back to the screen that opened it (router.ts, closeTo): the shed, the list, then Tonight.
      await page.getByRole('button', { name: 'Close' }).first().click();
      await page.waitForURL(/\/v2\/place\/shed$/);
      await page.getByRole('button', { name: 'Close' }).first().click();
      await page.waitForURL(g.url + '/v2/places');
      await page.getByRole('button', { name: 'Close' }).first().click();
      await page.waitForURL(g.url + '/v2/');

      // R1 (review 3): a page left on the light path asks again when the measurement changes, the house not:
      // a breathing look, its samples each new, read by the page after the power topic's measured moves.
      const breath = /pushed layer (\S+):/.exec(ctl4('push', 'yard', 'breathe', 'color="#4060ff"', 'period="20 s"', 'min=0', 'max=1', 'fade_in=0', 'fade_out=0'))?.[1];
      const reads = [];
      page.on('request', (r) => { if (r.url().includes(`/why?look=${breath}`)) reads.push(r.url()); });
      await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, `why/look/${breath}`);
      const first = await measured(`look=${breath}`);
      await until(async () => (await says.count()) === 1 && (await says.getAttribute('data-version')) === first.version, 'the path is drawn');
      const [vAt, mAt, rAt] = [version(), probe.get('power')?.measured, reads.length];
      await until(async () => probe.get('power')?.measured !== mAt, 'a sample measures something new');
      assert.equal(version(), vAt, 'the house did not change');
      await until(async () => reads.length > rAt, 'the page asks the light path again when the measurement changes');
      ctl4('rm', breath);
      await page.getByRole('button', { name: 'Close' }).first().click();
      await page.waitForURL(g.url + '/v2/');

      // S1: a look that has gone: its light path leads back to Tonight by a 44 px target. It goes by its card's
      // menu (review 3, S3): Take off, the look's id gone from the house.
      await card.getByRole('button', { name: 'More for Solid' }).click();
      await page.getByRole('menuitem', { name: /^Take off/ }).click();
      await until(async () => !(await on()).some((l) => l.id === id), 'the menu\'s Take off takes the look off');
      await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, `why/look/${id}`);
      const back = page.getByRole('link', { name: 'Go to Tonight' });
      await back.waitFor();
      assert.ok((await back.boundingBox()).height >= 44, 'the way back is 44 px tall');
    } finally {
      probe.close();
      await ctx.close();
    }
  });

  // WP5's settings screens of a look that is on, on a phone, once: the screens wire what unit tests hold
  // (kit/gesture.ts, api/sender.ts, phone/settings/visit.ts, kit/settings.ts, kit/seeThrough.ts) and
  // what /kit's reads show of each control (kit.test.mjs, settingKinds), to the house: the site document
  // refused and Try again (review 1, S2); the house's value shown, a key's step sent, a change from
  // elsewhere shown, a refusal said at its control with the house's value (review 2, R1); Color's swatch on
  // its own screen; lights at the renderer's pitch (review 1, M6); See-through's row following a blend
  // changed elsewhere (review 1, M5); and the whole visit one step of the phone's Undo (review 1, M3).
  y2.test("a look's settings on a phone: from the house, to the house, and the visit one undo", { skip }, async () => {
    const api = async (method, path, body) => {
      const r = await fetch(gs.url + path, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
      if (!r.ok) throw new Error(`${method} ${path}: ${await r.text()}`);
      return r.status === 204 ? {} : r.json();
    };
    const { id } = await api('POST', '/api/v1/layers', { effect: 'solid', target: 'porch', params: { color: '#ff0000', brightness: 0.5 } });
    const params = async () => (await layers()).find((l) => l.id === id).params;
    const { ctx, page } = await phone();
    // The page's clock, running as real time does, so the abandoned drag below is read with it stopped (paused).
    await ctx.clock.install();
    const seen = watch(page);
    // answered(press) presses, then waits for the page's own look.change to be answered and its body read. The
    // house has the value as soon as the server commits, before the page has read the reply, so a full page
    // load made once the house shows it can cut that request off (net::ERR_ABORTED): every press here that a
    // goto follows waits for its own reply first, as Undo's do.
    const answered = async (press) => {
      const reply = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/do/look.change'));
      await press();
      await (await reply).finished();
    };
    const refuse = (r) => r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'busy', text: 'Another change to this look is still being made.' } }) });
    try {
      // The site document refused: the screen says so, and comes with Try again.
      // Brightness, the look's main settings and See-through are Adjust's (WP6); More settings has the rest.
      await page.route('**/api/ui/v1/site*', (r) => r.fulfill({ status: 503, body: 'down' }));
      await goto(page, `${gs.url}/v2/look/${id}`);
      await page.getByText("The house's settings could not be read").waitFor();
      await page.unroute('**/api/ui/v1/site*');
      await page.getByRole('button', { name: 'Try again' }).click();
      const bright = page.getByRole('slider', { name: 'Brightness of Solid', exact: true });
      await bright.waitFor();
      await live(page);
      const says = () => bright.getAttribute('aria-valuetext');
      assert.match(await says(), /^50 percent/, "the house's brightness");
      // A key's step goes to the house; then Color's swatch, on its own screen.
      await bright.focus();
      await answered(() => page.keyboard.press('ArrowRight'));
      await until(async () => (await params()).brightness === 0.51, 'brightness 51% on the house');
      await page.getByRole('button', { name: 'Any color: the wheel' }).click();
      await page.locator('main h1', { hasText: 'Color' }).waitFor();
      await answered(() => page.getByRole('radio', { name: 'Green' }).click());
      await until(async () => (await params()).color === '#00ff40', 'green on the house');
      // The visit is one step: on Tonight, the phone's Undo takes back both.
      await page.getByRole('button', { name: 'Close' }).click();
      await bright.waitFor();
      await goto(page, `${gs.url}/v2/`);
      const undone = page.waitForResponse((r) => r.url().includes('/do/undo'));
      await page.getByRole('button', { name: /^Undo: / }).click();
      await (await undone).finished(); // its answer read before the screen moves on, so the request is not cut off
      await until(async () => {
        const p = await params();
        return p.color === '#ff0000' && p.brightness === 0.5;
      }, 'one undo restores the color and the brightness');

      // A second visit: a change from elsewhere shows; a refusal is said at its control, which shows the house's value.
      await goto(page, `${gs.url}/v2/look/${id}`);
      await bright.waitFor();
      await live(page);
      await api('PATCH', `/api/v1/layers/${id}`, { params: { brightness: 0.4 } });
      await until(async () => /^40 percent/.test(await says()), 'a change from elsewhere shows');
      await page.route('**/do/look.change', refuse);
      await bright.focus();
      await page.keyboard.press('ArrowRight');
      await page.getByText('Another change to this look is still being made.').waitFor();
      await until(async () => /^40 percent/.test(await says()), "refused: the house's value shows");
      await page.unroute('**/do/look.change');
      // A drag abandoned while its next step waits behind the command in flight (review 4, M1): its first
      // step's reply is held; the pacer hands the next to the queue; the window blurs. The strip shows
      // the house's value, and when the held reply comes nothing more is sent (sender.test.ts holds
      // the rule, with the real queue; this is the screen wiring it).
      const posts = [];
      const post = (r) => r.method() === 'POST' && r.url().includes('/do/look.change') && posts.push(JSON.parse(r.postData() ?? '{}').settings);
      page.on('request', post);
      let answer;
      const held = new Promise((ok) => (answer = ok));
      await page.route('**/do/look.change', async (r) => {
        await held;
        await r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'busy', text: 'Held, then refused.' } }) });
      });
      await bright.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      const b = await bright.boundingBox();
      const y = b.y + b.height / 2;
      await paused(page, async () => {
        await page.mouse.move(b.x + b.width * 0.25, y);
        await page.mouse.down();
        await page.mouse.move(b.x + b.width * 0.75, y, { steps: 3 });
        await page.clock.runFor(100); // the pacer hands the last step on: it waits behind the first
        await page.evaluate(() => dispatchEvent(new Event('blur')));
        await page.clock.runFor(1); // the blur ends the gesture at once (decision 27); the clock moved on anyway
        await until(async () => /^40 percent/.test(await says()), "the abandoned drag shows the house's value");
        await page.mouse.up();
        assert.equal(posts.length, 1, 'only the first step was sent');
        answer();
        await page.getByText('Held, then refused.').waitFor();
      }, { live: true });
      page.off('request', post);
      await page.unroute('**/do/look.change');
      assert.equal(posts.length, 1, `nothing sent after the held reply: ${JSON.stringify(posts)}`);
      assert.equal((await params()).brightness, 0.4, 'and the house keeps its value');
      // 60 lights typed on Porch, of mixed pitches, is what the renderer reads as 60: 0.625 m at its 96 a meter.
      await page.getByRole('button', { name: /^More settings/ }).click();
      await page.locator('main h1', { hasText: 'More settings' }).waitFor();
      const offset = page.locator('[data-setting="offset"]');
      await offset.getByRole('radio', { name: /lights$/ }).click();
      await offset.getByRole('button', { name: 'Type it in lights' }).click();
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.type('60');
      await answered(() => page.keyboard.press('Enter'));
      await until(async () => (await params()).offset !== undefined, 'the offset is written');
      const written = (await params()).offset;
      const m = /^([\d.]+) (m|px)/.exec(written);
      const meters = m && (m[2] === 'px' ? Number(m[1]) / 96 : Number(m[1]));
      assert.ok(m && Math.abs(meters - 60 / 96) < 1e-3, `60 lights wrote ${written}, not 0.625 m`);
      // See-through follows a blend changed elsewhere (its row is Adjust's).
      await page.getByRole('button', { name: 'Close' }).click();
      await bright.waitFor();
      await page.getByRole('button', { name: /^See-through/ }).click();
      await page.locator('main h1', { hasText: 'See-through' }).waitFor();
      await api('PATCH', `/api/v1/layers/${id}`, { params: { blend: 'add', opacity: 0.7 } });
      await page.getByRole('radio', { name: /^Adds its light/, checked: true }).waitFor();
      // A look whose palette is its own stops (review 4, N1): its row shows its strip and a plain name, the
      // palette list offers the named ones, and a named one chosen, then Undo, gives back the exact stops
      // (settings.test.ts holds the read).
      const OWN = [[0, '#401000'], [0.5, '#ff6a00'], [1, '#ffd27a']];
      const own = (await api('POST', '/api/v1/layers', { effect: 'gradient', target: 'porch', params: { palette: OWN, span: '5 m' } })).id;
      const palette = async () => (await layers()).find((l) => l.id === own).params.palette;
      // Its palette's row is on Adjust when the palette is one of its main settings, else on More settings.
      const probe = await topics(gs.url);
      const main = probe.get('house')?.looks?.find((l) => l.id === own)?.main ?? [];
      probe.close();
      await goto(page, `${gs.url}/v2/look/${own}${main.includes('palette') ? '' : '/more'}`);
      const row = page.getByRole('button', { name: /^Palette/ });
      await row.waitFor();
      await live(page);
      assert.match(await row.innerText(), /This look's own colors/, 'the row names the look\'s own palette');
      await row.click();
      await page.getByRole('radio', { name: "This look's own colors", checked: true }).waitFor();
      await answered(() => page.getByRole('radio', { name: 'Ember', exact: true }).click());
      await until(async () => (await palette()) === 'ember' || (await palette()) === 'Ember', 'Ember on the house');
      await goto(page, `${gs.url}/v2/`);
      const back = page.waitForResponse((r) => r.url().includes('/do/undo'));
      await page.getByRole('button', { name: /^Undo: / }).click();
      await (await back).finished();
      await until(async () => JSON.stringify(await palette()) === JSON.stringify(OWN), `Undo gives back the exact stops (now ${JSON.stringify(await palette())})`);
      // the two answers staged above, each reported once as an error and once as a response
      assert.deepEqual(seen.errors.filter((e) => !/^(http 409: .*\/do\/look\.change|http 503: .*\/api\/ui\/v1\/site|console: Failed to load resource: the server responded with a status of (409 \(Conflict\)|503 \(Service Unavailable\)))$/.test(e)), []);
    } finally {
      await ctx.close();
    }
  });

  // WP6's Adjust and Eyes up, on a phone, once: the screens wire what unit and Go tests hold (phone/adjust.ts,
  // phone/eyesup.ts, settings/visit.ts; internal/uiapi's conflict_version_test.go) to the house. Opened by a card's
  // arrow, a visit (a key's step, a travel, a bigger place from the title, Stays on) is one step of Tonight's Undo
  // (jobs E3, E6). Put mine back names the conflict shown (review 1, R2). On Eyes up: the surface takes every
  // touch and the column its mockup height (computed); an up drag is brighter; a refusal is said in the mode's own
  // line (S1); Undo's question, open, takes no drag and no early tap, and answers a fresh press once armed (R1:
  // its touches reach the surface through React's tree from a portal, which only a browser shows). The site
  // document refused is said with Try again on Adjust and Eyes up (S2); a look not on is said; and "Try it on this
  // screen first" makes the look this screen's try-on.
  y2.test('Adjust and Eyes up on a phone: a visit one undo, a conflict named, the Undo question inert, what did not take said', { skip }, async () => {
    const api = async (method, path, body) => {
      const r = await fetch(gs.url + path, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
      if (!r.ok) throw new Error(`${method} ${path}: ${await r.text()}`);
      return r.status === 204 ? {} : r.json();
    };
    const layer = async (id) => (await layers()).find((l) => l.id === id);
    const { ctx, page } = await phone();
    await ctx.clock.install();
    const seen = watch(page);
    // answered(press, command) presses, then waits for that command's own reply and its body (see the case above).
    const answered = async (press, command = 'look.change') => {
      const reply = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`/do/${command}`));
      await press();
      await (await reply).finished();
    };
    const onAdjust = async (id) => {
      await page.waitForURL(new RegExp(`/v2/look/${id}$`));
      await page.getByRole('button', { name: /^Eyes up:/ }).waitFor();
      await live(page);
    };
    /** touchDrag moves one finger as a touch screen does (CDP) and lifts it, or, with cancel, the system takes it. */
    const touchDrag = async (x0, y0, x1, y1, { cancel = false } = {}) => {
      const cdp = await ctx.newCDPSession(page);
      const at = (x, y) => [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }];
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(x0, y0) });
      for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(x0 + ((x1 - x0) * i) / 8, y0 + ((y1 - y0) * i) / 8) });
      await cdp.send('Input.dispatchTouchEvent', { type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [] });
      await cdp.detach();
    };
    try {
      // A visit from Tonight's card arrow, then one Undo (E3, E6).
      const { id } = await api('POST', '/api/v1/layers', { effect: 'chase', target: 'porch-rail', params: { speed: '0.6 m/s', brightness: 0.5 } });
      await goto(page, `${gs.url}/v2/`);
      await live(page);
      await page.locator(`a[href$="look/${id}"]`).first().click();
      await onAdjust(id);
      await page.getByRole('slider', { name: /^Brightness of/ }).focus();
      await answered(() => page.keyboard.press('ArrowRight'));
      await answered(() => page.getByRole('radio', { name: 'Ripple' }).click());
      await page.getByRole('button', { name: /Change where it is/ }).click();
      assert.equal(await page.getByText('Trying on · this screen only').count(), 0, 'the list that moves real light has no cool line');
      await page.getByRole('textbox', { name: /Search places/ }).fill('Porch');
      await answered(() => page.getByRole('button', { name: /^Porch\b/ }).first().click());
      await page.getByRole('button', { name: 'Close' }).first().click();
      await onAdjust(id);
      await page.getByRole('button', { name: /^Stays on/ }).click();
      await answered(() => page.getByRole('radio', { name: 'For 1 hour from now' }).click());
      await page.locator('dialog[open]').waitFor({ state: 'detached' });
      const changed = await layer(id);
      assert.deepEqual([changed.params.brightness, changed.params.mapping, changed.target, Boolean(changed.lifetime)], [0.51, 'from-the-tower', 'porch', true], 'the visit reached the house');
      await page.getByRole('button', { name: 'Close' }).first().click();
      await page.locator('main h1', { hasText: 'Tonight' }).waitFor();
      await answered(() => page.getByRole('button', { name: /^Undo: / }).click(), 'undo');
      await until(async () => {
        const l = await layer(id);
        return l.params.brightness === 0.5 && !l.params.mapping && l.target === 'porch-rail' && !l.lifetime;
      }, 'one Undo takes back the whole visit');

      // Put mine back names the conflict shown (R2).
      const solid = (await api('POST', '/api/v1/layers', { effect: 'solid', target: 'porch', params: { color: '#ff0000' } })).id;
      await goto(page, `${gs.url}/v2/look/${solid}`);
      await onAdjust(solid);
      await answered(() => page.getByRole('radio', { name: 'Green' }).click());
      await api('PATCH', `/api/v1/layers/${solid}`, { params: { color: '#0000ff' } });
      await page.getByText(/^Changed on/).waitFor();
      const shownVersion = await page.evaluate(() => window.glowstack.mine()?.conflict?.version);
      const settle = page.waitForRequest((r) => r.url().endsWith('/do/conflict.settle'));
      await answered(() => page.getByRole('button', { name: 'Put mine back' }).click(), 'conflict.settle');
      assert.equal(JSON.parse((await settle).postData()).expect, shownVersion, 'the press names the conflict shown');
      await until(async () => (await layer(solid)).params.color === '#00ff40', 'mine back');

      // Eyes up: computed values, a drag, a refusal said, and Undo's question.
      const { id: eyes } = await api('POST', '/api/v1/layers', { effect: 'chase', target: 'porch', params: { speed: '0.6 m/s', brightness: 0.5 } });
      await goto(page, `${gs.url}/v2/look/${eyes}/eyes-up`);
      const surface = page.locator('[data-eyes-surface]');
      await page.getByText('Drag anywhere on the screen.').waitFor();
      await live(page);
      assert.equal(await surface.evaluate((e) => getComputedStyle(e).touchAction), 'none', 'the whole window is the dimmer');
      const column = await page.locator('[data-eyes-column]').evaluate((e) => e.getBoundingClientRect().height);
      assert.ok(column >= 400, `the column has the mockup's height at 390 by 844 (${column} px; review 1, S3)`);
      const up = await layer(eyes);
      await answered(async () => {
        await page.mouse.move(195, 600);
        await page.mouse.down();
        await page.mouse.move(195, 600 - 844 * 0.2, { steps: 6 });
        await page.mouse.up();
      });
      await until(async () => (await layer(eyes)).params.brightness > up.params.brightness + 0.1, 'an up drag is brighter');
      await page.route('**/do/look.change', (r) => r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'stale', text: 'That change arrived too late.', fix: 'Please try it again.' } }) }));
      await surface.focus();
      await page.keyboard.press('ArrowUp');
      await page.getByRole('alert').filter({ hasText: 'That change arrived too late. Please try it again.' }).waitFor();
      await page.unroute('**/do/look.change');
      await answered(() => page.keyboard.press('ArrowUp'));
      await api('PATCH', `/api/v1/layers/${eyes}`, { params: { brightness: 0.3 } });
      await until(async () => (await page.locator('#eyes-now').innerText()).startsWith('30'), 'the other change shows');
      const posts = [];
      const post = (r) => r.method() === 'POST' && r.url().includes('/do/look.change') && posts.push(r.postData());
      page.on('request', post);
      const dialog = page.getByRole('dialog');
      const confirm = dialog.getByRole('button').last();
      // Pressed with the page's clock stopped (paused moves it on as it stops it): the question opens on it.
      await paused(page, async () => {
        await answered(() => page.getByRole('button', { name: /^Undo/ }).tap(), 'undo');
        await dialog.waitFor();
        assert.equal(await confirm.isDisabled(), true, 'the question opens inert');
        await page.clock.runFor(799);
        assert.equal(await confirm.isDisabled(), true, 'still inert just before it is armed');
        const box = await dialog.boundingBox();
        await touchDrag(box.x + box.width / 2, box.y + 16, box.x + box.width / 2, box.y + box.height - 16);
        await page.clock.runFor(1);
        await until(async () => !(await confirm.isDisabled()), 'armed');
      }, { live: true });
      assert.deepEqual(posts, [], 'a drag over the question changes nothing');
      assert.equal((await layer(eyes)).params.brightness, 0.3, 'the house is as the other source left it');
      page.off('request', post);
      await answered(() => confirm.tap(), 'undo');
      // The whole visit to Eyes up was one step: the house is as it was before it.
      await until(async () => (await layer(eyes)).params.brightness === 0.5, 'a fresh press, once armed, undoes the visit');

      // A touch the system cancels abandons the drag (review 2, M1): on Sparkle's decay, which goes only on
      // release, a sideways drag the slider owns and then a system cancel send nothing, on Adjust's slider
      // and on Eyes up's surface; the house keeps its decay.
      const { id: sparkle } = await api('POST', '/api/v1/layers', { effect: 'sparkle', target: 'porch', params: { decay: '2 s' } });
      const cancelled = [];
      const listen = (r) => r.method() === 'POST' && r.url().includes('/do/look.change') && cancelled.push(r.postData());
      await goto(page, `${gs.url}/v2/look/${sparkle}`);
      await onAdjust(sparkle);
      const decay = page.locator('[data-setting="decay"]').getByRole('slider');
      await decay.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      const db = await decay.boundingBox();
      page.on('request', listen);
      await touchDrag(db.x + db.width * 0.3, db.y + db.height / 2, db.x + db.width * 0.8, db.y + db.height / 2, { cancel: true });
      await goto(page, `${gs.url}/v2/look/${sparkle}/eyes-up`);
      await page.getByText('Right is faster').waitFor();
      await live(page);
      await touchDrag(120, 450, 330, 455, { cancel: true });
      // Each route's late judging (a turn later, gesture.ts) has run once the page has answered a round trip of its own.
      await page.evaluate(() => new Promise((ok) => setTimeout(ok, 0)));
      page.off('request', listen);
      assert.deepEqual(cancelled, [], 'a cancelled touch sends nothing, on Adjust or on Eyes up');
      assert.equal((await layer(sparkle)).params.decay, '2 s', 'the house keeps its decay');

      // One owner and one queue (decision 27; review 3). Each read holds the first command's reply, makes a
      // second value wait behind it, ends the gesture another way, then answers: nothing more is sent. The
      // page records each command as its fetch is called, so a send is seen in the task that makes it, and
      // counts each reply handled with a MessageChannel tick, which the paused clock does not hold, so every
      // promise of the reply has run when it counts.
      await page.addInitScript(() => {
        const rec = (window.__sent = { posts: [], answered: 0 });
        const f = window.fetch;
        window.fetch = (u, o) => {
          if (/\/do\//.test(String(u))) rec.posts.push(String(u).replace(/.*\/do\//, '') + ' ' + o?.body);
          return f(u, o);
        };
        const json = Response.prototype.json;
        Response.prototype.json = function () {
          const r = json.call(this);
          if (/\/do\//.test(this.url)) void r.finally(() => { const c = new MessageChannel(); c.port1.onmessage = () => rec.answered++; c.port2.postMessage(0); });
          return r;
        };
      });
      const sent = () => page.evaluate(() => window.__sent.posts.filter((b) => b.startsWith('look.change ')).map((b) => JSON.parse(b.slice(12)).settings));
      const answeredCount = () => page.evaluate(() => window.__sent.answered);
      /** hold holds the next look.change's reply until release() answers it, as the server answered. */
      const hold = async () => {
        let release;
        let ok;
        const got = new Promise((r) => (ok = r));
        await page.route('**/do/look.change', async (r) => {
          const response = await r.fetch();
          release = () => r.fulfill({ response });
          ok();
        }, { times: 1 });
        return {
          got,
          answer: async () => {
            const was = await answeredCount();
            await release();
            await until(async () => (await answeredCount()) > was, 'the held reply handled');
          },
        };
      };

      // The wheel (R3-M1): a mouse drag, a second color waiting, then a system cancel; the reply comes before
      // anything else can run. The owner hears the cancel in its own task: the waiting color is never sent.
      const { id: hue } = await api('POST', '/api/v1/layers', { effect: 'solid', target: 'porch', params: { color: '#ff0000' } });
      await goto(page, `${gs.url}/v2/look/${hue}/setting?name=color`);
      const wheel = page.getByRole('slider', { name: 'Color wheel' });
      await wheel.waitFor();
      await wheel.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await live(page);
      const disc = await wheel.locator('..').boundingBox();
      const wy = disc.y + disc.height / 2;
      await paused(page, async () => {
        const first = await hold();
        await page.mouse.move(disc.x + disc.width * 0.2, wy);
        await page.mouse.down();
        for (const f of [0.3, 0.4, 0.5]) await page.mouse.move(disc.x + disc.width * f, wy);
        await first.got;
        await page.clock.runFor(40);
        await page.mouse.move(disc.x + disc.width * 0.75, wy);
        await page.clock.runFor(40); // the pacer hands the second color on: it waits behind the first
        assert.equal((await sent()).length, 1, 'one color sent, the next waiting');
        await wheel.locator('..').dispatchEvent('pointercancel', { pointerId: 1, pointerType: 'mouse', bubbles: true });
        await first.answer();
        assert.equal((await sent()).length, 1, 'the wheel: the color waiting when the system cancelled is never sent');
        await page.mouse.up();
      }, { live: true });

      // Leaving Tonight mid-drag (R3-M2): a card's brightness dragged by a finger that stays down, the first
      // step in flight and the next waiting; a link to another screen (a card's arrow, to Adjust). Nothing is
      // sent on the next screen.
      await goto(page, `${gs.url}/v2/`);
      const card = page.getByRole('slider', { name: /^Brightness of/ }).first();
      await card.waitFor();
      await card.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await live(page);
      const cb = await card.boundingBox();
      const cdp = await ctx.newCDPSession(page);
      const finger = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
      const cy = cb.y + cb.height / 2;
      await paused(page, async () => {
        const first = await hold();
        await finger('touchStart', cb.x + cb.width * 0.2, cy);
        for (const f of [0.25, 0.3, 0.35]) await finger('touchMove', cb.x + cb.width * f, cy);
        await first.got;
        await page.clock.runFor(40);
        await finger('touchMove', cb.x + cb.width * 0.7, cy);
        await page.clock.runFor(40);
        assert.equal((await sent()).length, 1, 'one step sent, the next waiting');
        await page.locator('a[href*="/v2/look/"]').first().click({ force: true });
        await page.waitForURL(/\/v2\/look\/[^/]+$/);
        await first.answer();
        assert.equal((await sent()).length, 1, 'Tonight left: the step waiting is never sent on the next screen');
        await finger('touchCancel');
      }, { live: true });
      await cdp.detach();
      await page.getByRole('button', { name: /^Eyes up:/ }).waitFor();

      // Tonight's swipe abandoned (review 4, R4-M1; the review's own probe): a real touch on a card's title
      // goes left past the take-off threshold and stays down; the window blurs; the finger lifts. The swipe
      // was void at the blur: nothing is sent, and the look stays on.
      const { id: swiped } = await api('POST', '/api/v1/layers', { effect: 'solid', target: 'porch', params: { color: '#ff0000' } });
      await goto(page, `${gs.url}/v2/`);
      const swipeCard = page.locator(`li[data-look="${swiped}"]`);
      await swipeCard.waitFor();
      await swipeCard.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await live(page);
      const title = await swipeCard.getByText('Solid', { exact: true }).first().boundingBox();
      const sb = await swipeCard.boundingBox();
      const sy = title.y + title.height / 2;
      const firstOwn = await swipeCard.locator('[data-own-touch] a, [data-own-touch] button').evaluateAll((els, y) => Math.min(...els.map((e) => e.getBoundingClientRect()).filter((r) => r.top <= y && r.bottom >= y).map((r) => r.left)), sy);
      const sx = Math.min(sb.x + sb.width - 90, firstOwn - 16);
      const swipeCdp = await ctx.newCDPSession(page);
      const swipeTouch = (type, x) => swipeCdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: sy, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
      const takeOffs = () => page.evaluate(() => window.__sent.posts.filter((b) => b.startsWith('look.take_off ')).length);
      await swipeTouch('touchStart', sx);
      for (let i = 1; i <= 8; i++) await swipeTouch('touchMove', sx + (sb.x + 30 - sx) * (i / 8));
      assert.equal(await swipeCard.locator('[data-swiping]').count(), 1, 'the card is drawn aside: the swipe is under way');
      await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      await swipeTouch('touchEnd');
      await swipeCdp.detach();
      assert.equal(await takeOffs(), 0, 'a swipe abandoned by the blur takes nothing off at its lift');
      assert.ok((await layers()).some((l) => l.id === swiped), 'the look stays on');

      // A stepper held through a window blur (R3-M3), on the paused clock: the first step taken and answered,
      // the window blurs, the hold's time passes: no further step.
      const { id: striped } = await api('POST', '/api/v1/layers', { effect: 'bands', target: 'porch', params: { bands: [{ color: '#ff0000', width: '20 px' }, { color: '#00ff00', width: '20 px' }] } });
      await goto(page, `${gs.url}/v2/look/${striped}/setting?name=bands`);
      await page.getByRole('button', { name: /Red/ }).first().click();
      const more = page.getByRole('button', { name: /One more/ }).first();
      await more.waitFor();
      await more.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await live(page);
      const mb = await more.boundingBox();
      await paused(page, async () => {
        const was = await answeredCount();
        await page.mouse.move(mb.x + mb.width / 2, mb.y + mb.height / 2);
        await page.mouse.down(); // a mouse steps at once
        await until(async () => (await answeredCount()) > was, 'the first step answered');
        const before = (await sent()).length;
        await page.evaluate(() => window.dispatchEvent(new Event('blur')));
        await page.clock.runFor(451); // past the hold's 450 ms
        assert.equal((await sent()).length, before, 'no step after the window blurred');
        await page.mouse.up();
      }, { live: true });

      // The site document refused (S2), a look not on, and "Try it on this screen first".
      await page.route('**/api/ui/v1/site*', (r) => r.fulfill({ status: 503, body: 'down' }));
      await goto(page, `${gs.url}/v2/look/${eyes}`);
      await page.getByText("The house's settings could not be read").waitFor();
      await goto(page, `${gs.url}/v2/look/${eyes}/eyes-up`);
      await page.getByText('Speed could not be read').waitFor();
      assert.equal(await page.getByText('This look has no speed to change.').count(), 0, 'not read is not "no speed"');
      await page.unroute('**/api/ui/v1/site*');
      await page.getByRole('button', { name: 'Try again' }).click();
      await page.getByText('Right is forward').waitFor();
      await goto(page, `${gs.url}/v2/look/no-such-look/time`);
      await page.locator('main h1', { hasText: 'That look is no longer on' }).waitFor();
      assert.equal(await page.locator('dialog[open]').count(), 0, 'no sheet over a look not on');
      await goto(page, `${gs.url}/v2/look/${solid}`);
      await onAdjust(solid);
      await page.getByRole('button', { name: /^More for/ }).click();
      await answered(() => page.getByRole('menuitem', { name: /^Try it on this screen first/ }).click(), 'tryon.start');
      await page.waitForURL(/\/v2\/try$/);
      assert.equal(await page.evaluate(() => window.glowstack.mine()?.tryon?.looks?.[0]?.edit), solid, 'the try-on edits the look on the house');
      // the answers staged above, each reported once as an error and once as a response
      assert.deepEqual(seen.errors.filter((e) => !/^(http 409: .*\/do\/(look\.change|undo)|http 503: .*\/api\/ui\/v1\/site|console: Failed to load resource: the server responded with a status of (409 \(Conflict\)|503 \(Service Unavailable\)))$/.test(e)), []);
    } finally {
      await ctx.close();
    }
  });

  // WP7, the phone finished, on the large site in practice mode: one phone at the house's address but in another
  // zone (New York; the site's is Amsterdam, glowstack.yaml's location) and with its calendar years ahead. Each read
  // is the one rendered read for a rule held elsewhere (the report lists them): until a time on the house's clock
  // (wallEnd.test.ts, TestUntilATimeIsTheServersNextReading), the time sheet when its try-on goes (timeSheet), a
  // try-on's settings sent to it alone and saved only once settled (subject.test.ts, putOnHeld,
  // TestATryOnsSettingsAreItsOwnUntilSaved), time left on the server's clock (serverClock.test.ts), the lists' one
  // Tab stop and their words at 200% (computed here, the only place they are), the card in a frame, and This phone.
  y2.test('WP7: until a time on the house\'s clock from another zone, Save waits for a change, the card in a frame, This phone, quick White from dark, the lists at 200%', { skip }, async () => {
    const ZONE = 'Europe/Amsterdam';
    const ctx = await browser.newContext({ ...VIEWPORTS[0], timezoneId: 'America/New_York' });
    const link = await socketSwitch(ctx);
    const page = await ctx.newPage();
    await ctx.clock.install({ time: new Date('2030-01-01T12:00:00Z') });
    const seen = watch(page);
    // answered(press, command) presses, then waits for that command's own reply and its body.
    const answered = async (press, command = 'tryon.change', where = page) => {
      const reply = where.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`/do/${command}`));
      await press();
      await (await reply).finished();
    };
    const presets = async () => (await (await fetch(gs.url + '/api/v1/presets')).json()).presets;
    const mineLook = () => page.evaluate(() => window.glowstack.mine()?.tryon?.looks?.[0] ?? null);
    const cleanup = [];
    try {
      await goto(page, `${gs.url}/v2/try?look=signal-amber&on=porch`);
      await page.locator('[data-part="look"][data-look="signal-amber"]').waitFor();
      await live(page);
      assert.match(await page.locator('[data-practice]').first().innerText(), /Practice mode: the real lights are not connected/);

      // A touch on the sentence's brightness grip that the window's blur ends before the slider has decided
      // anything (decision 27's addendum; WP8 review 3, M1): its lift is no tap, and nothing is sent. The blur
      // comes in the same task as the pointerdown, before React has run anything for it, and, again, in the
      // next task. Then a fresh tap is sent, and it is the only change (the check that the pointer reached the
      // grip at all). The rule is the guard's (kit/gestures.ts); the unit table is kit/candidates.test.ts.
      const changes = [];
      const onChange = (r) => r.method() === 'POST' && r.url().endsWith('/do/tryon.change') && changes.push(JSON.parse(r.postData()).settings?.brightness);
      page.on('request', onChange);
      const touchGrip = (id, at, blur) => page.evaluate(([id, at, blur]) => {
        const input = document.querySelector('[data-part="bright"] input[type=range]');
        const grip = input.parentElement;
        const r = input.getBoundingClientRect();
        const ev = (type) => new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: r.left + r.width * at, clientY: r.top + r.height / 2 });
        grip.dispatchEvent(ev('pointerdown'));
        const lift = () => grip.dispatchEvent(ev('pointerup'));
        if (blur === 'same') {
          window.dispatchEvent(new Event('blur'));
          lift();
          return null;
        }
        if (blur === 'next') {
          return new Promise((ok) => setTimeout(() => {
            window.dispatchEvent(new Event('blur'));
            setTimeout(() => {
              lift();
              ok(null);
            }, 0);
          }, 0));
        }
        lift();
        return null;
      }, [id, at, blur]);
      await touchGrip(31, 0.42, 'same');
      await touchGrip(32, 0.42, 'next');
      await answered(() => touchGrip(33, 0.7, null));
      page.off('request', onChange);
      assert.equal(changes.length, 1, `only the fresh tap is sent: ${JSON.stringify(changes)}`);
      assert.ok(changes[0] > 0.6, `and it is the tap's value: ${changes[0]}`);

      // Two fingers on the grip (review 5, M2): the first goes down, a second goes down, the first is decided and
      // moves to 48%, the second lifts, then the first moves on and lifts at 30%. The press is the first
      // finger's from its pointerdown (kit/press.ts): the second neither takes the grip nor ends the first, and
      // the first's own end is sent (before decision 29 the second's lift ended it, and the end was lost).
      changes.length = 0;
      page.on('request', onChange);
      // 30% of the input is 25% once its thumb is allowed for; a step the pacer still held is replaced by the end.
      const ended = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/do/tryon.change') && JSON.parse(r.request().postData()).settings?.brightness < 0.35);
      await page.evaluate(() => {
        const input = document.querySelector('[data-part="bright"] input[type=range]');
        const grip = input.parentElement;
        const r = input.getBoundingClientRect();
        const ev = (type, id, at) => new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 41, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: r.left + r.width * at, clientY: r.top + r.height / 2 });
        grip.dispatchEvent(ev('pointerdown', 41, 0.6));
        grip.dispatchEvent(ev('pointerdown', 42, 0.9));
        grip.dispatchEvent(new Event('touchmove')); // the browser has decided: not its scroll
        grip.dispatchEvent(ev('pointermove', 41, 0.48));
        grip.dispatchEvent(ev('pointerup', 42, 0.9));
        grip.dispatchEvent(ev('pointermove', 41, 0.3));
        grip.dispatchEvent(ev('pointerup', 41, 0.3));
      });
      await (await ended).finished();
      page.off('request', onChange);
      assert.ok(changes.at(-1) < 0.35, `the first finger's own end went last: ${JSON.stringify(changes)}`);
      assert.ok(changes.every((v) => v < 0.85), `nothing of the second finger: ${JSON.stringify(changes)}`);

      // M1 and M3: 23:30 entered on a phone in another zone; what the server answered is what the sentence says and
      // what the field holds again; confirmed unchanged, the field sends the house's reading back as it is. Nothing is
      // compared with a clock, and no two answers are: each Until then is the server's next 23:30 as it answers, which
      // is tomorrow's once its clock has passed 23:30 (review 3, M1). Which day is next is the Go test's
      // (TestUntilATimeIsTheServersNextReading, on a manual clock).
      await reach(page, () => page.locator('[data-part="time"]').click({ timeout: 2_000 }), /\/try\/time$/);
      assert.match(await page.locator('dialog[open]').innerText(), /on the house's clock, not this phone's/, 'the sheet says whose clock');
      await page.getByLabel('Until').fill('23:30');
      await answered(() => page.getByRole('button', { name: 'Until then' }).click());
      await page.locator('[data-part="time"][data-time="at"]').waitFor();
      const first = await mineLook();
      assert.equal(first.ends.clock, '23:30', 'the house\'s clock reads what was entered');
      assert.equal(first.ends.zone, ZONE);
      assert.equal(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(Date.parse(first.lifetime.until)), '23:30', 'the deadline is 23:30 on the site\'s clock, whatever day the phone thinks it is');
      const token = await page.locator('[data-part="time"]').innerText();
      assert.ok(token.startsWith(`until ${first.ends.words}`) && token.endsWith(', house time'), `the sentence says the house's reading: ${token}`);
      await reach(page, () => page.locator('[data-part="time"]').click({ timeout: 2_000 }), /\/try\/time$/);
      assert.equal(await page.getByLabel('Until').inputValue(), '23:30', 'reopened, the field holds the house\'s reading');
      const again = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/do/tryon.change'));
      await answered(() => page.getByRole('button', { name: 'Until then' }).click());
      await page.waitForURL(/\/try$/);
      assert.deepEqual(JSON.parse((await again).postData()).lifetime, { at: '23:30' }, 'confirmed unchanged, the field sends the house\'s reading back as it is');
      const second = await mineLook();
      assert.equal(second.ends.clock, '23:30', 'and the house\'s clock reads it again');
      assert.equal(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(Date.parse(second.lifetime.until)), '23:30', 'a deadline at 23:30 on the site\'s clock');

      // R2: the try-on goes while the time sheet is open: the app stays, and says so.
      await reach(page, () => page.locator('[data-part="time"]').click({ timeout: 2_000 }), /\/try\/time$/);
      await page.getByRole('radio', { name: '10 minutes' }).waitFor();
      await page.evaluate(() => window.glowstack.send('tryon.clear', {}));
      await page.waitForFunction(() => window.glowstack.mine() && !window.glowstack.mine().tryon);
      await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
      assert.ok(await page.locator('main h1').count(), 'the screen under the sheet is still drawn');
      assert.match(await page.locator('dialog[open]').innerText(), /Nothing is being tried on/);
      await page.keyboard.press('Escape');

      // N1 and M2: a saved look's color, edited in a try-on; its change held on its way: Save waits for it, then saves it.
      await goto(page, `${gs.url}/v2/try?look=signal-amber&on=porch`);
      await page.locator('[data-part="look"][data-look="signal-amber"]').waitFor();
      await live(page);
      const houseBefore = (await layers()).map((l) => l.id).sort();
      await reach(page, () => page.getByRole('button', { name: /^Its settings, for Signal amber/ }).click({ timeout: 2_000 }), /\/try\/more$/);
      await page.getByText('Trying on · this screen only').waitFor();
      await page.locator('[data-try-strip="48"]').waitFor(); // the look playing, from the try-on's own frames (S2)
      await reach(page, () => page.getByRole('button', { name: /^Color\b/ }).first().click({ timeout: 2_000 }), /\/try\/setting$/);
      // The wheel's mouse, on its press (review 5, M3 and S2): a press let go off the wheel inside its slack is
      // no tap, and a later hover with no button down reaches nothing; the same pointer down again starts a new
      // press from its own point, so 3 px from it is still a click. Neither changes the color or sends anything.
      const thumb = page.getByRole('slider', { name: 'Color wheel' });
      await thumb.waitFor();
      const hue = () => thumb.getAttribute('aria-valuenow');
      const wheelSent = [];
      const onWheel = (r) => r.method() === 'POST' && r.url().endsWith('/do/tryon.change') && wheelSent.push(r.postData());
      page.on('request', onWheel);
      const before = await hue();
      await page.evaluate(() => {
        const disc = document.querySelector('[role="slider"][aria-label="Color wheel"]').parentElement;
        const b = disc.getBoundingClientRect();
        const ev = (type, x, y, buttons) => new PointerEvent(type, { pointerId: 1, pointerType: 'mouse', isPrimary: true, bubbles: true, cancelable: true, button: 0, buttons, clientX: x, clientY: y });
        const cx = b.left + b.width / 2;
        const cy = b.top + b.height / 2;
        disc.dispatchEvent(ev('pointerdown', cx + b.width * 0.3, cy, 1));
        document.body.dispatchEvent(ev('pointerup', 2, 2, 0)); // let go off the wheel, inside its slack
        disc.dispatchEvent(ev('pointermove', cx, cy - b.height * 0.4, 0)); // a hover over it, no button down
        // The same pointer down again (its lift unseen), at the top, then 3 px from there: a click, not a drag.
        disc.dispatchEvent(ev('pointerdown', cx + b.width * 0.3, cy, 1));
        disc.dispatchEvent(ev('pointerdown', cx, cy - b.height * 0.4, 1));
        disc.dispatchEvent(ev('pointermove', cx + 3, cy - b.height * 0.4, 1));
      });
      assert.equal(await hue(), before, 'neither the hover nor 3 px from the new press moved the wheel');
      // The barrier: the new press's own lift on the wheel is a tap, whose change is sent and answered.
      await answered(() => page.evaluate(() => {
        const disc = document.querySelector('[role="slider"][aria-label="Color wheel"]').parentElement;
        const b = disc.getBoundingClientRect();
        disc.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, pointerType: 'mouse', bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: b.left + b.width / 2 + 3, clientY: b.top + b.height * 0.1 }));
      }));
      page.off('request', onWheel);
      assert.equal(wheelSent.length, 1, `only the new press's tap was sent: ${JSON.stringify(wheelSent)}`);
      let release;
      const held = new Promise((ok) => (release = ok));
      await page.route(/\/do\/tryon\.change$/, async (r) => { await held; await r.continue(); }, { times: 1 });
      const color = page.waitForResponse((r) => r.request().method() === 'POST' && /\/do\//.test(r.url()));
      color.catch(() => {}); // awaited below; a failure before then is the one reported
      await page.getByRole('radio', { name: 'Green' }).click();
      await page.keyboard.press('Escape');
      await reach(page, () => page.getByRole('button', { name: 'Close' }).first().click({ timeout: 2_000 }), /\/try$/);
      await page.getByRole('button', { name: 'More for Signal amber' }).click();
      const save = page.getByRole('menuitem', { name: /^Save the changes to Signal amber/ });
      assert.equal(await save.getAttribute('aria-disabled'), 'true', 'Save waits while a change to the try-on is unanswered');
      await page.keyboard.press('Escape');
      release();
      const sent = await color;
      await sent.finished();
      assert.match(sent.url(), /\/do\/tryon\.change$/, 'a try-on\'s color is sent to the try-on');
      await page.waitForFunction(() => window.glowstack.mine()?.tryon?.looks?.[0]?.values?.color === '#00ff40');
      assert.deepEqual((await layers()).map((l) => l.id).sort(), houseBefore, 'a try-on\'s setting reaches nothing on the house');
      await page.getByRole('button', { name: 'More for Signal amber' }).click();
      await page.getByRole('menuitem', { name: /^Save the changes to Signal amber/ }).click();
      const shown = await page.evaluate(() => window.glowstack.mine().tryon.version);
      const saved = page.waitForRequest((r) => r.url().endsWith('/do/looks.save'));
      await answered(() => page.getByRole('dialog').getByRole('button', { name: 'Save' }).click(), 'looks.save');
      assert.equal(JSON.parse((await saved).postData()).expect, shown, 'Save names the try-on version it saves');
      assert.equal((await presets()).find((p) => p.id === 'signal-amber')?.params?.color, '#00ff40', 'the library keeps the color chosen in the try-on');

      // Two sentences: the second its own block, and one press puts both on.
      await answered(() => page.evaluate(() => window.glowstack.send('tryon.add', { look: 'quiet-blue' })), 'tryon.add');
      await page.locator('[data-item]').nth(1).waitFor();
      assert.match(await page.getByRole('button', { name: /^Put 2 looks on the house/ }).innerText(), /Put all 2 on \(practice\)/);

      // The wall of looks and Manage looks are each one Tab stop; at 200% names and buttons keep their words (S1).
      const tabStops = () => page.evaluate(() => [...document.querySelectorAll('a[href], button, input, [tabindex]')].filter((e) => e.tabIndex >= 0 && !e.closest('[inert]') && e.getClientRects().length && !e.matches(':disabled')).length);
      // The words broken across two lines under root: each word's own range drawn as more than one box.
      const broken = (root) => root.evaluateAll((els) => els.flatMap((el) => {
        const out = [];
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          for (const m of n.data.matchAll(/\S+/g)) {
            const r = document.createRange();
            r.setStart(n, m.index);
            r.setEnd(n, m.index + m[0].length);
            if (new Set([...r.getClientRects()].filter((b) => b.width > 0).map((b) => Math.round(b.top))).size > 1) out.push(m[0]);
          }
        }
        return out;
      }));
      await goto(page, `${gs.url}/v2/looks`);
      await page.getByRole('grid', { name: 'Looks' }).waitFor();
      const rows = await page.getByRole('row').count();
      const looksStops = await tabStops();
      assert.ok(rows > 100 && looksStops < 40, `the wall of ${rows} looks is one stop (${looksStops} on the page)`);
      await page.getByRole('row').first().focus();
      await page.keyboard.press('ArrowDown');
      assert.match(await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? ''), /^Try on /, 'the arrow keys move from look to look');
      await goto(page, `${gs.url}/v2/looks/manage`);
      await page.getByRole('button', { name: /show what you can do with it$/ }).first().waitFor();
      const manageStops = await tabStops();
      assert.ok(manageStops < 12, `the list of looks is one stop (${manageStops} on the page)`);
      await page.getByRole('button', { name: /show what you can do with it$/ }).first().focus();
      const firstRow = await page.evaluate(() => document.activeElement?.getAttribute('data-opener'));
      await page.keyboard.press('ArrowDown');
      assert.notEqual(await page.evaluate(() => document.activeElement?.getAttribute('data-opener')), firstRow, 'Down moves to the next row');
      await page.getByRole('textbox', { name: 'Search looks' }).fill('signal amber');
      await page.getByRole('button', { name: /^Signal amber: show what you can do with it$/ }).click();
      const row = page.locator('[data-manage="signal-amber"]');
      await row.getByText('Changed here').waitFor();
      assert.equal(await row.getByRole('button', { name: 'Delete' }).count(), 0, 'a config look has no Delete');
      // The look whose name has the longest word, in the list at 200%: its name takes the row's width.
      const words = (n) => Math.max(...n.split(/\s+/).map((w) => w.length));
      const longest = (await presets()).map((p) => p.name).sort((a, b) => words(b) - words(a))[0];
      await page.getByRole('textbox', { name: 'Search looks' }).fill(longest);
      await page.getByRole('button', { name: `${longest}: show what you can do with it` }).first().waitFor();
      await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
      assert.deepEqual(await broken(page.locator('[data-manage]')), [], `no word breaks in Manage looks at 200% (${longest})`);
      await page.evaluate(() => (document.documentElement.style.fontSize = ''));
      // A setting's name and value at 200%, on a try-on's More settings (Palette, the longest one-word name there).
      await goto(page, `${gs.url}/v2/try?look=hearth-glow`);
      await page.locator('[data-part="look"]').first().waitFor();
      await goto(page, `${gs.url}/v2/try/more`);
      await page.getByText('Every look').waitFor();
      await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
      await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
      assert.deepEqual(await broken(page.locator('main')), [], 'no word breaks on More settings at 200%');
      const outside = await page.evaluate(() => [...document.querySelectorAll('main [role="radiogroup"]')].flatMap((g) => {
        const box = g.getBoundingClientRect();
        return [...g.querySelectorAll('[role="radio"]')].filter((r) => r.getBoundingClientRect().right > box.right + 1).map((r) => r.textContent.trim());
      }));
      assert.deepEqual(outside, [], 'every choice inside its group at 200%');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing wider than the screen at 200%');
      await page.evaluate(() => (document.documentElement.style.fontSize = ''));

      // This phone: the name sent and taken; ?tools=off kept; try changes on screen first.
      await goto(page, `${gs.url}/v2/?tools=off`);
      await page.getByRole('link', { name: 'This phone' }).click();
      await page.waitForURL(/\/v2\/device$/);
      assert.equal(await page.getByRole('switch', { name: 'Owner tools on this phone' }).getAttribute('aria-checked'), 'false');
      await page.getByRole('textbox', { name: 'This screen’s name' }).fill('Porch tablet');
      const named = page.waitForResponse((r) => r.url().endsWith('/api/ui/v1/sessions'));
      await page.getByRole('button', { name: 'Save the name' }).click();
      const reply = await named;
      assert.deepEqual([JSON.parse(reply.request().postData()).rename, (await reply.json()).resumed], [true, true], 'the session is renamed');
      await page.getByText('Saved.').waitFor();
      await page.getByRole('switch', { name: 'Try changes on screen first' }).click();

      // E2 from a dark house (the whole house's dimmer at 0): quick White on a place, its ten minutes counted on the
      // server's clock (N2; the phone's calendar is 2030, so its own clock would say "ending now"), its Not showing
      // line, and the raise that line leads to.
      ctl('rm', '--all');
      ctl('bri', '0');
      await goto(page, `${gs.url}/v2/place/porch-rail`);
      await live(page);
      await answered(() => page.getByRole('button', { name: 'White on Porch rail' }).click(), 'quick_light');
      // Left by its own Close (in the app, so nothing of the place's is cut off).
      await reach(page, () => page.getByRole('button', { name: 'Close' }).first().click({ timeout: 2_000 }), /\/v2\/$/);
      const card = page.locator('li[data-look]').first();
      await card.getByText(/^(9|10) min left$/).waitFor();

      // Review 5, M1, the reviewer's probe: on the card's live brightness, a mouse down at 30%, a move to 70% and
      // the window's blur, all in one task, the first command's answer held, no pointer event after. The press
      // ends at the blur with its setting (kit/press.ts), so the step waiting behind the one in flight is retired
      // then, not left to go when the answer comes. The barrier: a fresh press at 50% is sent and answered, and
      // the log is read after it.
      const looked = [];
      const onLook = (r) => r.method() === 'POST' && r.url().endsWith('/do/look.change') && looked.push(JSON.parse(r.postData()).settings?.brightness);
      page.on('request', onLook);
      let letGo;
      const answer = new Promise((ok) => (letGo = ok));
      await page.route(/\/do\/look\.change$/, async (r) => { await answer; await r.continue(); }, { times: 1 });
      const firstAnswer = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/do/look.change'));
      const press = (type, at) => page.evaluate(([type, at]) => {
        const input = document.querySelector('li[data-look] input[type=range]');
        const r = input.getBoundingClientRect();
        input.parentElement.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: 'mouse', isPrimary: true, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: r.left + r.width * at, clientY: r.top + r.height / 2 }));
      }, [type, at]);
      await page.evaluate(() => {
        const input = document.querySelector('li[data-look] input[type=range]');
        const r = input.getBoundingClientRect();
        const ev = (type, at) => new PointerEvent(type, { pointerId: 1, pointerType: 'mouse', isPrimary: true, bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: r.left + r.width * at, clientY: r.top + r.height / 2 });
        input.parentElement.dispatchEvent(ev('pointerdown', 0.3));
        input.parentElement.dispatchEvent(ev('pointermove', 0.7));
        window.dispatchEvent(new Event('blur'));
      });
      letGo();
      await (await firstAnswer).finished();
      const control = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/do/look.change') && Math.abs(JSON.parse(r.request().postData()).settings?.brightness - 0.5) < 0.05);
      await press('pointerdown', 0.52);
      await press('pointerup', 0.52);
      await (await control).finished();
      page.off('request', onLook);
      assert.equal(looked.length, 2, `the first step, then the fresh press; nothing the blur ended: ${JSON.stringify(looked)}`);
      assert.ok(looked[0] < 0.4 && Math.abs(looked[1] - 0.5) < 0.05, `${JSON.stringify(looked)}`);

      // Tonight's swipe, blurred before it began (WP7 review 3, M2, on the press since decision 29): a real touch
      // goes down on the card's title, the window blurs, the same touch goes left past the take-off threshold and
      // lifts. The press ended at the blur: nothing is taken off, and the look stays on.
      const offs = [];
      const onOff = (r) => r.method() === 'POST' && r.url().endsWith('/do/look.take_off') && offs.push(1);
      page.on('request', onOff);
      await card.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      const cb = await card.boundingBox();
      const tl = await card.locator('p').first().boundingBox();
      const ty = tl.y + tl.height / 2;
      const own = await card.locator('[data-own-touch] a, [data-own-touch] button').evaluateAll((els, y) => Math.min(...els.map((e) => e.getBoundingClientRect()).filter((r) => r.top <= y && r.bottom >= y).map((r) => r.left)), ty);
      const tx = Math.min(cb.x + cb.width - 90, own - 16);
      const cdp = await ctx.newCDPSession(page);
      const finger = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: ty, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
      await finger('touchStart', tx);
      await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      for (let i = 1; i <= 8; i++) await finger('touchMove', tx + (cb.x + 30 - tx) * (i / 8));
      await finger('touchEnd');
      await cdp.detach();
      await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
      page.off('request', onOff);
      assert.equal(offs.length, 0, 'a swipe whose touch the blur ended takes nothing off');
      await card.getByText(/^(9|10) min left$/).waitFor();
      await card.getByRole('link', { name: /^Not showing: / }).click();
      await page.getByRole('button', { name: /^Raise / }).waitFor();
      // Try changes on screen first (set on This phone above): the card's arrow leads to a private edit of the look.
      await leave(page, () => page.goBack());
      const lookId = await card.getAttribute('data-look');
      await card.getByRole('link', { name: /^Try changes to .* on this screen first$/ }).click();
      await page.waitForFunction((id) => window.glowstack.mine()?.tryon?.looks?.some((l) => l.edit === id), lookId);

      // One gesture at a time per sender key (review 6, M1; decision 29, item 5): a burst's centers, its list
      // editor's X and Y of one center, each its own setting writing the whole list (look.change's centers).
      // One finger drags X; a second finger on Y of the same center is refused while the first lives: nothing it
      // does is sent, and X's own end goes. Before, Y's press was taken, and either finger's cancel could retire
      // the other's waiting step.
      const burst = (await (await fetch(gs.url + '/api/v1/layers', { method: 'POST', body: JSON.stringify({ effect: 'burst', target: 'porch', params: { centers: [{ x: '20 m', y: '4 m', z: '12 m' }, { x: '6 m', y: '-2 m', z: '6 m' }] } }) })).json()).id;
      await goto(page, `${gs.url}/v2/look/${burst}/setting?name=centers`);
      await page.getByRole('slider', { name: /^X\b/ }).first().waitFor();
      await live(page);
      const lists = [];
      const onList = (r) => r.method() === 'POST' && r.url().endsWith('/do/look.change') && lists.push(JSON.parse(r.postData()).settings?.centers?.[0]);
      page.on('request', onList);
      const yShown = await page.evaluate(() => {
        const grip = (name) => [...document.querySelectorAll('input[type=range]')].find((i) => (i.getAttribute('aria-label') ?? document.querySelector(`label[for="${i.id}"]`)?.textContent ?? '').trim().startsWith(name)).parentElement;
        const at = (g, f) => {
          const r = g.querySelector('input').getBoundingClientRect();
          return { clientX: r.left + r.width * f, clientY: r.top + r.height / 2 };
        };
        const ev = (type, id, g, f) => new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 61, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, ...at(g, f) });
        const x = grip('X');
        const y = grip('Y');
        x.dispatchEvent(ev('pointerdown', 61, x, 0.5));
        x.dispatchEvent(new Event('touchmove'));
        x.dispatchEvent(ev('pointermove', 61, x, 0.3)); // X's step
        const before = y.querySelector('input').value;
        y.dispatchEvent(ev('pointerdown', 62, y, 0.5)); // a second finger, on Y of the same center
        y.dispatchEvent(new Event('touchmove'));
        y.dispatchEvent(ev('pointermove', 62, y, 0.8));
        return new Promise((ok) =>
          requestAnimationFrame(() => {
            // What Y shows while the second finger drags it, drawn: its own value, untouched.
            const during = y.querySelector('input').value;
            y.dispatchEvent(ev('pointerup', 62, y, 0.8));
            x.dispatchEvent(ev('pointermove', 61, x, 0.2));
            x.dispatchEvent(ev('pointerup', 61, x, 0.2)); // X's own end
            ok({ before, during });
          }),
        );
      });
      assert.equal(yShown.during, yShown.before, 'the second finger on Y, refused, moves nothing: Y shows its own value');
      // The barrier: X's step and then its end (which waits behind the step until it is answered) are both sent.
      await until(async () => lists.length >= 2, "X's step and its end sent");
      await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
      page.off('request', onList);
      assert.ok(lists.length > 0, 'X was sent');
      assert.ok(lists.every((c) => c.y === lists[0].y && c.y !== undefined), `nothing of the second finger on Y: ${JSON.stringify(lists)}`);
      await fetch(gs.url + `/api/v1/layers/${burst}`, { method: 'DELETE' });

      // The card in a frame, as a dashboard holds it: the dashboard's page served by this test at an origin of its
      // own on this machine (Chrome lets only a page on this machine frame one on it), the card at the server's.
      // Take off from its menu, then Undo, then its link lost.
      const dashboard = createServer((_, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>Home</title><link rel="icon" href="data:,"><iframe src="${gs.url}/v2/card" style="width:380px;height:900px;border:0"></iframe>`));
      await new Promise((ok) => dashboard.listen(0, '127.0.0.1', ok));
      cleanup.push(() => dashboard.close());
      await goto(page, `http://localhost:${dashboard.address().port}/`);
      let frame;
      await until(async () => Boolean(frame = page.frames().find((f) => /\/v2\/card$/.test(f.url()))), 'the card in its frame', 10_000);
      await frame.getByRole('link', { name: 'Open Glowstack' }).waitFor();
      assert.equal(await frame.getByRole('link', { name: 'Open Glowstack' }).getAttribute('target'), '_blank');
      assert.equal(await frame.evaluate(() => typeof window.__THREE__), 'undefined', 'the card loads no three.js');
      await frame.getByRole('button', { name: /^More for / }).first().click();
      await answered(() => frame.getByRole('menuitem', { name: /^Take off/ }).click(), 'look.take_off');
      await frame.getByText('The house is dark.').waitFor();
      await answered(() => frame.getByRole('button', { name: /^Undo/ }).click(), 'undo');
      const strip = frame.getByRole('slider', { name: /^Brightness of / }).first();
      await strip.waitFor();
      await link.down();
      await frame.getByText('Reconnecting…').waitFor();
      assert.ok(await strip.isDisabled(), 'with the link lost, the strip is off');
      assert.ok(await frame.getByRole('link', { name: 'Open Glowstack' }).isVisible(), 'and Open stays');
      link.up();
      assert.deepEqual(seen.errors, []);
    } finally {
      ctl('bri', '1');
      await ctx.close();
      for (const c of cleanup) c();
    }
  });

  // The reply to Put on lost (Checking…, then the truth, and Try again with the same id, once) is
  // putting.test.ts's ("no answer: Checking…"): going straight to "did not go on", and Try again
  // with a new id, are each red there.
});
