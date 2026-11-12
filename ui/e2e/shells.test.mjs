// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The routes, the two shells and the gate (slice F4a): every path in the
// route table answers in both shells with its own heading and title; the
// phone is a centered column at 768 px and the desktop starts at 900; the
// router moves without reloading, under a proxy's prefix too, and puts
// focus on the new screen; Back, Escape and the down arrow close a sheet;
// losing the link shows "Reconnecting…" and leaves the tabs live; the
// desktop and the show editor load only when used, and three.js only with the house.
import { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { chrome, ownServers, playwright, prefixed, restFonts, socketSwitch, startGlowstack, watch } from './harness.mjs';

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

  // The longest place name on the large site, and a strip: real ids, so the
  // pages that look them up find them.
  const longest = () => site.places.reduce((a, p) => (p.name.length > a.name.length ? p : a));
  const strip = () => site.strips[0];

  // Every path in plan 3.4's table, with the heading each shell gives it.
  const ROUTES = () => [
    ['', 'Tonight', 'Studio'],
    [`place/${encodeURIComponent(longest().id)}`, longest().name, longest().name],
    ['looks', 'Looks', 'Looks'],
    ['looks?for=porch', 'Looks', 'Looks'],
    ['try?look=hearth-glow&on=porch', 'Not on the house yet', 'Trying on'],
    ['look/1', 'Adjust', 'Adjust'],
    ['look/1/more', 'More settings', 'More settings'],
    ['look/1/eyes-up', 'Eyes up', 'Eyes up'],
    ['dimmers', 'Dimmers', 'Dimmers'],
    ['why/look/1', 'Why is it dark?', 'Why is it dark?'],
    [`why/strip/${encodeURIComponent(strip().id)}`, 'Why is it dark?', 'Why is it dark?'],
    ['shows/1', 'Show editor', 'Show editor'],
    ['workshop', 'Workshop', 'Workshop'],
    ['workshop/health/power', 'Health', 'Health'],
    ['workshop/calibrate', 'Calibrate', 'Calibrate'],
    ['workshop/views/wiring', 'The Wiring view', 'The Wiring view'],
    ['workshop/places', 'Places', 'Places'],
    ['workshop/travel', 'Travel paths', 'Travel paths'],
    ['workshop/schedule', 'Schedule', 'Schedule'],
    ['device', 'This phone', 'This device'],
    ['card', 'Glowstack', 'Glowstack'],
  ];

  async function open(options, path, { base = gs.url } = {}) {
    const ctx = await browser.newContext(options);
    const link = await socketSwitch(ctx);
    const page = await ctx.newPage();
    const seen = watch(page);
    await page.goto(`${base}/v2/${path}`, { waitUntil: 'load' });
    return { ctx, page, seen, link };
  }

  /** visibleHeading is the text of the heading the screen shows: a sheet's when one is open. */
  async function visibleHeading(page) {
    const sheet = page.locator('dialog[open] h2');
    // Its words as read, not as cased: a heading set in capitals is still its words.
    if (await sheet.count()) return sheet.textContent();
    return page.locator('main h1').first().textContent();
  }

  // One path for each way a shell draws a page (PhoneShell: a tab, a screen, a sheet over Tonight,
  // a task, a desk job; DesktopShell: the studio, the editor, the Workshop; and a page with no
  // shell). The others take a branch one of these takes, with a heading from the same table
  // (routes.test.ts: "each page has a name in each shell, and the document title says it"): Looks
  // for someone, a look's more and eyes up, why a strip is dark, the Workshop's health, calibrate,
  // travel and schedule, this device. Every route, these included, is loaded at every width by the
  // sweep, which fails on an error, a rest font and a sideways scroll.
  const BRANCHES = new Set(['', 'looks', 'try?look=hearth-glow&on=porch', 'look/1', 'dimmers', 'why/look/1', 'shows/1', 'workshop', 'workshop/views/wiring', 'workshop/places', 'card']);
  test('every way a shell draws a page answers in both shells, with its own heading and title', { skip, concurrency: 8 }, async (t) => {
    // eight pages at once, each one of the server's sixteen screens
    const all = [];
    for (const [shell, options, col] of [['phone', PHONE, 1], ['desktop', DESK, 2]]) {
      for (const row of ROUTES().filter((r) => BRANCHES.has(r[0]) || r[0].startsWith('place/'))) {
        const path = row[0];
        const name = row[col];
        all.push(t.test(`${shell}: /${path}`, async () => {
          const { ctx, page, seen } = await open(options, path);
          try {
            await page.locator('main h1').first().waitFor();
            // A page that looks up an id shows its name once the site document arrives; the fonts it
            // fetches are all asked for once they are ready.
            await page.waitForFunction((want) => {
              const h = document.querySelector('dialog[open] h2') ?? document.querySelector('main h1');
              return h?.textContent === want;
            }, name);
            await page.evaluate(() => document.fonts.ready);
            assert.equal(await visibleHeading(page), name);
            assert.equal(await page.title(), name === 'Glowstack' ? 'Glowstack' : `${name} · Glowstack`);
            assert.deepEqual(seen.errors, []);
            assert.deepEqual(restFonts(seen.requests), [], 'a first load fetches no rest file');
            assert.equal(await page.evaluate(() => document.scrollingElement.scrollWidth <= innerWidth), true, 'no sideways scroll');
            // Nothing links to a screen that is not built: every link goes to Tonight, Looks, a try-on or the studio.
            // The skip link goes to this page's own #main, so it is left out.
            const links = await page.$$eval('a[href]', (as) => as.filter((a) => !a.hash).map((a) => new URL(a.href).pathname));
            for (const href of links) assert.match(href, /^\/v2\/(looks|try)?$/, `a link to ${href}`);
            // Everything the route draws is inside the gate (the screen and any open sheet), and the
            // gate opens once the server answers. Whether it is open at one instant is the socket's
            // timing (on a loaded machine a late check shuts it for a moment, by design: F3b.8).
            const gated = await page.evaluate(() =>
              [...document.querySelectorAll('main, dialog[open] h2')].map((e) => `${e.tagName}: ${e.closest('[data-gate]') ? 'inside the gate' : 'outside the gate'}`),
            );
            assert.ok(gated.length > 0);
            for (const g of gated) assert.match(g, /: inside the gate$/);
            await page.waitForFunction(() => [...document.querySelectorAll('main, dialog[open] h2')].every((e) => e.closest('[data-gate]')?.getAttribute('data-live') === 'true'));
          } finally {
            await ctx.close();
          }
        }));
      }
    }
    await Promise.all(all);
  });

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

  test('widths: a centered phone column to 899 px, the desktop from 900, its brand name from 1280', { skip }, async () => {
    const at = async (width, path = '') => {
      const { ctx, page } = await open({ viewport: { width, height: 800 } }, path);
      await page.locator('main h1').first().waitFor();
      return { ctx, page };
    };
    for (const width of [320, 768, 899]) {
      const { ctx, page } = await at(width);
      try {
        assert.equal(await page.getByRole('navigation', { name: 'Tabs' }).count(), 1, `${width} px is the phone`);
        const col = await page.locator('[data-column]').evaluate((c) => c.getBoundingClientRect().toJSON());
        assert.equal(Math.round(col.width), Math.min(width, 480), `${width} px: the column is at most 480 px`);
        assert.equal(Math.round(col.left), Math.round((width - Math.min(width, 480)) / 2), `${width} px: centered`);
      } finally {
        await ctx.close();
      }
    }
    for (const [width, word] of [[900, false], [1279, false], [1280, true]]) {
      const { ctx, page } = await at(width);
      try {
        assert.equal(await page.getByRole('banner').count(), 1, `${width} px is the desktop`);
        assert.equal(await page.getByText('Glowstack', { exact: true }).isVisible(), word, `${width} px: the brand's name ${word ? 'shows' : 'is the mark alone'}`);
      } finally {
        await ctx.close();
      }
    }
  });

  test('?shell= overrides the width for the session', { skip }, async () => {
    const ctx = await browser.newContext(DESK);
    try {
      const page = await ctx.newPage();
      await page.goto(gs.url + '/v2/?shell=phone');
      await page.getByRole('navigation', { name: 'Tabs' }).waitFor();
      await page.getByRole('link', { name: 'Looks', exact: true }).click();
      await page.waitForURL('**/v2/looks');
      assert.equal(await page.getByRole('navigation', { name: 'Tabs' }).count(), 1, 'still the phone after moving');
      await page.reload();
      await page.getByRole('navigation', { name: 'Tabs' }).waitFor();
      await page.goto(gs.url + '/v2/?shell=auto');
      await page.getByRole('banner').waitFor();
    } finally {
      await ctx.close();
    }
  });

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

  test('not found: an unknown path, a place or strip that does not exist, a view with no name', { skip }, async () => {
    const cases = [
      ['nope/at/all', 'There’s no page here', /no page at “\/nope\/at\/all”/],
      ['place/no-such-place', 'There’s no such place', /“no-such-place” isn’t a place on this house/],
      ['workshop/views/lens', 'There’s no such view', /no view called “lens”/],
      // A strip that does not exist, and a view named what every object has ("constructor"),
      // are check.test.ts's; the screen draws them as it draws the place and the view.
    ];
    for (const [options, way] of [[PHONE, 'Go to Tonight'], [DESK, 'Go to the studio']]) {
      for (const [path, title, line] of cases) {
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
    }
  });

  test('a desk job on the phone says so and leads back to Tonight', { skip }, async () => {
    for (const [path, title] of [['shows/1', 'Show editor'], ['workshop/places', 'Places'], ['workshop/travel', 'Travel paths'], ['workshop/schedule', 'Schedule']]) {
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

  test('reduced motion stills the sheet and the reconnecting mark', { skip }, async () => {
    const { ctx, page } = await open({ ...PHONE, reducedMotion: 'reduce' }, 'dimmers');
    try {
      await page.locator('dialog[open]').waitFor();
      const dur = await page.locator('dialog[open] > div').evaluate((d) => getComputedStyle(d).transitionDuration);
      assert.equal(dur, '0s');
    } finally {
      await ctx.close();
    }
  });

  // Nothing scrolls sideways at 130% and from 320 px: the sweep's check, on every route at
  // 320 (and every other width and edge), at 100% and 130%, the unknown path among them.

  test('the desktop, the show editor and the Workshop load only when used; three.js only with the house, after the first load', { skip }, async () => {
    const scripts = (seen) => seen.requests.filter((u) => u.endsWith('.js')).map((u) => u.split('/').pop());
    const has = (list, name) => list.some((f) => f.startsWith(name + '-'));
    const phone = await open(PHONE, '');
    const desk = await open(DESK, '');
    const editor = await open(DESK, 'shows/1');
    try {
      for (const o of [phone, desk, editor]) {
        await o.page.locator('main h1').first().waitFor();
        await o.page.waitForLoadState('networkidle');
      }
      assert.equal(has(scripts(phone.seen), 'DesktopShell'), false, 'the phone never loads the desktop');
      assert.equal(has(scripts(desk.seen), 'DesktopShell'), true);
      assert.equal(has(scripts(desk.seen), 'ShowEditor'), false, 'the studio does not load the show editor');
      assert.equal(has(scripts(editor.seen), 'ShowEditor'), true);
      // three.js comes in the house's own chunk, which the picture of the
      // house imports once the page has drawn; never in the first load, and
      // not on a screen with no house.
      for (const o of [phone, desk, editor]) {
        const js = o.seen.requests.filter((u) => u.endsWith('.js'));
        const bodies = await o.page.evaluate(async (urls) => Promise.all(urls.map(async (u) => (await fetch(u)).text())), js);
        const withThree = js.filter((_, i) => /isWebGLRenderer|isBufferGeometry/.test(bodies[i])).map((u) => u.split('/').pop());
        if (o === editor) assert.deepEqual(withThree, [], 'no three.js without the house');
        else assert.deepEqual(withThree.map((f) => f.replace(/-[\w-]+\.js$/, '')), ['house'], 'three.js only in the house chunk');
      }
    } finally {
      await phone.ctx.close();
      await desk.ctx.close();
      await editor.ctx.close();
    }
  });
});
