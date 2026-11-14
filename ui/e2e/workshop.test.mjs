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
import { rangeWords, scaleWords } from '../src/workshop/views/path.ts';
import { LABEL_GAP } from '../src/workshop/views/places.ts';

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
  // WP16: the other five views and Travel paths, one rendered read for each rule their unit tests hold
  // (views/path.test.ts, views/views.test.ts, paths/paths.test.ts) and for what only a browser decides (the camera
  // kept across views, the names' gaps as drawn, a tag's size as drawn). Three page loads: a desk, a phone, a desk.
  test('WP16: each view answers its question with its key, a chip keeps the camera, the phone lists it; Travel paths asks first and names the looks', { skip }, async () => {
    const get = async (path) => (await fetch(`${gs.url}/api/ui/v1/${path}`)).json();
    // The desk: Travel's key says the scale in the path's words, from the server's figures (path.ts, scaleWords).
    const desk = await open(DESK, 'workshop/views/travel?path=fence-walk');
    try {
      const { page, errors } = desk;
      const pv = await get('views/travel?path=fence-walk');
      const key = page.locator('main ul[aria-label="Key"] li[data-key="scale"]');
      await within(page, "Travel's key, once the path's figures are in", key.waitFor());
      assert.equal(await key.innerText(), scaleWords(pv));
      // The arrows are placed by the picture's projection: read once the house is drawn.
      await page.waitForFunction(() => window.glowstack.house()?.state === 'drawn');
      await within(page, 'an arrow on the path, once the house is drawn', page.locator('[data-path-arrow]').first().waitFor());
      // Switching views keeps the camera: the back house turned by the keyboard, then the Stretch chip; a point of
      // the house projects where it did (the same picture, not a new one at its starting camera).
      await page.locator('[data-side="back"] canvas').focus();
      for (let i = 0; i < 4; i++) await page.keyboard.press('Control+ArrowRight');
      const at = () => page.evaluate(() => window.glowstack.house().project([[0, 0, 0], [10, 5, 2]]).map((p) => [Math.round(p.x), Math.round(p.y)]));
      const turned = await at();
      await page.locator('[data-view-chip="stretch"]').click();
      await page.waitForURL(/workshop\/views\/stretch\?path=fence-walk$/);
      await within(page, "Stretch's key", page.locator('main ul[aria-label="Key"] li[data-key="pair"]').waitFor());
      assert.deepEqual(await at(), turned, 'the camera kept across the chip');
      // Places: the names on the front house keep LABEL_GAP from one another, as drawn (places.ts, placeLabels).
      await page.locator('[data-view-chip="places"]').click();
      await within(page, 'the place names on the front house', page.locator('[data-side="front"] [data-place-name]').first().waitFor());
      const boxes = await page.locator('[data-side="front"] [data-place-name]').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { id: e.dataset.placeName, x: r.x, y: r.y, w: r.width, h: r.height }; }));
      for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
        const apart = a.x + a.w + LABEL_GAP <= b.x + 0.5 || b.x + b.w + LABEL_GAP <= a.x + 0.5 || a.y + a.h + LABEL_GAP <= b.y + 0.5 || b.y + b.h + LABEL_GAP <= a.y + 0.5;
        assert.ok(apart, `${a.id} and ${b.id} keep ${LABEL_GAP} px: ${JSON.stringify([a, b])}`);
      }
      // Power: its scale's top is the largest of each output's least limit (power.ts, powerTop): on this site the
      // west fence's outputs 3 and 4, 6.5 A, under their controller's 20 A and their full draw.
      await page.locator('[data-view-chip="power"]').click();
      const scale = page.locator('main ul[aria-label="Key"] li[data-key="scale"]');
      await within(page, "Power's key, once health is in", scale.waitFor());
      assert.equal(await scale.innerText(), 'Current on the output that feeds it, from 0 A (darker) to 6.5 A (lighter)');
      assert.equal(await page.evaluate(() => window.glowstack.frames()), null, 'a view asks for no frames');
      assert.deepEqual(errors, []);
    } finally {
      await desk.ctx.close();
    }
    // The phone: Travel's list, a strip across the lap's start as two ranges (W5a, S10), in the server's figures.
    const phone = await open(PHONE, 'workshop/views/travel?path=around-the-tower');
    try {
      const { page, errors } = phone;
      const pv = await get('views/travel?path=around-the-tower');
      const two = pv.strips.find((s) => s.ranges.length === 2);
      const id = (await get('site')).strips[two.strip].id;
      const row = page.locator(`[data-strip="${id}"] button`).first();
      await within(page, 'the row of a strip across the lap\'s start', row.waitFor());
      assert.match(await row.innerText(), new RegExp(rangeWords(two.ranges).replace(/[.]/g, '\\.')));
      // A tap on the row puts the halo on that strip alone, and its card leads with where it is on the path.
      await row.click();
      assert.match(await page.locator(`[data-strip="${id}"]`).innerText(), /On the path\n/);
      assert.deepEqual(errors, []);
    } finally {
      await phone.ctx.close();
    }
    // Travel paths: a move is this screen's (the tag, as drawn at least 13 px, W6b R6); Save asks first and names
    // every look that uses the path, warm while one is on the house; Discard ends the move. Nothing is saved.
    const glowctl = (...args) => execFileSync(glowctlBin(), ['--server', gs.url, ...args], { encoding: 'utf8' });
    glowctl('push', '--id', 'e2e-sweep', 'porch-rail', 'hearth-glow', 'mapping=yard-sweep', 'fade_in=0');
    const paths = await open(DESK, 'workshop/travel?path=yard-sweep');
    try {
      const { page, errors } = paths;
      const sent = [];
      page.on('request', (r) => { const m = /\/do\/([\w.]+)$/.exec(r.url()); if (m) sent.push(m[1]); });
      const grip = page.locator('[data-house-overlay] [role="slider"]').first();
      await within(page, "the path's handle", grip.waitFor());
      await grip.focus();
      await page.keyboard.press('ArrowRight');
      const tag = page.locator('[data-path="yard-sweep"] [data-tag="moved"]');
      await within(page, 'the row tagged as moved', tag.waitFor());
      assert.ok(parseFloat(await tag.evaluate((e) => getComputedStyle(e).fontSize)) >= 13, 'the tag is 13 px or more');
      await page.locator('[data-moved-chip]').waitFor();
      const save = page.getByRole('button', { name: 'Save', exact: true });
      await within(page, 'Save, once the move is answered', page.waitForFunction(() => {
        const b = [...document.querySelectorAll('[data-question] button')].find((x) => x.textContent === 'Save');
        return !!b && !b.disabled && b.getAttribute('aria-disabled') !== 'true';
      }));
      await save.click();
      const q = page.locator('[data-question="save"]');
      await q.waitFor();
      const on = (await page.evaluate(() => window.glowstack.travelsOn())).filter((x) => x.travels.includes('yard-sweep'));
      assert.ok(on.length > 0, 'a look on the house travels along Yard sweep (the busy site)');
      const words = await q.innerText();
      for (const l of on) assert.ok(words.includes(l.name), `the question names ${l.name}`);
      assert.match(words, /on the house now, and will change at once/);
      assert.equal(await q.getByRole('button', { name: 'Save, and change the house' }).count(), 1);
      await q.getByRole('button', { name: 'Discard' }).click();
      await within(page, 'the move thrown away', tag.waitFor({ state: 'detached' }));
      assert.ok(sent.includes('travel.draft') && sent.includes('travel.discard') && !sent.includes('travel.save'), `sent ${sent.join(', ')}`);
      assert.deepEqual(errors, []);
    } finally {
      await paths.ctx.close();
      glowctl('rm', 'e2e-sweep');
    }
  });

  // Review 1, M3 and M4: the two schedules in which a move was lost. M3: Save as a new path pressed while this screen's
  // moves are unanswered waits for them, as Save does, and keeps the last; M4: a path deleted on another screen while
  // this screen has moved it, its handle held, is said to be deleted (no other path stands in under its address, no
  // handle), and the move stays, to Save as a new path.
  test('review 1, M3 and M4: Save as a new path waits for the moves; a path deleted elsewhere keeps this screen\'s move', { skip }, async () => {
    const get = async (path) => {
      const c = new AbortController();
      return within(null, `GET ${path}`, fetch(`${gs.url}/api/ui/v1/${path}`, { signal: c.signal }).then((r) => r.json()), 10_000).finally(() => c.abort());
    };
    const a = await open(DESK, 'workshop/travel?path=yard-sweep', { clock: true });
    const b = await open(DESK, 'workshop/travel?path=yard-sweep');
    try {
      const { page, errors } = a;
      const sent = [];
      page.on('request', (r) => { const m = /\/do\/([\w.]+)$/.exec(r.url()); if (m) sent.push(m[1]); });
      const grip = page.locator('[data-house-overlay] [role="slider"]').first();
      await within(page, "the path's handle", grip.waitFor());
      // M3: two moves, the first's answer held; Save as a new path's button is held until both are answered.
      const first = await commandAnswer(page, 'travel.draft', { hold: true });
      const newButton = page.locator('[data-save-as-new] button', { hasText: 'Save as a new path' });
      const heldThen = await paused(page, async () => {
        await grip.focus();
        await page.keyboard.press('ArrowRight');
        await within(page, 'the first move sent, its answer held', first.arrived);
        await page.keyboard.press('ArrowRight');
        await page.getByRole('button', { name: 'Save as a new path', exact: true }).click();
        await within(page, "Save as a new path's name", newButton.waitFor());
        const says = await newButton.evaluate((e) => e.disabled || e.getAttribute('aria-disabled') === 'true');
        await newButton.click({ force: true }).catch(() => {}); // a press while held does nothing
        await first.release();
        return says;
      }, { live: true });
      assert.equal(heldThen, true, 'Save as a new path is held while a move is unanswered');
      assert.ok(!sent.includes('travel.save'), `a held Save as a new path sent: ${sent.join(', ')}`);
      await within(page, 'Save as a new path, once both moves are answered', page.waitForFunction(() => {
        const e = document.querySelector('[data-save-as-new] button');
        return !!e && !e.disabled && e.getAttribute('aria-disabled') !== 'true';
      }));
      const last = await page.evaluate(() => window.glowstack.mine().paths.find((d) => d.travel === 'yard-sweep').def);
      assert.deepEqual(sent.filter((x) => x === 'travel.draft').length, 2, `both moves sent: ${sent.join(', ')}`);
      const name = await page.locator('[data-save-as-new] input').inputValue();
      await newButton.click();
      await within(page, 'the move ended by Save as a new path', page.locator('[data-path="yard-sweep"] [data-tag="moved"]').waitFor({ state: 'detached' }));
      const kept = (await get('site')).travels.find((t) => t.name === name);
      assert.deepEqual(kept.def, last, 'the new path is the last move, not the one before it');

      // M4: A moves the new path, holding its handle; B deletes it.
      await page.goto(`${gs.url}/v2/workshop/travel?path=${encodeURIComponent(kept.id)}`);
      await within(page, "the new path's handle", grip.waitFor());
      const box = await grip.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2 + 10, { steps: 4 });
      await within(page, "the held move, this screen's", page.locator(`[data-path="${kept.id}"] [data-tag="moved"]`).waitFor());
      await within(b.page, 'B: the deleted path in the list', b.page.locator(`[data-path="${kept.id}"]`).waitFor());
      const del = await within(b.page, 'B deletes it', b.page.evaluate(([id, v]) => window.glowstack.send('travel.delete', { travel: id, version: v }), [kept.id, kept.version]));
      assert.equal(del.kind, 'done', JSON.stringify(del));
      await within(page, 'A: the path said to be deleted', page.locator('[data-gone]').waitFor());
      const moves = sent.filter((x) => x === 'travel.draft').length;
      await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 20, { steps: 4 });
      await page.mouse.up();
      assert.match(page.url(), new RegExp(`path=${kept.id}$`), 'the address still names it');
      assert.equal(await page.locator('[data-house-overlay] [role="slider"]').count(), 0, 'no handle of another path stands in');
      assert.equal(await page.locator('[data-gone] h2').innerText(), kept.name);
      assert.equal(await page.locator(`[data-path="${kept.id}"][data-lost]`).count(), 1, 'the move listed');
      assert.equal(sent.filter((x) => x === 'travel.draft').length, moves, 'the held press sent nothing after the delete');
      const moved = await page.evaluate((id) => window.glowstack.mine().paths.find((d) => d.travel === id).def, kept.id);
      await page.locator('[data-gone]').getByRole('button', { name: 'Save as a new path', exact: true }).click();
      await page.locator('[data-save-as-new] button', { hasText: 'Save as a new path' }).click();
      await within(page, 'the kept move opened as its new path', page.waitForURL((u) => u.searchParams.get('path') !== kept.id));
      const again = (await get('site')).travels.find((t) => t.id === new URL(page.url()).searchParams.get('path'));
      assert.deepEqual(again.def, moved, "the new path is this screen's move of the deleted one");
      assert.equal((await page.evaluate(() => window.glowstack.mine().paths ?? [])).length, 0, 'the move ended');
      assert.deepEqual(errors, []);
      assert.deepEqual(b.errors, []);
    } finally {
      await a.ctx.close();
      await b.ctx.close();
    }
  });
});
