// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The routes, the two shells and the gate (slice F4a): every path in the
// route table answers in both shells with its own heading and title; the
// router moves without reloading, under a proxy's prefix too, and puts
// focus on the new screen; Back, Escape and the down arrow close a sheet;
// losing the link shows "Reconnecting…" and leaves the tabs live.
import { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { chrome, ownServers, playwright, prefixed, socketSwitch, startGlowstack, watch } from './harness.mjs';

// Its tests share the browser, each with a server of its own: they run side by side.
describe('the shells', { concurrency: 16 }, () => {
  const pw = playwright();
  const skip = pw ? false : 'PLAYWRIGHT is not set';

  const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
  const DESK = { viewport: { width: 1440, height: 900 } };

  // Each test has a server of its own, with a proxy under /prefix (gs.px): they run side by side.
  const { gs, test } = ownServers(async () => prefixed(await startGlowstack()));
  let browser, site;
  before(async () => {
    if (skip) return;
    browser = await chrome(pw);
    // the site's document, the same on every server of this site
    const one = await startGlowstack();
    site = await (await fetch(one.url + '/api/ui/v1/site')).json();
    await one.stop();
  });
  after(async () => {
    await browser?.close();
  });

  // The longest place name on the large site: a real id, so the
  // page that looks it up finds it.
  const longest = () => site.places.reduce((a, p) => (p.name.length > a.name.length ? p : a));

  async function open(options, path, { base = gs.url } = {}) {
    const ctx = await browser.newContext(options);
    const link = await socketSwitch(ctx);
    const page = await ctx.newPage();
    const seen = watch(page);
    await page.goto(`${base}/v2/${path}`, { waitUntil: 'load' });
    return { ctx, page, seen, link };
  }

  // Every way a shell draws a page, in both shells: its heading and title are the route's (the
  // sweep's title and heading checks, from the app's route table, on every route at every width), it
  // loads with no error, no rest font and no sideways scroll (the sweep's), its links lead only to
  // built screens (the sweep's; Tonight with nothing on is the house file's dark first load), and the
  // screen and any open sheet are inside the gate, which opens (the sweep's). The document title not
  // set, a heading changed, the phone's screen outside the gate: red there and here (F4c.2, 22 to 24).

  test('the phone has its tab bar; the desktop its top bar and a skip link', { skip }, async () => {
    const phone = await open(PHONE, '');
    try {
      const tabs = phone.page.getByRole('navigation', { name: 'Tabs' });
      assert.deepEqual(await tabs.getByRole('link').allInnerTexts(), ['Tonight', 'Looks']);
      assert.equal(await tabs.getByRole('link', { name: 'Tonight' }).getAttribute('aria-current'), 'page');
      assert.equal(await phone.page.getByRole('main').count(), 1);
      assert.equal(await phone.page.getByRole('banner').count(), 0);
      // The bar sits at the bottom of the window, and the labels on its solid part.
      const bar = await tabs.boundingBox();
      assert.ok(Math.abs(bar.y + bar.height - 844) < 1, `the tab bar ends at the bottom (${bar.y + bar.height})`);
      assert.ok(Math.abs(bar.height - 80) < 1, `the tab bar is 80 px tall, as ui.css draws it (${bar.height})`);
      const tab = await tabs.getByRole('link', { name: 'Tonight' }).boundingBox();
      assert.deepEqual([Math.round(tab.width), Math.round(tab.height), Math.round(tab.y)], [96, 50, 771], 'tabs as the mockup places them');
      // A tap on the tab you are on goes nowhere new: Back is never pressed for nothing.
      const before = await phone.page.evaluate(() => history.length);
      await tabs.getByRole('link', { name: 'Tonight' }).click();
      await tabs.getByRole('link', { name: 'Tonight' }).click();
      assert.equal(await phone.page.evaluate(() => history.length), before, 'no history entry for the current tab');
    } finally {
      await phone.ctx.close();
    }
    const task = await open(PHONE, 'look/1');
    try {
      assert.equal(await task.page.getByRole('navigation').count(), 0, 'a task screen has the column to itself');
      assert.equal(await task.page.getByRole('button', { name: 'Close' }).count(), 1);
    } finally {
      await task.ctx.close();
    }
    const desk = await open(DESK, 'workshop');
    try {
      await desk.page.locator('main h1').waitFor(); // the desktop shell loads lazily
      assert.equal(await desk.page.getByRole('banner').count(), 1);
      assert.equal(await desk.page.getByRole('navigation').count(), 0);
      await desk.page.keyboard.press('Tab');
      const skipLink = desk.page.getByRole('link', { name: 'Skip to the screen' });
      assert.equal(await skipLink.evaluate((a) => a === document.activeElement), true, 'the skip link is the first Tab stop');
      const box = await skipLink.boundingBox();
      assert.ok(box.y >= 0, 'and it is on screen while it has the keyboard');
      await desk.page.keyboard.press('Enter');
      assert.equal(await desk.page.evaluate(() => document.activeElement?.textContent), 'Workshop', 'Enter puts the keyboard on the screen');
      const last = desk.page.getByRole('link', { name: 'The house' });
      assert.equal(await last.count(), 1, 'the last button leads home from a Workshop page');
      const box2 = await last.boundingBox();
      assert.deepEqual([Math.round(box2.width), Math.round(box2.height), Math.round(box2.x + box2.width)], [156, 36, 1420], 'the last button is 156 px, at the right edge');
    } finally {
      await desk.ctx.close();
    }
  });

  // Widths: a centered phone column at most 480 px to 899 px, the desktop from 900, its brand's name
  // from 1280: shell.test.ts holds the 900 px switch, tools/kitcss.test.ts the column and the name's
  // media query. A 520 px column, and the name hidden to 1439 px, were red there and here.

  // ?shell= for the session (read, kept across moves and a reload, forgotten by auto) is
  // shell.test.ts's (readOverride, keepOverride): each planted defect was red there.

  test('the tabs move without a reload, under a prefix, and put focus on the new screen', { skip }, async () => {
    const { ctx, page, seen } = await open(PHONE, '', { base: gs.px.url + '/prefix' });
    try {
      await page.locator('main h1').waitFor();
      await page.evaluate(() => (window.__stayed = true));
      await page.getByRole('link', { name: 'Looks', exact: true }).click();
      await page.waitForURL(gs.px.url + '/prefix/v2/looks');
      assert.equal(await page.evaluate(() => window.__stayed), true, 'no reload');
      assert.equal(await page.title(), 'Looks · Glowstack');
      assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Looks', 'focus is on the new heading');
      assert.equal(await page.getByRole('link', { name: 'Looks', exact: true }).getAttribute('aria-current'), 'page');
      await page.goBack();
      await page.waitForURL(gs.px.url + '/prefix/v2/');
      assert.equal(await page.title(), 'Tonight · Glowstack');
      assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Tonight');
      await page.goForward();
      await page.waitForURL(gs.px.url + '/prefix/v2/looks');
      assert.deepEqual(seen.requests.filter((u) => !u.startsWith(gs.px.url + '/prefix/')), [], 'every request stays under the prefix');
      assert.deepEqual(seen.errors, []);
    } finally {
      await ctx.close();
    }
  });

  test('Back, Escape and the down arrow close a sheet', { skip }, async () => {
    const { ctx, page } = await open(PHONE, '');
    try {
      await page.locator('main h1').waitFor();
      // Nothing links to the Dimmers sheet yet (P4b builds it), so the test
      // moves the way the router's own links do: a history entry one deeper.
      const push = (path) =>
        page.evaluate((p) => {
          history.pushState({ glowstack: { idx: (history.state?.glowstack?.idx ?? 0) + 1, scroll: 0 } }, '', p);
          dispatchEvent(new PopStateEvent('popstate'));
        }, path);
      await push('dimmers');
      const sheet = page.locator('dialog[open]');
      await sheet.waitFor();
      assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Dimmers', 'focus is on the sheet');
      assert.equal(await page.locator('main h1').innerText(), 'Tonight', 'the screen stays under it');
      await page.goBack();
      await page.waitForURL('**/v2/');
      assert.equal(await sheet.count(), 0, 'Back closed it');

      await push('dimmers');
      await sheet.waitFor();
      await page.keyboard.press('Escape');
      await page.waitForURL('**/v2/');
      assert.equal(await sheet.count(), 0, 'Escape closed it');

      await push('dimmers');
      await sheet.waitFor();
      await page.getByRole('button', { name: 'Close' }).click();
      await page.waitForURL('**/v2/');
      assert.equal(await sheet.count(), 0, 'the down arrow closed it');

      // The browser may close a dialog itself, with no cancel event; the route follows.
      await push('dimmers');
      await sheet.waitFor();
      await page.evaluate(() => document.querySelector('dialog[open]').close());
      await page.waitForURL('**/v2/');
      assert.equal(await page.locator('dialog').count(), 0, 'a dialog the browser closed closes the route');
    } finally {
      await ctx.close();
    }
  });

  test('a sheet or task screen opened from a link closes to its parent', { skip }, async () => {
    const { ctx, page } = await open(PHONE, `place/${encodeURIComponent(longest().id)}`);
    try {
      await page.locator('dialog[open]').waitFor();
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Close', 'Tab reaches the down arrow');
      await page.keyboard.press('Enter');
      await page.waitForURL('**/v2/');
      assert.equal(await page.locator('dialog[open]').count(), 0);
      assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Tonight', 'focus goes to the screen');

      await page.goto(gs.url + '/v2/look/1/more');
      await page.getByRole('button', { name: 'Close' }).click();
      await page.waitForURL('**/v2/look/1');
      assert.equal(await page.locator('main h1').innerText(), 'Adjust');
    } finally {
      await ctx.close();
    }
  });

  // Which paths are no page, and which ids do not exist, are routes.test.ts's and check.test.ts's.
  // Here, the not-found screen as each shell draws it: each of NotFound's branches (an unknown path,
  // a place, a view), its title, and each shell's way back, once.
  test('not found: an unknown path, a place that does not exist, a view with no name', { skip }, async () => {
    const cases = [
      [PHONE, 'Go to Tonight', 'nope/at/all', 'There’s no page here', /no page at “\/nope\/at\/all”/],
      [DESK, 'Go to the studio', 'place/no-such-place', 'There’s no such place', /“no-such-place” isn’t a place on this house/],
      [PHONE, 'Go to Tonight', 'workshop/views/lens', 'There’s no such view', /no view called “lens”/],
      // A strip that does not exist, and a view named what every object has ("constructor"),
      // are check.test.ts's; the screen draws them as it draws the place and the view.
    ];
    for (const [options, way, path, title, line] of cases) {
      const { ctx, page, seen } = await open(options, path);
      try {
        await page.getByRole('heading', { level: 1, name: title }).waitFor();
        assert.match(await page.locator('main').innerText(), line);
        assert.equal(await page.title(), 'Not found · Glowstack');
        await page.getByRole('link', { name: way }).click();
        await page.waitForURL('**/v2/');
        assert.deepEqual(seen.errors, []);
      } finally {
        await ctx.close();
      }
    }
  });

  // Which pages are desk jobs is the route table's (routes.test.ts): every one draws the one DeskJob.
  test('a desk job on the phone says so and leads back to Tonight', { skip }, async () => {
    for (const [path, title] of [['shows/1', 'Show editor']]) {
      const { ctx, page } = await open(PHONE, path);
      try {
        await page.getByRole('heading', { level: 1, name: title }).waitFor();
        assert.match(await page.locator('main').innerText(), /This is done at a desk\./);
        await page.getByRole('link', { name: 'Back to Tonight' }).click();
        await page.waitForURL('**/v2/');
      } finally {
        await ctx.close();
      }
    }
  });

  test('losing the link: "Reconnecting…", the screen goes stale, the tabs stay live, nothing is sent on recovery', { skip }, async () => {
    const { ctx, page, link } = await open(PHONE, '');
    try {
      await page.locator('main h1').waitFor();
      const bar = page.getByRole('status');
      await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true');
      assert.equal(await bar.innerText(), '', 'nothing to say while connected');
      await link.down();
      await bar.filter({ hasText: 'Reconnecting to Glowstack…' }).waitFor();
      assert.match(await bar.innerText(), /Nothing can be changed from this phone until it is back\./);
      assert.equal(await page.locator('[data-stale]').count(), 1, 'the screen takes the stale treatment');
      assert.equal(await page.locator('[data-gate]').first().getAttribute('data-live'), 'false', 'controls that change the lights are off');
      const looks = page.getByRole('link', { name: 'Looks', exact: true });
      assert.equal(await looks.getAttribute('aria-disabled'), null, 'a tab is never disabled');
      await looks.click();
      await page.waitForURL('**/v2/looks');
      const before = link.sent.length;
      const posts = [];
      page.on('request', (r) => { if (r.method() !== 'GET') posts.push(r.url()); });
      link.up();
      await page.evaluate(() => dispatchEvent(new Event('online'))); // try now rather than at the end of the wait
      // back: the bar says nothing, the gate is open and nothing is stale, in one look at the page. Asked one
      // at a time they are about different moments: on a machine busy enough for a pong to take 4.5 s the link
      // is lost again between them, which is the gate at work. A screen left stale never passes.
      await page.waitForFunction(() => document.querySelector('[role=status]')?.textContent === ''
        && document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true' && !document.querySelector('[data-stale]'));
      // On the way back the page asks for its session, says what it
      // watches and pings to see the link is live; nothing that changes the
      // lights.
      assert.deepEqual(posts.filter((u) => !u.endsWith('/api/ui/v1/sessions')), []);
      assert.deepEqual([...new Set(link.sent.slice(before).map((m) => m.type))].filter((t) => !['watch', 'ack', 'ping'].includes(t)), []);
    } finally {
      await ctx.close();
    }
  });

  test('a sheet is inside the gate: with the server gone it says so and goes stale', { skip }, async () => {
    const { ctx, page, link } = await open(PHONE, 'dimmers');
    try {
      const sheet = page.locator('dialog[open]');
      await sheet.waitFor();
      await page.waitForFunction(() => document.querySelector('dialog[open] [data-gate]')?.getAttribute('data-live') === 'true');
      const title = sheet.locator('h2');
      const color = () => title.evaluate((h) => getComputedStyle(h).color);
      assert.equal(await color(), 'rgb(244, 238, 230)', '--t1 while connected');
      await link.down();
      const line = sheet.getByRole('status').filter({ hasText: 'Reconnecting to Glowstack…' });
      await line.waitFor();
      assert.ok(await line.isVisible(), 'the line is in the sheet, above the backdrop');
      assert.match(await line.innerText(), /This is how the house looked at \d{1,2}:\d\d [ap]m\. Nothing can be changed from this phone until it is back\./);
      assert.equal(await sheet.locator('[data-gate]').getAttribute('data-live'), 'false');
      assert.equal(await color(), 'rgb(181, 171, 158)', 'the sheet steps down to --step-t1');
    } finally {
      await ctx.close();
    }
  });

  test('the reconnecting bar stays in view on a scrolled screen', { skip }, async () => {
    for (const [options, path] of [[{ viewport: { width: 390, height: 500 }, hasTouch: true, isMobile: true }, ''], [{ viewport: { width: 1440, height: 500 } }, '']]) {
      const { ctx, page, link } = await open(options, path);
      try {
        await page.locator('main h1').waitFor();
        await link.down();
        const bar = page.getByRole('status').filter({ hasText: 'Reconnecting' });
        await bar.waitFor();
        await page.evaluate(() => window.scrollTo(0, 400));
        const box = await bar.boundingBox();
        assert.ok(box.y >= 0 && box.y < 20, `the bar is at the top of the window after scrolling (${box.y})`);
      } finally {
        await ctx.close();
      }
    }
  });

  // Reduced motion stills the sheet and the reconnecting mark: every transition and animation names a
  // motion token or is set to none under reduced motion (tools/style.ts, rule 4), and every motion
  // token is 0s then (tokens.test.ts). The sheet's slide written as 240ms was red here and there.

  // Nothing scrolls sideways at 130% and from 320 px: the sweep's check, on every route at
  // 320 (and every other width and edge), at 100% and 130%, the unknown path among them.

  // The desktop, the show editor, the Workshop, /kit and the house load only when used, and three.js
  // only in the house's chunk: tools/chunks.ts reads the build's chunk graph (run by first-load.ts), and
  // tools/style.ts holds that an import() runs only from a function. The desktop imported statically, an
  // import() run as App.tsx loads, the show editor imported by the desktop, and three.js imported by
  // HouseStage were each red there and here.
});
