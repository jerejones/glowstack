// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The phone with the server stopped and started again (R1; package WP3,
// the build's decisions, section 11, item 5; slices F3b, F4b): the one
// chain for "the server gone and back". A try-on left for Tonight stays
// as the cool bar above the tabs and comes back whole. With the server
// stopped the house freezes and is painted gray, the screen goes stale,
// the bar says it is reconnecting and stays in view when the screen is
// scrolled, no control that changes the lights can be used (a card's
// brightness says the gate's reason), and the tabs still move, to a screen loaded after
// the first paint too. Widened to a desk's width while the server answers,
// a Workshop page has the top bar, its skip link first, and its last
// button where the mockup puts it, and a page that is not there says so
// and leads back; on the phone, at each width, one navigation named Tabs,
// and a page that is not there and a desk job each say so and lead back
// (what the shells file held; every other way a shell draws a page is the
// sweep's). After the restart the house is in color again
// without a reload, nothing that changes the lights is sent, the phone
// has no Undo to say anything of the restart (FX11), and the try-on says
// it was lost. The reconnecting bar says nothing while connected, says in full
// how the house looked and why while lost, and gives the server's own
// words when it comes back serving as many screens as it can (the deleted
// socket case's sixteen others); the page reports no error of its own.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { ROOT, VIEWPORTS, chrome, planAborted, planBlobs, playwright, socketSwitch, startGlowstack, watch, within, goto, leave, until } from './harness.mjs';
import { appliedDrawnInPage } from './houseDrawn.mjs';

// On the small site (examples/fictional): the house must draw (its plan does), and nothing else needs size.
const SMALL = join(ROOT, 'examples/fictional');

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

let browser;
before(async () => {
  if (skip) return;
  browser = await chrome(pw);
});
after(async () => {
  await browser?.close();
});

const live = (page, timeout = 20_000) =>
  page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true', null, { timeout });

/**
 * reach presses until the page is where url says: a condition, not a
 * moment. A press that falls in a moment of Checking is dropped, as it
 * should be; a person presses again, and so does this. Pressing Put on
 * again is safe: a press while it is putting on is ignored, and once it
 * is on the button is gone.
 */
async function reach(page, press, url, { needsLive = true } = {}) {
  const at = (u) => (typeof url === 'function' ? url(u) : url.test(u.pathname));
  const end = Date.now() + 30_000;
  while (Date.now() < end) {
    if (at(new URL(page.url()))) return;
    if (needsLive) await live(page).catch(() => {});
    await press().catch(() => {});
    if (await page.waitForURL(at, { timeout: 2_000 }).then(() => true, () => false)) return;
  }
  assert.fail(`the page did not reach ${url}`);
}
const tonight = (u) => u.pathname.endsWith('/v2/');

/**
 * wayBack moves the page, in the same document (as Forward would), to path, a screen with one way on
 * (Message: a page that is not there, or a desk job on the phone), and holds what the deleted shells
 * cases read there: the heading, the words in main (the rule's are page.test.ts's; this is Message
 * rendering them), and that pressing the way back leads to the mount, whose heading is home. The router moves in the press
 * itself (React Aria's RouterProvider), so where the page is after the click is settled. A way back
 * that leads nowhere fails here, after the page is put back at the mount for what follows.
 */
async function wayBack(page, path, heading, line, way, home) {
  await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, path);
  await page.locator('main h1').filter({ hasText: heading }).waitFor();
  const words = await page.locator('main').innerText();
  await page.getByRole('link', { name: way, exact: true }).click();
  const at = await page.evaluate(() => location.pathname);
  if (!at.endsWith('/v2/')) await page.evaluate(() => { history.pushState(null, '', '/v2/'); dispatchEvent(new PopStateEvent('popstate')); });
  await page.locator('main h1').filter({ hasText: home }).waitFor();
  assert.match(words, line, `${path}: the words in main`);
  assert.ok(at.endsWith('/v2/'), `${path}: "${way}" pressed, and the page is at ${at}, not the mount`);
}

/** colored counts the pixels of the house's picture that are not gray: lit light, as a person sees it. */
async function colored(page) {
  const png = (await within(page, 'the house picture\'s screenshot', page.locator('canvas[role="img"]').screenshot({ timeout: 0 }))).toString('base64');
  // Bounded at the caller (WP20 review 3, S1): a decode that neither loads nor errs fails, named.
  return within(page, 'the house picture\'s screenshot decoded and counted in the page', page.evaluate(async (src) => {
    const img = new Image();
    await new Promise((ok, fail) => { img.onload = ok; img.onerror = () => fail(new Error('the picture\'s screenshot did not decode')); img.src = 'data:image/png;base64,' + src; });
    const c = new OffscreenCanvas(img.width, img.height);
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, img.width, img.height).data;
    let n = 0;
    for (let k = 0; k < d.length; k += 4) if (Math.max(d[k], d[k + 1], d[k + 2]) - Math.min(d[k], d[k + 1], d[k + 2]) > 40) n++;
    return n;
  }, png));
}

test('a try-on kept across screens; the server stopped and started again', { skip }, async () => {
  let gs = await startGlowstack(SMALL);
  const first = gs;
  const ctx = await browser.newContext(VIEWPORTS[0]);
  const link = await socketSwitch(ctx); // what the page sends on its socket
  const plans = await planBlobs(ctx); // the plan drawing's blobs, whose abort is allowed below
  try {
    const page = await ctx.newPage();
    const seen = watch(page); // the page's own errors, read at the end
    // The reconnecting bar (ConnectionBar: the phone's column has one, a sheet another).
    const connBar = page.locator('[role="status"][data-shell]').first();
    const sent = [];
    page.on('request', (r) => { if (r.method() !== 'GET') sent.push(new URL(r.url()).pathname); });
    // Put one look on: a step on the session's undo list (a phone shows no Undo of it: FX11).
    await goto(page, gs.url + '/v2/try?look=warm-white&on=porch', { waitUntil: 'load' });
    await live(page);
    await page.getByRole('button', { name: /^Porch/ }).waitFor();
    await reach(page, () => page.getByRole('button', { name: /^Put on (the house|\(practice\))$/ }).click({ timeout: 2_000 }), tonight);
    // The card's brightness: a control that changes the lights, read below while the server is gone.
    const strip = page.getByRole('slider', { name: /^Brightness of Warm white/ }).first();
    await strip.waitFor();
    await page.waitForFunction(() => window.glowstack.mine()?.undo_step);
    assert.equal(await page.getByRole('button', { name: /^(Undo|Redo|Undone|Redone)\b/ }).count(), 0, 'no Undo on the phone');

    // Try another on, leave it for Tonight: the cool bar keeps it, and brings it back.
    await goto(page, gs.url + '/v2/try?look=candy-stripes&on=shed', { waitUntil: 'load' });
    await page.getByRole('button', { name: /^Shed/ }).waitFor();
    await page.getByRole('button', { name: 'Leave, and drop the try-on' }).waitFor();
    await leave(page, () => page.goBack()); // to Tonight, keeping the try-on
    const bar = page.getByRole('link', { name: /^Trying on Candy stripes/ });
    await bar.waitFor();
    await reach(page, () => bar.click({ timeout: 2_000 }), /\/try$/);
    await page.getByRole('button', { name: /^Candy stripes/ }).waitFor();
    await leave(page, () => page.goBack());
    await page.waitForURL((u) => u.pathname.endsWith('/v2/'));
    await strip.waitFor();
    // The frame applied last is drawn (houseDrawn.mjs), whether its render came before this look or comes
    // after: the screenshot is of a frame drawn with its colors.
    await page.waitForFunction(appliedDrawnInPage, null, { timeout: 30_000 });
    const lit = await colored(page);
    assert.ok(lit > 20, `the house is lit in color: ${lit} pixels`);
    await page.evaluate(() => { window.__sameDocument = true; });

    // The shells' widths and Tonight's gap, as drawn (the deleted shells and Tonight cases; review
    // 4, finding 4): the phone is a centered column at most 480 px wide, and the favorites start at
    // least 16 px below the last card (read below, on a screen too short for the favorites to be
    // pushed down: one card here leaves room). Read once the layout holds still for two frames in a row.
    const column = () => page.locator('[data-column]').evaluate((c) => { const r = c.getBoundingClientRect(); return { width: Math.round(r.width), left: Math.round(r.left) }; });
    const gap = () => within(page, 'the gap above Favorites settling (a frame drawn, at most 600)', page.evaluate(async () => {
      const read = () => {
        // At the page's end, where the favorites (pinned above the tab bar, FX1c, PT8) meet the last card.
        window.scrollTo(0, document.scrollingElement.scrollHeight);
        const looks = [...document.querySelectorAll('main [data-look]')];
        const favs = document.querySelector('main section[aria-label="Favorites"] [role="group"], main section[aria-label="Looks"] [role="group"]');
        return looks.length && favs ? favs.getBoundingClientRect().top - looks.at(-1).getBoundingClientRect().bottom : null;
      };
      // Bounded (WP20 review 2, M3): a layout still moving after 600 frames fails, named.
      for (let was = read(), n = 0; ; n++) {
        if (n === 600) throw new Error(`the gap above Favorites still moving after 600 frames (${was})`);
        await new Promise((ok) => requestAnimationFrame(ok));
        const now = read();
        if (now === was) return now;
        was = now;
      }
    }));
    assert.deepEqual(await column(), { width: 390, left: 0 }, '390 px: the column is the window');
    // and at the deleted case's widths: 320, 768 and 899 px.
    for (const width of [320, 768, 899]) {
      await page.setViewportSize({ width, height: VIEWPORTS[0].viewport.height });
      await page.locator('[data-shell="phone"]').first().waitFor();
      assert.deepEqual(await column(), { width: Math.min(width, 480), left: Math.round((width - Math.min(width, 480)) / 2) }, `${width} px: the column is at most 480 px, centered`);
      // The phone's one navigation landmark, by its name (the deleted case's "is the phone", which loaded
      // the page at each width). A width inside the phone's range renders nothing again by itself, so
      // it is read as resized, then the current tab is tapped, as a person may: the app goes where it is
      // (navigate replaces the entry) and draws the shell again at this width. The press commits before it returns.
      const tabs = page.getByRole('navigation', { name: 'Tabs' });
      assert.equal(await tabs.count(), 1, `${width} px: one navigation named Tabs`);
      // Where the page is in its history: the entries, and this entry's place (a push after a Back replaces the
      // forward entry, so the count alone can stay the same; the router numbers each entry it makes).
      const entry = () => page.evaluate(() => [history.length, history.state?.glowstack?.idx]);
      const entries = await entry();
      await tabs.getByRole('link', { name: 'Tonight', exact: true }).click();
      assert.equal(await tabs.count(), 1, `${width} px: one navigation named Tabs, drawn again at this width`);
      // A tap on the current tab adds no entry to the history (the deleted shells case; router.ts replaces it).
      assert.deepEqual(await entry(), entries, `${width} px: the current tab tapped, and the history moved on ([entries, this entry's place])`);
    }

    // The window widened to a desk's once, and back: the desktop's screens are fetched while the server answers.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('[data-shell="desktop"]').first().waitFor();
    // At a desk, on a Workshop page: the top bar and no tab bar; the skip link is the first Tab stop, on
    // screen while it has the keyboard, and Enter puts the keyboard on the screen; the last button leads
    // home, 156 px at the right edge (real Tab order and flex layout).
    // (the desk's top bar has no way there: moved as Forward would move it, in the same document)
    await page.evaluate(() => { history.pushState(null, '', 'workshop'); dispatchEvent(new PopStateEvent('popstate')); });
    // The Workshop at a desk opens on Health (W4).
    await page.locator('main h1').filter({ hasText: 'Health' }).waitFor();
    assert.equal(await page.getByRole('banner').count(), 1);
    assert.equal(await page.getByRole('navigation', { name: 'Tabs' }).count(), 0);
    // The brand's name shows from 1280 px (the deleted shells case): 1440 here, 1280, 1279 and 900 below.
    const brand = page.getByRole('banner').getByText('Glowstack', { exact: true });
    assert.ok((await brand.count()) === 1 && (await brand.isVisible()), '1440 px: the brand\'s name shows');
    await page.evaluate(() => { document.activeElement?.blur(); window.getSelection()?.removeAllRanges(); });
    await page.keyboard.press('Tab');
    const skipLink = page.getByRole('link', { name: 'Skip to the screen' });
    assert.equal(await skipLink.evaluate((a) => a === document.activeElement), true, 'the skip link is the first Tab stop');
    assert.ok((await skipLink.boundingBox()).y >= 0, 'and it is on screen while it has the keyboard');
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Health', 'Enter puts the keyboard on the screen (its heading: the Workshop opens on Health, W4)');
    const last = page.getByRole('link', { name: 'The house' });
    assert.equal(await last.count(), 1, 'the last button leads home from a Workshop page');
    const lb = await last.boundingBox();
    assert.deepEqual([Math.round(lb.width), Math.round(lb.height), Math.round(lb.x + lb.width)], [156, 36, 1420], 'the last button is 156 px, at the right edge');
    await leave(page, () => page.goBack());
    await page.waitForURL((u) => u.pathname.endsWith('/v2/'));
    // A page that is not there, at a desk: its words in main, and its way back works (the deleted not-found case).
    await wayBack(page, 'nope/at/all', 'There’s no page here', /no page at “\/nope\/at\/all”/, 'Go to the studio', 'Studio');
    // and at the deleted case's widths: the mark alone at 900 and 1279 px, the name from 1280.
    for (const [width, word] of [[1280, true], [1279, false], [900, false]]) {
      await page.setViewportSize({ width, height: 900 });
      await page.locator('[data-shell="desktop"]').first().waitFor();
      await page.getByRole('banner').waitFor();
      assert.ok((await brand.count()) === 1 && (await brand.isVisible()) === word, `${width} px: ${word ? 'the brand\'s name shows' : 'the mark alone, no name'}`);
    }
    await page.setViewportSize(VIEWPORTS[0].viewport);
    await page.locator('[data-shell="phone"]').first().waitFor();
    // On the phone: a place that is not there, and a desk job (the deleted not-found and desk-job cases).
    await wayBack(page, 'place/no-such-place', 'There’s no such place', /“no-such-place” isn’t a place on this house/, 'Go to Tonight', 'Tonight');
    await wayBack(page, 'shows/1', 'Show editor', /This is done at a desk\./, 'Back to Tonight', 'Tonight');
    await strip.waitFor();
    assert.equal(await connBar.innerText(), '', 'the reconnecting bar says nothing while connected');

    // Stopped: the house grays, the bar says so, and a control that changes the lights cannot be used.
    await gs.kill();
    await page.getByText('Reconnecting to Glowstack…', { exact: false }).first().waitFor({ timeout: 15_000 });
    // In full: when the house was as shown (this page has had it), and the phone's words for why.
    assert.match(await connBar.innerText(), /^Reconnecting to Glowstack…\s+This is how the house looked at \d{1,2}:\d\d [ap]m\.\s+Nothing can be changed from this phone until it is back\.$/, 'the bar while the server is gone');
    await page.waitForSelector('[data-house][data-link="lost"]');
    assert.equal(await strip.isDisabled(), true, 'the brightness is off while the server is gone');
    // and says why: the gate's reason, linked to it
    const why = await strip.getAttribute('aria-describedby');
    assert.ok(why, 'the reason is linked to the brightness');
    assert.match(await page.locator(`[id="${why}"]`).innerText(), /Reconnecting to Glowstack…/);
    // The house is frozen and painted gray, and says when it was as shown.
    assert.equal(await colored(page), 0, 'nothing but gray while the server is gone');
    assert.match(await page.locator('canvas[role="img"]').getAttribute('aria-label'), /As it looked at \d{1,2}:\d\d [ap]m\./);
    // The screen is stale; the tabs are never disabled.
    assert.equal(await page.locator('[data-stale]').count(), 1, 'the screen takes the stale treatment');
    // and its words step down a level, as the cascade gives them (kitcss.test.ts read the rule; the
    // deleted sheet case read the color): the gate's own color, and --t1 and --t2 inside it.
    const stepped = await page.evaluate(() => {
      const gate = document.querySelector('[data-gate][data-stale]');
      const as = (where, value) => { const p = document.createElement('span'); p.style.color = value; where.append(p); const c = getComputedStyle(p).color; p.remove(); return c; };
      return { gate: getComputedStyle(gate).color, t1: as(gate, 'var(--t1)'), t2: as(gate, 'var(--t2)'), step1: as(document.body, 'var(--step-t1)'), step2: as(document.body, 'var(--step-t2)') };
    });
    assert.deepEqual([stepped.gate, stepped.t1, stepped.t2], [stepped.step1, stepped.step1, stepped.step2], 'a stale screen\'s words step down: its color and --t1 are --step-t1, --t2 is --step-t2');
    assert.equal(await page.getByRole('link', { name: 'Looks', exact: true }).last().getAttribute('aria-disabled'), null, 'a tab is never disabled');
    // The bar stays in view on a screen scrolled down (its ancestors leave sticky to work), in each
    // shell: the desktop's chain of ancestors is its own (an overflow planted there was red only there).
    for (const width of [390, 1440]) {
      if (width < 900) await page.setViewportSize({ width, height: 500 });
      // Widened, a touch laptop's window on its 1440 x 900 screen. Playwright makes a resized window's screen the
      // window, and a touch screen 500 px high is a phone's at any width (decision 6, app/shell.ts; tryon.test.mjs's
      // C1 reads that), so the screen is set with the window here.
      else await (await ctx.newCDPSession(page)).send('Emulation.setDeviceMetricsOverride', { width, height: 500, deviceScaleFactor: 0, mobile: false, screenWidth: 1440, screenHeight: 900 });
      await page.locator(`[data-shell="${width < 900 ? 'phone' : 'desktop'}"]`).first().waitFor();
      if (width < 900) {
        // Taller than the window, so nothing but the favorites' own room is between them and the last card.
        assert.ok(await page.evaluate(() => document.scrollingElement.scrollHeight > innerHeight), 'Tonight is taller than 500 px');
        const below = await gap();
        assert.ok(below !== null && below >= 16, `the favorites start ${below} px below the last card, not 16 or more`);
      }
      await page.evaluate(() => window.scrollTo(0, 400));
      assert.ok(await page.evaluate(() => scrollY > 0), `${width} px: the screen scrolled`);
      const top = await page.getByRole('status').filter({ hasText: 'Reconnecting' }).first().boundingBox();
      if (width < 900) assert.ok(top.y >= 0 && top.y < 20, `${width} px: the bar is at the top of the window after scrolling (${top.y})`);
      else {
        // The desk is laid out to the window (D1a, WP8): the bar sits under the top bar, both in view, the window's
        // short 500 px scrolling the page only by what it lacks of the studio's 520.
        const bar = await page.locator('header').first().boundingBox();
        assert.ok(bar.y + bar.height > 0 && top.y >= bar.y + bar.height - 1 && top.y + top.height <= 500, `${width} px: the bar is under the top bar, in view (${top.y}; the top bar ends at ${bar.y + bar.height})`);
      }
      await page.evaluate(() => window.scrollTo(0, 0));
    }
    await page.setViewportSize(VIEWPORTS[0].viewport);
    await page.locator('[data-shell="phone"]').first().waitFor();
    // Moving between screens still works, a screen loaded after the first paint included: it was
    // fetched while the server answered, so opening it now does not wait on one that cannot.
    await reach(page, () => page.getByRole('link', { name: 'Looks', exact: true }).last().click({ timeout: 2_000 }), /\/looks$/, { needsLive: false });
    await page.locator('main h1').filter({ hasText: 'Looks' }).waitFor();
    await reach(page, () => page.getByRole('link', { name: 'Tonight' }).last().click({ timeout: 2_000 }), tonight, { needsLive: false });

    // The house on screen as the server comes back, held by its canvas: each shell, and each
    // screen opened, draws a stage of its own, so the house first drawn is not this one. Its counts
    // while lost are what "drawn again" is measured from (another house's count, compared, failed
    // whenever that one had happened to draw more often).
    await page.waitForFunction(() => !!window.glowstack.house()?.stats());
    const whenLost = await page.evaluate(() => {
      window.__lostCanvas = document.querySelector('canvas[role="img"]');
      const s = window.glowstack.house().stats();
      return { renders: s.renders, applied: s.framesApplied };
    });

    // Started again: the restart's lines.
    const said = link.sent.length;
    const posted = sent.length;
    // It comes back serving as many screens as it can (the deleted socket case): the page's tries
    // are held off while sixteen other screens take every place, then let through. The bar says so
    // in the server's words; one screen leaves, and this one gets in on its next try.
    await link.down();
    gs = await startGlowstack(SMALL, { data: first.data, addr: new URL(first.url).host });
    const others = [];
    try {
      for (let i = 0; i < 16; i++) {
        const s = await (await fetch(gs.url + '/api/ui/v1/sessions', { method: 'POST', body: JSON.stringify({ device: 'desktop', name: '' }) })).json();
        const ws = new WebSocket(gs.url.replace('http', 'ws') + '/api/ui/v1/ws?session=' + s.session);
        await within(null, `another session's socket ${i + 1}: its first message`, new Promise((ok, fail) => { ws.onmessage = ok; ws.onerror = () => fail(new Error(`another session's socket ${i + 1} failed`)); ws.onclose = () => fail(new Error(`another session's socket ${i + 1} closed first`)); }));
        others.push(ws);
      }
      link.up();
      await page.evaluate(() => dispatchEvent(new Event('online'))); // try now rather than at the end of the wait
      // The refusal arrives as the gate's reason under a card's brightness (LightsGate), the same words.
      await page.waitForFunction(() => {
        const b = [...document.querySelectorAll('input[type="range"]')].find((x) => /^Brightness of Warm white/.test(x.getAttribute('aria-label') ?? ''));
        const id = b?.getAttribute('aria-describedby');
        return !!id && /already open on 16 screens/.test(document.getElementById(id)?.textContent ?? '');
      }, null, { timeout: 15_000 });
      assert.match(await connBar.innerText(), /^Reconnecting to Glowstack…\s+This is how the house looked at \d{1,2}:\d\d [ap]m\.\s+Glowstack is already open on 16 screens, the most it serves at once\. Close it on another screen; this one keeps trying\.$/, 'the bar at the server\'s limit of screens');
      assert.equal(await page.locator('[data-gate]').first().getAttribute('data-live'), 'false', 'controls stay off');
      others.pop().close();
      await page.evaluate(() => dispatchEvent(new Event('online'))); // and again, now that a place is free
      await live(page, 40_000);
    } finally {
      for (const ws of others) ws.close();
    }
    // In color again, drawn again, without a reload, and nothing stale.
    await page.waitForFunction((n) => {
      const s = window.glowstack.house()?.stats();
      return document.querySelector('canvas[role="img"]') === window.__lostCanvas && !!s && s.renders > n.renders && s.framesApplied > n.applied;
    }, whenLost, { timeout: 30_000 });
    await page.waitForFunction(() => !document.querySelector('[data-stale]'));
    // The bar reads the same link as the stale mark, in the same render: gone with it.
    assert.equal(await connBar.innerText(), '', 'the reconnecting bar is gone once the link is back');
    assert.equal(await page.evaluate(() => window.__sameDocument), true, 'no reload');
    // A phone has no Undo (FX11): nothing says what a restart took from it.
    assert.equal(await page.getByRole('button', { name: /^(Undo|Redo|Nothing to undo)/ }).count(), 0, 'no Undo after the restart');
    // The look that was put on is still on (the stack survives a restart); the try-on does not.
    await page.getByText('Warm white on Porch').waitFor();
    assert.equal(await page.getByRole('link', { name: /^Trying on/ }).count(), 0);
    await page.getByText('Your try-on of Candy stripes was lost', { exact: false }).waitFor({ timeout: 10_000 });
    // In color again, not gray: gray is 0 colored pixels (asserted while the server was gone). What is lit after the
    // restart is Warm white on Porch alone (the try-on is lost), one strip, whose dots cover fewer pixels the smaller
    // Tonight fits its picture (FX1b, P8): 15 at 390 by 210 (the phone's key keeping two rows' room, 7957a22f), 26 at
    // 390 by 254 (main at af2847b4). HS review 2's landing run failed the fixed 20 here at 15, the house in color.
    let again = 0;
    await until(async () => (again = await colored(page)) >= 10, 'the house is in color again').catch((e) => {
      throw new Error(`${e.message}: ${again} colored pixels, wanted 10`);
    });
    // On the way back the page asked for its session, said what it watches and pinged; nothing that changes the lights.
    assert.deepEqual(sent.slice(posted).filter((u) => !u.endsWith('/api/ui/v1/sessions')), [], 'nothing posted');
    assert.deepEqual([...new Set(link.sent.slice(said).map((m) => m.type))].filter((t) => !['watch', 'ack', 'ping'].includes(t)), [], 'nothing on the socket either');
    // The page's own errors (the deleted socket case's): none but its socket's, the requests the
    // stopped server refused (thumbnails, the session, the icon), each an ordinary network failure,
    // and the plan drawing's own blob, by its URL (planBlobs): HouseStage's svgImage revokes it once the
    // image is decoded, and Chrome reports that request aborted when the revoke comes before its own bookkeeping.
    const refused = (e) => / net::ERR_CONNECTION_REFUSED$/.test(e) || e === 'console: Failed to load resource: net::ERR_CONNECTION_REFUSED';
    assert.ok(plans.size > 0, 'the page drew its plan from a blob, whose abort alone is allowed');
    const revoked = (e) => planAborted(e, plans);
    assert.deepEqual(seen.errors.filter((e) => !refused(e) && !revoked(e) && !/websocket|ws\?session/i.test(e)), [], 'no error of the page\'s own');
  } finally {
    await ctx.close();
    await gs.stop();
    await first.stop();
  }
});
