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
import { atRest } from './sweep/inspect.mjs';
import { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { livePage, paused, ROOT, VIEWPORTS, busy, chrome, commandAnswer, glowctlBin, holdAnswer, ownServers, planAborted, planBlobs, playwright, prefixed, socketSwitch, startGlowstack, touchActions, watch, goto, leave } from './harness.mjs';
import { chooseShell, DESKTOP_MIN } from '../src/app/shell.ts';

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
  // The studio's (WP8): the large site with its twelve standard looks on, no output (nothing here reaches the fakes; C1 holds that chain).
  const d1 = ownServers(async () => {
    const g = await startGlowstack();
    busy(g.url);
    return g;
  });
  const gs = new Proxy({}, { get: (_, key) => { try { return c1.gs[key]; } catch { try { return y2.gs[key]; } catch { return d1.gs[key]; } } } });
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

  // paused and livePage: harness.mjs (the one place a test stops a page's clock).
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
      await page.getByRole('link', { name: 'Try on Candy stripes' }).click();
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
      const refuse = { refuse: { code: 'stale', text: 'That change came too late, so nothing changed.', fix: 'Try again.' } };
      await commandAnswer(page, 'tryon.change', refuse);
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
      await reach(page, () => page.getByRole('link', { name: /^Try on Warm white/ }).click({ timeout: 2_000 }), /\/try$/);
      await until(async () => (await held(page))?.look === LOOK && (await shown(page)).look === LOOK, 'the look was changed');
      // the brightness, last, by its key: refused once (it has its own path, useBrightness, not changeTryOn's):
      // the refusal is shown and the strip is the server's value again; then a step down taken
      const slider = page.getByRole('slider', { name: /^Brightness of/ });
      const alert = page.locator('[data-sentence] [role="alert"]').filter({ hasText: 'came too late' });
      assert.equal(await alert.count(), 0, 'no refusal shown before the brightness is changed');
      const brightWas = (await held(page)).bright;
      await commandAnswer(page, 'tryon.change', refuse);
      await paused(page, async () => {
        await sends(page, async () => { await slider.focus(); await page.keyboard.press('ArrowLeft'); }, 'the brightness was sent, to be refused');
        await alert.waitFor();
        await page.waitForFunction((was) => Number(document.querySelector('[data-part="bright"]')?.getAttribute('data-value')) === was, brightWas); // the strip, the server's again
      }, { live: true });
      assert.equal((await held(page)).bright, brightWas, 'the refused brightness changed nothing');
      // Then a step down taken, its answer held a moment: while it is unanswered, Put on waits (the deleted
      // sentence case: putOnHeld's rule is putting.test.ts's, this is TryOn handing it the edits).
      // (Its answer held, not the request: the server has it as pressed; harness.mjs, commandAnswer.)
      const change = await commandAnswer(page, 'tryon.change', { hold: true });
      const putOnWaits = await paused(page, async () => {
        await sends(page, async () => { await slider.focus(); await page.keyboard.press('ArrowLeft'); }, 'the brightness was sent');
        await change.arrived;
        const waits = await page.getByRole('button', { name: 'Put on the house', exact: true }).isDisabled();
        await change.release();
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
      await commandAnswer(page, 'tryon.put_on', refuse);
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
      await commandAnswer(page, 'tryon.put_on', { unsent: true });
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
      // The press is answered by a refusal held until the read is done: one the server never sees, so the try-on is
      // still the page's while it waits (a Put on the server has done sends its state ahead of a held answer, and
      // the read would be of that). The real Put on is the next press. (harness.mjs, commandAnswer.)
      const putting = await commandAnswer(page, 'tryon.put_on', { hold: true, refuse: { code: 'busy', text: 'Held for the read, then refused.' } });
      const frozen = await paused(page, async () => {
        await page.getByRole('button', { name: 'Try again', exact: true }).click();
        await page.getByRole('button', { name: /^Putting on/ }).waitFor();
        await putting.arrived;
        const read = await page.evaluate(() => ['look', 'place', 'time', 'bright'].map((p) => {
          const at = document.querySelector(`[data-part="${p}"]`);
          const c = at?.closest('button') ?? at?.querySelector('input');
          return [p, !!c && (c.disabled || c.getAttribute('aria-disabled') === 'true')];
        }));
        await putting.release();
        await page.getByText('Held for the read, then refused.').waitFor();
        return read;
      }, { live: true });
      assert.deepEqual(frozen, [['look', true], ['place', true], ['time', true], ['bright', true]], 'every part is off from the press of Put on until its answer');
      // The real Put on: pressed after the release's fresh pong (waited for as paused returned, harness.mjs; review
      // 5, M3), so its stamp is from after the hold.
      await page.getByRole('button', { name: /^(Put on the house|Try again)$/ }).first().click();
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
      await commandAnswer(page, 'undo', { refuse: { code: 'changed', text: 'That changed.' } });
      // Each from the press to its line with the page's clock stopped: the staged answer comes before the
      // command's 5 s confirm timer however long this process takes to give it (review 10, finding 2).
      const changedLine = await paused(page, async () => { await undo.click(); return undoLine(); }, { live: true });
      await commandAnswer(page, 'undo', { unsent: true });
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
      // A phone turned sideways keeps the phone shell (decision 6; chooseShell is shell.test.ts's): the
      // browser's own answers (a finger, the screen's shorter side, a window now 932 px wide) and the shell
      // the page then draws.
      await other.page.setViewportSize({ width: 932, height: 430 });
      await other.page.waitForFunction((min) => matchMedia(`(min-width: ${min}px)`).matches, DESKTOP_MIN);
      const sideways = await other.page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => ok({
        touch: matchMedia('(pointer: coarse)').matches, shortSide: Math.min(screen.width, screen.height), shell: document.documentElement.dataset.shell,
      }))));
      // (Playwright turns a mobile screen with its window: the shorter side is now 430.)
      assert.deepEqual({ ...sideways, phoneSized: sideways.shortSide < 600 }, { touch: true, shortSide: 430, shell: 'phone', phoneSized: true }, 'a phone on its side');
      assert.equal(chooseShell(932, null, { touch: sideways.touch, shortSide: sideways.shortSide }), 'phone', 'the rule, on what the browser says');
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
            // The studio's settings panel draws the same line and raise from the same words (studio/Panel.tsx; WP8):
            // a desk, from the same link.
            const desk = await browser.newContext({ viewport: { width: 1024, height: 768 } });
            try {
              const d = await desk.newPage();
              await goto(d, `${gs.url}/v2/try?look=${DARK_LOOK}&on=${encodeURIComponent(c.on)}`, { waitUntil: 'load' });
              const deskRaise = d.locator('[data-panel="settings"] [data-dark] button');
              await deskRaise.waitFor();
              assert.match(await d.locator('[data-panel="settings"] [data-dark] p').innerText(), /^Shed is at 0% now, so this won't show\./, 'the studio\'s amber line');
              assert.match(await deskRaise.innerText(), /^Raise Shed to \d+%$/, 'the studio\'s raise names the shed and its level');
              assert.equal(await d.getByText(/also lights/i).count(), 0, 'nothing in the studio says what will light');
              // Review 1, M4: the consequence and the raise stay beside Put on, in view, with the settings scrolled to
              // their end at 1024 x 768 (the foot never scrolls; Panel.tsx).
              await d.locator('[data-panel="settings"] [data-setting]').last().scrollIntoViewIfNeeded();
              const seen = await d.evaluate(() => {
                const panel = document.querySelector('[data-panel="settings"]').getBoundingClientRect();
                const inView = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return r.height > 0 && r.top >= panel.top && r.bottom <= panel.bottom && r.bottom <= innerHeight; };
                const scroller = document.querySelector('[data-panel="settings"] [data-sentence]').parentElement;
                return { scrolled: scroller.scrollTop > 0, dark: inView('[data-panel="settings"] [data-dark]'), put: inView('[data-put-on]') };
              });
              assert.deepEqual(seen, { scrolled: true, dark: true, put: true }, 'the settings scrolled; the amber line and Put on in view');
            } finally {
              await desk.close();
            }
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

  // The studio at a desk (WP8: D1a, D1b, D2), on the large site with its twelve looks, one page. The rules are
  // unit tests' (studio/stack.test.ts for the stack's columns, rows, cells and result; keys.test.ts for the key
  // table and where the keyboard is; editQueue.test.ts for edits tried on first; lit.test.ts; shell.test.ts);
  // the server's are Go's (TestATryOnSaysItsValues, TestPutOnInOrderAndOneUndo). This holds that the studio
  // lays itself out to the window and wires them: what only a browser works out (sizes, focus, a drag's drop on
  // the canvas) and each rule's one rendered read.
  // Review 2, R1: the one ready signal (app/ready.ts), which the sweep and the shots wait on, waits for the fonts and
  // for every lazy part on the way to the route's own screen, whatever its fallback draws: a phone's /dimmers with
  // its fonts and its sheet's chunk held is not ready (though Tonight under it is drawn, live), until both come.
  d1.test('ready waits for the fonts and for a sheet whose chunk has not come', { skip }, async () => {
    const ctx = await browser.newContext(VIEWPORTS[0]);
    try {
      const page = await ctx.newPage();
      // Their answers held (fetched at once, given to the page on release: harness.mjs, holdAnswer).
      const fonts = await holdAnswer(page, /\/assets\/[^/]*\.woff2$/, { times: 0 });
      const sheet = await holdAnswer(page, /\/assets\/Sheet-[^/]*\.js$/, { times: 0 });
      await goto(page, `${gs.url}/v2/dimmers`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.glowstack && document.fonts.status === 'loading');
      assert.equal(await page.evaluate(atRest), false, 'fonts loading: not at rest');
      assert.match(await page.evaluate(() => window.glowstack.notReady()), /fonts/);
      await fonts.release();
      // Tonight under the sheet drawn and live, the sheet's chunk still held.
      await page.waitForFunction(() => document.fonts.status === 'loaded' && document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true' && window.glowstack.house()?.state === 'drawn');
      assert.equal(await page.locator('dialog').count(), 0, 'no sheet yet');
      assert.equal(await page.evaluate(atRest), false, 'the sheet not come: not at rest');
      assert.match(await page.evaluate(() => window.glowstack.notReady()), /still loading/);
      await sheet.release();
      await page.waitForFunction(atRest, null, { polling: 50 });
      assert.equal(await page.locator('dialog[open]').count(), 1, 'at rest: the sheet is there, open');
    } finally {
      await ctx.close();
    }
  });

  d1.test('the studio at a desk: laid out to the window at 1440 and 1024 px; click a look, Enter, Ctrl Z; an edit in its row; Space held; a field keeps its keys; a look dropped on the house', { skip }, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      await ctx.clock.install(); // this desk's clock, so the held edit's reads can stop it (paused)
      const page = await ctx.newPage();
      const sent = [];
      page.on('request', (r) => { const m = /\/api\/ui\/v1\/do\/([^?]+)$/.exec(r.url()); if (m) sent.push(m[1]); });
      const seen = watch(page);
      // Review 1, S5: with the studio's chunk held, the page is its loading shape, and the sweep's and the shots'
      // wait (atRest, on the app's own signal, app/ready.ts) does not take it for settled; let go, it does.
      const chunk = await holdAnswer(page, /\/assets\/DesktopShell-[^/]*\.js$/); // its answer held (harness.mjs)
      await goto(page, `${gs.url}/v2/`, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      await page.locator('[data-shape="studio"]').waitFor();
      assert.equal(await page.evaluate(atRest), false, 'the loading shape is not at rest');
      assert.match(await page.evaluate(() => window.glowstack.notReady()), /loading shape/);
      await chunk.release();
      await page.waitForFunction(atRest, null, { polling: 50 });
      assert.equal(await page.locator('[data-shape]').count(), 0, 'at rest: no shape on screen');
      await chunk.stop();
      await live(page);
      await page.waitForSelector('[data-stack] [data-row-name]');
      const mine = () => page.evaluate(() => window.glowstack.mine());
      const waiting = async () => ((await mine())?.tryon?.looks?.length ?? 0) > 0;
      const blur = () => page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());

      // Laid out to the window, at each width: a row per look and every column (the model's, drawn), the house
      // at least 240 px, nothing past the window, the result row in view, the Looks list ending above its footer.
      const columns = site.zones.reduce((n, z) => n + (z.columns?.length ?? 0), 0) + site.columns.filter((c) => !site.zones.some((z) => z.columns.some((x) => x.place === c.place))).length;
      for (const [w, h] of [[1440, 900], [1024, 768]]) {
        await page.setViewportSize({ width: w, height: h });
        await page.waitForFunction((width) => document.documentElement.clientWidth === width, w);
        const g = await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => {
          const box = (s) => { const e = document.querySelector(s); const r = e?.getBoundingClientRect(); return r ? { top: r.top, bottom: r.bottom, height: r.height } : null; };
          ok({
            rows: document.querySelectorAll('[data-stack] [data-row-name]').length,
            cols: document.querySelectorAll('[data-stack] [data-col]').length,
            house: box('[data-house]'), result: box('[data-stack] [data-result]'),
            list: box('[data-panel="looks"] ul'), foot: (() => { const f = document.querySelector('[data-panel="looks"]')?.lastElementChild?.getBoundingClientRect(); return f ? { top: f.top } : null; })(),
            scrolls: document.scrollingElement.scrollHeight > innerHeight + 1 || document.scrollingElement.scrollWidth > innerWidth + 1,
          });
        })));
        const at = `${w}×${h}`;
        assert.equal(g.rows, (await layers()).length, `${at}: a row for each look`);
        assert.equal(g.cols, columns, `${at}: every column`);
        assert.ok(g.house.height >= 240, `${at}: the house is ${g.house.height} px tall`);
        assert.equal(g.scrolls, false, `${at}: the page does not scroll`);
        assert.ok(g.result.bottom <= h, `${at}: the result row is in view`);
        assert.ok(g.list.bottom <= g.foot.top + 1, `${at}: the Looks list ends above its footer`);
      }
      // Review 1, S2: "Skip to the screen" puts the keyboard on the studio's heading, which shows while it has it.
      await page.locator('body').evaluate((e) => { e.tabIndex = -1; e.focus(); e.removeAttribute('tabindex'); });
      await page.keyboard.press('Tab');
      await page.getByRole('link', { name: 'Skip to the screen' }).waitFor();
      await page.keyboard.press('Enter');
      const h = await page.evaluate(() => { const e = document.activeElement; const r = e.getBoundingClientRect(); return { tag: e.tagName, text: e.textContent, x: r.x, y: r.y, w: r.width, h: r.height }; });
      assert.equal(h.tag, 'H1', 'the heading has the keyboard');
      assert.ok(h.w > 40 && h.h > 16 && h.x >= 0 && h.y >= 0 && h.x + h.w <= 1440 && h.y + h.h <= 900, `the heading is shown where the keyboard is: ${JSON.stringify(h)}`);
      await blur();
      assert.ok(await page.locator('h1').evaluate((e) => e.getBoundingClientRect().width <= 1), 'and is not drawn otherwise');

      // Review 1, S1: at 900 and 1024 px a cut place name is a stop of the keyboard, read whole by assistive
      // technology and shown whole above it on focus; names stand at least 8 px apart.
      for (const w of [900, 1024]) {
        await page.setViewportSize({ width: w, height: 768 });
        await page.waitForFunction((width) => document.documentElement.clientWidth === width, w);
        const gaps = await page.evaluate(() => {
          const ink = (e) => { const r = document.createRange(); r.selectNodeContents(e); const q = [...r.getClientRects()]; return [Math.min(...q.map((x) => x.left)), Math.max(...q.map((x) => x.right))]; };
          const ws = [...document.querySelectorAll('[data-stack] [data-col] > span')].map((e) => ink(e.querySelector('[aria-hidden]') ?? e));
          return ws.slice(1).map((b, i) => b[0] - ws[i][1]);
        });
        assert.ok(Math.min(...gaps) >= 8, `${w} px: names ${Math.min(...gaps)} px apart`);
        await page.locator('[data-stack] header').evaluate((e) => { e.tabIndex = -1; e.focus(); e.removeAttribute('tabindex'); });
        for (let i = 0; i < 40 && !(await page.evaluate(() => document.activeElement?.hasAttribute('data-cut'))); i++) await page.keyboard.press('Tab');
        const whole = await page.evaluate(() => document.activeElement?.getAttribute('data-cut'));
        assert.ok(whole, `${w} px: a cut name took the keyboard`);
        const cutName = page.locator(`[data-stack] [data-cut="${whole}"]`);
        assert.ok(/…$/.test(await cutName.locator('[aria-hidden]').innerText()), 'drawn cut');
        assert.equal(await page.getByRole('tooltip').innerText(), whole, `${w} px: the whole name above it, on focus`);
        assert.ok(await page.getByRole('tooltip').isVisible());
        assert.equal(await cutName.evaluate((e) => e.textContent.replace(e.querySelector('[aria-hidden]').textContent, '')), whole, 'its words for assistive technology are the whole name');
        assert.equal(await cutName.getAttribute('aria-describedby'), await page.getByRole('tooltip').getAttribute('id'));
        await page.keyboard.press('Shift+Tab');
        await page.getByRole('tooltip').waitFor({ state: 'detached' });
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForFunction(() => document.documentElement.clientWidth === 1440);

      // "N more" moves the columns one zone along (nextZoneStart is stack.test.ts's).
      const scrolled = () => page.locator('[data-stack-scroller]').evaluate((e) => e.scrollLeft);
      await page.getByRole('button', { name: /more places? to the right/ }).click();
      await page.waitForFunction(() => document.querySelector('[data-stack-scroller]').scrollLeft > 0);
      assert.ok((await scrolled()) > 0);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForFunction(() => document.documentElement.clientWidth === 1440);

      // E1 and E10: click a look; the keyboard goes to Put on (Studio.tsx, WP8.5), so the hold chip has no Space
      // cap and Put on shows Enter (keys.ts's holdHint and enterHint); the stack shows the try-on and "After you
      // put it on"; nothing on the house changed. Enter puts it on, on top; Ctrl Z takes it back.
      const before = (await layers()).map((l) => l.id);
      await page.locator('[data-look="quiet-blue"] button').click();
      await page.waitForFunction(() => document.activeElement?.closest('[data-put-on]') !== null);
      assert.equal(await page.locator('[data-hold] [data-cap="space"]').count(), 0, 'no Space cap while the keyboard is on Put on');
      assert.equal(await page.locator('[data-put-on] [data-cap="enter"]').count(), 1, 'Put on shows Enter');
      assert.ok(await page.locator('[data-stack]').getByText('Trying on · this screen only').isVisible(), 'the try-on under its own heading');
      assert.ok(await page.locator('[data-stack]').getByText('After you put it on').isVisible(), 'the result row renamed');
      assert.deepEqual((await layers()).map((l) => l.id), before, 'a try-on changes nothing on the house');
      await page.keyboard.press('Enter');
      await until(async () => (await layers()).length === before.length + 1, 'Enter put it on');
      assert.equal((await layers())[0].preset, 'quiet-blue', 'on top');
      await page.waitForFunction(() => !document.querySelector('[data-panel="settings"]'));
      await blur();
      await page.waitForFunction(() => window.glowstack.mine()?.undo);
      await page.keyboard.press('Control+z');
      await until(async () => JSON.stringify((await layers()).map((l) => l.id)) === JSON.stringify(before), 'Ctrl Z took it back');

      // Space held on the house shows what is on now; release, or focus moving, ends it (keys.ts, rule 4).
      await page.locator('[data-look="quiet-blue"] button').click();
      await page.waitForFunction(() => document.activeElement?.closest('[data-put-on]') !== null);
      const shows = () => page.locator('[data-house]').first().getAttribute('data-show');
      assert.equal(await shows(), 'mine', 'the try-on');
      await page.locator('[data-house] canvas').focus();
      assert.equal(await page.locator('[data-hold] [data-cap="space"]').count(), 1, 'the Space cap, with the keyboard on the house');
      await page.keyboard.down(' ');
      await page.waitForFunction(() => document.querySelector('[data-house]').getAttribute('data-show') === 'house');
      await page.keyboard.up(' ');
      await page.waitForFunction(() => document.querySelector('[data-house]').getAttribute('data-show') === 'mine');
      await page.keyboard.down(' ');
      await page.waitForFunction(() => document.querySelector('[data-house]').getAttribute('data-show') === 'house');
      await page.keyboard.press('Tab');
      await page.waitForFunction(() => document.querySelector('[data-house]').getAttribute('data-show') === 'mine');
      await page.keyboard.up(' ');

      // Review 1, M1: Enter while a change to the try-on is unanswered does nothing, now or when the answer comes
      // (keys.ts, putOnReady; the pending cells of keys.test.ts). The change is held at the network, Enter pressed
      // on its slider, then the change answered: once done, once refused. Neither answer sends tryon.put_on.
      const range = page.locator('[data-panel="settings"] input[type=range]').first();
      for (const answer of ['done', 'refused']) {
        // Done: the server has the change as pressed, its answer held (harness.mjs, commandAnswer). Refused: a
        // refusal the server never saw, released at the same moment.
        const held = await commandAnswer(page, 'tryon.change', answer === 'done' ? { hold: true } : { hold: true, refuse: { code: 'busy', text: 'Another change to this look is still being made.' } });
        await range.focus();
        await page.locator('[data-put-on] [data-cap="enter"]').waitFor();
        // With the page's clock stopped (paused, on a live page): the change is unanswered for as long as the read
        // takes, never given up by its 5 s confirm timer (review 2, R2). The answer is staged and served, and the
        // screen has taken it (Put on's cap back), before the clock runs again.
        const from = await paused(page, async () => {
          await page.keyboard.press(Number(await range.inputValue()) > 10 ? 'ArrowLeft' : 'ArrowRight');
          await held.arrived;
          await page.waitForFunction(() => !document.querySelector('[data-put-on] [data-cap="enter"]'));
          const n = sent.length;
          await page.keyboard.press('Enter');
          await page.keyboard.press('Control+Enter');
          await held.release();
          // Settled: Put on can be pressed again, and its cap is back with the keyboard on the slider. A press kept
          // for the answer would go out as it settled; the page's own request after that marks the end of the read.
          await page.waitForFunction(() => document.querySelector('[data-put-on] [data-cap="enter"]') || !window.glowstack.mine()?.tryon);
          const marker = page.waitForRequest((r) => r.url().endsWith('/api/ui/v1/site?m1'));
          await page.evaluate(() => fetch('/api/ui/v1/site?m1'));
          await marker;
          return n;
        }, { live: true });
        assert.deepEqual(sent.slice(from).filter((c) => c === 'tryon.put_on'), [], `${answer}: the keys pressed while the change was unanswered put nothing on`);
        assert.equal(await waiting(), true, `${answer}: still trying on`);
      }
      assert.deepEqual((await layers()).map((l) => l.id), before, 'the house never changed');
      // On from a page that can act now: each release's barrier (a pong to a ping sent once the clock ran again,
      // harness.mjs) was waited for as paused returned.

      // A field of the settings panel keeps its keys (rule 1, whereOf on a real field): typing, Space, Delete and
      // Ctrl Z there send nothing to the house; one Escape closes the field; with two things waiting, the next
      // Escape drops both.
      const typeIt = page.locator('[data-panel="settings"]').getByRole('button', { name: /Type it in/ }).first();
      await typeIt.scrollIntoViewIfNeeded();
      await typeIt.click();
      const field = page.locator('[data-panel="settings"] input[inputmode], [data-panel="settings"] input[type=text]').first();
      await field.waitFor();
      await field.focus();
      const count = sent.length;
      for (const k of ['Delete', 'Backspace', 'ArrowLeft', 'Space', 'Control+z', '1', 'Backspace']) await page.keyboard.press(k);
      assert.deepEqual(sent.slice(count).filter((c) => c === 'undo' || c === 'tryon.put_on' || c === 'tryon.clear'), [], 'nothing went to the house from the field');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-panel="settings"] input[inputmode], [data-panel="settings"] input[type=text]'));
      assert.equal(await waiting(), true, 'one Escape closed the field and kept the try-on');
      const stack = await layers();
      await page.evaluate((id) => window.glowstack.send('tryon.add', { edit: id, settings: { brightness: 0.5 } }), stack[0].id);
      await page.waitForFunction(() => window.glowstack.mine()?.tryon?.looks?.length === 2);
      await blur();
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !window.glowstack.mine()?.tryon);
      assert.deepEqual((await layers()).map((l) => [l.id, l.params?.brightness]), stack.map((l) => [l.id, l.params?.brightness]), 'the house never changed');

      // E5 and decision 28: a look that is on, changed from its row. Opening its row sends nothing: the panel shows the
      // look as the house has it, its controls ready, nothing waiting (no Put on, its row as it was, the house what is
      // on). The first change makes the edit (tryon.change {edit}, the server's: decision28_test.go): a drag here. It
      // shows in its row (stack.ts's edit in place); Enter puts it on without changing its order (the server's:
      // TestPutOnInOrderAndOneUndo); Ctrl Z takes it back; Escape, nothing waiting, lets the row go and sends nothing.
      const editOf = (id) => (window.glowstack.mine()?.tryon?.looks ?? []).find((l) => l.edit === id && !l.gone) ?? null;
      const marked = async (name) => {
        // The page's own request after what came before it: the end of a read of what the page sent.
        const m = page.waitForRequest((r) => r.url().endsWith(`/api/ui/v1/site?${name}`));
        await page.evaluate((n) => fetch(`/api/ui/v1/site?${n}`), name);
        await m;
      };
      const rowOf = (id) => page.locator(`[data-row-name="${id}"] button`);
      const second = stack[1];
      const opened = sent.length;
      await rowOf(second.id).click();
      await page.waitForSelector(`[data-panel="settings"][data-subject="${second.id}"]`);
      assert.match(new URL(page.url()).pathname, new RegExp(`/look/${second.id}$`));
      await marked('opened');
      assert.deepEqual(sent.slice(opened), [], 'opening a row sends nothing');
      assert.equal(await page.evaluate(editOf, second.id), null, 'no edit before a change');
      assert.equal(await page.locator('[data-put-on]').count(), 0, 'nothing waits: no Put on');
      assert.equal(await page.locator(`[data-row-name="${second.id}"]`).getByText('This screen only').count(), 0, 'its row as it was');
      assert.equal(await page.locator('[data-house]').first().getAttribute('data-show'), 'house', 'the house shows what is on');
      const strip = page.locator('[data-panel="settings"] input[type=range]').first();
      assert.equal(await strip.isDisabled(), false, 'its controls are ready');
      await strip.scrollIntoViewIfNeeded();
      const sb = await strip.boundingBox();
      await page.mouse.move(sb.x + sb.width * 0.8, sb.y + sb.height / 2);
      await page.mouse.down();
      await page.mouse.move(sb.x + sb.width * 0.35, sb.y + sb.height / 2, { steps: 4 });
      await page.mouse.up();
      await page.waitForFunction((id) => { const l = (window.glowstack.mine()?.tryon?.looks ?? []).find((x) => x.edit === id && !x.gone); return l && l.brightness < 0.5; }, second.id);
      await page.locator(`[data-row-name="${second.id}"]`).getByText('This screen only · Enter puts it on the house · Esc drops it').waitFor();
      assert.ok(sent.slice(opened).every((c) => c === 'tryon.change'), `the drag sent changes only, no start: ${sent.slice(opened)}`);
      assert.deepEqual((await layers()).map((l) => [l.id, l.params?.brightness]), stack.map((l) => [l.id, l.params?.brightness]), 'nothing on the house yet');
      // Enter once every change is answered: Put on shows its cap only then (a press before does nothing, M1).
      await strip.focus();
      await page.locator('[data-put-on] [data-cap="enter"]').waitFor();
      await page.keyboard.press('Enter');
      await until(async () => (await layers())[1].params?.brightness !== stack[1].params?.brightness, 'Enter put the edit on');
      // and the page has the state after it (its Undo): Ctrl Z presses what the screen shows.
      await page.waitForFunction(() => window.glowstack.mine()?.undo);
      const after = await layers();
      assert.deepEqual(after.map((l) => l.id), stack.map((l) => l.id), 'it kept its place');
      assert.ok(after[1].params?.brightness < 0.5, `the dragged brightness went on: ${after[1].params?.brightness}`);
      await blur();
      const undone = page.waitForResponse((r) => r.url().endsWith('/api/ui/v1/do/undo')); // answered before the page is loaded again (S3)
      await page.keyboard.press('Control+z');
      await until(async () => (await layers())[1].params?.brightness === stack[1].params?.brightness, 'Ctrl Z took the edit back');
      await undone;
      const leaving = sent.length;
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !/\/look\//.test(location.pathname));
      await marked('left');
      assert.deepEqual(sent.slice(leaving), [], 'letting the row go sends nothing');

      // Decision 28 (review 4, M1): row A changed, then row B changed: both edits are there, each with its value; the
      // second row's first change replaces nothing. Escape, something waiting, discards them both.
      const [rowA, rowB] = [stack[1], stack[2]];
      const step = async (id) => {
        await rowOf(id).click();
        await page.waitForSelector(`[data-panel="settings"][data-subject="${id}"]`);
        const s2 = page.locator('[data-panel="settings"] input[type=range]').first();
        await s2.focus();
        const v = Number(await s2.inputValue());
        await page.keyboard.press(v > 10 ? 'ArrowLeft' : 'ArrowRight');
        await page.waitForFunction((x) => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.edit === x && !l.gone), id);
        return v;
      };
      const wasA = await step(rowA.id);
      const wasB = await step(rowB.id);
      await page.waitForFunction(([a, b]) => { const looks = window.glowstack.mine()?.tryon?.looks ?? []; return [a, b].every((x) => looks.some((l) => l.edit === x && !l.gone)); }, [rowA.id, rowB.id]);
      const both = await page.evaluate(([a, b]) => [a, b].map((x) => (window.glowstack.mine()?.tryon?.looks ?? []).find((l) => l.edit === x && !l.gone)?.brightness), [rowA.id, rowB.id]);
      assert.deepEqual(both.map((b) => Math.round(b * 100)), [wasA > 10 ? wasA - 1 : wasA + 1, wasB > 10 ? wasB - 1 : wasB + 1], 'both edits, each with its own value');
      await page.locator('[data-put-on] [data-cap="enter"]').waitFor(); // every change answered
      // Review 5, M1: while Discard (tryon.clear) is unanswered this screen's changes are held (app/lock.ts, ending): the
      // panel's range is disabled with its words; answered, it is enabled, and a change makes a fresh edit. Discard's
      // answer is held (harness.mjs: the server has it as pressed).
      const discarding = await commandAnswer(page, 'tryon.clear', { hold: true });
      const whileHeld = await paused(page, async () => {
        await blur();
        await page.keyboard.press('Escape');
        await discarding.arrived;
        await page.waitForFunction(() => document.querySelector('[data-panel="settings"] input[type=range]')?.disabled === true);
        const read = await page.evaluate(() => {
          const r = document.querySelector('[data-panel="settings"] input[type=range]');
          return (r.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
        });
        await discarding.release();
        return read;
      }, { live: true });
      assert.match(whileHeld, /Wait a moment: this screen's try-on is being started or discarded\./, 'the range says why it waits');
      await page.waitForFunction(() => !window.glowstack.mine()?.tryon);
      const freshRange = page.locator('[data-panel="settings"] input[type=range]').first();
      await page.waitForFunction(() => document.querySelector('[data-panel="settings"] input[type=range]')?.disabled === false);
      await freshRange.focus();
      await page.keyboard.press('ArrowLeft');
      await page.waitForFunction((id) => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.edit === id && !l.gone), rowB.id);
      await page.locator('[data-put-on] [data-cap="enter"]').waitFor();
      await blur();
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !window.glowstack.mine()?.tryon);

      // Decision 28: a change whose answer is held (the server has it as pressed; harness.mjs, commandAnswer), then
      // the row left by the brand's link (not Discard, not Escape): the edit and its value stay.
      await rowOf(rowA.id).click();
      await page.waitForSelector(`[data-panel="settings"][data-subject="${rowA.id}"]`);
      const strip3 = page.locator('[data-panel="settings"] input[type=range]').first();
      await strip3.focus();
      const was3 = Number(await strip3.inputValue());
      const change = await commandAnswer(page, 'tryon.change', { hold: true });
      await paused(page, async () => {
        await page.keyboard.press(was3 > 10 ? 'ArrowLeft' : 'ArrowRight');
        await change.arrived;
        await page.getByRole('link', { name: 'Glowstack: the studio' }).click();
        await page.waitForFunction(() => !/\/look\//.test(location.pathname));
        await change.release();
        await page.waitForFunction((id) => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.edit === id && !l.gone), rowA.id);
        await marked('held');
      }, { live: true });
      const kept = await page.evaluate(editOf, rowA.id);
      assert.equal(Math.round(kept.brightness * 100), was3 > 10 ? was3 - 1 : was3 + 1, 'the edit and its value survive leaving the row');
      // On from a page that can act now: the release's fresh pong, waited for as paused returned (harness.mjs).
      await page.evaluate(() => window.glowstack.send('tryon.clear', {}));
      await page.waitForFunction(() => !window.glowstack.mine()?.tryon);

      // Review 1, S3: a setting open in the panel is in the address (subRoute.ts, its unit test): loaded straight, it
      // opens; closed (Enter on Back, then Escape), the address follows and the keyboard is back on its row.
      const settingAt = `/v2/look/${second.id}/setting?name=see-through`;
      await goto(page, `${gs.url}${settingAt}`, { waitUntil: 'load' });
      await live(page);
      await page.locator('[data-panel="settings"]').getByRole('heading', { name: 'See-through' }).waitFor();
      await page.waitForFunction(() => document.activeElement?.closest('[data-panel="settings"]') !== null);
      await page.keyboard.press('Enter'); // Back to the settings, where the editor put the keyboard
      await page.waitForFunction((id) => location.pathname.endsWith(`/look/${id}`), second.id);
      await page.waitForFunction(() => document.activeElement?.closest('[data-setting="see-through"]') !== null);
      await page.keyboard.press('Enter'); // open it again from its row
      await page.waitForFunction(() => location.search === '?name=see-through' && /\/setting$/.test(location.pathname));
      await page.locator('[data-panel="settings"]').getByRole('heading', { name: 'See-through' }).waitFor();
      await page.keyboard.press('Escape');
      await page.waitForFunction((id) => location.pathname.endsWith(`/look/${id}`), second.id);
      await page.waitForFunction(() => document.activeElement?.closest('[data-setting="see-through"]') !== null);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !/\/look\//.test(location.pathname));
      await page.waitForFunction((id) => !(window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.edit === id && !l.gone), second.id);

      // A look dropped on the house is tried on at the place of the strip it was dropped on (placeFor is
      // stack.test.ts's; the pick is the renderer's, which only the browser has).
      await page.waitForFunction(() => window.glowstack.house()?.state === 'drawn');
      const box = await page.locator('[data-house] canvas').boundingBox();
      const target = await page.evaluate(([w, h]) => {
        for (let y = 8; y < h; y += 6) for (let x = 8; x < w; x += 6) {
          const p = window.glowstack.house().pick(x, y);
          if (p && p.strip !== null) return { x, y, strip: p.strip };
        }
        return null;
      }, [box.width, box.height]);
      assert.ok(target, 'a strip on screen');
      const s = site.strips[target.strip];
      const want = s.ladder.find((r) => !r.strip)?.place ?? s.place;
      await page.locator('[data-look="quiet-blue"]').dragTo(page.locator('[data-house] canvas'), { targetPosition: { x: target.x, y: target.y } });
      await page.waitForFunction((p) => window.glowstack.mine()?.tryon?.looks?.[0]?.place?.targets?.[0]?.id === p, want);
      await page.evaluate(() => window.glowstack.send('tryon.clear', {}));
      await page.waitForFunction(() => !window.glowstack.mine()?.tryon);

      // Review 1, M3: a look that leaves gaps, tried on: the panel's See-through and the stack's row read the try-on's
      // own reading (the server's, TestATryOnSaysItsSeeThrough; stack.test.ts), both see-through.
      await page.locator('[data-look="hoarfrost-twinkle"] button').click();
      await page.waitForFunction(() => window.glowstack.mine()?.tryon?.looks?.[0]?.see_through?.gaps === true);
      const item = (await mine()).tryon.looks[0].item;
      await page.locator(`[data-row-name="${item}"]`).getByText('See-through').waitFor();
      const seeThrough = page.locator('[data-panel="settings"] [data-setting="see-through"]');
      await seeThrough.scrollIntoViewIfNeeded();
      assert.match(await seeThrough.innerText(), /\bOn\b/, 'the panel\'s See-through is On for a look that leaves gaps');
      assert.doesNotMatch(await seeThrough.innerText(), /\bOff\b/);
      await page.evaluate(() => window.glowstack.send('tryon.clear', {}));
      await page.waitForFunction(() => !window.glowstack.mine()?.tryon);

      {
        // WP10, D4, and decision 30: the command bar, from the keyboard alone. The reader and its table are
        // studio/reader.test.ts's; bar.test.ts holds the list and the names Tab fixes; barTry.test.ts what the bar wants
        // tried on and Enter's gate; keys.test.ts the bar's rows of the key table; the slot's orders are Go's (bar_test.go).
        // This reads that the studio wires them: a tie tries on its highlighted candidate and asks; a word that matches
        // nothing takes only the bar's look away; beside a row's edit, the typed look is tried on with it; a held answer
        // keeps Enter disabled and a press then is not kept; Enter is one tryon.put_on and no start, and one Undo takes
        // both back; Escape sends one "none" and leaves the edit; a quick white is tried on and put on by Enter (E2).
        await blur();
        const barSent = [];
        page.on('request', (rq) => { if (rq.url().endsWith('/api/ui/v1/do/tryon.bar')) barSent.push(JSON.parse(rq.postData() ?? '{}')); });
        const tried = async () => ((await mine())?.tryon?.looks ?? []).filter((l) => !l.gone);
        const barLook = async () => (await tried()).find((l) => l.bar) ?? null;
        const counted = (c, from) => sent.slice(from).filter((x) => x === c).length;
        const barButton = page.locator('[data-command-panel] [data-bar-button] button');
        const reads = () => page.locator('[data-command-panel] [data-reads]').innerText();
        const ready = () => page.waitForFunction(() => { const b = document.querySelector('[data-command-panel] [data-bar-button] button'); return b && !b.disabled; });
        const beforeBar = await layers();
        const sentBefore = sent.length;
        await page.keyboard.press('Control+k');
        await page.waitForFunction(() => document.activeElement?.closest('[data-command-bar]') !== null);
        await page.keyboard.type('hearth on eave');
        await page.locator('[data-command-panel] [data-ask]').getByText('Which eave?').waitFor();
        await page.waitForFunction(() => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.bar && /eave/i.test(l.place?.name ?? '')));
        assert.equal(await barButton.isDisabled(), true, 'asking: the highlighted candidate is tried on, and the button waits for Tab');
        await page.keyboard.press('Enter');
        await page.keyboard.press('Tab');
        await page.waitForFunction(() => /^Put Hearth glow on (Shed|Loft) eave /.test(document.querySelector('[data-command-panel] [data-reads]')?.textContent ?? ''));
        assert.equal(await page.evaluate(() => document.activeElement?.closest('[data-command-bar]') !== null), true, 'Tab wrote the name in; the caret stays in the bar');
        await page.keyboard.press('Control+z');
        assert.deepEqual([...new Set(sent.slice(sentBefore))], ['tryon.bar'], 'typing, Enter while asking, Tab and Ctrl Z in the bar sent the bar\'s try-on and nothing else');
        await page.keyboard.press('Control+a');
        await page.keyboard.type('purpel');
        await page.locator('[data-command-panel] [data-red]').waitFor();
        await page.waitForFunction(() => !(window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.bar));
        await page.keyboard.press('Escape');
        await page.locator('[data-command-panel]').waitFor({ state: 'detached' });

        // Beside a row's edit: both are tried on and shown.
        const editRow = page.locator(`[data-row-name="${second.id}"] button`);
        await editRow.click();
        await page.waitForSelector(`[data-panel="settings"][data-subject="${second.id}"]`);
        const editStrip = page.locator('[data-panel="settings"] input[type=range]').first();
        await editStrip.focus();
        await page.keyboard.press(Number(await editStrip.inputValue()) > 10 ? 'ArrowLeft' : 'ArrowRight');
        await page.waitForFunction((id) => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.edit === id && (l.sets ?? []).length > 0), second.id);
        const edited = (await tried()).find((l) => l.edit === second.id);
        await page.keyboard.press('Control+k');
        await page.waitForFunction(() => document.activeElement?.closest('[data-command-bar]') !== null);
        await page.keyboard.type('hearth glow on porch');
        await ready();
        assert.deepEqual((await tried()).map((l) => [l.edit ? 'edit' : 'bar', l.bar ?? false]), [['edit', false], ['bar', true]], 'the edit, then the bar\'s look');
        assert.equal(await page.locator('[data-try-frame]').count(), 1, 'the cool frame');
        assert.ok(await page.locator('[data-stack]').getByText('Trying on · this screen only').isVisible(), 'the try-on under its heading');
        assert.ok(await page.locator('[data-stack]').getByText('After you put it on').isVisible(), 'the result row');
        // A held answer keeps Enter disabled, and an Enter then is not kept (paused: the page's clock stops, so no timer
        // of the product ends the hold; the hold is the answer's, through the harness).
        const putsBefore = counted('tryon.put_on', 0);
        const held = await commandAnswer(page, 'tryon.bar', { hold: true });
        const heldDisabled = await paused(page, async () => {
          await page.locator('[data-command-bar] input').fill('hearth glow on porch rail');
          await held.arrived;
          const disabled = await barButton.isDisabled();
          await page.keyboard.press('Enter');
          await held.release();
          return disabled;
        }, { live: true });
        assert.equal(heldDisabled, true, 'Enter waits while the bar\'s reading is unanswered');
        await page.waitForFunction(() => /Porch rail/.test(document.querySelector('[data-command-panel] [data-reads]')?.textContent ?? ''));
        await ready();
        assert.equal(counted('tryon.put_on', 0), putsBefore, 'the Enter pressed while it was held put nothing on, and was not kept');
        assert.match(await reads(), /^Put Hearth glow on Porch rail/);
        const atEnter = sent.length;
        await page.keyboard.press('Enter');
        await page.locator('[data-command-panel]').waitFor({ state: 'detached' });
        await until(async () => (await layers()).length === beforeBar.length + 1, 'Enter put the typed look on');
        const both = await layers();
        assert.deepEqual([both[0].preset, both[0].target], ['hearth-glow', 'porch-rail'], 'the typed look, on top');
        assert.notEqual(both.find((l) => l.id === second.id)?.params?.brightness, beforeBar.find((l) => l.id === second.id)?.params?.brightness, 'and the edit, with it');
        assert.deepEqual([counted('tryon.put_on', atEnter), counted('tryon.start', sentBefore), counted('tryon.add', sentBefore), counted('quick_light', sentBefore)], [1, 0, 0, 0], 'one Put on, no start');
        void edited;
        await blur();
        const bothUndone = page.waitForResponse((r) => r.url().endsWith('/api/ui/v1/do/undo'));
        await page.keyboard.press('Control+z');
        await bothUndone;
        await until(async () => JSON.stringify((await layers()).map((l) => [l.id, l.params?.brightness])) === JSON.stringify(beforeBar.map((l) => [l.id, l.params?.brightness])), 'one Undo took both back');

        // Escape sends one "none", and the row's edit stays.
        await editStrip.focus();
        await page.keyboard.press(Number(await editStrip.inputValue()) > 10 ? 'ArrowLeft' : 'ArrowRight');
        await page.waitForFunction((id) => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.edit === id && (l.sets ?? []).length > 0), second.id);
        await page.keyboard.press('Control+k');
        await page.waitForFunction(() => document.activeElement?.closest('[data-command-bar]') !== null);
        await page.keyboard.type('hearth glow');
        await ready();
        const atEscape = barSent.length;
        await page.keyboard.press('Escape');
        await page.locator('[data-command-panel]').waitFor({ state: 'detached' });
        await until(async () => !(await barLook()), 'Escape took the bar\'s look away');
        assert.deepEqual(barSent.slice(atEscape).map((b) => b.none === true), [true], 'one "none"');
        assert.ok((await tried()).some((l) => l.edit === second.id), 'the row\'s edit is still tried on');
        await page.evaluate(() => window.glowstack.send('tryon.clear', {}));
        await page.waitForFunction(() => !window.glowstack.mine()?.tryon);
        await blur();
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !/\/look\//.test(location.pathname));

        // E2: a quick white is tried on and put on by Enter, as a look is.
        const atWhite = sent.length;
        await page.keyboard.press('Control+k');
        await page.waitForFunction(() => document.activeElement?.closest('[data-command-bar]') !== null);
        await page.keyboard.type('porch white for 10 min');
        await page.locator('[data-command-panel] [data-reads]').getByText('Put White on Porch for 10 minutes').waitFor();
        await ready();
        assert.equal((await barLook())?.name, 'White', 'tried on');
        await page.keyboard.press('Enter');
        await page.locator('[data-command-panel]').waitFor({ state: 'detached' });
        await until(async () => (await layers()).length === beforeBar.length + 1, 'Enter put the quick light on');
        const white = (await layers())[0];
        assert.deepEqual([white.name, white.target, white.lifetime?.for], ['White', 'porch', '600 s'], 'White on Porch for 10 minutes');
        assert.deepEqual([counted('tryon.put_on', atWhite), counted('quick_light', atWhite)], [1, 0], 'the ordinary Put on');
        assert.equal(await page.evaluate(() => document.activeElement?.closest('[data-command-bar]') ?? null), null, 'the bar closed and gave the keyboard back');
        await blur();
        await page.keyboard.press('Control+z');
        await until(async () => JSON.stringify((await layers()).map((l) => l.id)) === JSON.stringify(beforeBar.map((l) => l.id)), 'Ctrl Z took it back');
      }

      // Review 2, M1: an old answer finishes only the opening that pressed it. Enter on a Dim, its answer held; Escape,
      // the bar opened again and a look typed and shown; the old answer released: the new text, the new opening and
      // its try-on stay, and the answer makes no command (barTry.ts finishes; barTry.test.ts and the source rule).
      {
        await blur();
        await page.keyboard.press('Control+k');
        await page.waitForFunction(() => document.activeElement?.closest('[data-command-bar]') !== null);
        await page.keyboard.type('dim house to 42%');
        await page.locator('[data-command-panel] [data-reads]').getByText('Dim the whole house to 42%').waitFor();
        const dim = await commandAnswer(page, 'dimmer.set', { hold: true });
        const atRelease = await paused(page, async () => {
          await page.keyboard.press('Enter');
          await dim.arrived;
          await page.keyboard.press('Escape');
          await page.locator('[data-command-panel]').waitFor({ state: 'detached' });
          await page.keyboard.press('Control+k');
          await page.locator('[data-command-bar] input').fill('hearth glow on porch');
          await page.clock.runFor(100); // the pacer's gap: the typed reading's step goes
          await page.waitForFunction(() => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.bar && l.name === 'Hearth glow'));
          const n = sent.length;
          // The Dim's answer is outstanding: the bar's button is busy with it.
          const busyBefore = await page.locator('[data-command-panel] [data-bar-button] button[data-pending]').count();
          await dim.release();
          return { n, busyBefore };
        }, { live: true });
        assert.equal(atRelease.busyBefore, 1, 'the Dim\'s answer outstanding');
        // The Dim's answer taken: its callback has run (it ends the busy mark, whichever opening is open).
        await page.waitForFunction(() => !document.querySelector('[data-command-panel] [data-bar-button] button[data-pending]'));
        await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
        assert.equal(await page.locator('[data-command-bar] input').inputValue(), 'hearth glow on porch', 'the new opening\'s text stays');
        assert.equal(await page.locator('[data-command-panel]').count(), 1, 'the new opening stays open');
        assert.ok(((await mine())?.tryon?.looks ?? []).some((l) => l.bar && l.name === 'Hearth glow'), 'its try-on stays');
        assert.deepEqual(sent.slice(atRelease.n), [], 'the old answer made no command');
        await page.keyboard.press('Escape');
        await page.locator('[data-command-panel]').waitFor({ state: 'detached' });
        await page.waitForFunction(() => !(window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.bar));
        await blur();
        const dimUndone = page.waitForResponse((r) => r.url().endsWith('/api/ui/v1/do/undo'));
        await page.keyboard.press('Control+z');
        await dimUndone;
      }

      // Review 2, M2: the bar's sets are under the one hold. A row's edit waits; Discard, its answer held; the bar opened
      // and a look typed: no tryon.bar goes while the Discard is unanswered; answered, the reading goes once
      // (useBarTry.ts; its table, useBarTry.test.ts).
      {
        const bars = [];
        page.on('request', (rq) => { if (rq.url().endsWith('/api/ui/v1/do/tryon.bar')) bars.push(JSON.parse(rq.postData() ?? '{}')); });
        await page.locator(`[data-row-name="${second.id}"] button`).click();
        await page.waitForSelector(`[data-panel="settings"][data-subject="${second.id}"]`);
        const strip = page.locator('[data-panel="settings"] input[type=range]').first();
        await strip.focus();
        await page.keyboard.press(Number(await strip.inputValue()) > 10 ? 'ArrowLeft' : 'ArrowRight');
        await page.waitForFunction((id) => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.edit === id && (l.sets ?? []).length > 0), second.id);
        const clear = await commandAnswer(page, 'tryon.clear', { hold: true });
        const whileHeld = await paused(page, async () => {
          await page.getByRole('button', { name: 'Discard', exact: true }).click();
          await clear.arrived;
          const from = bars.length;
          await page.keyboard.press('Control+k');
          await page.locator('[data-command-bar] input').fill('hearth glow on porch');
          await page.clock.runFor(100); // the pacer's gap: had a step been let through, it would go now
          const during = bars.slice(from);
          await clear.release();
          return { during, from };
        }, { live: true });
        assert.deepEqual(whileHeld.during, [], 'no bar set while the Discard was unanswered');
        await page.waitForFunction(() => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.bar && l.name === 'Hearth glow'));
        assert.deepEqual(bars.slice(whileHeld.from).map((b) => b.look ?? (b.none ? 'none' : '?')), ['hearth-glow'], 'answered: the reading the bar has, once');
        assert.ok(!(await mine())?.tryon?.looks?.some((l) => l.edit === second.id), 'the Discard dropped the edit');
        await page.keyboard.press('Escape');
        await page.locator('[data-command-panel]').waitFor({ state: 'detached' });
        await page.waitForFunction(() => !window.glowstack.mine()?.tryon);
        await blur();
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !/\/look\//.test(location.pathname));
      }

      // Review 2, S1: a look the bar left behind (its none never reached the server) has its own remove; a row's edit
      // waiting beside it stays.
      {
        await blur();
        await page.keyboard.press('Control+k');
        await page.waitForFunction(() => document.activeElement?.closest('[data-command-bar]') !== null);
        await page.keyboard.type('hearth glow on porch');
        await page.waitForFunction(() => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.bar && l.name === 'Hearth glow'));
        const lostNone = await commandAnswer(page, 'tryon.bar', { unsent: true });
        await page.keyboard.press('Escape');
        await lostNone.arrived;
        await page.locator('[data-command-panel]').waitFor({ state: 'detached' });
        await page.evaluate((id) => window.glowstack.send('tryon.change', { edit: id, settings: { brightness: 0.3 } }), second.id);
        await page.waitForFunction((id) => { const l = window.glowstack.mine()?.tryon?.looks ?? []; return l.some((x) => x.bar) && l.some((x) => x.edit === id); }, second.id);
        const remove = page.locator('[data-panel="settings"] [data-bar-leftover] button');
        await remove.waitFor();
        assert.match(await remove.innerText(), /^Remove Hearth glow, from the command bar$/);
        const dropped = page.waitForRequest((r) => r.url().endsWith('/api/ui/v1/do/tryon.drop'));
        await remove.click();
        assert.equal(JSON.parse((await dropped).postData() ?? '{}').item, 'b', 'the bar\'s look, by its item');
        await page.waitForFunction(() => !(window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.bar));
        assert.ok((await mine())?.tryon?.looks?.some((l) => l.edit === second.id), 'the row\'s edit stays');
        await page.evaluate(() => window.glowstack.send('tryon.clear', {}));
        await page.waitForFunction(() => !window.glowstack.mine()?.tryon);
      }

      // Review 1, M5: the Enter that confirms a text composition (an input method) is the composition's, not the bar's:
      // nothing is sent and the bar stays as it was; the ordinary Enter after it sends the reading once.
      const dimsBefore = sent.filter((c) => c === 'dimmer.set').length;
      await page.keyboard.press('Control+k');
      await page.waitForFunction(() => document.activeElement?.closest('[data-command-bar]') !== null);
      await page.keyboard.type('dim house to 25%');
      await page.locator('[data-command-panel] [data-reads]').getByText('Dim the whole house to 25%').waitFor();
      await page.locator('[data-command-bar] input').evaluate((el) => {
        el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true, isComposing: true }));
        el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' }));
      });
      await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
      assert.equal(await page.locator('[data-command-panel] [data-bar-button] button[data-pending]').count(), 0, 'the composing Enter pressed nothing');
      assert.equal(await page.locator('[data-command-bar] input').inputValue(), 'dim house to 25%', 'the bar is as it was');
      await page.keyboard.press('Enter');
      await page.locator('[data-command-panel]').waitFor({ state: 'detached' });
      assert.equal(sent.filter((c) => c === 'dimmer.set').length - dimsBefore, 1, 'the ordinary Enter sent it, once');
      const dimUndone = page.waitForResponse((r) => r.url().endsWith('/api/ui/v1/do/undo'));
      await blur();
      await page.keyboard.press('Control+z');
      await dimUndone;

      // Review 1, M4: with the keyboard on the bar panel's own button, Ctrl K goes back to the field and Escape closes the
      // bar and gives the keyboard back to where it was before Ctrl K (the house's picture here), sending nothing.
      const opener = page.locator('[data-house] canvas');
      await opener.focus();
      const sentAtPanel = sent.length;
      await page.keyboard.press('Control+k');
      await page.waitForFunction(() => document.activeElement?.closest('[data-command-bar]') !== null);
      await page.keyboard.type('dim house to 30%');
      const panelButton = page.locator('[data-command-panel] [data-bar-button] button');
      await page.locator('[data-command-panel] [data-reads]').getByText('Dim the whole house to 30%').waitFor();
      await panelButton.focus();
      await page.keyboard.press('Control+k');
      await page.waitForFunction(() => document.activeElement?.closest('[data-command-bar]') !== null);
      await panelButton.focus();
      await page.keyboard.press('Escape');
      await page.locator('[data-command-panel]').waitFor({ state: 'detached' });
      assert.equal(await opener.evaluate((e) => e === document.activeElement), true, 'the keyboard is back on the picture');
      assert.deepEqual(sent.slice(sentAtPanel).filter((c) => c !== 'tryon.bar'), [], 'nothing but the bar\'s own try-on (a dim tries nothing on) was sent');

      // Review 1, S1: on the busy site (a long "goes on top of" note), the bar's list keeps three whole rows clear of its
      // fade at 1440 and 1024 px, and the row the arrows reach is scrolled into view.
      for (const [w, h] of [[1440, 900], [1024, 768]]) {
        await page.setViewportSize({ width: w, height: h });
        await page.waitForFunction((width) => document.documentElement.clientWidth === width, w);
        await page.keyboard.press('Control+k');
        await page.waitForFunction(() => document.activeElement?.closest('[data-command-bar]') !== null);
        await page.keyboard.type('hearth on e');
        await page.locator('[data-command-panel] [role=option]').nth(3).waitFor();
        if (w === 1440) {
          // Review 2, N1: each place's row has the dots of what shows there now, hatched where it is not wired yet
          // (placeShows is bar.test.ts's): on the busy site a lit place and a place not wired yet are among these.
          const dots = await page.locator('[data-command-panel] [role=option] [data-dots]').evaluateAll((es) => es.map((e) => e.getAttribute('data-dots')));
          assert.equal(dots.length, await page.locator('[data-command-panel] [role=option]').count(), 'every place row has its dots');
          assert.ok(dots.includes('lit') && dots.includes('hatched'), `lit and hatched among ${dots}`);
        }
        for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
        await page.waitForFunction(() => document.querySelectorAll('[data-command-panel] [role=option]')[3]?.getAttribute('aria-selected') === 'true');
        const list = await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => {
          const ul = document.querySelector('[data-command-panel] [role=listbox]').getBoundingClientRect();
          const fade = document.querySelector('[data-command-panel] [role=listbox] + [aria-hidden]').getBoundingClientRect().height;
          const clear = (r) => r.top >= ul.top - 1 && r.bottom <= ul.bottom - fade + 1;
          const rows = [...document.querySelectorAll('[data-command-panel] [role=option]')].map((o) => o.getBoundingClientRect());
          ok({ whole: rows.filter(clear).length, hi: clear(document.querySelector('[data-command-panel] [aria-selected=true]').getBoundingClientRect()) });
        })));
        assert.ok(list.whole >= 3, `${w}×${h}: ${list.whole} whole rows in the bar's list`);
        assert.equal(list.hi, true, `${w}×${h}: the highlighted row is in view, clear of the fade`);
        await page.keyboard.press('Escape');
        await page.locator('[data-command-panel]').waitFor({ state: 'detached' });
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForFunction(() => document.documentElement.clientWidth === 1440);

      // WP10, D5: walking the strips on the house (walk.ts's step and wider are walk.test.ts's; the table's house row
      // keys.test.ts's): an arrow puts the keyboard on a strip, Enter chooses its place, Escape widens it one rung
      // of the strip's ladder at a time, then lets go of it, then stops the walk.
      await page.locator('[data-house] canvas').focus();
      await page.keyboard.press('ArrowRight');
      const walked = page.locator('[data-walk]');
      await walked.waitFor();
      const stripName = /^On (.*) · Enter chooses it/.exec(await walked.innerText())?.[1];
      const walkedStrip = site.strips.find((x) => x.name === stripName);
      assert.ok(walkedStrip, `the walk names a strip of the site: ${stripName}`);
      await page.keyboard.press('Enter');
      await page.waitForFunction((p) => new URLSearchParams(location.search).get('for') === p, walkedStrip.ladder[0].place);
      await page.locator('#looks-title').getByText(`Looks for ${walkedStrip.name}`).waitFor();
      await page.keyboard.press('Escape');
      await page.waitForFunction((p) => new URLSearchParams(location.search).get('for') === p, walkedStrip.ladder[1].place);
      for (let i = 2; i < walkedStrip.ladder.length; i++) await page.keyboard.press('Escape');
      await page.waitForFunction((p) => new URLSearchParams(location.search).get('for') === p, walkedStrip.ladder.at(-1).place);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !location.search.includes('for='));
      assert.equal(await walked.count(), 1, 'the walk goes on after the place is let go');
      await page.keyboard.press('Escape');
      await walked.waitFor({ state: 'detached' });
      // Review 3 of WP10, R3-M1: harness.mjs's paused keeps a live hold's page able to act. Inside a live hold, 4.1 s of
      // real time pass with the page's clock stopped (so the page sends no ping of its own), then a command is pressed:
      // it is admitted, its evidence kept fresh by the keep-alive. Without the keep-alive the server refuses it stale
      // (its deadline, commandMaxAge, is 4 s of the server's real time). This read alone waits on the real clock, once,
      // because the server's real deadline is the thing under test; nothing else may.
      {
        const pressedLate = await paused(page, async () => {
          await new Promise((ok) => setTimeout(ok, 4100));
          return page.evaluate(() => window.glowstack.send('tryon.clear', {}));
        }, { live: true });
        assert.equal(pressedLate.kind, 'done', `a press 4.1 s into a live hold is admitted: ${JSON.stringify(pressedLate)}`);
      }

      // The one refusal planted for M1, and the bar's none planted unsent for review 2's S1, as the browser logs them,
      // and nothing else.
      assert.deepEqual(seen.errors.filter((e) => !/^(http 409: .*\/do\/tryon\.(change|start|add)|console: Failed to load resource: the server responded with a status of 409 \(Conflict\)|failed: .*\/do\/tryon\.bar net::ERR_FAILED|console: Failed to load resource: net::ERR_FAILED)$/.test(e)), [], 'no error on the page but the planted refusals');
    } finally {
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
    const busyChange = { refuse: { code: 'busy', text: 'Another change to this look is still being made.' } };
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
      const refusing = await commandAnswer(page, 'look.change', busyChange, { times: 0 });
      await bright.focus();
      await page.keyboard.press('ArrowRight');
      await page.getByText('Another change to this look is still being made.').waitFor();
      await until(async () => /^40 percent/.test(await says()), "refused: the house's value shows");
      await refusing.stop();
      // A drag abandoned while its next step waits behind the command in flight (review 4, M1): its first
      // step's reply is held; the pacer hands the next to the queue; the window blurs. The strip shows
      // the house's value, and when the held reply comes nothing more is sent (sender.test.ts holds
      // the rule, with the real queue; this is the screen wiring it).
      const posts = [];
      const post = (r) => r.method() === 'POST' && r.url().includes('/do/look.change') && posts.push(JSON.parse(r.postData() ?? '{}').settings);
      page.on('request', post);
      // A refusal the server never saw, given on release (harness.mjs, commandAnswer).
      const held = await commandAnswer(page, 'look.change', { hold: true, refuse: { code: 'busy', text: 'Held, then refused.' } }, { times: 0 });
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
        await held.release();
        await page.getByText('Held, then refused.').waitFor();
      }, { live: true });
      page.off('request', post);
      await held.stop();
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
      const late = await commandAnswer(page, 'look.change', { refuse: { code: 'stale', text: 'That change arrived too late.', fix: 'Please try it again.' } }, { times: 0 });
      await surface.focus();
      await page.keyboard.press('ArrowUp');
      await page.getByRole('alert').filter({ hasText: 'That change arrived too late. Please try it again.' }).waitFor();
      await late.stop();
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
        const h = await commandAnswer(page, 'look.change', { hold: true }); // fetched at once, answered on release
        return {
          got: h.arrived,
          answer: async () => {
            const was = await answeredCount();
            await h.release();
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

  // The reply to Put on lost (Checking…, then the truth, and Try again with the same id, once) is
  // putting.test.ts's ("no answer: Checking…"): going straight to "did not go on", and Try again
  // with a new id, are each red there.
});
