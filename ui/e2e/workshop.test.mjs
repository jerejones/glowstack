// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Workshop (WP15: slices W1, W4, W2a, W2b), end to end on the large
// site with its fakes and one controller stopped: jobs O1 (a controller
// stopped, found from the phone and from a desk) and O3 (which controller
// and output feed a strip), and one rendered read for each rule its unit
// tests hold (workshop/health.test.ts, views/wiring.test.ts, the key
// table's 'view' row, the tab bar's tabsFor).
//
// Why a file of its own: no other file starts a server whose fakes leave
// a controller unstarted, and the jobs need it from Glowstack's first check
// (the engine checks a controller once a minute; the first check is at
// the start, so nothing here waits on that clock). One server, one
// browser, a page at a time. Nothing here changes the lights: the one
// command it sends, controller.mark_off, is a note (and is put back).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chrome, commandAnswer, glowctlBin, goto, paused, playwright, startGlowstack, within } from './harness.mjs';
import { ROUTES } from '../src/app/routes.ts';

describe('the Workshop', { concurrency: 1 }, () => {
  const pw = playwright();
  const skip = pw ? false : 'PLAYWRIGHT is not set';
  const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
  const DESK = { viewport: { width: 1440, height: 900 } };
  let browser, gs;

  before(async () => {
    if (skip) return;
    // awning feeds working strips, so stopped it is "not answering" (E5), first in every list.
    gs = await startGlowstack(undefined, { fakes: true, stopped: ['awning'] });
    browser = await chrome(pw);
    console.error(`workshop: ${browser.gl.line}`);
  });
  after(async () => {
    await browser?.close();
    await gs?.stop();
  });

  async function open(opts, path, { clock = false } = {}) {
    const ctx = await browser.newContext(opts);
    if (clock) await ctx.clock.install(); // the page's clock, so a held answer's window can be read with it stopped (paused)
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await goto(page, `${gs.url}/v2/${path}`);
    return { page, ctx, errors };
  }

  test('O1 on the phone: the Workshop tab, the card, the stopped controller first with what is known, never dark; the mark is a note', { skip }, async () => {
    const { page, ctx, errors } = await open(PHONE, '', { clock: true });
    try {
      // W1: the tab appears (a new phone shows the owner's tools).
      const tabs = page.getByRole('navigation', { name: 'Tabs' }).getByRole('link');
      assert.deepEqual(await tabs.allInnerTexts(), ['Tonight', 'Looks', 'Workshop']);
      await page.getByRole('link', { name: 'Workshop' }).click();
      // W1 (review 1, S6): the Workshop is subtitled for whom it is.
      await page.locator('main header', { hasText: 'The owner’s tools' }).waitFor();
      const card = page.locator('[data-need="not_answering"]');
      await card.waitFor();
      assert.match(await card.innerText(), /^Awning is not answering\n/);
      await card.click();
      await page.waitForURL(/workshop\/health\/controllers\?row=awning$/);
      const row = page.locator('[data-row="awning"][data-open]');
      await row.waitFor();
      // First in the list, its open row says what is known.
      assert.equal(await page.locator('[data-row]').first().getAttribute('data-row'), 'awning');
      const words = await row.innerText();
      for (const w of ['Not answering for', 'Last answered', 'Strips it feeds', 'Awning slat 1', 'and 4 more', 'Light state unknown', 'Expected to be off', 'It switches nothing.'])
        assert.ok(words.includes(w), `the open row says ${w}`);
      // Nothing on the screen says the lights are dark.
      assert.doesNotMatch(await page.locator('main').innerText(), /\bdark\b/i);
      // The key names the marks on the screen, not answering first.
      assert.equal(await page.getByRole('list', { name: 'Key' }).locator('li').first().innerText(), 'Not answering');

      // The mark: a note. Switched on, the controller reads "Powered off · expected" and leaves Needs you; switched off again, as it was.
      const sw = row.getByRole('switch', { name: 'Expected to be off' });
      // While its note is unanswered the switch says it is waiting, as the kit's waiting button does (React Aria's
      // pending state: aria-disabled and data-pending), even once the topic shows the mark: a press then is refused
      // by a switch that says why it waits, never dropped by one that looks ready (K2c part 1).
      const marking = await commandAnswer(page, 'controller.mark_off', { hold: true });
      const waiting = await paused(page, async () => {
        await sw.click();
        await marking.arrived;
        await within(page, 'the mark shown by the topic, its answer held', page.locator('[data-row="awning"] [role="switch"][aria-checked="true"]').waitFor());
        const says = await page.locator('[data-row="awning"] [role="switch"]').evaluate((e) => ({ disabled: e.getAttribute('aria-disabled'), pending: e.hasAttribute('data-pending') }));
        await marking.release();
        return says;
      }, { live: true });
      assert.deepEqual(waiting, { disabled: 'true', pending: true }, 'the switch says it is waiting while its note is unanswered');
      await page.locator('[data-row="awning"]', { hasText: 'Powered off · expected' }).waitFor();
      // The second press waits for the switch to say it can be pressed: the health topic shows the mark before the
      // command's answer settles, and until then the switch is waiting (busy: aria-disabled, data-pending, the kit's
      // pending state), and a press on it is refused (E-private's landing run: the topic, not the switch, was read).
      await page.locator('[data-row="awning"] [role="switch"][aria-checked="true"]:not([aria-disabled="true"]):not([data-pending])').waitFor();
      await page.locator('[data-row="awning"] [role="switch"]').click();
      await page.locator('[data-row="awning"]', { hasText: 'Not answering for' }).waitFor();
      assert.deepEqual(errors, []);
    } finally {
      await ctx.close();
    }
  });

  // Decision 31's addendum, item 1: the Workshop's routes with an id, where they own an action, walked as tryon.test.mjs
  // walks the phone's (generated from the route table): Health's detail with a row open owns Expected to be off,
  // under a subject for the row's controller (MarkSwitch). On awning's row (stopped, so its switch is there), a
  // handle on the switch; the row changed to another controller by history: the switch is gone and the heading is
  // the one a fresh load shows. Then Space held on the switch across the change, and let go: nothing is sent. The
  // views (the house in a view, the wiring's lists) send nothing, and are not walked.
  test('decision 31: a Workshop route with an id owns its action per controller; a press held across a change of row sends nothing', { skip }, async () => {
    const { page, ctx, errors } = await open(PHONE, 'workshop/health/controllers');
    try {
      const walked = ROUTES.filter((r) => r.path.startsWith('workshop/') && Object.keys(r.params ?? {}).length > 0 && (r.query ?? []).includes('row'));
      assert.deepEqual(walked.map((r) => r.name), ['health'], 'the Workshop routes whose row owns an action');
      await page.locator('[data-row]').nth(1).waitFor();
      const other = await page.locator('[data-row]').nth(1).getAttribute('data-row');
      assert.notEqual(other, 'awning');
      const to = (row) => `/v2/workshop/health/controllers?row=${row}`;
      const sent = [];
      page.on('request', (r) => r.method() === 'POST' && r.url().endsWith('/do/controller.mark_off') && sent.push(JSON.parse(r.postData())));
      const heading = () => page.evaluate(() => (document.querySelector('main h1')?.textContent ?? '').trim());
      await goto(page, `${gs.url}${to(other)}`);
      await page.locator(`[data-row="${other}"][data-open]`).waitFor();
      const fresh = await heading();
      await goto(page, `${gs.url}${to('awning')}`);
      const sw = page.locator('[data-row="awning"] [role="switch"]');
      await sw.waitFor();
      const handle = await sw.elementHandle();
      await sw.focus();
      await page.keyboard.down('Space');
      await page.evaluate((u) => {
        history.pushState(null, '', u);
        dispatchEvent(new PopStateEvent('popstate'));
      }, to(other));
      await page.locator(`[data-row="${other}"][data-open]`).waitFor();
      assert.equal(await handle.evaluate((e) => e.isConnected), false, "awning's switch is gone once the other row is open");
      assert.equal(await heading(), fresh, 'the heading is the one a fresh load of the other row shows');
      await page.keyboard.up('Space');
      // The page's own request after what came before it: the end of a read of what the page sent.
      const mark = page.waitForRequest((r) => r.url().endsWith('/api/ui/v1/site?k2-health'));
      await page.evaluate(() => fetch('/api/ui/v1/site?k2-health'));
      await mark;
      assert.deepEqual(sent, [], `the Space held across the change sent nothing: ${JSON.stringify(sent)}`);
      assert.deepEqual(errors, []);
    } finally {
      await ctx.close();
    }
  });

  test('W1: Hide owner tools on this phone hides the tab; ?tools=off shows the hidden state', { skip }, async () => {
    const { page, ctx } = await open(PHONE, 'workshop');
    try {
      await page.getByRole('button', { name: /Hide owner tools on this phone/ }).click();
      await page.waitForURL(/\/v2\/$/);
      const tabs = page.getByRole('navigation', { name: 'Tabs' }).getByRole('link');
      await page.waitForFunction(() => document.querySelectorAll('nav[aria-label="Tabs"] a').length === 2);
      assert.deepEqual(await tabs.allInnerTexts(), ['Tonight', 'Looks']);
      await goto(page, `${gs.url}/v2/device?tools=on`);
      await page.waitForFunction(() => document.querySelectorAll('nav[aria-label="Tabs"] a').length === 3);
      await goto(page, `${gs.url}/v2/?tools=off`);
      await page.waitForFunction(() => document.querySelectorAll('nav[aria-label="Tabs"] a').length === 2);
    } finally {
      await ctx.close();
    }
  });

  test('O1 at a desk: the studio\'s Workshop button, the signal picture with the stopped controller first, its row; 13 px for words in sentence case', { skip }, async () => {
    const { page, ctx, errors } = await open(DESK, '');
    try {
      await page.getByRole('banner').getByRole('link', { name: 'Workshop' }).click();
      await page.waitForURL(/\/v2\/workshop$/);
      const first = page.locator('[data-controller]').first();
      await first.waitFor();
      assert.equal(await first.getAttribute('data-controller'), 'awning');
      assert.equal(await first.getAttribute('data-state'), 'not_answering');
      await page.locator('[data-need="not_answering"]').click();
      await page.locator('[data-controller="awning"] [aria-expanded="true"]').waitFor();
      const words = await page.locator('[data-controller="awning"]').innerText();
      assert.ok(words.includes('Light state unknown') && words.includes('Last answered'));
      assert.doesNotMatch(await page.locator('main').innerText(), /\bdark\b/i);
      // W4 (R6): at a desk only labels in capitals may be 12 px; every other word on the page is 13 px or more.
      const small = await page.evaluate(() => {
        const out = [];
        const walker = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          if (!n.textContent.trim()) continue;
          const el = n.parentElement;
          const cs = getComputedStyle(el);
          if (el.closest('[aria-hidden="true"]') && cs.textTransform !== 'uppercase' && el.closest('svg')) continue;
          if (parseFloat(cs.fontSize) < 13 && cs.textTransform !== 'uppercase') out.push(`${n.textContent.trim().slice(0, 30)} (${cs.fontSize})`);
        }
        return out;
      });
      assert.deepEqual(small, []);
      // Review 1, M2: a tile's page at a desk is that tile's, with its row open: Power on a controller opens its outputs,
      // Strips on "Not wired yet" its strips.
      await goto(page, `${gs.url}/v2/workshop/health/power?row=porch`);
      const power = page.locator('[data-detail="power"] [data-row="porch"][data-open]');
      await power.waitFor();
      assert.match(await power.innerText(), /Output 1\n[\d.]+ of [\d.]+ A/);
      assert.equal(await power.locator('[class*="bar"]').count() > 0, true, 'each output with its bar');
      await goto(page, `${gs.url}/v2/workshop/health/strips?row=not_wired`);
      const strips = page.locator('[data-detail="strips"] [data-row="not_wired"][data-open]');
      await strips.waitFor();
      assert.match(await strips.innerText(), /^Not wired yet\n\d+ strips[\s\S]*Its strips\n/);
      assert.deepEqual(errors, []);
    } finally {
      await ctx.close();
    }
  });

  test('O3: the Wiring view answers what feeds a strip, on the phone and at a desk; the view draws its ink and asks for no frames', { skip }, async () => {
    // The phone: a controller's row opens to its strips, a strip's to its card.
    const phone = await open(PHONE, 'workshop/views/wiring?controller=porch');
    try {
      const { page } = phone;
      await page.waitForFunction(() => window.glowstack.house()?.state === 'drawn');
      await page.locator('[data-strip="porch-rail-sw"] button').click();
      const cardText = await page.locator('[data-strip="porch-rail-sw"]').innerText();
      assert.match(cardText, /Fed by\nPorch, output 1\nThe controller’s lights 300 to 539 \(its own numbers, from 0\)\. Data comes in at its light 1 \(the strip’s numbers, from 1\)\./);
      // View mode: no frame is asked for, and a strip is drawn in its controller's color; another controller's stepped down.
      assert.equal(await page.evaluate(() => window.glowstack.frames()), null);
      const site = await (await fetch(`${gs.url}/api/ui/v1/site`)).json();
      const at = (id) => site.strips.find((s) => s.id === id).first;
      const ink = await page.evaluate(({ a, b }) => {
        const h = window.glowstack.house();
        const css = getComputedStyle(document.documentElement);
        return { porch: h.colorAt(a), shed: h.colorAt(b), wire8: css.getPropertyValue('--wire-8'), wire1: css.getPropertyValue('--wire-1') };
      }, { a: at('porch-rail-sw'), b: at('shed-eave-south') });
      const hex = (s) => [1, 3, 5].map((i) => parseInt(s.trim().slice(i, i + 2), 16));
      assert.deepEqual(ink.porch, hex(ink.wire8), 'Porch is controller 8, at full strength');
      assert.deepEqual(ink.shed, hex(ink.wire1).map((c) => Math.round(c * 0.3)), 'Shed low, not chosen, stepped down');
      // Review 1, M1: Wiring says what Health says of a stopped controller, and its strip's card does not say what it shows.
      const row = page.locator('[data-controller="awning"]');
      await row.locator('button').first().click();
      assert.match(await row.locator('button').first().innerText(), /Not answering for \d+ min|Not answering for less than a minute/);
      const ai = site.controllers.findIndex((c) => c.id === 'awning');
      const working = site.strips.find((x) => x.controller === ai && x.condition === 'working').id;
      const stripRow = row.locator(`[data-strip="${working}"]`);
      await stripRow.locator('button').click();
      // What the server's light path says for it: unknown, with its reason; nothing said to be sent (review 2, M1).
      // Read once the path has settled: just after a change to the site (O1's mark, set and cleared, on this server)
      // it says Checking… because the house changed since it was last measured, and then what it found (K2c part
      // 1's landing run read it in that moment). The wait is bounded and names what it waited for.
      await within(page, "awning's strip card settled on what the light path found", stripRow.getByText('Light state unknown').waitFor());
      const words = await stripRow.innerText();
      // A confirmed cause leads what is not known (FX1, D11): here, that no look covers it.
      assert.match(words, /Showing now\nLight state unknown\nThe light stops at \d+ steps, first: No look covers this\. What it shows is not known: Glowstack can't reach the controller\./);
      assert.doesNotMatch(words, /sending it/);
      // The key names the controllers' states that are on the screen, and no other.
      const keyed = await page.locator('[data-key-state]').evaluateAll((els) => els.map((e) => e.dataset.keyState));
      const shown = await page.locator('[data-controller][data-state]').evaluateAll((els) => [...new Set(els.map((e) => e.dataset.state))]);
      assert.deepEqual([...keyed].sort(), [...shown].sort());
    } finally {
      await phone.ctx.close();
    }
    // The desk: the keyboard walks the strips; the strip it is on is pointed at, Enter keeps it, Escape lets go, then ends the walk.
    const desk = await open({ viewport: { width: 1024, height: 768 } }, 'workshop/views/wiring');
    try {
      const { page, errors } = desk;
      await page.waitForFunction(() => window.glowstack.house()?.state === 'drawn');
      const card = page.locator('[data-card]');
      await page.locator('[data-side="front"] canvas').focus();
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction(() => document.querySelector('[data-card]')?.dataset.card !== '');
      assert.match(await card.innerText(), /^YOU POINTED AT\n/i);
      const strip = await card.getAttribute('data-card');
      await page.keyboard.press('Enter');
      assert.match(await card.innerText(), /^YOU CHOSE\n/i);
      assert.match(await card.innerText(), /Fed by/);
      await page.keyboard.press('Escape');
      assert.equal(await card.getAttribute('data-card'), strip, 'let go: still pointed at by the keyboard');
      assert.match(await card.innerText(), /^YOU POINTED AT\n/i);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.querySelector('[data-card]')?.dataset.card === '');
      // Review 1, S4: the page is ready only while both views are drawn; the front's context lost, it is not, until restored and drawn again.
      await page.waitForFunction(() => window.glowstack.ready());
      await page.evaluate(() => {
        const gl = document.querySelector('[data-side="front"] canvas').getContext('webgl2');
        const ext = gl.getExtension('WEBGL_lose_context');
        ext.loseContext();
        window.__restore = () => ext.restoreContext();
      });
      // The loss is told as an event: wait on what ready says then.
      await page.waitForFunction(() => window.glowstack.notReady() === 'a view is not drawn yet');
      await page.evaluate(() => window.__restore());
      await page.waitForFunction(() => window.glowstack.ready());
      // Review 1, S1: after a pick, history to another address shows what that address names.
      await page.locator('[data-controller="porch"]').click();
      await page.locator('[data-controller="porch"][aria-pressed="true"]').waitFor();
      await page.evaluate(() => { history.pushState(null, '', 'workshop/views/wiring?controller=tower-base'); dispatchEvent(new PopStateEvent('popstate')); });
      await page.locator('[data-controller="tower-base"][aria-pressed="true"]').waitFor();
      assert.equal(await page.locator('[data-controller][aria-pressed="true"]').count(), 1, 'only the controller the address names');
      // The key wraps and never clips from 1024 px (W2b).
      const legend = await page.evaluate(() => {
        const ul = document.querySelector('main ul[aria-label="Key"]');
        return { scroll: ul.scrollWidth, client: ul.clientWidth };
      });
      assert.ok(legend.scroll <= legend.client, `the key fits: ${JSON.stringify(legend)}`);
      assert.deepEqual(errors, []);
    } finally {
      await desk.ctx.close();
    }
  });

  test('review 2, M1: with the whole house at 0%, a strip\'s card says what the light path says, not the look at its own brightness', { skip }, async () => {
    const glowctl = (...args) => execFileSync(glowctlBin(), ['--server', gs.url, ...args], { encoding: 'utf8' });
    glowctl('push', '--id', 'e2e-hearth', 'porch-rail', 'hearth-glow', 'fade_in=0');
    glowctl('bri', '0');
    const { page, ctx, errors } = await open(PHONE, 'workshop/views/wiring?strip=porch-rail-west');
    try {
      const card = page.locator('[data-strip="porch-rail-west"]');
      // Wait on the answer itself: until a frame is measured after the change the server says it does not know
      // yet (decision 20), and the card says so; the card asks again as the house's measured figures move on.
      await page.waitForFunction(() => /Showing now\nNone of its lights is lit\n/.test(document.querySelector('[data-strip="porch-rail-west"]')?.innerText ?? ''));
      const words = await card.innerText();
      assert.match(words, /Showing now\nNone of its lights is lit\n[^\n]*Dimmers: the whole house is at 0%/);
      assert.doesNotMatch(words, /Hearth glow, at|at 100%|sending it/);
      assert.deepEqual(errors, []);
    } finally {
      await ctx.close();
      glowctl('bri', '1');
      glowctl('rm', 'e2e-hearth');
    }
  });

  // Job O2 (WP17: W3a, W3b, W8; review 1), end to end on the fakes: every way in arrives idle and sends nothing; the
  // warm Start is the first press that lights anything; a mark moved and a corner confirmed move the pattern on the
  // fake; the phone and the desk are one session, each moved on at once by the other's confirm; a problem answer ends
  // back on the walk and says what it did; moving among Calibrate's screens ends nothing; a corner measured again from
  // progress by strip returns there; every Calibrate button on the phone is 56 px or more at 100% and 130% text,
  // wall photo mode's included; owner tools off keeps a phone out by its address; leaving ends nothing and Stop ends
  // the light. Every wait is bounded (within; each read of the server has its own timeout). Its cost, measured alone:
  // about 9 s on this file's one server.
  test('O2: Calibrate arrives idle, lights from Start, moves the fake, one session on the phone and the desk, Stop ends it', { skip }, async () => {
    const get = async (url) => {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      return res;
    };
    const site = await (await get(`${gs.url}/api/ui/v1/site`)).json();
    const cal = async () => (await get(`${gs.url}/api/v1/calibration`)).json();
    /** px is what the fake shows at controller index idx of controller id, as [r, g, b]. */
    const px = async (id, idx) => {
      const i = site.controllers.findIndex((c) => c.id === id);
      const res = await get(`http://127.0.0.1:${gs.fakeBase + i}/frame`);
      const ch = Number(res.headers.get('X-Channels')) || 3;
      const b = new Uint8Array(await res.arrayBuffer());
      return [b[idx * ch] ?? 0, b[idx * ch + 1] ?? 0, b[idx * ch + 2] ?? 0];
    };
    const white = ([r, g, b]) => r > 40 && Math.abs(r - g) < 20 && Math.abs(r - b) < 20;
    /** until polls the server (not the page) for a condition, every read with its own timeout, the whole bounded by within. */
    const until = (page, what, fn, ms = 10_000) =>
      within(page, what, (async () => {
        for (;;) {
          if (await fn()) return;
          await new Promise((ok) => setTimeout(ok, 100));
        }
      })(), ms);
    /** a page with what it sends recorded from before it loads. */
    const opened = async (opts, path) => {
      const ctx = await browser.newContext(opts);
      const page = await ctx.newPage();
      const sent = [];
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('request', (r) => {
        if (r.url().includes('/api/ui/v1/do/')) sent.push(r.url().split('/do/')[1]);
      });
      await goto(page, `${gs.url}/v2/${path}`);
      return { ctx, page, sent, errors };
    };
    const small = async (page, what) => {
      const under = await page.evaluate(() =>
        [...document.querySelectorAll('[data-calibrate] button, dialog[open] button')]
          .filter((b) => b.getClientRects().length > 0)
          .map((b) => ({ name: (b.getAttribute('aria-label') ?? b.innerText).slice(0, 40), h: Math.round(b.getBoundingClientRect().height) }))
          .filter((b) => b.h < 56),
      );
      assert.deepEqual(under, [], `every Calibrate button is 56 px or more (${what})`);
    };
    const bothSizes = async (page, what) => {
      await small(page, `${what}, 100%`);
      await page.evaluate(() => (document.documentElement.style.fontSize = '130%'));
      await small(page, `${what}, 130% text`);
      await page.evaluate(() => (document.documentElement.style.fontSize = ''));
    };

    // Owner tools off: the address shows that Calibrate is not here, with no Start and no watch of the session.
    const household = await opened(PHONE, 'workshop/calibrate?tools=off');
    try {
      await within(household.page, 'the tools-off screen', household.page.locator('[data-calibrate="tools-off"]').waitFor());
      assert.equal(await household.page.getByRole('button', { name: /lights the real house/ }).count(), 0);
      assert.deepEqual(household.sent, []);
    } finally {
      await household.ctx.close();
    }

    assert.equal((await cal()).lighting, false, 'the session starts idle');
    const phone = await opened(PHONE, 'workshop?tools=on');
    try {
      // The Workshop's Calibrate row, one of its three forms; opening it sends nothing and lights nothing.
      const row = phone.page.getByRole('link', { name: /^Calibrate/ });
      await within(phone.page, 'the Calibrate row with its count', row.filter({ hasText: /corners|measured/ }).waitFor());
      await row.click();
      const start = phone.page.getByRole('button', { name: /lights the real house$/ });
      await within(phone.page, 'the start screen', start.waitFor());
      assert.match(await phone.page.locator('[data-idle-line]').innerText(), /^Nothing is lit yet\. /);
      await bothSizes(phone.page, 'the start screen');
      assert.deepEqual(phone.sent, [], 'arriving sends nothing');
      assert.equal((await cal()).lighting, false, 'arriving lights nothing');

      // The warm Start: the first press that lights anything. The ruler's mark is white on the fake.
      await start.click();
      await within(phone.page, 'the walk\'s corner', phone.page.locator('[data-calibrate="corner"]').waitFor());
      assert.deepEqual(phone.sent, ['cal.start']);
      let st = await cal();
      const first = st.target;
      let m = st.cursors[0];
      await until(phone.page, `the ruler's mark at ${m.controller}:${m.index} on the fake`, async () => white(await px(m.controller, m.index)));
      await bothSizes(phone.page, 'the corner');
      await phone.page.evaluate(() => (document.documentElement.style.fontSize = '130%'));
      const confirm = phone.page.getByRole('button', { name: /^It’s on the corner/ });
      const box = await confirm.boundingBox();
      assert.ok(box && box.y + box.height <= 844, `It's on the corner is in view at 130% text: ${JSON.stringify(box)}`);
      await phone.page.evaluate(() => (document.documentElement.style.fontSize = ''));

      // Moving among Calibrate's screens on a phone alone ends nothing (review 1, M1): the menu, progress, back.
      await phone.page.locator('[data-progress-button]').click();
      await within(phone.page, 'the menu', phone.page.locator('dialog[open]').waitFor());
      await bothSizes(phone.page, 'the menu');
      await phone.page.getByRole('button', { name: /^Progress by strip/ }).click();
      await within(phone.page, 'progress by strip', phone.page.locator('[data-calibrate="strips"]').waitFor());
      assert.equal((await cal()).lighting, true, 'still lit after moving to progress by strip');
      await phone.page.getByRole('button', { name: 'Back to Calibrate' }).click();
      await within(phone.page, 'back on the corner', phone.page.locator('[data-calibrate="corner"]').waitFor());

      // A second screen, the desk, joins: the same corner, and nothing sent from before its load.
      const desk = await opened(DESK, 'workshop/calibrate');
      try {
        const panel = desk.page.locator('[data-panel="corner"]');
        await within(desk.page, 'the desk on the same corner', panel.waitFor());
        assert.match(await panel.innerText(), new RegExp(site.strips.find((x) => x.id === first.run).name));
        assert.deepEqual(desk.sent, [], 'the desk joining sends nothing');

        // The pad moves the mark one light: the pattern moves on the fake.
        const dir = m.index + 1 <= m.max ? 1 : -1;
        await phone.page.locator(`[data-pad="${dir > 0 ? '+' : '-'}1"]`).click();
        await until(phone.page, 'the mark moved one light', async () => (await cal()).cursors?.[0]?.index === m.index + dir);
        await until(phone.page, 'the moved mark on the fake', async () => white(await px(m.controller, m.index + dir)));

        // Confirmed on the phone: the desk shows the step at once; the ruler moves to the next corner on the fake.
        await confirm.click();
        await until(phone.page, 'the session moved on from the corner confirmed', async () => JSON.stringify((await cal()).target) !== JSON.stringify(first));
        st = await cal();
        assert.match(st.done.text, /measured at light/);
        assert.equal(st.target?.kind, 'anchor', 'the large site\'s walk goes on to another corner');
        await within(desk.page, 'the desk shows the phone\'s step', desk.page.locator('[data-done]', { hasText: st.done.text }).waitFor());
        m = st.cursors[0];
        await until(phone.page, 'the ruler on the next corner on the fake', async () => white(await px(m.controller, m.index)));

        // The reverse: the desk confirms, the phone shows the desk's step.
        const second = st.target;
        await desk.page.getByRole('button', { name: /^It’s on the corner/ }).click();
        await until(desk.page, 'the desk\'s confirm moved the session on', async () => JSON.stringify((await cal()).target) !== JSON.stringify(second));
        st = await cal();
        await within(phone.page, 'the phone shows the desk\'s step', phone.page.locator('[data-done]', { hasText: st.done.text }).waitFor());
        assert.equal(st.target?.kind, 'anchor');

        // A problem flow ends back on the walk and says what it did: Can't see it, Something is in the way.
        await phone.page.getByRole('button', { name: 'Can’t see it' }).click();
        await within(phone.page, 'the answers', phone.page.locator('dialog[open]').waitFor());
        await bothSizes(phone.page, 'Can\'t see it');
        await phone.page.getByRole('button', { name: /^Something is in the way/ }).click();
        await within(phone.page, 'back on the walk', phone.page.waitForURL(/workshop\/calibrate$/));
        await within(phone.page, 'the line says it was skipped', phone.page.locator('[data-done]', { hasText: 'skipped' }).waitFor());

        // Wall photo mode's controls are Calibrate's buttons too: 56 px at both text sizes; then the blocks go off.
        await phone.page.locator('[data-progress-button]').click();
        await within(phone.page, 'the menu', phone.page.locator('dialog[open]').waitFor());
        await phone.page.getByRole('button', { name: /^Wall photo mode/ }).click();
        await within(phone.page, 'wall photo mode', phone.page.locator('[data-calibrate="photo"]').waitFor());
        await bothSizes(phone.page, 'wall photo mode');
        await phone.page.getByRole('button', { name: 'Turn the blocks off' }).first().click();
        await within(phone.page, 'back on the walk after the blocks', phone.page.locator('[data-calibrate="corner"]').waitFor());

        // A corner measured again from progress by strip returns to the list when it is saved (review 1, S2).
        const measured = (await cal()).strips.find((p) => p.lights && p.corners?.some((c) => c.source === 'measured'));
        await phone.page.locator('[data-progress-button]').click();
        await phone.page.getByRole('button', { name: /^Progress by strip/ }).click();
        await within(phone.page, 'progress by strip', phone.page.locator('[data-calibrate="strips"]').waitFor());
        await phone.page.locator(`[data-strip="${measured.run}"]`).click();
        const corner = measured.corners.find((c) => c.source === 'measured');
        await phone.page.getByRole('button', { name: new RegExp(`^Corner ${corner.number}\\b`) }).click();
        await within(phone.page, 'the corner opened from progress', phone.page.locator('[data-calibrate="corner"]').waitFor());
        await until(phone.page, 'the ruler on the corner from progress', async () => (await cal()).target?.node === corner.node);
        await phone.page.getByRole('button', { name: /^It’s on the corner/ }).click();
        await within(phone.page, 'back on progress by strip', phone.page.locator('[data-calibrate="strips"]').waitFor());

        // Measure all again on that strip: its corners in turn, and when the last is confirmed the pass is saved and the
        // phone is back on progress by strip (review 2, S2: the return the finished pass hands back).
        const row = phone.page.locator(`[data-strip="${measured.run}"]`);
        if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click(); // the session's strip opens already
        await phone.page.getByRole('button', { name: /^Measure all \d+ again/ }).click();
        await within(phone.page, 'the pass\'s first corner', phone.page.locator('[data-calibrate="corner"]').waitFor());
        for (let i = 0; i < measured.total; i++) {
          const before = (await cal()).rev;
          await phone.page.getByRole('button', { name: /^It’s on the corner/ }).click();
          await until(phone.page, `the pass's corner ${i + 1} confirmed`, async () => (await cal()).rev !== before);
        }
        await within(phone.page, 'back on progress by strip after the pass', phone.page.locator('[data-calibrate="strips"]').waitFor());
        assert.match((await cal()).done.text, /measured again/);

        // Leaving ends nothing (review 1's ruling): the phone goes to another page, sending nothing, and the session
        // still lights; the desk's Stop calibrating ends it at once.
        const sends = phone.sent.length;
        await goto(phone.page, `${gs.url}/v2/workshop`);
        assert.equal(phone.sent.length, sends, 'leaving sends nothing');
        assert.equal((await cal()).lighting, true, 'leaving ends nothing');
        await desk.page.getByRole('button', { name: 'Stop calibrating' }).click();
        await until(desk.page, 'Stop calibrating ended the light', async () => !(await cal()).lighting);
        assert.deepEqual(desk.errors, []);
      } finally {
        await desk.ctx.close();
      }
      assert.deepEqual(phone.errors, []);
    } finally {
      await phone.ctx.close();
    }
  });
});
