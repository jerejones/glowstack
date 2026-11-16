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
// browser, a page at a time. Nothing here changes the lights but the
// home-automation case (WP18), which plays the home-automation system
// through a zone's WLED device on loopback (a look on a segment and a
// dimmer, as Home Assistant does; never a power-off): controller.mark_off
// is a note (and is put back), and the Places and Schedule commands change
// the places overlay and the schedule only.
//
// WP18 (W6a, W7) adds: a place renamed on Places changes the studio's
// column on another screen at once, with no control for strip membership;
// a reorder dragged while another screen reorders the same list ends,
// sending nothing; the Schedule offers to set where the house is on the
// small site (no location in its config) and sets it; a timed look made on
// the page is in the schedule as the page said it; and the home-automation
// row is drawn from the record. One more server (the small site's, for
// the location) and five page loads.
import { after, before, describe, test } from 'node:test';
import { join } from 'node:path';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chrome, commandAnswer, failAnswer, glowctlBin, goto, holdAnswer, paused, playwright, ROOT, routed, socketSwitch, startGlowstack, within } from './harness.mjs';
import { ROUTES, VIEWS } from '../src/app/routes.ts';
import { CONFIRM_MS } from '../src/api/commands.ts';

/** Past a command's confirm timer, on a stopped page clock (paused's runFor): no answer by then is unconfirmed. */
const CONFIRM = CONFIRM_MS + 100;
import { rangeWords, scaleWords } from '../src/workshop/views/path.ts';
import { boxGap, LABEL_GAP, segGap } from '../src/workshop/views/places.ts';
import { fixedNowOf } from './sweep/sweep.mjs';
import { addDays, drawnStretches, mustDraw, sameStretches } from './stretches.mjs';
import { REORDER } from '../src/workshop/places.ts';
import { parseGeometry } from '../src/house/geometry.ts';
import { clockTime, doneLine, inUnit, lengthText, readLength, screenOf } from '../src/workshop/calibrate/cal.ts';
import { MARKS } from '../src/kit/marks.ts';

describe('the Workshop', { concurrency: 1 }, () => {
  const pw = playwright();
  const skip = pw ? false : 'PLAYWRIGHT is not set';
  const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
  const DESK = { viewport: { width: 1440, height: 900 } };
  let browser, gs;

  before(async () => {
    if (skip) return;
    // awning feeds working strips, so stopped it is "not answering" (E5), first in every list.
    // wled: the zones' WLED devices on loopback, the home-automation system's way in (WP18's last row).
    gs = await startGlowstack(undefined, { fakes: true, stopped: ['awning'], wled: true });
    browser = await chrome(pw);
    console.error(`workshop: ${browser.gl.line}`);
  });
  after(async () => {
    await browser?.close();
    await gs?.stop();
  });

  /**
   * fromThePicture puts the pointer on the front house's picture with a strip's name in view, so the hover that follows
   * goes straight from the picture onto the name (T-main): the order a loaded run met by chance (main scrolled under a
   * still pointer, leaving it on the picture), when the picture's leave, told after the name's enter, let go of the name.
   */
  const fromThePicture = async (page, name) => {
    await within(page, 'the name in view', name.scrollIntoViewIfNeeded());
    const at = await page.evaluate(() => {
      const c = document.querySelector('[data-side="front"] canvas').getBoundingClientRect();
      const m = document.querySelector('main').getBoundingClientRect();
      const top = Math.max(c.top, m.top);
      const bottom = Math.min(c.bottom, m.bottom);
      return bottom - top < 4 ? null : [c.left + c.width / 2, (top + bottom) / 2];
    });
    assert.ok(at, 'part of the front picture in view with the name');
    await page.mouse.move(at[0], at[1]);
    assert.equal(await page.evaluate((p) => document.elementFromPoint(p[0], p[1])?.tagName, at), 'CANVAS', 'the pointer on the picture');
  };

  /**
   * drawnOf reads what of a paragraph is drawn: the characters whose boxes are inside its own (not the page's text,
   * which keeps a cut line whole), its lines and whether it is cut (FX6b, WT1).
   */
  const drawnOf = (loc) => loc.evaluate((p) => {
    const box = p.getBoundingClientRect();
    const lh = parseFloat(getComputedStyle(p).lineHeight);
    let text = '';
    const walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      for (let i = 0; i < n.data.length; i++) {
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + 1);
        const c = r.getBoundingClientRect();
        if (c.width === 0 && c.height === 0) continue;
        if (c.right <= box.right + 0.5 && c.bottom <= box.bottom + 0.5 && c.left >= box.left - 0.5 && c.top >= box.top - 0.5) text += n.data[i];
      }
    }
    return { text, lines: Math.round(box.height / lh), cut: p.scrollWidth > p.clientWidth + 1 || p.scrollHeight > p.clientHeight + 1 };
  });

  async function open(opts, path, { clock = false, server = gs } = {}) {
    const ctx = await browser.newContext(opts);
    if (clock) await ctx.clock.install(); // the page's clock, so a held answer's window can be read with it stopped (paused)
    // The Schedule's "now" is fixed, as the sweep fixes it (WP18b; sweep.mjs, fixedNowOf): what its page draws does
    // not depend on when the test runs.
    const fixed = fixedNowOf(`/v2/${path}`);
    if (fixed.now) await ctx.addInitScript((n) => { window.__glowstackNow = n; }, fixed.now);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await goto(page, `${server.url}/v2/${path}`);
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
      // WP21: an open row's strip names are underlined in their own color, as every link is: a line in the edges' color
      // through the words' descenders read as the ground under them, under 4.5 to 1 (the sweep on a real house).
      const lines = await page.locator(`[data-row="${other}"][data-open] a`).evaluateAll((as) => as.map((a) => { const c = getComputedStyle(a); return c.textDecorationLine.includes('underline') && c.textDecorationColor !== c.color ? `${a.textContent}: ${c.textDecorationColor} under ${c.color}` : null; }).filter(Boolean));
      assert.deepEqual(lines, [], 'the open row\'s links underlined in their words\' color');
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
      const cardText = await within(page, "porch-rail-sw's card", page.locator('[data-strip="porch-rail-sw"]').innerText());
      // The card as FX3a's WS29 has it: the design's lines in its order with the view's first (Fed by, in Wiring), the
      // controller's lights counted from 1 as on every screen, where its data comes in in words.
      assert.match(cardText, /Fed by\nPorch, output 1 · lights 301 to 540\nIts data comes in at its start\.\nPlace\nPorch rail · Porch\nLights\n240 · working\nCorners\n[^\n]+\nPower\n[\s\S]*\nShowing now\n/);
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
      // And measured: before the first sample after a change the path cannot count what is dark, so it names only the
      // controller; once a sample is in it leads with the confirmed cause, no look (FX1b: the chance failure WP17 saw
      // was this read taking the first answer; TestNoLookIsSaidOnceMeasured holds the two answers in Go).
      await within(page, "awning's strip card measured: no look covers it", stripRow.getByText(/because no look is on it/).waitFor());
      const words = await stripRow.innerText();
      // A confirmed cause leads what is not known (FX1, D11): here, that no look covers it.
      // One plain sentence, the confirmed cause first (FX1b, P11).
      assert.match(words, /Showing now\nLight state unknown\nIt's dark because no look is on it\. What it shows is not known: Glowstack can't reach the controller\./);
      assert.doesNotMatch(words, /sending it/);
      // The key names the controllers' states that are on the screen, and no other.
      const keyed = await page.locator('[data-key-state]').evaluateAll((els) => els.map((e) => e.dataset.keyState));
      const shown = await page.locator('[data-controller][data-state]').evaluateAll((els) => [...new Set(els.map((e) => e.dataset.state))]);
      assert.deepEqual([...keyed].sort(), [...shown].sort());
      // FX6a, WT25: each state's mark in the key is a badge the house draws in that state, a controller's own number
      // (not a "#"): a number that a controller in that state has in the list. It holds the view as it opens with a
      // strip open; not a state that no controller is in (keyed with "1", which this house never shows).
      const samples = await page.evaluate(() => [...document.querySelectorAll('[data-key-state]')].map((e) => ({
        state: e.dataset.keyState,
        n: e.querySelector('[data-badge]')?.textContent?.trim(),
        theirs: [...document.querySelectorAll(`li[data-controller][data-state="${e.dataset.keyState}"] > button [data-badge]`)].map((b) => b.textContent.trim()),
      })));
      for (const x of samples) assert.ok(x.theirs.includes(x.n), `the key's ${x.state}: a badge numbered as a controller in that state: ${JSON.stringify(x)}`);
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
      assert.match(words, /Showing now\nNone of its lights is lit\nIt's dark because the whole house is at 0%/); // the plain first sentence (FX1b, P11)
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
    // Every read is bounded and names its route (review 1, S5).
    const get = async (path) => {
      const c = new AbortController();
      return within(null, `GET ${path}`, fetch(`${gs.url}/api/ui/v1/${path}`, { signal: c.signal }).then((r) => r.json()), 10_000).finally(() => c.abort());
    };
    // The desk: Travel's key says the scale in the path's words, from the server's figures (path.ts, scaleWords).
    const desk = await open(DESK, 'workshop/views/travel?path=fence-walk');
    try {
      const { page, errors } = desk;
      const pv = await get('views/travel?path=fence-walk');
      const key = page.locator('main ul[aria-label="Key"] li[data-key="scale"]');
      await within(page, "Travel's key, once the path's figures are in", key.waitFor());
      assert.equal(await key.innerText(), scaleWords(pv));
      // The arrows are placed by the picture's projection: read once the house is drawn.
      await within(page, 'the house drawn', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
      await within(page, 'an arrow on the path, once the house is drawn', page.locator('[data-path-arrow]').first().waitFor());
      // A strip's name in the list points at it as the house does, and a press keeps it (review 1, S4); a place's
      // strips past eight open on demand.
      const named = page.locator('[data-point-strip]').first();
      if (!(await named.count())) await page.locator('[aria-label="The path, laid straight"] [aria-expanded="false"]').first().click();
      const sid = await named.getAttribute('data-point-strip');
      // Every name that points, and every disclosure, is 24 px or more to press (review 2, R2-S2).
      for (const h of await page.locator('[aria-label="The path, laid straight"] button').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) assert.ok(h >= 24, `a list control ${h} px tall`);
      await fromThePicture(page, named);
      await named.hover();
      await within(page, "the pointed strip's card", page.locator(`[data-card="${sid}"]`).waitFor());
      await named.click();
      assert.equal(await named.getAttribute('aria-pressed'), 'true');
      await named.click();
      // Switching views keeps the camera: the back house turned by the keyboard, then the Stretch chip; a point of
      // the house projects where it did (the same picture, not a new one at its starting camera).
      await page.locator('[data-side="back"] canvas').focus();
      for (let i = 0; i < 4; i++) await page.keyboard.press('Control+ArrowRight');
      const at = () => page.evaluate(() => window.glowstack.house().project([[0, 0, 0], [10, 5, 2]]).map((p) => [Math.round(p.x), Math.round(p.y)]));
      const turned = await at();
      await page.locator('[data-view-chip="stretch"]').click();
      await within(page, "Stretch's address", page.waitForURL(/workshop\/views\/stretch\?path=fence-walk$/));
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
      // And each line keeps LABEL_GAP from every other line and every name but its own, as drawn (review 1, S3).
      const lines = await page.locator('[data-side="front"] [data-place-line]').evaluateAll((els) => els.map((e) => {
        const o = e.ownerSVGElement.getBoundingClientRect();
        const n = (k) => Number(e.getAttribute(k));
        return { id: e.dataset.placeLine, x1: o.x + n('x1'), y1: o.y + n('y1'), x2: o.x + n('x2'), y2: o.y + n('y2') };
      }));
      for (const l of lines) {
        for (const b of boxes) if (b.id !== l.id) assert.ok(boxGap(l, b) >= LABEL_GAP - 0.5, `${l.id}'s line and ${b.id}'s name: ${JSON.stringify([l, b])}`);
        for (const m of lines) if (m !== l) assert.ok(segGap(l, m) >= LABEL_GAP - 0.5, `${l.id}'s and ${m.id}'s lines`);
      }
      // Power: its scale's top is the largest of each output's least limit (power.ts, powerTop): on this site the
      // west fence's outputs 3 and 4, 6.5 A, under their controller's 20 A and their full draw.
      await page.locator('[data-view-chip="power"]').click();
      const scale = page.locator('main ul[aria-label="Key"] li[data-key="scale"]');
      await within(page, "Power's key, once health is in", scale.waitFor());
      assert.equal(await scale.innerText(), 'Current on the output that feeds it, from 0 A (darker) to 6.5 A (lighter)');
      // The names that point on Places and Power are 24 px or more to press (review 2, R2-S2).
      const tall = async (where) => {
        const hs = await page.locator(`${where} [data-point-strip]`).evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
        assert.ok(hs.length > 0 && hs.every((h) => h >= 24), `${where}: ${hs.join(', ')} px`);
      };
      await tall('[aria-label="Power by controller"]');
      await page.locator('[data-view-chip="places"]').click();
      await within(page, "Places' panel", page.locator('[aria-label="Places by zone"]').waitFor());
      await tall('[aria-label="Places by zone"]');
      await page.locator('[data-view-chip="power"]').click();
      await within(page, "Power's key again", scale.waitFor());
      assert.equal(await page.evaluate(() => window.glowstack.frames()), null, 'a view asks for no frames');
      // A read of a path's figures that fails says so, with Try again, which reads it again (review 1, S7).
      const failing = (r) => r.abort();
      await page.route(/\/api\/ui\/v1\/views\/travel\?/, failing);
      await goto(page, `${gs.url}/v2/workshop/views/travel?path=around-the-tower`);
      const failed = page.locator('[aria-label="The path, laid straight"] [data-read-failed]');
      await within(page, 'the failed read, said', failed.waitFor());
      await page.unroute(/\/api\/ui\/v1\/views\/travel\?/, failing);
      await failed.getByRole('button', { name: 'Try again' }).click();
      await within(page, "Travel's key, once read again", key.waitFor());
      assert.equal(await failed.count(), 0, 'the answer clears the failure');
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
      // S2: Power keeps a row for a controller with no figures (awning, stopped from the start), with why.
      await page.locator('[data-view-chip="power"]').click();
      await within(page, "awning's row on the phone's Power", page.locator('[data-row="awning"]', { hasText: 'Not answering, and no figures from before' }).waitFor());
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
      await within(page, 'the moved chip', page.locator('[data-moved-chip]').waitFor());
      const save = page.getByRole('button', { name: 'Save', exact: true });
      await within(page, 'Save, once the move is answered', page.waitForFunction(() => {
        const b = [...document.querySelectorAll('[data-question] button')].find((x) => x.textContent === 'Save');
        return !!b && !b.disabled && b.getAttribute('aria-disabled') !== 'true';
      }));
      await save.click();
      const q = page.locator('[data-question="save"]');
      await within(page, "Save's question", q.waitFor());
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
      const newButton = page.locator('[data-save-as-new] button', { hasText: 'Save as a new path' });
      const heldThen = await paused(page, async () => {
        const first = await commandAnswer(page, 'travel.draft', { hold: true });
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

      // K2d's foreign write (decision 34): A holds the new path's handle and moves it; B saves the path. A's press ends
      // there, its handle is drawn again on the saved path, and the rest of the held drag sends nothing.
      await goto(page, `${gs.url}/v2/workshop/travel?path=${encodeURIComponent(kept.id)}`);
      await within(page, "the new path's handle", grip.waitFor());
      const hold = async () => {
        const box = await grip.boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2 + 10, { steps: 4 });
        return box;
      };
      let box = await hold();
      await within(page, "the held move, this screen's", page.locator(`[data-path="${kept.id}"] [data-tag="moved"]`).waitFor());
      await within(b.page, 'B: the path in the list', b.page.locator(`[data-path="${kept.id}"]`).waitFor());
      // B saves it from another node (a definition other than the saved one, so a write the server lists).
      const other = (await get('site')).nodes.find((n) => n.id !== kept.def.origin).id;
      const theirs = { ...kept.def, origin: other };
      const saved = await within(b.page, 'B saves it', b.page.evaluate(([id, v, def]) => window.glowstack.send('travel.save', { travel: id, version: v, def }), [kept.id, kept.version, theirs]));
      assert.equal(saved.kind, 'done', JSON.stringify(saved));
      await within(page, "A: saved on another screen, said", page.locator('[data-changed-elsewhere]').waitFor());
      const before = sent.filter((x) => x === 'travel.draft').length;
      await page.mouse.move(box.x + box.width / 2 + 70, box.y + box.height / 2 + 30, { steps: 4 });
      await page.mouse.up();
      assert.equal(sent.filter((x) => x === 'travel.draft').length, before, 'the press held across another hand\'s save sent nothing more');

      // M4: A holds the handle again; B deletes the path.
      box = await hold();
      const now = (await get('site')).travels.find((t) => t.id === kept.id);
      const del = await within(b.page, 'B deletes it', b.page.evaluate(([id, v]) => window.glowstack.send('travel.delete', { travel: id, version: v }), [kept.id, now.version]));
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

  // FX3a, WS1: "lighting" is light Glowstack sends, not frames. Its own server (the house is cleared). With nothing on
  // the house, and then a look on with every dimmer at 0, the phone's Controllers tile, the desk's tree and the Wiring
  // view's badges say no controller is lighting; a look on the porch's rail makes the porch alone lighting. The
  // server's rule is health_test.go's table; this reads that the four screens follow it.
  test('FX3a, WS1: no controller reads as lighting on a dark house, and a look lights only the controllers it reaches', { skip }, async () => {
    const own = await startGlowstack(undefined, { fakes: true });
    const api = async (method, path, body) => {
      const c = new AbortController();
      // The body is read inside the bound, before the request is let go.
      const read = fetch(`${own.url}${path}`, { method, signal: c.signal, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
        .then(async (r) => ({ status: r.status, text: await r.text() }));
      return within(null, `${method} ${path}`, read, 10_000).finally(() => c.abort());
    };
    const desk = await browser.newContext(DESK);
    const phone = await browser.newContext(PHONE);
    try {
      const errors = [];
      const d = await desk.newPage();
      const p = await phone.newPage();
      for (const x of [d, p]) x.on('pageerror', (e) => errors.push(e.message));
      await api('DELETE', '/api/v1/layers');
      await goto(d, `${own.url}/v2/workshop`);
      await goto(p, `${own.url}/v2/workshop`);
      const tree = d.locator('li[data-controller][data-state]');
      // Settled when the porch says it is sent nothing lit: a sample of the dark house has reached Health ("idle" alone
      // is also the state before any sample, so it is not what is waited for).
      await within(d, 'the desk: the porch answering, nothing lit', d.locator('li[data-controller="porch"]', { hasText: 'Answering, nothing lit' }).waitFor());
      const lit = async () => (await tree.evaluateAll((els) => els.filter((e) => e.dataset.state === 'lighting').map((e) => e.dataset.controller))).sort();
      assert.deepEqual(await lit(), [], 'the desk on a dark house');
      const tile = p.locator('a[aria-label^="Controllers:"]');
      await within(p, "the phone's Controllers tile, none lighting", p.locator('a[aria-label^="Controllers: 0 of "]').waitFor());
      // Review 1, S4: nothing needs the owner on this server's dark house. "Nothing needs you." is said once in the
      // page, hidden text included (WS55), and under it the setup line opens the strips not wired yet, a whole target:
      // 44 px by touch, 24 px at a desk (WS26; S2).
      for (const [x, least, what] of [[p, 44, 'the phone'], [d, 24, 'the desk']]) {
        await within(x, `${what}: no need`, x.locator('[data-needs="0"]').waitFor());
        assert.equal(await x.evaluate(() => document.body.textContent.split('Nothing needs you.').length - 1), 1, `${what}: said once`);
        const setup = x.locator('[data-setup]');
        await within(x, `${what}: the setup line`, setup.waitFor());
        assert.match(await within(x, `${what}: the setup line's link`, setup.getAttribute('href')), /workshop\/health\/strips\?row=not_wired$/);
        const box = await within(x, `${what}: the setup line measured`, setup.boundingBox());
        assert.ok(box && box.height >= least, `${what}: the setup line is ${box?.height} px tall, at least ${least}`);
      }
      assert.equal(await tile.locator('[data-state="lighting"]').count(), 0, 'no glowing mark on the tile');
      await goto(p, `${own.url}/v2/workshop/views/wiring`);
      await within(p, "the Wiring view's porch badge, outlined", p.locator('[data-controller="porch"] [data-badge="outline"]').waitFor());
      assert.equal(await p.locator('[data-badge="filled"]').count(), 0, 'no filled badge on a dark house');
      // A look on, every dimmer at 0: still dark.
      const zones = JSON.parse((await api('GET', '/api/ui/v1/site')).text).zones;
      const dim = async (level) => {
        for (const z of zones) {
          const r = await within(d, `dimmer ${z.id} at ${level}`, d.evaluate(([id, l]) => window.glowstack.send('dimmer.set', { zone: id, level: l }), [z.id, level]));
          assert.equal(r.kind, 'done', JSON.stringify(r));
        }
      };
      await dim(0);
      await api('POST', '/api/v1/layers', { target: 'porch-rail', effect: 'solid', params: { color: '#ff0000', fade_in: '0 s', fade_out: '0 s' } });
      await within(d, 'the porch still idle, the look dimmed to nothing', d.locator('li[data-controller="porch"][data-state="idle"]').waitFor());
      assert.deepEqual(await lit(), [], 'every dimmer at 0');
      // The dimmers back up: the porch alone is lighting, and says how many strips.
      await dim(1);
      await within(d, 'the porch lighting', d.locator('li[data-controller="porch"][data-state="lighting"]').waitFor());
      assert.deepEqual(await lit(), ['porch'], 'only the controller the look reaches');
      assert.match(await within(d, "the porch's row's words", d.locator('li[data-controller="porch"]').innerText()), /Lighting 4 strips/);
      await within(p, "the Wiring view's porch badge, filled", p.locator('[data-controller="porch"] [data-badge="filled"]').waitFor());
      // The list's rows (not the house's badges or the key's sample): the porch's alone is filled.
      const filled = await p.locator('li[data-controller]').evaluateAll((els) => els.filter((e) => e.querySelector(':scope > button [data-badge="filled"]')).map((e) => e.dataset.controller));
      assert.deepEqual(filled, ['porch']);
      assert.deepEqual(errors, []);
    } finally {
      await desk.close();
      await phone.close();
      await own.stop();
    }
  });

  // FX3a review 2, M4: with sampling stopped (the server's seam: it asks for no sample, and nothing sent or on the house
  // changes), what is lit is not taken as now on any surface: an open strip card, Health's tree, the phone's tile, the
  // Wiring badge and its key say it is not measured lately, in one phrase; with sampling back, they are lit again.
  test('FX3a review 2, M4: an open strip card, the tree, the tile and a badge through sampling stopping and coming back', { skip }, async () => {
    const own = await startGlowstack(undefined, { fakes: true });
    const api = async (method, path, body) => {
      const c = new AbortController();
      const read = fetch(`${own.url}${path}`, { method, signal: c.signal, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
        .then(async (r) => ({ status: r.status, text: await r.text() }));
      return within(null, `${method} ${path}`, read, 10_000).finally(() => c.abort());
    };
    const desk = await browser.newContext(DESK);
    const phone = await browser.newContext(PHONE);
    try {
      const errors = [];
      const [card, tree, p, pw] = [await desk.newPage(), await desk.newPage(), await phone.newPage(), await phone.newPage()];
      for (const x of [card, tree, p, pw]) x.on('pageerror', (e) => errors.push(e.message));
      await api('DELETE', '/api/v1/layers');
      await api('POST', '/api/v1/layers', { target: 'porch-rail', effect: 'solid', params: { color: '#ff0000', fade_in: '0 s', fade_out: '0 s' } });
      await goto(card, `${own.url}/v2/workshop/views/wiring?strip=porch-rail-west`);
      await goto(tree, `${own.url}/v2/workshop`);
      await goto(p, `${own.url}/v2/workshop`);
      await goto(pw, `${own.url}/v2/workshop/views/wiring`);
      const open = card.locator('[data-card="porch-rail-west"]');
      const row = tree.locator('li[data-controller="porch"]');
      const tile = p.locator('a[aria-label^="Controllers:"]');
      // The phone's Wiring list: the porch's row's own badge (not the house's or the key's sample).
      const badge = pw.locator('li[data-controller="porch"] > button [data-badge]');
      const lit = async (when) => {
        await within(card, `${when}: the open card lit`, open.filter({ hasText: /lights lit/ }).waitFor());
        await within(tree, `${when}: the tree's porch lighting`, row.filter({ hasText: 'Lighting 4 strips' }).waitFor());
        await within(p, `${when}: the tile, the porch lighting`, p.locator('a[aria-label^="Controllers: 1 of "]').waitFor());
        await within(pw, `${when}: the porch's badge filled`, pw.locator('li[data-controller="porch"] > button [data-badge="filled"]').waitFor());
        assert.ok(!/measured lately/.test(await within(p, `${when}: the tile's words`, tile.innerText())), `${when}: the tile says nothing of not measured`);
      };
      await lit('sampling');
      await within(null, 'sampling stopped', own.toggleSampling());
      const lately = "hasn’t been measured lately";
      await within(card, 'stopped: the open card not known', open.filter({ hasText: /hasn['’]t been measured lately/ }).waitFor());
      assert.ok(!/lights lit|isn't dark/.test(await within(card, "stopped: the card's words", open.innerText())), 'stopped: the card claims no light');
      await within(tree, 'stopped: the tree says so', row.filter({ hasText: `Answering; what it is sent ${lately}` }).waitFor());
      await within(p, 'stopped: the tile says so', tile.filter({ hasText: /not measured lately/ }).waitFor());
      await within(pw, "stopped: the porch's badge, an answering mark", pw.locator('li[data-controller="porch"] > button [data-badge="outline"]').waitFor());
      assert.equal(await within(pw, "stopped: the porch's badge", badge.getAttribute('data-badge')), 'outline', 'stopped: an answering mark, not lit, no fifth shape');
      await within(pw, "stopped: the porch's row says so", pw.locator('li[data-controller="porch"]').filter({ hasText: lately }).first().waitFor());
      assert.match(await within(card, 'stopped: the key', card.locator('ul[aria-label="Key"]').innerText()), new RegExp(`Answering, idle, or what it is sent ${lately}`));
      await within(null, 'sampling started again', own.toggleSampling());
      await lit('sampling again');
      assert.deepEqual(errors, []);
    } finally {
      await desk.close();
      await phone.close();
      await own.stop();
    }
  });

  // FX3a, WS2: slow sends that matter are a need. Its own server, on a copy of the large site whose porch controller is
  // set to take 100,000 frames a second, a frame period of 10 us. Every porch frame is several packets and the sender
  // waits its packet gap (100 us) between them, so every send to it takes longer than its period by the sender's own
  // construction, not by how busy the machine is: each is a slow send, and the share passes the threshold once 200 are
  // sent (5 s at the loop's 40 a second; the bound below is 30 s). The phone's Workshop: the headline is not "Nothing
  // needs you.", a card names the porch, its tap opens Frames on the porch's row.
  // The comparisons are made at one health revision (review 1, M2): once the card is shown, every health topic the page
  // is sent is that revision (its socket is routed here), and each rendered figure is compared with that revision's, never with a
  // figure read at another moment. How many slow sends the real sender counted is reported, not asserted.
  test('FX3a, WS2: a controller whose sends outlast its frame time is a need, its card opens Frames on its row', { skip }, async (t) => {
    const site = mkdtempSync(join(tmpdir(), 'glowstack-ws2-'));
    cpSync(join(ROOT, 'examples/fictional-large'), site, { recursive: true });
    const ctl = join(site, 'config', 'controllers.yaml');
    const yaml = readFileSync(ctl, 'utf8');
    const quick = yaml.replace(/(- id: porch\n(?:.*\n)*?    max_fps: )40/, '$1100000');
    assert.notEqual(quick, yaml, 'the porch asks for 100,000 frames a second');
    writeFileSync(ctl, quick);
    const own = await startGlowstack(site, { fakes: true, fps: 40 });
    const ctx = await browser.newContext(PHONE);
    // The page's socket, through this process: the last health topic it was sent, and, once frozen, none newer.
    let frozen = false;
    let health = null;
    await ctx.routeWebSocket(/\/api\/ui\/v1\/ws\?/, (ws) => {
      const server = ws.connectToServer();
      server.onMessage((m) => {
        if (typeof m === 'string') {
          const msg = JSON.parse(m);
          if (msg.type === 'state' && msg.topics?.health) {
            if (frozen) {
              // The frozen revision again, whatever the server now says: a page that asks for health anew (Frames,
              // opened from the card) is given the one revision every figure is compared with.
              msg.topics.health = health;
              m = JSON.stringify(msg);
            } else {
              health = msg.topics.health;
            }
          }
        }
        ws.send(m);
      });
    });
    const n = (x) => x.toLocaleString('en-US');
    try {
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await goto(page, `${own.url}/v2/workshop`);
      // The porch's card, by where it leads (review 2, M2r): another controller may cross the threshold too, or first, on
      // a busy machine, and its card is no part of what is compared. The revision is frozen once the porch's is there.
      const card = page.locator('[data-need="late_frames"][href$="workshop/health/frames?row=porch"]');
      await within(page, "the porch's slow-sends card", card.waitFor({ timeout: 0 }), 30_000);
      frozen = true;
      const at = health;
      const porch = at.controllers.find((c) => c.id === 'porch');
      assert.ok(at.needs.some((x) => x.kind === 'late_frames' && x.controller === 'porch'), 'the revision has the need');
      t.diagnostic(`the real sender: ${porch.frames.late_hour} slow sends of ${porch.frames.sent_hour} sent to the porch`);
      // Every figure on the screen settles on the frozen revision's, then is read.
      const shows = (what, loc, text) => within(page, what, loc.filter({ hasText: text }).first().waitFor());
      await shows("the card: the porch's figures", card, `${n(porch.frames.late_hour)} slow sends, `);
      assert.equal(await page.getByText('Nothing needs you.').count(), 0, 'the headline is not "Nothing needs you."');
      assert.match(await within(page, "the card's words", card.innerText()), /Porch's sends are slow[\s\S]*of [\d,]+ sent in about the last hour · it clears as that hour passes/);
      // The tile: every controller's slow sends of that revision, the porch's and any other's alike.
      const sum = at.controllers.reduce((a, c) => a + (c.frames?.late_hour ?? 0), 0);
      const sent = at.controllers.reduce((a, c) => a + (c.frames?.sent_hour ?? 0), 0);
      await within(page, 'the tile at the revision', page.waitForFunction((want) => document.querySelector('a[aria-label^="Frames:"]')?.getAttribute('aria-label')?.includes(want), `${n(sum)} slow sends, `));
      assert.match(await within(page, "the tile's label", page.locator('a[aria-label^="Frames:"]').getAttribute('aria-label')), new RegExp(`of ${n(sent)} sent`));
      await within(page, 'the card tapped', card.click());
      await within(page, "Frames, on the porch's row", page.waitForURL(/workshop\/health\/frames\?row=porch$/));
      const row = page.locator('[data-row="porch"]');
      await within(page, "the porch's row, open", row.locator('[data-help]').waitFor());
      await shows("the porch's row at the revision", row, `${n(porch.frames.late_hour)} slow sends, `);
      assert.match(await within(page, "the porch's row's words", row.innerText()), /enough to be a need/);
      // Each controller's row says its own figure of that revision: the tile is their total, never another moment's.
      for (const c of at.controllers.filter((x) => x.frames)) {
        const words = c.frames.late_hour === 0 ? 'no slow sends' : `${n(c.frames.late_hour)} slow send`;
        await shows(`${c.id}'s row at the revision`, page.locator(`[data-row="${c.id}"]`), words);
      }
      assert.deepEqual(errors, []);
    } finally {
      await ctx.close();
      await own.stop();
      rmSync(site, { recursive: true, force: true });
    }
  });

  // FX3a, WS8: with no power figures, the design's sentence is said once on each screen, in the panel (desk, phone, and
  // Health's Power detail), with the setting that would supply them; nothing refers to a mark that is not drawn. Its own
  // server, on a copy of the large site with every controller's led_ma taken out.
  test('FX3a, WS8: with no power figures, "No figures" is said once a screen, with the setting that supplies them', { skip }, async () => {
    const site = mkdtempSync(join(tmpdir(), 'glowstack-ws8-'));
    cpSync(join(ROOT, 'examples/fictional-large'), site, { recursive: true });
    const ctl = join(site, 'config', 'controllers.yaml');
    const yaml = readFileSync(ctl, 'utf8');
    const none = yaml.replace(/^\s*led_ma:.*\n/gm, '');
    assert.notEqual(none, yaml);
    writeFileSync(ctl, none);
    const own = await startGlowstack(site, { fakes: true });
    const desk = await browser.newContext(DESK);
    const phone = await browser.newContext(PHONE);
    try {
      const errors = [];
      const sentence = 'No figures: the config files do not say what a light draws';
      // Case aside: the phone's list label is set in capitals, and innerText gives them.
      const times = (page) => page.evaluate((s) => (document.querySelector('main')?.innerText ?? '').toLowerCase().split(s.toLowerCase()).length - 1, sentence);
      for (const [ctx, path, what] of [[desk, 'workshop/views/power', 'the desk\'s Power view'], [phone, 'workshop/views/power', 'the phone\'s Power view'], [desk, 'workshop/health/power', 'the desk\'s Health › Power'], [phone, 'workshop/health/power', 'the phone\'s Health › Power']]) {
        const page = await ctx.newPage();
        page.on('pageerror', (e) => errors.push(e.message));
        await goto(page, `${own.url}/v2/${path}`);
        await within(page, `${what}: the sentence`, page.getByText(sentence, { exact: false }).first().waitFor());
        assert.equal(await times(page), 1, `${what}: said once`);
        const words = await within(page, `${what}: its words`, page.locator('main').innerText());
        assert.doesNotMatch(words, /circled number/, `${what}: no mark that is not drawn`);
        // The setting that supplies them, named on every screen, Health's Power included (review 1, S1), in the quieter
        // line headed where it is set, and only there (FX6a, WT7).
        const where = await within(page, `${what}: where it is set`, page.locator('main [data-where]').innerText());
        assert.match(where, /^Where this is set\n/i, `${what}: the line is headed`);
        assert.match(where, /led_ma[\s\S]*controllers\.yaml|controllers\.yaml[\s\S]*led_ma/, `${what}: the setting named there`);
        assert.equal(words.split('led_ma').length - 1, 1, `${what}: the field named once`);
        await page.close();
      }
      assert.deepEqual(errors, []);
    } finally {
      await desk.close();
      await phone.close();
      await own.stop();
      rmSync(site, { recursive: true, force: true });
    }
  });

  // FX3a, WS56 and WS34: the panel's Duplicate opens the new copy; Rename is a form, Escape cancels it and Enter
  // saves it. On the copy, so no other case's path changes.
  test('FX3a, WS56 and WS34: Duplicate chooses the copy; Rename cancels on Escape and saves on Enter', { skip }, async () => {
    const desk = await open(DESK, 'workshop/travel?path=yard-sweep');
    try {
      const { page, errors } = desk;
      const panel = page.locator('section[aria-label="The path"]');
      await within(page, "Yard sweep's panel", panel.getByRole('button', { name: 'Duplicate', exact: true }).waitFor());
      await within(page, 'Duplicate pressed', panel.getByRole('button', { name: 'Duplicate', exact: true }).click());
      await within(page, 'the copy chosen', page.waitForURL((u) => !!u.searchParams.get('path') && u.searchParams.get('path') !== 'yard-sweep'));
      const copy = new URL(page.url()).searchParams.get('path');
      const name = panel.locator('h2').first();
      await within(page, "the copy's panel", page.locator(`[data-path="${copy}"][data-chosen]`).waitFor());
      const was = await within(page, "the copy's name", name.innerText());
      const form = page.locator(`[data-rename-path="${copy}"]`);
      await within(page, 'Rename pressed', panel.getByRole('button', { name: 'Rename', exact: true }).click());
      await within(page, 'the rename form', form.waitFor());
      await within(page, 'the new name typed', form.locator('input').fill('Spare sweep'));
      await within(page, 'Escape pressed', form.locator('input').press('Escape'));
      await within(page, 'Escape: the form gone', form.waitFor({ state: 'detached' }));
      assert.equal(await within(page, 'the name after Escape', name.innerText()), was, 'Escape keeps the name');
      await within(page, 'Rename pressed again', panel.getByRole('button', { name: 'Rename', exact: true }).click());
      await within(page, 'the rename form again', form.waitFor());
      await within(page, 'the new name typed again', form.locator('input').fill('Spare sweep'));
      await within(page, 'Enter pressed', form.locator('input').press('Enter'));
      await within(page, 'Enter: the name saved', panel.locator('h2', { hasText: 'Spare sweep' }).waitFor());
      // The form closes on the save's answer, which may come after the new name reaches the panel by the topic: waited
      // for, never read at a moment (a chance failure of this read at cc2c02cd).
      await within(page, 'the form closed on its save', form.waitFor({ state: 'detached' }));
      assert.deepEqual(errors, []);
    } finally {
      await desk.ctx.close();
    }
  });

  // FX6c, WT4 and WT31 (with WT33): a save on Travel paths that is not answered says what Glowstack has. A rename whose
  // request never reaches the server: its line names the saved name as Glowstack's and the typed one as not confirmed
  // and still in the field; nothing says the page shows what is saved; pressed again with the link back, the heading is
  // the new name and the line is gone. A Duplicate not answered offers Try again, which makes the copy, and the line
  // goes. Every apostrophe the app's. On copies, so no other case's path changes. Holds: a request that never reached
  // the server (unsent). Not held: an answer lost after the server did it (the write is then found: no line at all).
  test('FX6c, WT4 and WT31: a save on Travel paths not answered says which name Glowstack has, and Try again', { skip }, async () => {
    const desk = await open(DESK, 'workshop/travel?path=yard-sweep');
    try {
      const { page, errors } = desk;
      const panel = page.locator('section[aria-label="The path"]');
      const at = () => new URL(page.url()).searchParams.get('path');
      const duplicate = async (what) => {
        const from = at();
        await within(page, `${what}: Duplicate pressed`, panel.getByRole('button', { name: 'Duplicate', exact: true }).click());
        await within(page, `${what}: the copy chosen`, page.waitForURL((u) => !!u.searchParams.get('path') && u.searchParams.get('path') !== from));
        await within(page, `${what}: the copy's panel`, page.locator(`[data-path="${at()}"][data-chosen]`).waitFor());
        return at();
      };
      const copy = await duplicate('the copy');
      const heading = panel.locator('h2').first();
      const was = await within(page, "the copy's name", heading.innerText());
      const form = page.locator(`[data-rename-path="${copy}"]`);
      // The line under a press, once what is known of it is settled (not while it is being checked).
      const settledLine = (where, what) => within(page, `${what}: its line, settled`, where.locator('[role="alert"]').filter({ hasNotText: 'Checking' }).first().innerText());

      // The rename, its request failing before the server sees it.
      const typed = 'Spare sweep 6c';
      const unsent = await commandAnswer(page, 'travel.rename', { unsent: true });
      await within(page, 'Rename pressed', panel.getByRole('button', { name: 'Rename', exact: true }).click());
      await within(page, 'the new name typed', form.locator('input').fill(typed));
      await within(page, 'Enter pressed', form.locator('input').press('Enter'));
      await unsent.arrived;
      const line = await settledLine(form, 'the rename not answered');
      assert.ok(line.includes(`“${was}”`), `the saved name, named: ${line}`);
      assert.match(line, new RegExp(`Glowstack has it as “${was}”`), `the saved name is said to be Glowstack's: ${line}`);
      assert.ok(line.includes(`“${typed}”`) && /not confirmed|couldn’t confirm/.test(line), `the typed name, not confirmed: ${line}`);
      assert.match(line, /still in the field, and Save sends it again/, `the field and Save: ${line}`);
      assert.doesNotMatch(line, /'/, `the app's apostrophe (WT33): ${line}`);
      assert.equal(await within(page, 'the field read', form.locator('input').inputValue()), typed, 'the typed name is still in the field');
      assert.equal(await within(page, 'the heading read', heading.innerText()), was, 'the heading is the saved name');
      assert.doesNotMatch(await within(page, "the page's words", page.locator('main').innerText()), /shows what is saved/, 'nothing says the page shows what is saved');
      await unsent.stop();
      await within(page, 'Save pressed again', form.getByRole('button', { name: 'Save', exact: true }).click());
      await within(page, 'the new name is the heading', panel.locator('h2', { hasText: typed }).waitFor());
      await within(page, 'the form closed on its save', form.waitFor({ state: 'detached' }));
      assert.equal(await panel.locator('[role="alert"]').count(), 0, 'the line is gone');

      // Duplicate not answered: Try again in its line; then a Duplicate that succeeds, and the line goes.
      const unsentCopy = await commandAnswer(page, 'travel.duplicate', { unsent: true });
      await within(page, 'Duplicate pressed, not answered', panel.getByRole('button', { name: 'Duplicate', exact: true }).click());
      await unsentCopy.arrived;
      const dupLine = await settledLine(panel, 'the Duplicate not answered');
      assert.match(dupLine, new RegExp(`couldn’t confirm “${typed}” was copied`), `what is not known, by name: ${dupLine}`);
      assert.doesNotMatch(dupLine, /'/, `the app's apostrophe (WT33): ${dupLine}`);
      const again = panel.getByRole('button', { name: 'Try again', exact: true });
      await within(page, 'its Try again', again.waitFor());
      await unsentCopy.stop();
      const from = at();
      await within(page, 'Try again pressed', again.click());
      await within(page, 'the copy made and chosen', page.waitForURL((u) => !!u.searchParams.get('path') && u.searchParams.get('path') !== from));
      await within(page, "the new copy's panel", page.locator(`[data-path="${at()}"][data-chosen]`).waitFor());
      assert.doesNotMatch(await within(page, "the page's words after", page.locator('main').innerText()), /couldn’t confirm|couldn't confirm/, 'the line is gone once a Duplicate succeeds');
      assert.deepEqual(errors, []);
    } finally {
      await desk.ctx.close();
    }
  });

  // FX6c, WT9: a form that opens takes the keyboard, and gives it back. For each form the draft unit carries and each on
  // Travel paths, opened by its press: the keyboard is in its first field (a rename's whole name selected), and typing
  // at once changes it; after Cancel and after Escape the keyboard is on the control that opened it, or, where that is
  // gone (a row's menu, New group, the panel's Rename), on the row or the button that stands for it. Holds each form
  // opened by a press. Not held: where the house is (offered only on a site with no location), and Save as a new path
  // (it needs a moved path); a Save that closes a form is held by WR11's read (the keyboard on the saved group's row).
  test('FX6c, WT9: a form that opens takes the keyboard, and gives it back on Cancel and Escape', { skip }, async () => {
    const desk = await open(DESK, 'workshop/places');
    try {
      const { page, errors } = desk;
      const where = () => page.evaluate(() => {
        const a = document.activeElement;
        const field = a instanceof HTMLInputElement || a instanceof HTMLSelectElement || a instanceof HTMLTextAreaElement;
        return {
          tag: a?.tagName ?? null,
          inForm: !!a?.closest('[data-form-key]') && field,
          whole: a instanceof HTMLInputElement ? a.value.length > 0 && a.selectionStart === 0 && a.selectionEnd === a.value.length : null,
          text: a?.textContent?.trim().slice(0, 60) ?? '',
          name: a?.getAttribute('data-name') ?? null,
          path: a?.closest('li[data-path]')?.getAttribute('data-path') ?? null,
          timed: a?.closest('li[data-timed]')?.getAttribute('data-timed') ?? null,
        };
      });
      const inField = async (what, whole = false) => {
        await within(page, `${what}: the keyboard in the form's first field`, page.waitForFunction(() => {
          const a = document.activeElement;
          return !!a?.closest('[data-form-key]') && (a instanceof HTMLInputElement || a instanceof HTMLSelectElement || a instanceof HTMLTextAreaElement);
        }));
        const w = await where();
        if (whole) assert.equal(w.whole, true, `${what}: the whole name selected: ${JSON.stringify(w)}`);
        return w;
      };
      const typesAtOnce = async (what, field) => {
        await page.keyboard.type('Qz');
        assert.match(await within(page, `${what}: the field read`, field.inputValue()), /Qz$/, `${what}: typing at once changes the field`);
      };
      const back = async (what, test) => {
        let w = null;
        for (let i = 0; i < 40; i++) {
          w = await within(page, `${what}: where the keyboard is`, where());
          if (test(w)) return w;
          await within(page, `${what}: a frame`, page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => ok()))));
        }
        assert.fail(`${what}: the keyboard back on the opener or the row: it is at ${JSON.stringify(w)}`);
      };

      // Places: New group.
      const dock = page.locator('[data-editor-dock]');
      for (const close of ['Cancel', 'Escape']) {
        await within(page, 'New group pressed', page.getByRole('button', { name: 'New group', exact: true }).click());
        await inField(`New group (${close})`);
        await typesAtOnce('New group', dock.getByRole('textbox', { name: 'Name' }));
        if (close === 'Cancel') await within(page, 'Cancel pressed', dock.getByRole('button', { name: 'Cancel', exact: true }).click());
        else await page.keyboard.press('Escape');
        await within(page, `${close}: the editor gone`, dock.waitFor({ state: 'detached' }));
        await back(`New group, ${close}`, (w) => w.text === 'New group');
      }
      // Places: a zone's Rename and its other names; a group's change.
      const zone = page.locator('[data-tree] [data-row^="zone:"]').first();
      const zoneId = await within(page, 'a zone row', zone.locator('[data-name]').first().getAttribute('data-name'));
      const zoneName = await zone.locator('[data-name]').first().innerText();
      for (const [item, whole, form] of [['Rename', true, `[data-rename="${zoneId}"]`], [/other names/, false, `[data-also-editor="${zoneId}"]`]]) {
        for (const close of ['Cancel', 'Escape']) {
          await within(page, `${item}: the row's menu`, zone.getByRole('button', { name: `What to do with ${zoneName}`, exact: true }).first().click());
          await within(page, `${item}: the menu's item`, page.getByRole('menuitem', { name: item }).click());
          await inField(`${item} (${close})`, whole);
          await typesAtOnce(String(item), page.locator(`${form} input`));
          if (close === 'Cancel') await within(page, 'Cancel pressed', page.locator(form).getByRole('button', { name: 'Cancel', exact: true }).click());
          else await page.keyboard.press('Escape');
          await within(page, `${item}, ${close}: the form gone`, page.locator(form).waitFor({ state: 'detached' }));
          await back(`${item}, ${close}`, (w) => w.name === zoneId);
        }
      }
      const group = page.locator('[data-tree] [data-row^="group:"]').first();
      const groupId = await within(page, 'a group made here', group.locator('[data-name]').first().getAttribute('data-name'));
      const groupName = await group.locator('[data-name]').first().innerText();
      for (const close of ['Cancel', 'Escape']) {
        await within(page, "the group's menu", group.getByRole('button', { name: `What to do with ${groupName}`, exact: true }).first().click());
        await within(page, 'Change its places', page.getByRole('menuitem', { name: 'Change its places' }).click());
        await inField(`a group's change (${close})`);
        if (close === 'Cancel') await within(page, 'Cancel pressed', dock.getByRole('button', { name: 'Cancel', exact: true }).click());
        else await page.keyboard.press('Escape');
        await within(page, `a group's change, ${close}: gone`, dock.waitFor({ state: 'detached' }));
        await back(`a group's change, ${close}`, (w) => w.name === groupId);
      }

      // Travel paths: Rename in the panel, and from the row's menu.
      await goto(page, `${gs.url}/v2/workshop/travel?path=yard-sweep`);
      const panel = page.locator('section[aria-label="The path"]');
      const pathForm = page.locator('[data-rename-path="yard-sweep"]');
      for (const close of ['Cancel', 'Escape']) {
        await within(page, "the panel's Rename", panel.getByRole('button', { name: 'Rename', exact: true }).click());
        await inField(`a path's Rename (${close})`, true);
        await typesAtOnce("a path's Rename", pathForm.locator('input'));
        if (close === 'Cancel') await within(page, 'Cancel pressed', pathForm.getByRole('button', { name: 'Cancel', exact: true }).click());
        else await page.keyboard.press('Escape');
        await within(page, `a path's Rename, ${close}: gone`, pathForm.waitFor({ state: 'detached' }));
        await back(`a path's Rename, ${close}`, (w) => w.text === 'Rename' && !w.path);
      }
      const pathName = await panel.locator('h2').first().innerText();
      await within(page, "the row's menu", page.getByRole('button', { name: `${pathName}: more`, exact: true }).click());
      await within(page, 'Rename in the menu', page.getByRole('menuitem', { name: 'Rename' }).click());
      await inField("a path's Rename from its row", true);
      await page.keyboard.press('Escape');
      await back("a path's Rename from its row, Escape", (w) => w.path === 'yard-sweep');

      // Schedule: a new timed look, and a timed look's change.
      await goto(page, `${gs.url}/v2/workshop/schedule`);
      const add = page.getByRole('button', { name: 'Add a timed look' }).first();
      await within(page, 'the Schedule', add.waitFor());
      for (const close of ['Cancel', 'Escape']) {
        await within(page, 'Add a timed look pressed', add.click());
        await inField(`a new timed look (${close})`);
        const ed = page.locator('[data-timed-editor=":new"]');
        if (close === 'Cancel') await within(page, 'Discard pressed', ed.getByRole('button', { name: /^(Discard|Cancel|Close)$/ }).first().click());
        else await page.keyboard.press('Escape');
        await within(page, `a new timed look, ${close}: gone`, ed.waitFor({ state: 'detached' }));
        await back(`a new timed look, ${close}`, (w) => w.text === 'Add a timed look');
      }
      const row = page.locator('[data-timed]').filter({ has: page.locator('button[aria-pressed="false"]') }).first();
      const timedId = await within(page, 'a timed look not shown', row.getAttribute('data-timed'));
      await within(page, 'the timed look pressed', row.locator('button').first().click());
      await inField("a timed look's change");
      await page.keyboard.press('Escape');
      await within(page, "a timed look's change, Escape: gone", page.locator(`[data-timed-editor="${timedId}"]`).waitFor({ state: 'detached' }));
      await back("a timed look's change, Escape", (w) => w.timed === timedId);
      assert.deepEqual(errors, []);
    } finally {
      await desk.ctx.close();
    }
  });

  // FX3a, WS33: with owner tools off on a phone, every Workshop address shows the one gate (the shell's), with the way
  // to This phone, and nothing under it mounts; the desk-job pages keep their own screen. The setting is put back on.
  test('FX3a, WS33: with owner tools off, no Workshop address opens on the phone, and a desk-job page keeps its screen', { skip }, async () => {
    const phone = await open(PHONE, 'workshop?tools=off');
    try {
      const { page, errors } = phone;
      for (const path of ['workshop', 'workshop/health/frames', 'workshop/views/wiring', 'workshop/calibrate', 'workshop/calibrate/menu']) {
        await goto(page, `${gs.url}/v2/${path}`);
        await within(page, `${path}: the gate`, page.locator('[data-tools-off]').waitFor());
        assert.equal(await page.locator('[data-tools-off] a[href$="/device"]').count(), 1, `${path}: the way to This phone`);
        assert.equal(await page.locator('[data-row], [data-need], a[aria-label^="Controllers:"], [data-house-overlay]').count(), 0, `${path}: nothing under the gate`);
      }
      await goto(page, `${gs.url}/v2/workshop/travel`);
      await within(page, 'Travel paths: its own desk-job screen', page.getByText('This is done at a desk', { exact: false }).first().waitFor());
      assert.equal(await page.locator('[data-tools-off]').count(), 0);
      await goto(page, `${gs.url}/v2/workshop?tools=on`);
      await within(page, 'tools back on: the Workshop', page.locator('a[aria-label^="Controllers:"]').waitFor());
      assert.deepEqual(errors, []);
    } finally {
      await phone.ctx.close();
    }
  });

  // FX3a, WS52, WS18, WS17 at a desk: one header (the name, then one line of what the page is for, no eyebrow) on Health,
  // its details, Travel paths and the Views page; a detail has its total with its title and a way back to Health and
  // between the details; the Wiring view's cards list their strips with their outputs, and a strip's row points at it.
  test('FX3a, WS52, WS18, WS17: one header at a desk, Health\'s details link each other, Wiring\'s cards list their strips', { skip }, async () => {
    const desk = await open(DESK, 'workshop');
    try {
      const { page, errors } = desk;
      const header = page.locator('[data-page-header]');
      for (const [path, name] of [['workshop', 'Health'], ['workshop/health/frames', 'Frames'], ['workshop/travel', 'Travel paths']]) {
        await goto(page, `${gs.url}/v2/${path}`);
        await within(page, `${path}: its header`, header.waitFor());
        assert.equal(await within(page, `${path}: the name read`, header.locator('h1').innerText()), name, `${path}: the name`);
        assert.equal(await header.locator('p').count(), 1, `${path}: one line of what it is for`);
        assert.equal(await within(page, `${path}: the header's order`, header.evaluate((h) => h.firstElementChild?.querySelector('h1') !== null)), true, `${path}: the name first, no eyebrow`);
      }
      // A detail: its total with its title; the way to Health and between the details.
      await goto(page, `${gs.url}/v2/workshop/health/frames`);
      const nav = page.locator('nav[aria-label="Health’s pages"]');
      await within(page, "the detail's own way between Health's pages", nav.waitFor());
      assert.deepEqual(await nav.locator('a').allInnerTexts(), ['Overview', 'Frames', 'Power', 'Strips']);
      assert.match(await within(page, "the detail's header read", header.innerText()), /^Frames\s+\d+ a second/, 'the total with its title');
      await within(page, 'Power pressed', nav.getByRole('link', { name: 'Power', exact: true }).click());
      await within(page, 'to Power', page.waitForURL(/workshop\/health\/power$/));
      await within(page, 'Overview pressed', page.locator('nav[aria-label="Health’s pages"]').getByRole('link', { name: 'Overview', exact: true }).click());
      await within(page, 'back to Health', page.waitForURL(/\/v2\/workshop$/));
      // The Views page: no eyebrow either.
      await goto(page, `${gs.url}/v2/workshop/views/wiring`);
      await within(page, "Wiring's cards", page.locator('[data-feed-strip]').first().waitFor());
      assert.equal(await page.getByText('View', { exact: true }).count(), 0, 'no "View" eyebrow');
      // WS17: a card's strips as rows with their outputs; pointing at one shows its card.
      const row = page.locator('[data-feed-strip]').first();
      assert.match(await within(page, "the first strip row's words", row.innerText()), /outputs? \d|No output yet|no output/);
      const sid = await within(page, "the first strip row's strip", row.getAttribute('data-feed-strip'));
      // Pointed at once the page is still: the cards' state lines and the house in (the rows move up as they come, and
      // a row that moves from under the pointer is no longer pointed at).
      await within(page, "the cards' state lines in, the house drawn", page.waitForFunction(() => window.glowstack.house()?.state === 'drawn' && document.querySelectorAll('[data-controller]').length > 0 && ![...document.querySelectorAll('[data-controller]')].some((c) => c.textContent.includes('Not known yet'))));
      await page.evaluate(() => { window.__pointer = null; addEventListener('pointermove', (e) => { window.__pointer = [e.clientX, e.clientY]; }, { capture: true }); });
      await fromThePicture(page, row.locator('[data-point-strip]'));
      await within(page, 'the strip row pointed at', row.locator('[data-point-strip]').hover());
      try {
        await within(page, "the pointed strip's card", page.locator(`[data-card="${sid}"]`).waitFor());
      } catch (e) {
        // What was under the pointer, and where the row was, when the card did not come (DIAG, FX6a).
        const at = await page.evaluate((id) => { const b = document.querySelector(`[data-feed-strip="${id}"] [data-point-strip]`).getBoundingClientRect(); const p = window.__pointer; const u = p && document.elementFromPoint(p[0], p[1]); return { row: [b.x, b.y, b.width, b.height], pointer: p, under: u?.outerHTML.slice(0, 120), scrollY, card: document.querySelector('[data-card]')?.dataset.card }; }, sid);
        throw new Error(`${e.message}; DIAG ${JSON.stringify(at)}`);
      }
      // Review 1, M2: every pointer still there is kept, the newest shown, and what is left once it stops. The keyboard
      // on the second strip's name, the pointer over the first's: the first; the pointer off: the second, which still
      // has the keyboard. Then the reverse: the pointer resting on the first, the keyboard on the second and away: the
      // first again.
      const second = page.locator('[data-feed-strip]').nth(1);
      const sid2 = await second.getAttribute('data-feed-strip');
      const name2 = second.locator('[data-point-strip]');
      let step = 0;
      const card = (id) => within(page, `M2 step ${++step}, the card: ${id || 'none'}`, page.waitForFunction((k) => (document.querySelector('[data-card]')?.getAttribute('data-card') ?? '') === k, id));
      // Off every name and picture: on the list's heading, in view.
      const off = async () => {
        const h2 = page.locator('main h2', { hasText: /controllers?/ }).first();
        await h2.scrollIntoViewIfNeeded();
        const h = await h2.boundingBox();
        await page.mouse.move(h.x + 4, h.y + h.height / 2);
        assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName, [h.x + 4, h.y + h.height / 2]), 'H2', 'the pointer on the heading');
      };
      await off();
      await card('');
      await name2.focus();
      await card(sid2);
      await row.locator('[data-point-strip]').hover();
      await card(sid);
      await off();
      await card(sid2);
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-point-strip')), sid2, 'the second name still has the keyboard');
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      await row.locator('[data-point-strip]').hover();
      await card(sid);
      await name2.focus();
      await card(sid2);
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      await card(sid);
      await off();
      await card('');
      assert.deepEqual(errors, []);
    } finally {
      await desk.ctx.close();
    }
  });

  // FX3a, WS31 and WS32 on the phone: the chosen view's chip is in view when the screen opens (Places, Power: the far
  // end of the row); and the house stays drawn when the view changes with a strip chosen (Wiring, then Travel and on),
  // never blank space.
  test('FX3a, WS31 and WS32: the chosen chip is in view, and the house stays drawn across a change of view on the phone', { skip }, async () => {
    const phone = await open(PHONE, 'workshop/views/power');
    try {
      const { page, errors } = phone;
      const inView = (v) => page.locator(`[data-view-chip="${v}"]`).evaluate((e) => {
        const r = e.getBoundingClientRect();
        return r.left >= 0 && r.right <= window.innerWidth;
      });
      for (const v of ['power', 'places']) {
        await goto(page, `${gs.url}/v2/workshop/views/${v}`);
        await within(page, `${v}: its chip`, page.locator(`[data-view-chip="${v}"][aria-current="page"]`).waitFor());
        await within(page, `${v}: its chip brought into view`, page.waitForFunction((x) => {
          const r = document.querySelector(`[data-view-chip="${x}"]`)?.getBoundingClientRect();
          return !!r && r.left >= 0 && r.right <= window.innerWidth;
        }, v));
        assert.equal(await within(page, `${v}: its chip measured`, inView(v)), true);
      }
      // WS32: a strip chosen in Wiring, then each other view's chip in turn; the house is drawn each time.
      // The site read whole, its body included, inside one bound (review 1, M2).
      const site = await within(null, 'GET the site', fetch(`${gs.url}/api/ui/v1/site`).then((r) => r.json()), 10_000);
      const strip = site.strips.find((x) => x.condition === 'working').id;
      await goto(page, `${gs.url}/v2/workshop/views/wiring?strip=${strip}`);
      const drawn = (what) => within(page, what, page.waitForFunction(() => window.glowstack.house()?.state === 'drawn' && !!document.querySelector('main canvas')));
      await drawn('Wiring: the house drawn');
      // The guard of the work-round's going (FX5a2): Wiring alone gives an overlay, and the canvas drawn in Wiring is the
      // one drawn in every view after it, never a stage made again.
      const first = await within(page, 'Wiring: its canvas', page.locator('main canvas').first().elementHandle());
      for (const v of ['travel', 'stretch', 'measured', 'places', 'power', 'wiring']) {
        await within(page, `${v}: its chip pressed`, page.locator(`[data-view-chip="${v}"]`).click());
        await within(page, `${v}: its address`, page.waitForURL(new RegExp(`workshop/views/${v}`)));
        await drawn(`${v}: the house drawn after the change of view`);
        const box = await within(page, `${v}: the house measured`, page.locator('main canvas').first().boundingBox());
        assert.ok(box && box.width > 100 && box.height > 100, `${v}: the house has room, ${JSON.stringify(box)}`);
        // Drawn is not blank: the model is the scene, and the picture's pixels are not one flat field (a blank canvas's
        // screenshot compresses to almost nothing).
        assert.equal(await page.evaluate(() => window.glowstack.house().scene()), 'model', `${v}: the model is drawn`);
        const shot = await within(page, `${v}: the house's picture`, page.locator('main canvas').first().screenshot());
        assert.ok(shot.length > 8000, `${v}: the picture has something in it (${shot.length} bytes)`);
        assert.equal(await within(page, `${v}: the same canvas`, first.evaluate((c) => c.isConnected && c === document.querySelector('main canvas'))), true, `${v}: the canvas drawn in Wiring, not a stage made again`);
      }
      assert.deepEqual(errors, []);
    } finally {
      await phone.ctx.close();
    }
  });

  // FX5a2, WR14: on the phone every view frames the whole installation's lights to its card, from either side: the
  // placed lights fitted along the site camera. Review 1: at 390 and 320 wide, at 100% and 130% text, front and back,
  // the read waits for the lights' fit by name (a newer revision where there is one, that revision drawn, at the
  // canvas's size in both dimensions); then every placed light is projected, every one is in view and inside the
  // canvas on both axes, the limiting dimension is the fit's share of the card, and at every light's center the page
  // has the picture (the canvas, or a view's marks on its stage), never a control (M1: the side switch). The picture
  // starts there unmoved, with no Reset view; turned, Reset view shows, and pressed it fits the lights again.
  test('FX5a2, WR14: each phone view frames the whole installation\'s lights, front and back, at 390 and 320 and 130% text, nothing over them; Reset view returns to it', { skip }, async () => {
    for (const [width, scale] of [[390, 1], [390, 1.3], [320, 1], [320, 1.3]]) {
      const phone = await open({ ...PHONE, viewport: { width, height: 844 } }, 'workshop/views/wiring');
      const size = `${width} wide, ${scale * 100}% text`;
      try {
        const { page, ctx, errors } = phone;
        // The text's size set before the app runs (the document is parsed then, its scripts not yet run).
        if (scale !== 1) await ctx.addInitScript((s) => document.addEventListener('readystatechange', () => { document.documentElement.style.fontSize = `${s * 100}%`; }, { once: true }), scale);
        // The lights' fit, newer than after, drawn, at the canvas's size: its revision.
        const fitted = async (what, after = -1) => (await within(page, what, page.waitForFunction((a) => {
          const h = window.glowstack.house();
          const f = h?.state === 'drawn' ? h.fitted() : null;
          const c = document.querySelector('main canvas');
          return !!f && !!c && f.home === '"lights"' && f.rev > a && f.drawn === f.rev && f.size[0] === c.clientWidth && f.size[1] === c.clientHeight && f.rev;
        }, after))).jsonValue();
        const read = () => page.evaluate(() => {
          const h = window.glowstack.house();
          const c = document.querySelector('main canvas');
          const stage = c.parentElement.parentElement; // the picture's box, in the stage with a view's marks
          const r = c.getBoundingClientRect();
          const w = c.clientWidth, ht = c.clientHeight;
          const pts = h.project(h.lights(Infinity)); // every placed light, none sampled out
          let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, hidden = 0, out = 0;
          const over = new Set();
          let covered = 0;
          for (const q of pts) {
            if (!q.visible) hidden++;
            if (q.x < 0 || q.x > w || q.y < 0 || q.y > ht) out++;
            x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y);
            const e = document.elementFromPoint(r.left + q.x, r.top + q.y);
            if (!e || !(e === c || stage.contains(e))) {
              covered++;
              over.add(e ? `${e.tagName.toLowerCase()} ${e.getAttribute('aria-label') ?? e.textContent?.slice(0, 20) ?? ''}` : 'off the page');
            }
          }
          return { n: pts.length, hidden, out, covered, over: [...over].slice(0, 3), wide: (x1 - x0) / w, tall: (y1 - y0) / ht, moved: h.moved() };
        });
        const fits = async (what, after) => {
          const rev = await fitted(`${what}: the lights fitted and drawn`, after);
          const m = await read();
          assert.ok(m.n > 0 && m.hidden === 0 && m.out === 0, `${what}: every placed light in view and in the canvas, ${JSON.stringify(m)}`);
          // The limiting dimension is the fit's 0.92 of the card (house/camera.ts, FILL): the width on a wide site, the
          // height on a tall plan.
          assert.ok(Math.abs(Math.max(m.wide, m.tall) - 0.92) < 0.005, `${what}: the limiting dimension at the fit's share, ${JSON.stringify(m)}`);
          assert.equal(m.covered, 0, `${what}: no light under anything but the picture, ${JSON.stringify(m)}`);
          assert.equal(m.moved, false, `${what}: not moved`);
          return rev;
        };
        const reset = page.getByRole('button', { name: 'Reset view' });
        for (const v of ['wiring', 'travel', 'stretch', 'measured', 'places', 'power']) {
          await goto(page, `${gs.url}/v2/workshop/views/${v}`);
          const rev = await fits(`${size}, ${v}, from the front`);
          assert.equal(await reset.count(), 0, `${size}, ${v}: no Reset view before the view moved`);
          await within(page, `${v}: the back`, page.getByRole('button', { name: 'From the back' }).click());
          await fits(`${size}, ${v}, from the back`, rev); // the side changed is a new start view, fitted again
          assert.equal(await reset.count(), 0, `${size}, ${v}, from the back: no Reset view before the view moved`);
        }
        if (width === 390 && scale === 1) {
          // Turned by a key, it is moved and Reset view shows; Reset view fits the lights again, unmoved.
          const rev = await fitted('before the turn');
          await within(page, 'the picture focused', page.locator('main canvas').first().focus());
          await page.keyboard.press('ArrowRight');
          await within(page, 'Reset view, once moved', reset.waitFor());
          assert.equal(await page.evaluate(() => window.glowstack.house().moved()), true);
          await within(page, 'Reset view pressed', reset.click());
          await within(page, 'Reset view gone', reset.waitFor({ state: 'detached' }));
          await fits('after Reset view', rev);
        }
        assert.deepEqual(errors, []);
      } finally {
        await phone.ctx.close();
      }
    }
  });

  // FX6a, WT5: on the phone each view draws on the house every mark its key names, as the desk does. At 390x844, front
  // and back, on the lights' fit: for each key entry drawn over the picture (Measured's dot and ring, Travel's arrow, start,
  // gap and join, Stretch's middle, Places' names, Power's figures) at least one mark of it is on the picture, inside the
  // canvas, or the key does not name it. Measured: one mark per corner of each strip, each at least CORNER px across, a
  // measured corner's filled and an estimated one's not (the fill differs); and a strip's row says the count the house
  // has for it (its "M of T": T marks, M of them measured). It holds the views as they open and after a side changes;
  // not a strip chosen (its pill), and not the key's line kinds (a strip's own ink, the renderer's: dash, hair, line,
  // ramp, a zone's color).
  const CORNER = 8;
  const OVER = { measured: '[data-corner="measured"]', estimated: '[data-corner="estimated"]', arrow: '[data-path-arrow]', pin: '[data-pin]', gap: '[data-gap]', join: '[data-join]', pill: '[data-place-name]', figure: '[data-mark="output"]', then: '[data-mark="output"]' };
  test('FX6a, WT5: each phone view draws every mark its key names on the house; Measured a mark per corner, told apart by fill, a row\'s count the house\'s', { skip }, async () => {
    const phone = await open(PHONE, 'workshop/views/measured');
    try {
      const { page, errors } = phone;
      const fitted = async (what, after = -1) => (await within(page, what, page.waitForFunction((a) => {
        const h = window.glowstack.house();
        const f = h?.state === 'drawn' ? h.fitted() : null;
        const c = document.querySelector('main canvas');
        return !!f && !!c && f.home === '"lights"' && f.rev > a && f.drawn === f.rev && f.size[0] === c.clientWidth && f.size[1] === c.clientHeight && f.rev;
      }, after))).jsonValue();
      // FX6a, WT27: the switch's words at the size the view's chips use, once both are on the page.
      await within(page, 'the switch and the chips drawn', page.locator('[aria-label="From the back"]').and(page.locator('button')).waitFor());
      await within(page, 'the chips drawn', page.locator('[data-view-chip]').first().waitFor());
      const sizes = await within(page, 'the switch and the chips', page.evaluate(() => [document.querySelector('[aria-label="From the back"]'), document.querySelector('[data-view-chip]')].map((e) => getComputedStyle(e).fontSize)));
      assert.equal(sizes[0], sizes[1], `the switch's words at the chips' size: ${sizes.join(' and ')}`);
      for (const v of ['measured', 'travel', 'stretch', 'places', 'power']) {
        await goto(page, `${gs.url}/v2/workshop/views/${v}`);
        let rev = -1;
        for (const side of ['front', 'back']) {
          if (side === 'back') await within(page, `${v}: the back`, page.getByRole('button', { name: 'From the back' }).click());
          rev = await fitted(`${v}, ${side}: the lights fitted and drawn`, rev);
          // The key's entries whose marks are drawn over the picture, and the marks that are, inside the canvas: two frames
          // after the fit is drawn, the overlay drawn on it and the key told what it drew.
          await within(page, `${v}, ${side}: the key`, page.locator('main [aria-label="Key"] li[data-key]').first().waitFor());
          await within(page, `${v}, ${side}: two frames`, page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));
          const read = await within(page, `${v}, ${side}: the marks read`, page.evaluate((over) => {
            const c = document.querySelector('main canvas').getBoundingClientRect();
            // A mark's box on the page: an SVG mark's own box through its transform (its client rect is not to be relied
            // on for a path here), placed by its picture's; any other element's client rect.
            const box = (e) => {
              if (!(e instanceof SVGGraphicsElement) || e instanceof SVGSVGElement) return e.getBoundingClientRect();
              const b = e.getBBox();
              const m = e.getCTM();
              const o = e.ownerSVGElement.getBoundingClientRect();
              const pts = [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]].map(([x, y]) => new DOMPoint(x, y).matrixTransform(m));
              const xs = pts.map((p) => p.x + o.left), ys = pts.map((p) => p.y + o.top);
              return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
            };
            const inside = (e) => {
              const r = box(e);
              return r.width > 0 && r.left >= c.left - 0.5 && r.right <= c.right + 0.5 && r.top >= c.top - 0.5 && r.bottom <= c.bottom + 0.5;
            };
            const keys = [...document.querySelectorAll('main [aria-label="Key"] li[data-key]')].map((e) => e.dataset.key).filter((k) => over[k]);
            const missing = keys.filter((k) => ![...document.querySelectorAll(`main ${over[k]}`)].some(inside));
            const corners = [...document.querySelectorAll('main [data-corner]')].map((e) => {
              const r = box(e);
              return { strip: e.dataset.cornerStrip, measured: e.dataset.corner === 'measured', inside: inside(e), size: Math.min(r.width, r.height), fill: getComputedStyle(e).fill };
            });
            const rows = [...document.querySelectorAll('main li[data-strip]')].map((li) => {
              const m = /^(\d+) of (\d+)$/.exec(li.querySelector(':scope > button [class*="value"]')?.textContent?.trim() ?? '');
              return m ? { strip: li.dataset.strip, measured: Number(m[1]), total: Number(m[2]) } : null;
            }).filter(Boolean);
            return { keys, missing, corners, rows };
          }, OVER));
          assert.deepEqual(read.missing, [], `${v}, ${side}: every key entry drawn over the picture has a mark on it (key: ${read.keys.join(', ')})`);
          if (v !== 'measured') continue;
          assert.ok(read.rows.length > 0, 'Measured: strips with corners in the list');
          for (const r of read.rows) {
            const on = read.corners.filter((x) => x.strip === r.strip);
            assert.equal(on.length, r.total, `Measured, ${side}: ${r.strip}'s row says ${r.total} corners; the house draws ${on.length}`);
            assert.equal(on.filter((x) => x.measured).length, r.measured, `Measured, ${side}: ${r.strip}'s measured corners, the row's and the house's`);
          }
          for (const x of read.corners) {
            assert.ok(x.inside && x.size >= CORNER, `Measured, ${side}: a corner's mark inside the card, at least ${CORNER} px: ${JSON.stringify(x)}`);
          }
          const fills = (m) => new Set(read.corners.filter((x) => x.measured === m).map((x) => x.fill));
          for (const f of fills(true)) assert.ok(!fills(false).has(f), `Measured, ${side}: a measured corner's fill (${f}) is not an estimated one's`);
        }
      }
      assert.deepEqual(errors, []);
    } finally {
      await phone.ctx.close();
    }
  });

  // FX6a, WT21, WT17, WT34: Health on both devices. WT21: the "no controller yet" row draws the kit's mark for that
  // meaning, read by the name the kit gives it (kit/marks.ts, noController) against the mark /kit draws for it, the same
  // on both devices. WT17: on the phone, a controller's open row lists the strips it feeds one to a line, each link at
  // least 44 px tall, with no text of the list a lone comma. WT34: the key's first mark at the column of the rows' dots,
  // in the desk's heading row and over the phone's list, within 2 px. It holds Health as it opens and one row opened;
  // not a controller with no strips, nor the "and N more" of a long list.
  test('FX6a, WT21, WT17, WT34: Health\'s no-controller mark is the kit\'s on both devices; a row\'s strips one to a line, 44 px each; the key at the dots\' column', { skip }, async () => {
    // Its own server, on a copy of the large site where one controller is a stand-in ("unassigned-…"), so its strips
    // have no controller yet.
    // The site's own generator writes it (examples/fictional-large/gen, -stand-in), its scene file with it.
    const dir = mkdtempSync(join(tmpdir(), 'glowstack-wt21-'));
    execFileSync('go', ['run', './examples/fictional-large/gen', '-out', dir, '-stand-in', 'shed-side'], { cwd: ROOT, stdio: 'inherit' });
    const own = await startGlowstack(dir, { fakes: true });
    const desk = await open(DESK, 'kit', { server: own });
    const phone = await open(PHONE, 'workshop/health/controllers', { server: own });
    try {
      const kit = await within(desk.page, 'the kit\'s mark for no controller', desk.page.locator('[data-marks] [data-mark="noController"] svg').innerHTML());
      await goto(desk.page, `${own.url}/v2/workshop`);
      const deskMark = await within(desk.page, 'the desk\'s no-controller row\'s mark', desk.page.locator('main [data-mark-meaning="noController"] svg').innerHTML());
      const phoneMark = await within(phone.page, 'the phone\'s no-controller row\'s mark', phone.page.locator('main [data-mark-meaning="noController"] svg').innerHTML());
      assert.equal(deskMark, kit, 'at a desk: the kit\'s mark for "no controller yet"');
      assert.equal(phoneMark, kit, 'on the phone: the kit\'s mark for "no controller yet"');
      // WT34: the key's first mark and the first row's, x of their middles.
      const dots = (page) => within(page, 'the key\'s and the rows\' dots', page.evaluate(() => {
        const mid = (e) => { const r = e.getBoundingClientRect(); return r.left + r.width / 2; };
        const key = document.querySelector('main [aria-label="Key"] svg[data-state]');
        const row = document.querySelector('main ul[aria-label^="Controllers"] svg[data-state], main [data-detail] svg[data-state]');
        return { key: key && mid(key), row: row && mid(row), inHeading: !!key?.closest('[class*="columns"]') };
      }));
      const d = await dots(desk.page);
      assert.ok(d.inHeading && Math.abs(d.key - d.row) <= 2, `at a desk: the key in the list's heading row, at the dots' column: ${JSON.stringify(d)}`);
      const p = await dots(phone.page);
      assert.ok(Math.abs(p.key - p.row) <= 2, `on the phone: the key over the list at the dots' column: ${JSON.stringify(p)}`);
      // WT17: a controller's row opened; its strips one to a line.
      await within(phone.page, 'a controller\'s row opened', phone.page.locator('main li button[aria-expanded="false"]').first().click());
      const names = await within(phone.page, 'its strips read', phone.page.locator('main [data-names]').first().evaluate((ul) => ({
        rows: [...ul.querySelectorAll(':scope > li')].map((li) => { const a = li.querySelector('a'); const r = (a ?? li).getBoundingClientRect(); return { h: r.height, top: Math.round(r.top) }; }),
        texts: [...ul.querySelectorAll('*')].flatMap((e) => [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim())).filter((t) => t !== ''),
      })));
      assert.ok(names.rows.length > 1, 'a row with more than one strip');
      for (const r of names.rows) assert.ok(r.h >= 44, `each strip's link at least 44 px tall: ${JSON.stringify(names.rows)}`);
      assert.equal(new Set(names.rows.map((r) => r.top)).size, names.rows.length, 'one strip to a line');
      assert.ok(!names.texts.some((t) => /^[,·]$/.test(t)), `no comma standing alone: ${JSON.stringify(names.texts)}`);
      assert.deepEqual([...desk.errors, ...phone.errors], []);
    } finally {
      await desk.ctx.close();
      await phone.ctx.close();
      await own.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // FX6a, WT18: in the Travel view's chart at a desk, every name in the name column is one line and none is cut, at 1440
  // and 1024 px; a place's count of strips is under its name. It holds the chart as it opens on the first saved path,
  // its places closed; not a place opened to its strips, nor a name longer than the column's 46%.
  test('FX6a, WT18: the Travel chart\'s names one line each and whole, at 1440 and 1024', { skip }, async () => {
    for (const width of [1440, 1024]) {
      const desk = await open({ viewport: { width, height: 900 } }, 'workshop/views/travel');
      try {
        const { page, errors } = desk;
        await within(page, `${width}: the chart`, page.locator('[class*="lsName"]').first().waitFor());
        const names = await within(page, `${width}: its names read`, page.evaluate(() => [...document.querySelectorAll('[class*="lsName"]')].map((e) => {
          const t = e.querySelector('[class*="lsPlaceWords"] > span:first-child') ?? e;
          const lh = parseFloat(getComputedStyle(t).lineHeight);
          return { name: t.textContent, lines: Math.round(t.getBoundingClientRect().height / lh), cut: t.scrollWidth > t.clientWidth + 1 };
        })));
        assert.ok(names.length > 0, `${width}: names in the chart`);
        for (const n of names) assert.ok(n.lines === 1 && !n.cut, `${width}: "${n.name}" on one line, whole: ${JSON.stringify(n)}`);
        assert.deepEqual(errors, []);
      } finally {
        await desk.ctx.close();
      }
    }
  });

  // FX6a, WT6: the strip's card at a desk, a strip chosen (Power, by the address), at 1440x900 and 1280x720. No line of
  // it runs past the card's width; "Calibrate it" is whole in the window; while its lines go on below its room the card
  // says so ("More below"), and pressing it until it goes brings "Showing now" whole into the card's view. It holds the
  // card as the address opens it; not a strip pointed at and not kept, nor a strip whose lines fit.
  test('FX6a, WT6: the strip\'s card at a desk: no line past its width, "More below" while there is more, and it brings "Showing now" into view', { skip }, async () => {
    for (const [width, height] of [[1440, 900], [1280, 720]]) {
      const desk = await open({ viewport: { width, height } }, 'workshop/views/power?strip=shed-eave-south');
      try {
        const { page, errors } = desk;
        const card = page.locator('[data-card="shed-eave-south"]');
        await within(page, `${width}: the card`, card.locator('[data-card-body] dt').filter({ hasText: 'Showing now' }).waitFor());
        const read = () => card.evaluate((c) => {
          const b = c.querySelector('[data-card-body]');
          const o = b.getBoundingClientRect();
          const foot = c.querySelector('[data-card-foot] a, [data-card-foot] button')?.getBoundingClientRect();
          const wide = [...b.querySelectorAll('dt, dd')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent);
          const showing = [...b.querySelectorAll('dt')].find((d) => d.textContent === 'Showing now');
          const sv = showing.parentElement.getBoundingClientRect();
          return { more: b.scrollHeight - b.scrollTop - b.clientHeight > 1, wide, footIn: !!foot && foot.top >= 0 && foot.bottom <= innerHeight, showingIn: sv.top >= o.top - 0.5 && sv.bottom <= o.bottom + 0.5 };
        });
        let r = await within(page, `${width}: the card read`, read());
        assert.deepEqual(r.wide, [], `${width}: no line runs past the card's width`);
        assert.ok(r.footIn, `${width}: "Calibrate it" whole in the window`);
        const button = card.getByRole('button', { name: 'More below' });
        assert.equal(await button.count(), r.more ? 1 : 0, `${width}: "More below" exactly while the lines go on below: ${JSON.stringify(r)}`);
        for (let i = 0; i < 6 && r.more; i++) {
          // The lines' smooth scroll is done at the body's own scrollend (not a pause between two frames, which comes
          // partway through it).
          await card.evaluate((c) => { const b = c.querySelector('[data-card-body]'); window.__cardScrolled = new Promise((res) => b.addEventListener('scrollend', () => res(b.scrollTop), { once: true })); });
          await within(page, `${width}: More below pressed`, button.click());
          await within(page, `${width}: the lines scrolled`, page.evaluate(() => window.__cardScrolled));
          r = await within(page, `${width}: the card read again`, read());
        }
        assert.ok(r.showingIn, `${width}: "Showing now" whole in the card's view at the end: ${JSON.stringify(r)}`);
        assert.equal(await button.count(), 0, `${width}: "More below" gone at the end`);
        assert.deepEqual(errors, []);
      } finally {
        await desk.ctx.close();
      }
    }
  });

  // FX6a, WT10: at a desk (1440x900), on a copy of the large site where one controller is a stand-in (its strips have no
  // controller yet). In Wiring, under the controllers, the strips no controller feeds are listed under the key's words,
  // each once, in the house's order, each with its place, and each row chooses its strip (the card says "You chose" it).
  // In every view the phone's field is there, one textbox named "Find a strip", and a strip's name typed and Enter
  // chooses that strip as a click on it does. It holds each view as it opens with nothing chosen; not a strip found
  // from the matches by the arrows, nor a name that finds nothing.
  test('FX6a, WT10: at a desk the field finds and chooses a strip in every view; Wiring lists the strips no controller feeds, each row choosing its strip', { skip }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'glowstack-wt10-'));
    execFileSync('go', ['run', './examples/fictional-large/gen', '-out', dir, '-stand-in', 'shed-side'], { cwd: ROOT, stdio: 'inherit' });
    const own = await startGlowstack(dir, { fakes: true });
    const desk = await open(DESK, 'workshop/views/wiring', { server: own });
    try {
      const { page, errors } = desk;
      const site = await within(null, 'GET the site', fetch(`${own.url}/api/ui/v1/site`).then((r) => r.json()), 10_000);
      const unwired = site.strips.filter((x) => site.controllers[x.controller]?.unassigned).map((x) => x.id);
      assert.ok(unwired.length > 1, `strips with no controller on this site: ${unwired.length}`);
      const list = page.locator('[data-unassigned]');
      await within(page, 'the list of strips no controller feeds', list.locator('[data-point-strip]').first().waitFor());
      const listed = await within(page, 'that list read', list.evaluate((l) => ({
        words: l.querySelector('h1, h2, h3, [class*="cTitle"]').textContent,
        rows: [...l.querySelectorAll('li')].map((li) => ({ id: li.querySelector('[data-point-strip]')?.dataset.pointStrip, place: li.lastElementChild.textContent })),
      })));
      assert.equal(listed.words, 'Not assigned to a controller', "under the key's words for them");
      assert.deepEqual(listed.rows.map((r) => r.id), unwired, "each once, in the house's order");
      for (const r of listed.rows) assert.ok(r.place.length > 0 && r.place !== r.id, `${r.id}: its place said (${r.place})`);
      for (const id of unwired) {
        await within(page, `${id}'s row pressed`, list.locator(`[data-point-strip="${id}"]`).click());
        await within(page, `${id}: the card chose it`, page.locator(`[data-card="${id}"]`).filter({ hasText: 'You chose' }).waitFor());
      }
      // The field, in every view: a strip that is not chosen, found by its name.
      const target = site.strips.find((x) => x.id === 'porch-rail-west');
      for (const view of VIEWS) {
        await goto(page, `${own.url}/v2/workshop/views/${view}`);
        const field = page.getByRole('textbox', { name: 'Find a strip' });
        await within(page, `${view}: the field`, field.waitFor());
        assert.equal(await field.count(), 1, `${view}: one field`);
        await within(page, `${view}: the name typed`, field.fill(target.name));
        await within(page, `${view}: Enter`, field.press('Enter'));
        await within(page, `${view}: the card chose ${target.id}`, page.locator(`[data-card="${target.id}"]`).filter({ hasText: 'You chose' }).waitFor());
      }
      assert.deepEqual(errors, []);
    } finally {
      await desk.ctx.close();
      await own.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // FX6a: Wiring's controller cards at a desk hold their place while the controllers' first samples of what they are
  // sent come in (each card's line goes from "… hasn't been measured lately", three lines, to what it shows, one): the
  // cards' tops and their strips' rows are where they were in the first frame the cards were drawn, within the list at
  // 1440 and 1024, and on the page at 1440. At 1024 the key above takes a line and gives it back (said below).
  // It holds the page as it opens, on a server of its own for each width whose sampling is stopped until the first frame
  // is read and then started (the page asks for the samples: a second page would find the first's still fresh); not a
  // line longer than three lines in a card (none on this site).
  test('FX6a: Wiring\'s cards at a desk stay put while the controllers\' first samples come in', { skip }, async () => {
    for (const width of [1440, 1024]) {
      const own = await startGlowstack(undefined, { fakes: true });
      const ctx = await browser.newContext({ viewport: { width, height: 900 } });
      try {
        await within(null, `${width}: sampling stopped`, own.toggleSampling());
        await ctx.addInitScript(() => {
          const tick = () => {
            const cards = [...document.querySelectorAll('[data-controller]')];
            if (cards.length && document.querySelector('[data-feed-strip]')) {
              const at = () => ({ lately: cards.filter((c) => /measured lately/.test(c.textContent)).length, tops: cards.map((c) => Math.round(c.getBoundingClientRect().top + scrollY)), rows: [...document.querySelectorAll('[data-feed-strip]')].map((r) => Math.round(r.getBoundingClientRect().top + scrollY)), key: Math.round(document.querySelector('main ul[aria-label="Key"]').getBoundingClientRect().height), keyWords: document.querySelector('main ul[aria-label="Key"]').textContent, list: Math.round(cards[0].closest('ul').getBoundingClientRect().top + scrollY) });
              window.__cardsFirst = at();
              window.__cardsNow = at;
              return;
            }
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
        const page = await ctx.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await goto(page, `${own.url}/v2/workshop/views/wiring`);
        await within(page, `${width}: the cards drawn`, page.waitForFunction(() => !!window.__cardsFirst));
        await within(page, `${width}: the cards say they are not measured`, page.waitForFunction(() => window.__cardsNow().lately > 0));
        await within(null, `${width}: sampling started`, own.toggleSampling());
        await within(page, `${width}: every controller's sample in`, page.waitForFunction(() => window.__cardsNow().lately === 0 && window.glowstack.house()?.state === 'drawn'));
        const [first, now] = await page.evaluate(() => [window.__cardsFirst, window.__cardsNow()]);
        // Within the list, the cards and their rows hold at both widths.
        const inList = (r) => ({ tops: r.tops.map((t) => t - r.list), rows: r.rows.map((t) => t - r.list) });
        assert.deepEqual(inList(now), inList(first), `${width}: the cards' tops and their strips' rows held within the list`);
        if (width === 1440) assert.deepEqual([now.list, now.key], [first.list, first.key], '1440: the list itself held, the key on one line');
        // At 1024 the key's idle entry ("…, or what it is sent hasn't been measured lately") takes a second line while
        // it is so and gives it back after: the list moves by that and by nothing else (a fault left: the key names what
        // is on the screen, and holding a line for it is not this package's).
        else assert.equal(first.list - now.list, first.key - now.key, `${width}: the list moved by the key's change only: ${JSON.stringify([first.list, now.list, first.key, now.key])}`);
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
        await own.stop();
      }
    }
  });

  // FX6a, WT5 (the joint run's sweep): a pill drawn over the picture, and the line that says none of a path shows from a
  // side, are on top of anything put into the same overlay after them (Travel paths' handles portal their route line and
  // grips there: a pixel of that line was the ground of "Start · 0 ft" at 900 px). A positioned mark is put after them
  // over each, as the handles are; at points across each one, what is on top is the pill's own. And on Travel paths, whose
  // handles' layer (the off-picture marker) is drawn above the whole overlay, no pill meets that marker. Travel paths at
  // 900x700 (the sweep's size, where the marker shows) and the Places view at 1440; not the phone (no handles there).
  test('FX6a, WT5: a pill\'s words are on its own ground above anything put over the picture after it', { skip }, async () => {
    for (const [path, width, height, what] of [['workshop/travel', 900, 700, 'Start'], ['workshop/views/places', 1440, 900, null]]) {
      const desk = await open({ viewport: { width, height } }, path);
      try {
        const { page, errors } = desk;
        await within(page, `${path}: the house drawn`, page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
        const pill = page.locator('[class*="_pill_"], [class*="_namePill_"]');
        await within(page, `${path}: a pill`, (what ? pill.filter({ hasText: what }) : pill).first().waitFor());
        const covered = await within(page, `${path}: what is on top`, page.evaluate(() => {
          const st = document.createElement('style');
          st.textContent = '* { pointer-events: auto !important; }';
          document.head.append(st);
          const els = [...document.querySelectorAll('[class*="_pill_"], [class*="_namePill_"], [data-none-shows]')];
          for (const e of els) {
            const host = e.offsetParent;
            const r = e.getBoundingClientRect();
            const h = host.getBoundingClientRect();
            const d = document.createElement('div');
            d.style.cssText = `position:absolute;left:${r.left - h.left}px;top:${r.top - h.top}px;width:${r.width}px;height:${r.height}px`;
            host.append(d);
          }
          const out = [];
          for (const e of els) {
            const r = e.getBoundingClientRect();
            for (const fx of [0.2, 0.5, 0.8]) {
              const x = r.left + r.width * fx;
              const y = r.top + r.height / 2;
              if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
              if (!e.contains(document.elementFromPoint(x, y))) out.push(e.textContent);
            }
          }
          st.remove();
          return { marks: els.length, out };
        }));
        assert.ok(covered.marks > 0, `${path}: pills over the picture`);
        assert.deepEqual(covered.out, [], `${path} at ${width}: each pill on top`);
        // Travel paths' off-picture marker is a control drawn above the whole overlay (the handles' layer): no pill may
        // sit under it (the joint run's finding: its ring was under "Start · 0 ft"'s words at 900 px).
        if (path === 'workshop/travel') {
          await within(page, `${path}: the off-picture marker`, page.locator('[data-handle-off]').first().waitFor());
          const met = await within(page, `${path}: the pills against the marker`, page.evaluate(() => {
            const offs = [...document.querySelectorAll('[data-handle-off]')].map((e) => e.getBoundingClientRect());
            return [...document.querySelectorAll('[class*="_pill_"]')].flatMap((p) => {
              const r = p.getBoundingClientRect();
              return offs.filter((o) => r.left < o.right && o.left < r.right && r.top < o.bottom && o.top < r.bottom).map((o) => `${p.textContent} meets the marker at ${Math.round(o.left)},${Math.round(o.top)}`);
            });
          }));
          assert.deepEqual(met, [], `${path} at ${width}: no pill under the off-picture marker`);
        }
        assert.deepEqual(errors, []);
      } finally {
        await desk.ctx.close();
      }
    }
  });

  // FX3a review 1, S4: small reads at a desk, on pages the shared server already serves. WS19: a condition's long list
  // is ordinary links grouped by place, each group in the house's order. WS27: Stretch and Travel name their two lengths
  // apart. WS28: the picture none of the path shows from says so at its foot and draws no arrow or start. WS58: a zone
  // card's figures are on their own line under its name, at a desk and at 1024.
  test('FX3a review 1, S4: a condition\'s list, the two lengths, the side the path is behind, the zone cards', { skip }, async () => {
    const desk = await open(DESK, 'workshop/health/strips?row=not_wired');
    try {
      const { page, errors } = desk;
      const site = await within(null, 'GET the site', fetch(`${gs.url}/api/ui/v1/site`).then((r) => r.json()), 10_000);
      const index = new Map(site.strips.map((x, i) => [x.id, i]));
      // WS19.
      const row = page.locator('[data-row="not_wired"]');
      await within(page, 'the not-wired list', row.locator('a[href*="strip="]').first().waitFor());
      const groups = await within(page, 'the list read', row.evaluate((r) => [...r.querySelectorAll('ul')].map((u) => [...u.querySelectorAll('a')].map((a) => ({ id: new URL(a.href).searchParams.get('strip'), weight: getComputedStyle(a).fontWeight, align: getComputedStyle(a).textAlign })))));
      const wanted = site.strips.filter((x) => x.condition === 'not_wired').length;
      assert.equal(groups.flat().length, wanted, 'every strip not wired, once');
      assert.ok(groups.length > 1, `grouped by place: ${groups.length} groups`);
      for (const g of groups) {
        const at = g.map((x) => index.get(x.id));
        assert.deepEqual(at, [...at].sort((x, y) => x - y), 'each group in the house\'s order');
        for (const x of g) assert.ok(Number(x.weight) < 600 && x.align !== 'center', `${x.id}: an ordinary link, left-aligned (${x.weight}, ${x.align})`);
      }
      // WS27.
      await goto(page, `${gs.url}/v2/workshop/views/stretch?path=yard-sweep`);
      const two = page.locator('[data-two-lengths]');
      await within(page, "Stretch's two lengths", two.waitFor());
      assert.match(await within(page, "Stretch's line", two.textContent()), /^The path is .+ long.*, as Travel says; it reaches .+ of strip/);
      await within(page, "Stretch's heading", page.locator('h2', { hasText: /The strip this path reaches · /i }).waitFor());
      await goto(page, `${gs.url}/v2/workshop/views/travel?path=yard-sweep`);
      await within(page, "Travel's title, its path's own length", page.locator('h2', { hasText: /The path, laid straight · .+ · (.+ long|one lap, .+)/i }).first().waitFor());
      // WS28: the side none of the path shows from.
      const none = page.locator('[data-none-shows]');
      await within(page, 'the side the path is behind', none.waitFor());
      const side = await within(page, 'that side read', none.evaluate((e) => {
        const box = e.parentElement.getBoundingClientRect();
        const r = e.getBoundingClientRect();
        return { text: e.textContent, marks: e.parentElement.querySelectorAll('[data-path-arrow], [data-pin], [data-gap], [data-join]').length, foot: box.bottom - r.bottom };
      }));
      assert.match(side.text, /^None of this path shows from the .+: it is behind the house here\.$/);
      assert.equal(side.marks, 0, 'no start, end, distance or arrow on that side');
      assert.ok(side.foot >= 0 && side.foot < 40, `at the picture's foot (${side.foot} px above it)`);
      assert.ok((await page.locator('[data-path-arrow]').count()) > 0, 'the other side draws its arrows');
      // WS58, at the desk's width and at 1024.
      for (const width of [1440, 1024]) {
        await page.setViewportSize({ width, height: 900 });
        await goto(page, `${gs.url}/v2/workshop/views/places`);
        await within(page, `${width}: the zone cards`, page.locator('[data-zone] h2').first().waitFor());
        const cards = await within(page, `${width}: the zone cards read`, page.locator('[data-zone] h2').evaluateAll((hs) => hs.map((h) => {
          const [title, figures] = [h.querySelector('[class*="zoneTitle"]'), h.querySelector('[class*="zoneFigures"]')].map((e) => e.getBoundingClientRect());
          return { name: h.textContent, below: figures.top - title.bottom, left: figures.left - title.left, inside: figures.right <= h.getBoundingClientRect().right + 0.5 };
        })));
        for (const c of cards) assert.ok(c.below >= -0.5 && c.inside, `${width}, ${c.name}: its figures on their own line under its name (${JSON.stringify(c)})`);
      }
      assert.deepEqual(errors, []);
    } finally {
      await desk.ctx.close();
    }
  });

  // FX5a, WR6 (review 2): what Travel paths says of a path that is not saved is what the server says now: this screen's
  // Undo offer (mine.undo_of), whether this screen's delete of it is unanswered, and the list. Each of the reviewer's
  // orders, read before it settles and after: the other screen wins while this screen's request is out, then its 404;
  // the success answer before the new site document; the answer lost; Undo before the answer; two deletes with the
  // first unanswered; Schedule opened before the answer. On copies, so no other case's path changes. Not held here: a
  // reconnect of the socket (the offer comes again with mine, as on any socket), and a reload (a new screen: no offer).
  test('FX5a, WR6: a path not saved is said from the server now, in every order of its delete, answer, list and Undo', { skip }, async () => {
    const desk = await open(DESK, 'workshop/travel?path=yard-sweep', { clock: true });
    try {
      const { page, errors } = desk;
      const panel = page.locator('section[aria-label="The path"]');
      const site = async () => within(null, 'GET the site', fetch(`${gs.url}/api/ui/v1/site`).then((r) => r.json()), 10_000);
      const words = (what) => within(page, `${what}: the page's words`, page.locator('main').innerText());
      const at = () => new URL(page.url()).searchParams.get('path');
      const copy = async (what) => {
        await goto(page, `${gs.url}/v2/workshop/travel?path=yard-sweep`);
        await within(page, `${what}: Duplicate`, panel.getByRole('button', { name: 'Duplicate', exact: true }).click());
        await within(page, `${what}: the copy chosen`, page.waitForURL((u) => !!u.searchParams.get('path') && u.searchParams.get('path') !== 'yard-sweep'));
        const id = at();
        await within(page, `${what}: the copy's panel`, page.locator(`[data-path="${id}"][data-chosen]`).waitFor());
        return { id, name: await within(page, `${what}: its name`, panel.locator('h2').first().innerText()) };
      };
      const del = (what) => within(page, `${what}: Delete pressed`, panel.getByRole('button', { name: 'Delete', exact: true }).click());
      const goneFromList = (what, id) => within(page, `${what}: gone from the list`, page.locator(`li[data-path="${id}"]`).waitFor({ state: 'detached' }));
      const never = (said, what) => assert.ok(!/another screen|never saved/i.test(said), `${what}: nothing says another screen or never saved: ${said}`);
      // What each step is about (review 3, N1): that delete's own offer subject, and that completion's decision.
      const offerOf = (what, id) => within(page, `${what}: this screen's offer is that deletion`, page.waitForFunction((x) => window.glowstack.mine()?.undo_of?.id === x, id));
      const decided = () => page.evaluate(() => window.glowstack.travelDeletes());
      const decidedPast = (what, n) => within(page, `${what}: that completion decided`, page.waitForFunction((k) => window.glowstack.travelDeletes() > k, n));
      // Inside paused the page's clock is stopped: a completion's own wait runs as the clock is moved on.
      const runUntil = (what, done) => within(page, what, (async () => {
        while (!(await done())) await page.clock.runFor(250);
      })());

      // 1. Another screen wins while this screen's request is out; then its 404.
      {
        const x = await copy('1');
        const late = await commandAnswer(page, 'travel.delete', { late: true });
        const other = await open(DESK, `workshop/travel?path=${x.id}`);
        try {
          await paused(page, async () => {
            await del('1');
            await late.arrived;
            await within(other.page, "1: the other screen's Delete", other.page.locator('section[aria-label="The path"]').getByRole('button', { name: 'Delete', exact: true }).click());
            await goneFromList('1', x.id);
            await within(page, '1: this screen says it asked', page.getByText(`This screen asked to delete ${x.name}, and Glowstack has not answered yet.`).waitFor());
            const before = await words('1, out');
            never(before, '1, out');
            assert.ok(!/You deleted/.test(before), '1, out: not "you deleted"');
            await late.release();
          }, { live: true });
        } finally {
          await other.ctx.close();
        }
        await within(page, '1: the refusal said', page.locator('[data-refused]').waitFor());
        await within(page, '1: no saved path here', page.getByText('No saved path is at this address.').waitFor());
        const after = await words('1, settled');
        never(after, '1, settled');
        assert.ok(!/You deleted|has not answered/.test(after), `1, settled: nothing says this screen deleted it: ${after}`);
      }

      // 2. The success answer before the new site document.
      {
        const x = await copy('2');
        let open2;
        const gate = new Promise((ok) => (open2 = ok));
        const held = await routed(page, /\/api\/ui\/v1\/site(\?|$)/, async (route) => {
          await gate;
          await route.fallback();
        });
        try {
          await del('2');
          // Answered, the document still old: the list still shows the copy, and nothing says who deleted it.
          await offerOf('2', x.id);
          never(await words('2, the document held'), '2, the document held');
          open2();
        } finally {
          await held.stop();
        }
        await within(page, '2: a neighbor', page.waitForURL((u) => !!u.searchParams.get('path') && u.searchParams.get('path') !== x.id));
        await within(page, '2: the notice', page.locator('[data-deleted-here]').filter({ hasText: `${x.name} deleted.` }).waitFor());
        assert.ok((await site()).travels.some((t) => t.id === at()), '2: the neighbor is saved');
        never(await words('2, settled'), '2, settled');
      }

      // 3. The answer lost: the server deletes it, the page never hears. The offer says what happened.
      {
        const x = await copy('3');
        const lost = await commandAnswer(page, 'travel.delete', { lost: true });
        await del('3');
        await lost.arrived;
        await within(page, '3: the offer speaks', page.getByText(`You deleted ${x.name} on this screen.`).waitFor());
        await lost.stop();
        const after = await words('3, settled');
        never(after, '3, settled');
        assert.equal(await page.locator('[data-refused]').count(), 0, '3: a lost answer is not a refusal');
      }

      // 4. Undo before the answer: the answer, when it comes, moves nothing and says nothing.
      {
        const x = await copy('4');
        const before4 = await decided();
        await paused(page, async () => {
          const held = await commandAnswer(page, 'travel.delete', { hold: true });
          await del('4');
          await held.arrived;
          await goneFromList('4', x.id);
          await within(page, '4: the offer speaks', page.getByText(`You deleted ${x.name} on this screen.`).waitFor());
          never(await words('4, before Undo'), '4, before Undo');
          // Ctrl Z (FX11: a desk's Undo is its key, the Workshop's pages included), the keyboard off any field.
          await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
          await page.keyboard.press('Control+z');
          await within(page, '4: the copy back', panel.locator('h2', { hasText: x.name }).waitFor());
          await held.release();
        }, { live: true });
        await decidedPast('4', before4);
        assert.equal(at(), x.id, '4: still at the copy, never moved by the late answer');
        assert.equal(await page.locator('[data-deleted-here]').count(), 0, '4: no notice of a deletion undone');
        assert.ok(!/You deleted/.test(await words('4, settled')), '4, settled: nothing says it is deleted');
      }

      // 5. Two deletes, the first unanswered: the second's neighbor stands; the first's answer moves nothing.
      {
        const x = await copy('5a');
        const y = await copy('5b');
        await goto(page, `${gs.url}/v2/workshop/travel?path=${x.id}`);
        await within(page, "5: the first's panel", page.locator(`[data-path="${x.id}"][data-chosen]`).waitFor());
        const before5 = await decided();
        let landed;
        await paused(page, async () => {
          const held = await commandAnswer(page, 'travel.delete', { hold: true });
          await del('5, first');
          await held.arrived;
          await within(page, '5: the second chosen', page.locator(`li[data-path="${y.id}"] a`).first().click());
          await within(page, "5: the second's panel", page.locator(`[data-path="${y.id}"][data-chosen]`).waitFor());
          await del('5, second');
          // The second's completion first: it decides and moves the page to its neighbor while the first is held.
          await runUntil("5: the second's completion first", async () => (await decided()) > before5);
          await within(page, "5: the second's neighbor", page.waitForURL((u) => ![null, x.id, y.id].includes(u.searchParams.get('path'))));
          landed = at();
          await held.release();
        }, { live: true });
        await decidedPast("5: the first's completion", before5 + 1);
        await within(page, '5: the page settled', page.locator(`[data-path="${landed}"][data-chosen]`).waitFor());
        assert.equal(at(), landed, '5: the first\'s late answer did not move the page');
        assert.ok(![x.id, y.id].includes(landed), '5: never a deleted path');
        assert.ok((await site()).travels.some((t) => t.id === landed), '5: the page is on a saved path');
      }

      // 6. Schedule opened before the answer: the answer never brings the person back.
      {
        const x = await copy('6');
        const before6 = await decided();
        await paused(page, async () => {
          const held = await commandAnswer(page, 'travel.delete', { hold: true });
          await del('6');
          await held.arrived;
          await within(page, '6: Schedule', page.locator('nav[aria-label="The Workshop’s pages"]').getByRole('link', { name: 'Schedule' }).click());
          await within(page, '6: on Schedule', page.waitForURL(/workshop\/schedule/));
          await held.release();
        }, { live: true });
        await decidedPast('6', before6);
        assert.ok(!(await site()).travels.some((t) => t.id === x.id), '6: the copy is deleted');
        await within(page, '6: still on Schedule', page.locator('main h1', { hasText: 'Schedule' }).waitFor());
        assert.match(page.url(), /workshop\/schedule/, '6: the late answer did not bring the page back');
      }
      // 7. The same path deleted, restored by Undo, and deleted again, both answers held; then this screen's offer moves
      // on (a dimmer): the second is said unanswered; once both settle, only what is so (review 3, M1).
      {
        const x = await copy('7');
        const zone = (await site()).zones[0].id;
        const before7 = await decided();
        await paused(page, async () => {
          const h1 = await commandAnswer(page, 'travel.delete', { hold: true });
          await del('7, first');
          await h1.arrived;
          await goneFromList('7, first', x.id);
          await offerOf('7, first', x.id);
          await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
          await page.keyboard.press('Control+z');
          await within(page, '7: the copy back', panel.locator('h2', { hasText: x.name }).waitFor());
          const h2 = await commandAnswer(page, 'travel.delete', { hold: true });
          await del('7, second');
          await h2.arrived;
          await goneFromList('7, second', x.id);
          const moved = await within(page, '7: a dimmer moves the offer on', page.evaluate((z) => window.glowstack.send('dimmer.set', { zone: z, level: 0.9 }).then((o) => o.kind), zone));
          assert.equal(moved, 'done');
          await within(page, '7: the offer no longer the deletion', page.waitForFunction(() => window.glowstack.mine()?.undo_of == null));
          await within(page, '7: the second said unanswered', page.getByText(`This screen asked to delete ${x.name}, and Glowstack has not answered yet.`).waitFor());
          await h1.release();
          await runUntil("7: the first's completion", async () => (await decided()) > before7);
          // The client settles a command from the published state once the ones before it have settled, so the second
          // (its effect already published) is answered with the first, not by its held HTTP answer. What the page says
          // then is only what is so: never this screen's deletion (the offer moved on), never a refusal or another
          // screen. That the first's completion settles only its own request is deleting.test.ts's.
          const settled1 = await words('7, the first settled');
          never(settled1, '7, the first settled');
          assert.ok(!/You deleted/.test(settled1), `7: after the first settles, no "you deleted" while the offer is not a deletion: ${settled1}`);
          assert.equal(await page.locator('[data-refused]').count(), 0, '7: no refusal after the first settles');
          // The second's held answer has nothing left to answer (the page settled it from the state): its route goes.
          await h2.stop();
        }, { live: true });
        await decidedPast("7: the second's completion", before7 + 1);
        await within(page, '7: no saved path here', page.getByText('No saved path is at this address.').waitFor());
        const after = await words('7, settled');
        never(after, '7, settled');
        assert.ok(!/You deleted|has not answered/.test(after), `7, settled: ${after}`);
        assert.equal(await page.locator('[data-refused]').count(), 0, '7: no refusal');
        await within(page, '7: the dimmer back', page.evaluate((z) => window.glowstack.send('dimmer.set', { zone: z, level: 1 }).then((o) => o.kind), zone));
      }

      // 8. An older refused delete settles after a newer delete of the same path, restored meanwhile by another screen,
      // succeeded: the refusal is the old attempt's and is not said beside "You deleted …" (review 3, M1).
      {
        const x = await copy('8');
        const other = await open(DESK, `workshop/travel?path=${x.id}`);
        const before8 = await decided();
        try {
          const op = other.page.locator('section[aria-label="The path"]');
          await paused(page, async () => {
            const r1 = await commandAnswer(page, 'travel.delete', { refuse: { code: 'changed', text: 'The path changed before this press arrived; nothing was done.' }, hold: true });
            await del('8, first');
            await r1.arrived;
            await within(other.page, '8: the other screen deletes it', op.getByRole('button', { name: 'Delete', exact: true }).click());
            await goneFromList('8, the other screen deleted it', x.id);
            // FX11: the other screen's Ctrl Z (no Undo control at a desk), its line saying what it undid.
            await within(other.page, "8: the other screen's keyboard off any field", other.page.evaluate(() => document.activeElement?.blur()));
            await within(other.page, "8: the other screen's Ctrl Z", other.page.keyboard.press('Control+z'));
            await within(other.page, "8: its line says it", other.page.locator('[data-house-steps] [data-step-said^="Undone: "]').waitFor());
            await within(page, '8: saved again', page.locator(`[data-path="${x.id}"][data-chosen]`).waitFor());
            await del('8, second');
            await goneFromList('8, second', x.id);
            await offerOf('8, second', x.id);
            await r1.release();
          }, { live: true });
        } finally {
          await other.ctx.close();
        }
        await decidedPast("8: the second's completion", before8);
        // Back at the deleted path's address, in the app (the page's own state kept): this screen's deletion, and not
        // the old attempt's refusal beside it.
        await within(page, "8: back to the deleted path's address", page.evaluate((id) => {
          history.pushState(null, '', `/v2/workshop/travel?path=${encodeURIComponent(id)}`);
          dispatchEvent(new PopStateEvent('popstate'));
        }, x.id));
        await within(page, "8: this screen's deletion said", page.getByText(`You deleted ${x.name} on this screen.`).waitFor());
        const after = await words('8, settled');
        never(after, '8, settled');
        assert.equal(await page.locator('[data-refused]').count(), 0, `8: the old attempt's refusal is not said: ${after}`);
      }
      assert.deepEqual(errors, []);
    } finally {
      await desk.ctx.close();
    }
  });

  // FX5a review 1, M2 (WR16): a strip's card taller than its room at 1024 x 768 (a working strip on two outputs, whose card
  // has the most lines): its lines scroll inside it, and "Calibrate it" is whole in the window before the card is
  // scrolled and after it is scrolled to its end. It holds the card as it opens and scrolled; not a card whose
  // "Calibrate it" is disabled, whose reason is in the same foot.
  test('FX5a review 1, M2: a tall strip card keeps Calibrate it in view at its foot, before and after its lines scroll', { skip }, async () => {
    const site = await within(null, 'GET the site', fetch(`${gs.url}/api/ui/v1/site`).then((r) => r.json()), 10_000);
    const two = site.strips.find((x) => {
      const c = site.controllers[x.controller];
      if (!c || c.unassigned || x.condition !== 'working') return false;
      const from = x.first - c.first, to = x.last - c.first;
      return (c.outputs ?? []).filter((o) => o.start <= to && o.start + o.count - 1 >= from).length > 1;
    });
    assert.ok(two, 'a working strip on two outputs');
    const desk = await open({ viewport: { width: 1024, height: 768 } }, `workshop/views/wiring?strip=${two.id}`);
    try {
      const { page, errors } = desk;
      const card = page.locator(`[data-card="${two.id}"]`);
      const button = card.locator('[data-card-foot]').getByRole('button', { name: /^Calibrate it/ });
      await within(page, "the strip's card and its Calibrate it", button.waitFor());
      const read = (when) => within(page, `${when}: measured`, page.evaluate((id) => {
        const c = document.querySelector(`[data-card="${id}"]`);
        const body = c.querySelector('[data-card-body]');
        const b = c.querySelector('[data-card-foot] button, [data-card-foot] [role="button"]').getBoundingClientRect();
        return { top: b.top, bottom: b.bottom, height: innerHeight, scroll: body.scrollHeight - body.clientHeight, at: body.scrollTop };
      }, two.id));
      const first = await read('as it opens');
      assert.ok(first.scroll > 0, `the card is taller than its room: its lines scroll (${JSON.stringify(first)})`);
      assert.ok(first.top >= 0 && first.bottom <= first.height, `as it opens: Calibrate it whole in the window (${JSON.stringify(first)})`);
      await within(page, 'the card scrolled to its end', page.evaluate((id) => {
        const body = document.querySelector(`[data-card="${id}"] [data-card-body]`);
        body.scrollTop = body.scrollHeight;
      }, two.id));
      const last = await read('scrolled');
      assert.ok(last.at > 0 && last.top >= 0 && last.bottom <= last.height, `scrolled: Calibrate it whole in the window (${JSON.stringify(last)})`);
      assert.deepEqual(errors, []);
    } finally {
      await desk.ctx.close();
    }
  });

  // FX5a, section 2: the phone's views at 390 x 844. In each of the six as it opens, the list's heading and its first row
  // end above the tab bar (WR13). On Wiring, a strip found by part of its name and a strip tapped on the house each open
  // its controller's row and its own, in view, with its card naming that controller (WR12). On Wiring and Frames, no
  // part of a row's words breaks in its middle while the row has room for it (WR15). How much of the card's width the
  // drawn house takes is reported, not held: framing it is the shared stage's (WR14).
  test('FX5a, section 2: the phone views put the list on the first screen, find a strip by name or on the house, and keep each phrase whole', { skip }, async (t) => {
    const phone = await open(PHONE, 'workshop/views/wiring');
    try {
      const { page, errors } = phone;
      const site = await within(null, 'GET the site', fetch(`${gs.url}/api/ui/v1/site`).then((r) => r.json()), 10_000);
      for (const v of ['wiring', 'travel', 'stretch', 'measured', 'places', 'power']) {
        await goto(page, `${gs.url}/v2/workshop/views/${v}`);
        const list = page.locator('main ul[aria-label$=": the list"]');
        await within(page, `${v}: the list's first row`, list.locator(':scope > li').first().waitFor());
        await within(page, `${v}: the house drawn`, page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
        const at = await within(page, `${v}: where the list starts`, page.evaluate(() => {
          const tab = document.querySelector('nav[data-tabs]')?.getBoundingClientRect().top ?? innerHeight;
          const ul = document.querySelector('main ul[aria-label$=": the list"]');
          const heading = ul?.previousElementSibling?.closest('h2') ?? [...document.querySelectorAll('main h2')].at(-1);
          return { tab, heading: heading?.getBoundingClientRect().bottom ?? Infinity, first: ul?.querySelector(':scope > li')?.getBoundingClientRect().bottom ?? Infinity };
        }));
        assert.ok(at.heading <= at.tab && at.first <= at.tab, `${v}: the list's heading and first row end above the tab bar (${JSON.stringify(at)})`);
        // The drawn house's share of the card's width, from the picture's own pixels: reported only.
        const share = await within(page, `${v}: the house's width`, page.locator('main canvas').first().screenshot().then((png) => page.evaluate(async (b64) => {
          const img = new Image();
          img.src = `data:image/png;base64,${b64}`;
          await img.decode();
          const c = new OffscreenCanvas(img.width, img.height).getContext('2d');
          c.drawImage(img, 0, 0);
          const d = c.getImageData(0, 0, img.width, img.height).data;
          let lo = img.width, hi = -1;
          for (let x = 0; x < img.width; x++) for (let y = 0; y < img.height; y++) {
            const i = (y * img.width + x) * 4;
            if (d[i] + d[i + 1] + d[i + 2] > 120) { lo = Math.min(lo, x); hi = Math.max(hi, x); break; }
          }
          return hi < 0 ? 0 : (hi - lo + 1) / img.width;
        }, png.toString('base64'))));
        t.diagnostic(`${v}: the drawn house is ${Math.round(share * 100)}% of the card's width`);
      }
      // WR12, by name: part of a working strip's name, chosen from the field's matches.
      await goto(page, `${gs.url}/v2/workshop/views/wiring`);
      const wanted = site.strips.findIndex((x) => x.condition === 'working' && site.controllers[x.controller] && !site.controllers[x.controller].unassigned);
      const s = site.strips[wanted];
      const ctl = site.controllers[s.controller];
      const opened = async (how) => {
        await within(page, `${how}: its controller's row open`, page.locator(`li[data-controller="${ctl.id}"] > button[aria-expanded="true"]`).waitFor());
        const row = page.locator(`li[data-strip="${s.id}"]`);
        await within(page, `${how}: its own row open`, row.locator(':scope > button[aria-expanded="true"]').waitFor());
        await within(page, `${how}: its card names its controller`, row.getByText(new RegExp(`^${ctl.name}, output`)).first().waitFor());
        const box = await within(page, `${how}: its row measured`, row.locator(':scope > button').boundingBox());
        assert.ok(box && box.y >= 0 && box.y + box.height <= 844, `${how}: its row in view (${JSON.stringify(box)})`);
      };
      const field = page.getByRole('textbox', { name: 'Find a strip' });
      await within(page, 'the field', field.fill(s.name.split(' ').slice(0, 2).join(' ').toLowerCase()));
      await within(page, 'its match chosen', page.locator(`[data-found="${s.id}"]`).click());
      await opened('found by name');
      // WR12, on the house: a tap on a strip of the picture opens its row the same way.
      await goto(page, `${gs.url}/v2/workshop/views/wiring`);
      await within(page, 'the house drawn again', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
      const spot = await within(page, 'a strip on the picture', page.evaluate(() => {
        const c = document.querySelector('main canvas').getBoundingClientRect();
        const h = window.glowstack.house();
        for (let y = 8; y < c.height; y += 4) for (let x = 8; x < c.width; x += 4) {
          const p = h.pick(x, y);
          if (p && p.strip !== null) return { x: c.left + x, y: c.top + y, strip: p.strip };
        }
        return null;
      }));
      assert.ok(spot, 'a strip to tap on the picture');
      await within(page, 'the strip tapped', page.touchscreen.tap(spot.x, spot.y));
      const tapped = site.strips[spot.strip];
      await within(page, "the tapped strip's row open", page.locator(`li[data-strip="${tapped.id}"] > button[aria-expanded="true"]`).waitFor());
      await within(page, "the tapped strip's card names its controller", page.locator(`li[data-strip="${tapped.id}"]`).getByText(new RegExp(`^${site.controllers[tapped.controller].name}, output`)).first().waitFor());
      // WR15: on Wiring and on Frames, no part of a row's words is taller than one line while its row has room for it.
      for (const [path, what] of [['workshop/views/wiring', 'Wiring'], ['workshop/health/frames', 'Frames']]) {
        await goto(page, `${gs.url}/v2/${path}`);
        await within(page, `${what}: its rows`, page.locator('main [data-phrase]').first().waitFor());
        const broken = await within(page, `${what}: its phrases measured`, page.locator('main [data-phrase]').evaluateAll((els) => els.filter((e) => {
          const line = parseFloat(getComputedStyle(e).lineHeight);
          const room = e.parentElement.getBoundingClientRect().width;
          return e.getBoundingClientRect().height > line * 1.5 && e.scrollWidth < room - 1;
        }).map((e) => e.textContent)));
        assert.deepEqual(broken, [], `${what}: no phrase breaks in its middle`);
      }
      assert.deepEqual(errors, []);
    } finally {
      await phone.ctx.close();
    }
  });

  // FX5a, section 3, the Workshop's shell at a desk. WR4: the side list ends at one x on every page, at 1440 and 1024 px,
  // and each page's heading starts at one x. WR16: on Views, a strip chosen from a row below the fold and the page
  // scrolled to its foot, the side list's first row and the card's heading are inside the window and below the top bar.
  // WR28: Health's four pages each have the way among them, the current one marked. It holds the pages as they open and
  // one scrolled page; it does not hold a page whose own panel is taller than the window at 1024 (Schedule's, FX5c's).
  test('FX5a, section 3: one side column on every Workshop page, held while the page scrolls; Health\'s four pages one set', { skip }, async () => {
    for (const width of [1440, 1024]) {
      const desk = await open({ viewport: { width, height: 900 } }, 'workshop');
      try {
        const { page, errors } = desk;
        const side = page.locator('nav[aria-label="The Workshop’s pages"]');
        const edges = new Set();
        const heads = new Set();
        for (const p of ['workshop', 'workshop/calibrate', 'workshop/views/wiring', 'workshop/places', 'workshop/travel', 'workshop/schedule', 'workshop/health/frames']) {
          await goto(page, `${gs.url}/v2/${p}`);
          await within(page, `${width}, ${p}: the page's heading`, page.locator('main h1').first().waitFor());
          const at = await within(page, `${width}, ${p}: measured`, page.evaluate(() => ({
            side: Math.round(document.querySelector('nav[aria-label="The Workshop’s pages"]').getBoundingClientRect().right),
            head: Math.round(document.querySelector('main h1').getBoundingClientRect().left),
          })));
          edges.add(at.side);
          heads.add(at.head);
        }
        assert.equal(edges.size, 1, `${width}: the side list's right edge is one x on every page: ${[...edges]}`);
        assert.equal(heads.size, 1, `${width}: every page's heading starts at one x: ${[...heads]}`);
        if (width === 1440) {
          // WR28: the way among Health's four pages on all four, the current one marked.
          // FX6a, WT35: the first page's pill is "Overview", under the title "Health", not the title again.
          for (const [p, current] of [['workshop', 'Overview'], ['workshop/health/frames', 'Frames'], ['workshop/health/power', 'Power'], ['workshop/health/strips', 'Strips']]) {
            await goto(page, `${gs.url}/v2/${p}`);
            const nav = page.locator('nav[aria-label="Health’s pages"]');
            await within(page, `${p}: Health's pages`, nav.waitFor());
            assert.deepEqual(await within(page, `${p}: its links`, nav.locator('a').allInnerTexts()), ['Overview', 'Frames', 'Power', 'Strips']);
            assert.equal(await within(page, `${p}: the current one`, nav.locator('a[aria-current="page"]').innerText()), current);
          }
        }
        // WR16: Views, a strip chosen from a row below the fold, the page scrolled to its foot.
        await goto(page, `${gs.url}/v2/workshop/views/wiring`);
        const last = page.locator('[data-feed-strip] [data-point-strip]').last();
        await within(page, `${width}: Wiring's last strip row`, last.waitFor());
        await within(page, `${width}: brought into view`, last.scrollIntoViewIfNeeded());
        await within(page, `${width}: chosen`, last.click());
        const card = page.locator('[data-card] h2');
        await within(page, `${width}: its card`, card.waitFor());
        await within(page, `${width}: the page scrolled to its foot`, page.evaluate(() => document.querySelector('main').scrollTo(0, document.querySelector('main').scrollHeight)));
        const held = await within(page, `${width}: where they are`, page.evaluate(() => {
          const bar = document.querySelector('header').getBoundingClientRect().bottom;
          const first = document.querySelector('nav[aria-label="The Workshop’s pages"] li').getBoundingClientRect();
          const head = document.querySelector('[data-card] h2').getBoundingClientRect();
          return { bar, first: [first.top, first.bottom], head: [head.top, head.bottom], height: innerHeight, scrolled: document.querySelector('main').scrollTop };
        }));
        assert.ok(held.scrolled > 0, `${width}: the page scrolled (${held.scrolled})`);
        for (const [what, [top, bottom]] of [['the side list\'s first row', held.first], ['the card\'s heading', held.head]]) {
          assert.ok(top >= held.bar && bottom <= held.height, `${width}: ${what} below the top bar and in the window (${JSON.stringify(held)})`);
        }
        assert.deepEqual(errors, []);
      } finally {
        await desk.ctx.close();
      }
    }
  });

  // Review 2, R2-M1: a move already on its way when another screen deletes the path. Its request is held in the
  // browser across the delete and let go after it, so the server refuses it (not_found). A's Gone panel waits for its
  // answer before Save as a new path, then says which move was not kept and that only the last accepted one can be
  // recovered, and Save as a new path keeps that one; with no earlier move, that nothing was kept.
  test('review 2, R2-M1: a move held across a delete elsewhere is said as not kept, and Save as a new path waits for it', { skip }, async () => {
    const get = async (path) => {
      const c = new AbortController();
      return within(null, `GET ${path}`, fetch(`${gs.url}/api/ui/v1/${path}`, { signal: c.signal }).then((r) => r.json()), 10_000).finally(() => c.abort());
    };
    const a = await open(DESK, 'workshop/travel?path=yard-sweep', { clock: true });
    const b = await open(DESK, 'workshop/travel?path=yard-sweep');
    try {
      const { page, errors } = a;
      const grip = page.locator('[data-house-overlay] [role="slider"]').first();
      await within(b.page, "B's list", b.page.locator('[data-path="yard-sweep"]').waitFor());
      // Two paths made here, so B may delete them: one A moves first, one A has not moved.
      const made = async () => {
        const r = await within(b.page, 'B duplicates Yard sweep', b.page.evaluate(() => window.glowstack.send('travel.duplicate', { travel: 'yard-sweep' })));
        assert.equal(r.kind, 'done', JSON.stringify(r));
        return (await get('site')).travels.find((t) => t.id === r.reply.ids[0]);
      };
      const deleted = async (t) => {
        const r = await within(b.page, `B deletes ${t.id}`, b.page.evaluate(([id, v]) => window.glowstack.send('travel.delete', { travel: id, version: v }), [t.id, t.version]));
        assert.equal(r.kind, 'done', JSON.stringify(r));
      };
      const gone = page.locator('[data-gone]');
      const words = gone.locator('[data-gone-moves]');
      // A key on the handle is a move only if it reaches the handle as it is now, with the link's evidence fresh. A
      // link lost and found again between the focus and the key (a loaded machine's; forced by closing the page's
      // socket there) does neither: its new socket's first message is a gap, which remounts the handle (decision 34,
      // whole.gen), so the key goes to the page's body and nothing is sent. So the read presses once that is the state
      // in the page (the handle as it is now focused, by the page itself, live, and stamp() not null), and a capture
      // listener says where the key went: a key that missed fails, naming that, rather than as a move never sent.
      const move = async (what) => {
        await within(page, `${what}: the handle focused, live, with the link's evidence fresh`, page.waitForFunction(() => {
          const g = document.querySelector('[data-house-overlay] [role="slider"]');
          if (!g || g.getAttribute('aria-disabled') !== null || document.querySelector('[data-gate]')?.getAttribute('data-live') !== 'true' || window.glowstack.stamp() === null) return false;
          if (document.activeElement !== g) g.focus();
          return document.activeElement === g;
        }, null, { polling: 20 }));
        await page.evaluate(() => {
          window.__key = null;
          addEventListener('keydown', (e) => {
            const g = e.target instanceof Element ? e.target : null;
            window.__key = { handle: !!g?.matches('[data-house-overlay] [role="slider"]') && g.getAttribute('aria-disabled') === null, fresh: window.glowstack.stamp() !== null };
          }, { capture: true, once: true });
        });
        await page.keyboard.press('ArrowRight');
        assert.deepEqual(await page.evaluate(() => window.__key), { handle: true, fresh: true }, `${what}: the key reached the live handle with the link's evidence fresh`);
      };
      for (const earlier of [true, false]) {
        const t = await made();
        await goto(page, `${gs.url}/v2/workshop/travel?path=${encodeURIComponent(t.id)}`);
        await within(page, `${t.id}'s handle`, grip.waitFor());
        let kept = null;
        if (earlier) {
          await move('the first move');
          await within(page, 'the first move, kept', page.waitForFunction((id) => !!window.glowstack.mine()?.paths?.find((d) => d.travel === id), t.id));
          kept = await page.evaluate((id) => window.glowstack.mine().paths.find((d) => d.travel === id).def, t.id);
        }
        const heldThen = await paused(page, async () => {
          const late = await commandAnswer(page, 'travel.draft', { late: true });
          await move('the late move');
          await within(page, 'the late move sent, its request held', late.arrived);
          await deleted(t);
          await within(page, 'A: the path said to be deleted', gone.waitFor());
          const says = await words.innerText();
          let held = null;
          if (earlier) {
            await gone.getByRole('button', { name: 'Save as a new path', exact: true }).click();
            const button = page.locator('[data-save-as-new] button', { hasText: 'Save as a new path' });
            await within(page, "Save as a new path's name", button.waitFor());
            held = await button.evaluate((e) => e.disabled || e.getAttribute('aria-disabled') === 'true');
          }
          await late.release();
          return { says, held };
        }, { live: true });
        assert.match(heldThen.says, /^Waiting for the answer to this screen’s last move/, 'while the move is on its way');
        if (earlier) assert.equal(heldThen.held, true, 'Save as a new path is held while a move is unanswered');
        await within(page, 'the late move said as not kept', words.filter({ hasText: 'was not kept' }).waitFor());
        assert.equal(await words.getAttribute('role'), 'alert');
        if (earlier) {
          assert.match(await words.innerText(), /Only the last move Glowstack accepted is kept here; Save as a new path keeps that one\.$/);
          const button = page.locator('[data-save-as-new] button', { hasText: 'Save as a new path' });
          await within(page, 'Save as a new path, once the answer is in', page.waitForFunction(() => {
            const e = document.querySelector('[data-save-as-new] button');
            return !!e && !e.disabled && e.getAttribute('aria-disabled') !== 'true';
          }));
          await button.click();
          await within(page, 'the kept move opened as its new path', page.waitForURL((u) => u.searchParams.get('path') !== t.id));
          const saved = (await get('site')).travels.find((x) => x.id === new URL(page.url()).searchParams.get('path'));
          assert.deepEqual(saved.def, kept, 'the new path is the last move accepted');
        } else {
          assert.match(await words.innerText(), /No move of it was kept, so there is nothing to save\.$/);
          assert.equal(await gone.getByRole('button', { name: 'Save as a new path' }).count(), 0);
        }
      }
      assert.deepEqual(errors, []);
      assert.deepEqual(b.errors, []);
    } finally {
      await a.ctx.close();
      await b.ctx.close();
    }
  });

  // Review 1, M5: a controller that stops answering after it answered keeps its last figures, and Power says so
  // wherever one is read: the desk's card and total (left out of now, said apart), the phone's rows and its words
  // (worked out, not measured). Its own server: a round of checks is asked for while the large site's awning fake
  // answers, then the fake is stopped (fakewled's --stoppable, SIGUSR1), and another round is asked for at once
  // (SIGUSR1 with --loopback), so nothing waits for the minute's check (its schedule is health_test.go's
  // TestRunChecksAtStartEveryMinuteAndWhenAsked).
  test('review 1, M5: Power marks every last-known figure as then, and leaves it out of the total of now', { skip }, async () => {
    const own = await startGlowstack(undefined, { fakes: true });
    const ctx = await browser.newContext(DESK);
    const phone = await browser.newContext(PHONE);
    try {
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await goto(page, `${own.url}/v2/workshop/views/power`);
      const card = page.locator('[data-controller="awning"]');
      await within(page, "awning's card, with its figures", card.locator('h2', { hasText: ' A' }).waitFor());
      assert.doesNotMatch(await card.innerText(), /then/);
      // A card with figures is not a check that answered: a controller not yet checked shows its figures too. So a
      // round of checks is asked for while awning answers; when it is done, its figures are kept (T-power: the end of
      // every round keeps them, before the round's ask is answered), and only then is awning stopped.
      await within(null, 'glowstack: a round of checks with awning answering, done', own.checkControllers());
      assert.doesNotMatch(own.log(), /msg="controller unreachable" controller=awning/, 'awning answered that round');
      await within(null, 'fakewled: awning stopped', own.stopFakes());
      await within(null, 'glowstack: a round of checks asked for, done', own.checkControllers());
      // The round found awning down (Glowstack's own word for it), so what follows is the page's to show.
      assert.match(own.log(), /msg="controller unreachable" controller=awning/, 'the check asked for found awning not answering');
      await within(page, "awning's card marked then, after the check asked for", card.getByText('Not answering: its figures are its last, from').waitFor());
      assert.match(await card.locator('h2').innerText(), /then, at \d{1,2}:\d\d [ap]m/);
      for (const row of await card.locator('[data-output]').allInnerTexts()) assert.match(row, /then, at /, `an output row: ${row}`);
      // On the house too: awning's figures where its outputs begin, each with its time (review 2, R2-S1).
      const pills = page.locator('[data-mark="output"]', { hasText: 'then, at' });
      await within(page, "awning's figures on the house, said as then with their time", pills.first().waitFor());
      for (const t of await page.locator('[data-mark="output"]', { hasText: 'then' }).allInnerTexts()) assert.match(t, /\d\.\d A then, at \d{1,2}:\d\d [ap]m$/, `a pill: ${t}`);
      const heading = page.locator('[aria-label="Power by controller"] > h2');
      assert.match(await heading.locator('[data-total-then]').innerText(), /^Not in it: Awning, not answering, last drew \d+\.\d A, then, at /);
      const p = await phone.newPage();
      p.on('pageerror', (e) => errors.push(e.message));
      await goto(p, `${own.url}/v2/workshop/views/power`);
      const rows = p.locator('[data-row^="awning/"]');
      await within(p, "the phone's rows of awning's outputs", rows.first().waitFor());
      for (const r of await rows.allInnerTexts()) assert.match(r, /not answering: its last figure[\s\S]*then, at /, `a phone row: ${r}`);
      const notes = await p.locator('[data-view-note]').allInnerTexts();
      assert.ok(notes.some((n) => /^Not in it: Awning/.test(n)) && notes.includes('Worked out from what each light is showing, not measured at the supply.'), JSON.stringify(notes));
      assert.deepEqual(errors, []);
    } finally {
      await ctx.close();
      await phone.close();
      await own.stop();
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
    /**
     * fits reads a Calibrate step in its fullest state at 390x844, at 100% and 130% text (FX3b, WS9, WS6; review 1,
     * S1, S3). With the page at its top, the step's first value (values[0]) is inside the screen and is what a tap at
     * its center hits; the instruction and the ruler's key are not cut. The decision's block (every value, the pad's
     * buttons and the confirm) fits in one window's height, and scrolled to it, each is hit at its center. Every other
     * button is hit at its center once scrolled into view: none is skipped for being off the screen. The sweep reads
     * each route as it loads, and a step with a line above it is not a state it reaches; its one server is shared by
     * every route it reads at once, so a session lit for one read would change what every other Calibrate route shows.
     * So the fullest states are read here, in the case that reaches them.
     */
    const fits = async (page, what, values, { readout = false } = {}) => {
      for (const size of ['', '130%']) {
        const at = size || '100%';
        await page.evaluate((f) => { document.documentElement.style.fontSize = f; window.scrollTo(0, 0); }, size);
        const bad = await page.evaluate(async ({ sels, readout, full }) => {
          const out = [];
          const frame = () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
          const hits = (e) => {
            const b = e.getBoundingClientRect();
            const p = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
            return p === e || e.contains(p);
          };
          const name = (e) => (e.getAttribute('aria-label') ?? e.innerText ?? '').trim().slice(0, 30);
          const first = document.querySelector(sels[0]);
          if (!first) return [`no ${sels[0]}`];
          const b = first.getBoundingClientRect();
          if (b.top < 0 || b.bottom > innerHeight) out.push(`${sels[0]} is outside the screen at the page's top (${Math.round(b.top)} to ${Math.round(b.bottom)} of ${innerHeight})`);
          else if (!hits(first)) out.push(`${sels[0]} is under something at its center`);
          for (const e of document.querySelectorAll('[data-instruction], [data-ruler] p')) {
            if (e.scrollHeight > e.clientHeight + 1) out.push(`${e.textContent.slice(0, 40)} is cut`);
          }
          // The line about what was done: its row inside the screen, and its words and its Undo inside the row (FX5b, WR9).
          for (const row of document.querySelectorAll('[data-calibrate] [data-done]')) {
            const r = row.getBoundingClientRect();
            if (r.left < -0.5 || r.right > innerWidth + 0.5) out.push(`the line's row runs off the screen (${Math.round(r.left)} to ${Math.round(r.right)} of ${innerWidth})`);
            for (const part of row.querySelectorAll(':scope > p, button')) {
              const p = part.getBoundingClientRect();
              if (p.width === 0) continue;
              if (p.left < r.left - 0.5 || p.right > r.right + 0.5) out.push(`${name(part)} runs out of the line's row (${Math.round(p.left)} to ${Math.round(p.right)}, the row ${Math.round(r.left)} to ${Math.round(r.right)})`);
              if (part.tagName === 'BUTTON' && part.scrollWidth > part.clientWidth + 1) out.push(`${name(part)}: its label is cut inside its box (${part.scrollWidth} of ${part.clientWidth} px)`);
            }
          }
          // The header's name is one line, never a column a few characters wide (FX5b, WR10).
          const title = document.querySelector('[data-calibrate] header h1');
          if (title) {
            const lh = parseFloat(getComputedStyle(title).lineHeight);
            if (title.getBoundingClientRect().height > lh * 1.5) out.push(`the header's name is ${Math.round(title.getBoundingClientRect().height)} px tall, more than one line of ${lh}`);
          }
          // Which light the mark is on (FX5b, WR2): always drawn; at 100% text, in the screen at the page's top, above the pad.
          if (readout) {
            const ml = document.querySelector('[data-mark-line]');
            const pad = document.querySelector('[aria-label="Move the mark"]');
            if (!ml || ml.getBoundingClientRect().height === 0) out.push('the mark\'s light is not drawn');
            else if (full) {
              const m = ml.getBoundingClientRect();
              if (m.top < 0 || m.bottom > innerHeight) out.push(`the mark's light is outside the screen at the page's top (${Math.round(m.top)} to ${Math.round(m.bottom)} of ${innerHeight})`);
              if (pad && m.bottom > pad.getBoundingClientRect().top + 0.5) out.push('the mark\'s light is not above the pad');
            }
          }
          // Every button drawn is whole across the screen.
          for (const e of document.querySelectorAll('[data-calibrate] button')) {
            const b = e.getBoundingClientRect();
            if (b.height > 0 && (b.left < -0.5 || b.right > innerWidth + 0.5)) out.push(`${name(e)} runs off the screen's side (${Math.round(b.left)} to ${Math.round(b.right)})`);
          }
          // The decision's block: the values, the pad's buttons and the confirm.
          const block = [...sels.map((q) => document.querySelector(q)).filter(Boolean), ...document.querySelectorAll('[aria-label="Move the mark"] button, [aria-label="Change the length"] button')];
          const main = [...document.querySelectorAll('[data-calibrate] button')].find((e) => /^(It’s on the corner|It’s the last light|That’s the gap|Try again)/.test(e.innerText.trim()));
          if (main) block.push(main);
          for (const q of sels) if (!document.querySelector(q)) out.push(`no ${q}`);
          const top = Math.min(...block.map((e) => e.getBoundingClientRect().top + scrollY));
          const bottom = Math.max(...block.map((e) => e.getBoundingClientRect().bottom + scrollY));
          if (bottom - top > innerHeight) out.push(`the decision's block is ${Math.round(bottom - top)} px, taller than the window's ${innerHeight}`);
          window.scrollTo(0, Math.max(0, bottom - innerHeight));
          await frame();
          for (const e of block) if (!hits(e)) out.push(`${name(e)} (the decision's block) is not hit at its center when scrolled to it`);
          for (const e of document.querySelectorAll('[data-calibrate] button')) {
            if (e.getBoundingClientRect().height === 0) continue;
            e.scrollIntoView({ block: 'center' });
            await frame();
            if (!hits(e)) out.push(`${name(e)} is under another, even scrolled into view`);
          }
          window.scrollTo(0, 0);
          return out;
        }, { sels: values, readout, full: !size });
        assert.deepEqual(bad, [], `${what} at 390x844, ${at} text`);
      }
      await page.evaluate(() => { document.documentElement.style.fontSize = ''; window.scrollTo(0, 0); });
    };
    /** hittable: the control is shown, and a tap at its center reaches it (nothing over it, no backdrop). */
    /**
     * pillClear reads that no mark drawn over the picture (a corner's tick, the mark's ring) meets the warm pill's box,
     * and that the pill's words are whole, at 100% and 130% text (FX6b, WT15). It waits for the picture's fit to settle
     * (the marks still for three frames). Holds the screen it is called on; not a picture a person has turned by hand.
     */
    const pillClear = async (page, what) => {
      for (const size of ['', '130%']) {
        await page.evaluate((f) => { document.documentElement.style.fontSize = f; }, size);
        await within(page, `${what}: the picture's marks still (${size || '100%'})`, page.waitForFunction(() => new Promise((ok) => {
          const key = () => [...document.querySelectorAll('[data-locator] svg > *')].map((e) => { const b = e.getBoundingClientRect(); return `${Math.round(b.top)}:${Math.round(b.left)}`; }).join('|');
          let last = key(), still = 0, frames = 0;
          const f = () => { const k = key(); still = k === last ? still + 1 : 0; last = k; if (still >= 3) ok(true); else if (++frames > 240) ok(false); else requestAnimationFrame(f); };
          requestAnimationFrame(f);
        }), null, { timeout: 0 }));
        const r = await page.evaluate(() => {
          const pill = document.querySelector('[data-locator] [data-warm]');
          if (!pill) return { pill: false };
          const p = pill.getBoundingClientRect();
          const over = [...document.querySelectorAll('[data-locator] svg > *')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.left < p.right && b.right > p.left && b.top < p.bottom && b.bottom > p.top; }).length;
          return { pill: true, over, whole: pill.scrollWidth <= pill.clientWidth + 1 };
        });
        assert.ok(r.pill && r.over === 0 && r.whole, `${what} at ${size || '100%'}: no mark meets the pill, whose words are whole: ${JSON.stringify(r)}`);
      }
      await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
    };
    const hittable = async (page, what, control) => {
      await within(page, what, control.waitFor());
      await control.scrollIntoViewIfNeeded();
      const hit = await control.evaluate((e) => {
        const b = e.getBoundingClientRect();
        const p = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        return p === e || e.contains(p);
      });
      assert.ok(hit, `${what}: a tap at its center reaches it`);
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

      // The locator frames the strip being measured on its first load (review 5, S3): another phone opens the walk
      // with the picture's geometry held, so the picture is ready before it has any; released, the strip fills much
      // of the canvas, not a sliver of the whole house. Read through the picture's own projection of the strip's
      // lights (window.glowstack.house(); the positions are the server's table, parsed as the page parses it).
      {
        const ctx = await browser.newContext(PHONE);
        const page = await ctx.newPage();
        const geometry = await holdAnswer(page, /\/api\/ui\/v1\/geometry\?/); // its answer held (harness.mjs)
        try {
          await goto(page, `${gs.url}/v2/workshop/calibrate`);
          await within(page, 'the corner, its picture waiting for its geometry', page.locator('[data-calibrate="corner"]').waitFor());
          await within(page, 'the picture asking for its geometry', geometry.arrived);
          assert.notEqual(await page.evaluate(() => window.glowstack.house()?.state), 'drawn', 'the picture is not drawn while its geometry is held');
          await geometry.release();
          const strip = site.strips.find((x) => x.id === first.run);
          const g = parseGeometry(await (await get(`${gs.url}/api/ui/v1/geometry?gen=${site.gen}`)).arrayBuffer());
          const lights = [];
          for (let i = strip.first; i <= strip.last; i++) {
            const at = [g.positions[i * 3], g.positions[i * 3 + 1], g.positions[i * 3 + 2]];
            if (!at.some(Number.isNaN)) lights.push(at);
          }
          assert.ok(lights.length > 1, `the strip ${strip.id} has lights with known positions`);
          let share = 0;
          await until(page, `the strip framed: ${strip.id} across much of the locator`, async () => {
            share = await page.evaluate((pts) => {
              const d = window.glowstack.house();
              const c = document.querySelector('[data-locator] canvas');
              if (!d || d.state !== 'drawn' || !c) return 0;
              const seen = d.project(pts).filter((p) => p.visible);
              if (seen.length < 2) return 0;
              const xs = seen.map((p) => p.x);
              const ys = seen.map((p) => p.y);
              return Math.max((Math.max(...xs) - Math.min(...xs)) / c.clientWidth, (Math.max(...ys) - Math.min(...ys)) / c.clientHeight);
            }, lights);
            return share >= 0.4;
          });
        } finally {
          await geometry.stop();
          await ctx.close();
        }
      }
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
        // The line as the screen says it (doneLine: it names its strip once the walk is on another; FX5b, WR3).
        await within(desk.page, 'the desk shows the phone\'s step', desk.page.locator('[data-done]', { hasText: doneLine(st, 'ft', 'point').text }).waitFor());
        m = st.cursors[0];
        await until(phone.page, 'the ruler on the next corner on the fake', async () => white(await px(m.controller, m.index)));
        // A corner with the line of a step above it: the ruler, its key and the mark's light in view with the pad.
        await fits(phone.page, 'a corner after a step', ['[data-ruler]', '[data-instruction]'], { readout: true });
        await within(phone.page, 'the mark\'s light under the ruler', phone.page.locator('[data-mark-line]', { hasText: /^Light \d/ }).waitFor());

        // The reverse: the desk confirms, the phone shows the desk's step.
        const second = st.target;
        await desk.page.getByRole('button', { name: /^It’s on the corner/ }).click();
        await until(desk.page, 'the desk\'s confirm moved the session on', async () => JSON.stringify((await cal()).target) !== JSON.stringify(second));
        st = await cal();
        await within(phone.page, 'the phone shows the desk\'s step', phone.page.locator('[data-done]', { hasText: doneLine(st, 'ft', 'point').text }).waitFor());
        assert.equal(st.target?.kind, 'anchor');

        // A problem flow ends back on the walk and says what it did: Can't see it, Something is in the way.
        await phone.page.getByRole('button', { name: 'Can’t see it' }).click();
        await within(phone.page, 'the answers', phone.page.locator('dialog[open]').waitFor());
        await bothSizes(phone.page, 'Can\'t see it');
        await phone.page.getByRole('button', { name: /^Something is in the way/ }).click();
        await within(phone.page, 'back on the walk', phone.page.waitForURL(/workshop\/calibrate$/));
        await within(phone.page, 'the line says it was skipped', phone.page.locator('[data-done]', { hasText: 'skipped' }).waitFor());

        // That light is out, and then works after all from the Strips detail (review 5, S4): the phone records the
        // light out; the Strips detail lists it on the phone, its button 56 px at both text sizes, and at a desk; the
        // desk's press takes the record back, and the list goes on both.
        await phone.page.getByRole('button', { name: 'Can’t see it' }).click();
        await within(phone.page, 'the answers again', phone.page.locator('dialog[open]').waitFor());
        // The header's Stop is behind the sheet; Stop calibrating is one press inside it (FX3b review 1, M2).
        await hittable(phone.page, 'Stop calibrating on Can\'t see it', phone.page.locator('dialog[open] [data-lit-stop]').getByRole('button', { name: /^Stop calibrating/ }));
        // Its answer lost after the server did it (FX3b review 1, M1; review 2, M1): the write is found done from the
        // session (the topic's next state or the read, whichever comes first), so it is done: the sheet closes as on a done
        // answer and the line says what was done, never what was set before it. The ways it is learned: the next case.
        await paused(phone.page, async () => {
          const lostOut = await commandAnswer(phone.page, 'cal.out', { lost: true });
          try {
            await phone.page.getByRole('button', { name: /^That light is out/ }).click();
            await within(phone.page, 'That light is out sent, its answer lost', lostOut.arrived);
          } finally {
            await lostOut.stop();
          }
        }, { live: true });
        await until(phone.page, 'the light recorded out', async () => (await cal()).strips.some((p) => (p.out ?? []).length > 0));
        await within(phone.page, 'no answer, and the write found done: the sheet closed', phone.page.locator('dialog[open]').waitFor({ state: 'detached' }));
        await within(phone.page, 'no answer, and the write found done: the line says it', phone.page.locator('[data-done]', { hasText: /^Light [\d,]+ .*recorded as out/ }).waitFor());
        assert.equal(await phone.page.getByRole('alert').filter({ hasText: /was not (saved|done)|not known/ }).count(), 0, 'nothing says it was not done, or not known');
        await goto(phone.page, `${gs.url}/v2/workshop/calibrate`);
        await within(phone.page, 'back on the walk, the light recorded out', phone.page.locator('[data-calibrate="corner"]').waitFor());
        {
          const strips = await opened(PHONE, 'workshop/health/strips');
          const deskStrips = await opened(DESK, 'workshop/health/strips');
          try {
            const phoneOut = strips.page.locator('[data-lights-out]');
            const deskOut = deskStrips.page.locator('[data-lights-out]');
            await within(strips.page, 'the phone\'s Strips detail lists the light out', phoneOut.waitFor());
            await within(deskStrips.page, 'the desk\'s Strips detail lists the light out', deskOut.waitFor());
            const works = phoneOut.getByRole('button', { name: 'That light works after all' });
            await works.scrollIntoViewIfNeeded();
            for (const size of ['', '130%']) {
              await strips.page.evaluate((f) => (document.documentElement.style.fontSize = f), size);
              const h = (await works.boundingBox())?.height ?? 0;
              assert.ok(h >= 56, `the phone's That light works after all is 56 px or more at ${size || '100%'} text: ${h}`);
            }
            await strips.page.evaluate(() => (document.documentElement.style.fontSize = ''));
            assert.deepEqual(strips.sent, [], 'the phone\'s Strips detail sends nothing by opening');
            await deskOut.getByRole('button', { name: 'That light works after all' }).first().click();
            await until(deskStrips.page, 'the record taken back', async () => !(await cal()).strips.some((p) => (p.out ?? []).length > 0));
            await within(deskStrips.page, 'the desk\'s list gone', deskOut.waitFor({ state: 'detached' }));
            await within(strips.page, 'the phone\'s list gone', phoneOut.waitFor({ state: 'detached' }));
            assert.deepEqual(deskStrips.sent, ['cal.restore'], 'the desk sent the one restore');
            assert.equal((await cal()).lighting, true, 'taking the record back leaves the session as it was (lit, on its corner)');
          } finally {
            await strips.ctx.close();
            await deskStrips.ctx.close();
          }
        }

        // A gap's save refused (WS3): from progress by strip, a gap; one inch longer; "That's the gap" answered with a
        // refusal by the harness (the server never sees it). The alert names the gap and says it was not saved, in its
        // own words; the length typed stays, labeled as not saved, and the one set is shown apart, as the session on the
        // wire still has it. "Try again" sends one command with the length typed, and the line with its Undo follows.
        await phone.page.locator('[data-progress-button]').click();
        await within(phone.page, 'the menu, for a gap', phone.page.locator('dialog[open]').waitFor());
        await phone.page.getByRole('button', { name: /^Progress by strip/ }).click();
        await within(phone.page, 'progress by strip, for a gap', phone.page.locator('[data-calibrate="strips"]').waitFor());
        const gapRow = phone.page.locator('[data-gap-row]').first();
        await within(phone.page, 'a gap in progress by strip', gapRow.waitFor());
        // A gap's row has the kit's mark for a gap, by the kit's name for it (FX6b, WT21; WR24): never the light-out mark.
        assert.equal(await gapRow.locator('[data-mark]').first().getAttribute('data-mark'), MARKS.gap.icon, 'the gap row\'s mark is the kit\'s for a gap');
        await gapRow.click();
        await within(phone.page, 'the gap step', phone.page.locator('[data-calibrate="gap"]').waitFor());
        await pillClear(phone.page, 'the gap step');
        await within(phone.page, 'the gap step with a line above it', phone.page.locator('[data-done]').waitFor());
        await fits(phone.page, 'a gap after a step', ['[data-gap-number]', '[data-gap-unit]']);
        const setBefore = (await cal()).gap?.length;
        assert.ok(typeof setBefore === 'number', 'the session names the gap\'s length');
        // Each of the four says which way and how far (WS39).
        const lengthNames = await phone.page.locator('[aria-label="Change the length"] button').evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-label')));
        assert.ok(
          JSON.stringify(lengthNames) === JSON.stringify(['One inch shorter', 'One inch longer', 'One foot shorter', 'One foot longer']) ||
            JSON.stringify(lengthNames) === JSON.stringify(['One centimeter shorter', 'One centimeter longer', 'Ten centimeters shorter', 'Ten centimeters longer']),
          `the gap's four buttons by name: ${JSON.stringify(lengthNames)}`,
        );
        await phone.page.getByRole('button', { name: /^One (inch|centimeter) longer$/ }).click();
        const typed = (await phone.page.locator('[data-gap-number]').innerText()).trim();
        await paused(phone.page, async () => {
          const refused = await commandAnswer(phone.page, 'cal.confirm', { refuse: { code: 'changed', text: 'Calibrate moved on before this press arrived; nothing was done.' } });
          try {
            await phone.page.getByRole('button', { name: /^That’s the gap/ }).click();
            await within(phone.page, 'the gap\'s save sent and refused', refused.arrived);
            await within(phone.page, 'the gap\'s own words', phone.page.getByRole('alert').filter({ hasText: /^The gap at .+ was not saved/ }).waitFor());
          } finally {
            await refused.stop();
          }
        }, { live: true });
        const alert = await phone.page.getByRole('alert').filter({ hasText: /^The gap at/ }).innerText();
        // The refusal's words are in view as they are said (FX6b): the screen grew under the press (Not saved, Set now),
        // and the line under Try again was below the fold at 390x844.
        const seen = await phone.page.getByRole('alert').filter({ hasText: /^The gap at/ }).evaluate((e) => { const b = e.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), room: innerHeight }; });
        assert.ok(seen.top >= 0 && seen.bottom <= seen.room, `the refusal's words in view as they are said: ${JSON.stringify(seen)}`);
        assert.match(alert, new RegExp(`^The gap at ${typed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} was not saved: .+\\. It is set at .+\\.$`), 'the alert names the length typed, says it was not saved and what is set');
        assert.doesNotMatch(alert, /shows what is set now/, 'not the app\'s generic line');
        await within(phone.page, 'the length typed, labeled not saved', phone.page.locator('[data-gap-entered]').waitFor());
        assert.equal((await phone.page.locator('[data-gap-number]').innerText()).trim(), typed, 'the length typed is kept on screen');
        // Which value is set, by its value (FX3b review 1, S3): the session's length, as the screen says lengths.
        const gapNow = (await cal()).gap;
        const setWords = `${lengthText(gapNow.length, 'ft')}${gapNow.source === 'measured' ? '' : ', the config’s'}`;
        assert.equal(await phone.page.locator('[data-gap-set]').innerText(), `Set now: ${setWords}`, 'which value is set: the session\'s, apart and labeled');
        assert.ok(alert.endsWith(`It is set at ${setWords}.`), `the alert says what is set by its value: ${alert}`);
        assert.equal(gapNow.length, setBefore, 'the session on the wire still has the length set');
        // The device's unit changed to meters before the save: the line and its Undo's words follow it (FX3b review 1, S2).
        await phone.page.locator('[data-gap-unit]').click();
        await within(phone.page, 'the gap shown in meters', phone.page.locator('[data-gap-number]', { hasText: / m$/ }).waitFor());
        // Try again sends the length typed, once.
        const retries = [];
        const onRetry = (r) => r.url().includes('/api/ui/v1/do/cal.confirm') && retries.push(JSON.parse(r.postData() ?? '{}'));
        phone.page.on('request', onRetry);
        await phone.page.getByRole('button', { name: /^Try again/ }).click();
        await until(phone.page, 'the gap saved on Try again', async () => (await cal()).done?.text?.includes('saved as') ?? false);
        phone.page.off('request', onRetry);
        assert.equal(retries.length, 1, 'Try again sends one command');
        const sentMeters = Number(String(retries[0].length).replace(/ m$/, ''));
        assert.ok(Math.abs(sentMeters - readLength(typed, 'ft').value) < 0.0005, `Try again sends the length typed: ${retries[0].length} for ${typed}`);
        await within(phone.page, 'the line that says the gap was saved, with its Undo', phone.page.locator('[data-done]', { hasText: 'saved as' }).waitFor());
        await within(phone.page, 'its Undo', phone.page.locator('[data-done]').getByRole('button', { name: /^Undo/ }).waitFor());
        const savedLine = await phone.page.locator('[data-done]').first().innerText();
        assert.match(savedLine, /saved as \d+\.\d\d m\b/, `the saved line in the unit chosen: ${savedLine}`);
        assert.doesNotMatch(savedLine, / ft\b| in\b/, 'not in the unit before');
        const undoName = await phone.page.locator('[data-done]').getByRole('button', { name: /^Undo/ }).getAttribute('aria-label');
        assert.match(undoName ?? '', /saved as \d+\.\d\d m\b/, `Undo's words in the unit chosen: ${undoName}`);
        // A line already mounted follows a change of unit (FX3b review 1, S2): the desk, whose own unit is feet, shows the
        // saved line in feet; its unit changed to meters on the gap its panel still shows, the same mounted line, and its
        // Undo's words, read in meters at once.
        const deskDone = desk.page.locator('[data-panel] [data-done]').first();
        await within(desk.page, 'the desk\'s line in feet', deskDone.filter({ hasText: /saved as (\d+ ft( \d+ in)?|\d+ in)\b/ }).waitFor());
        await within(desk.page, 'the desk\'s panel on the gap', desk.page.locator('[data-panel] [data-gap-unit]').waitFor());
        await desk.page.locator('[data-panel] [data-gap-unit]').click();
        // hasText reads textContent, where the line's words run into its Undo's ("… 2.01 mUndo"): no word boundary after m.
        await within(desk.page, 'the desk\'s mounted line in meters', deskDone.filter({ hasText: /saved as \d+\.\d\d m/ }).waitFor());
        const deskUndo = await deskDone.getByRole('button', { name: /^Undo/ }).getAttribute('aria-label');
        assert.match(deskUndo ?? '', /saved as \d+\.\d\d m\b/, `the desk's Undo's words in meters: ${deskUndo}`);
        // A corner measured again with the gap's step as the session's last (FX5b, WR2, WR9, WR10): the gap's line and its
        // Undo fit their row above it, the header's name is one line, and the mark's light is in view with the pad.
        {
          const again = (await cal()).strips.flatMap((p) => (p.lights && p.group !== 'waiting' ? (p.corners ?? []).filter((c) => c.source === 'measured').map((c) => ({ run: p.run, node: c.node })) : []))[0];
          assert.ok(again, 'a measured corner to measure again');
          const aimAt = async (t, what) => {
            const res = await fetch(`${gs.url}/api/v1/calibration/target`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(t), signal: AbortSignal.timeout(5000) });
            assert.ok(res.ok, `${what}: ${res.status}`);
          };
          const was = (await cal()).target;
          await aimAt({ kind: 'anchor', ...again }, 'aimed at a measured corner');
          await goto(phone.page, `${gs.url}/v2/workshop/calibrate`);
          await within(phone.page, 'a corner measured again, the gap\'s line above it', phone.page.locator('[data-calibrate="corner"] [data-done]', { hasText: 'saved as' }).waitFor());
          await fits(phone.page, 'a corner measured again with a gap\'s step as the last', ['[data-ruler]', '[data-instruction]'], { readout: true });
          await aimAt(was, 'back on the point it was on'); // the reads after this one start where the gap's left it
        }
        if (await phone.page.locator('[data-calibrate="strips"]').count()) {
          await phone.page.getByRole('button', { name: 'Back to Calibrate' }).click();
        }
        await within(phone.page, 'back on the walk after the gap', phone.page.locator('[data-calibrate="corner"], [data-calibrate="gap"], [data-calibrate="end"]').first().waitFor());

        // Wall photo mode's controls are Calibrate's buttons too: 56 px at both text sizes; Stop calibrating is one press
        // there (FX3b review 1, M2); then the blocks go off and the screen is back on the point the session was on (a
        // corner, a gap or an end: the gap section above may have left it on a gap; review 1, M3).
        const pointKind = { anchor: 'corner', gap: 'gap', end: 'end' }[(await cal()).target?.kind];
        assert.ok(pointKind, 'the session is on a point before wall photo mode');
        await phone.page.locator('[data-progress-button]').click();
        await within(phone.page, 'the menu', phone.page.locator('dialog[open]').waitFor());
        await phone.page.getByRole('button', { name: /^Wall photo mode/ }).click();
        await within(phone.page, 'wall photo mode', phone.page.locator('[data-calibrate="photo"]').waitFor());
        await bothSizes(phone.page, 'wall photo mode');
        // No state of wall photo mode shows part of a sentence (FX6b, WT16): for each choice of what to light, at 100% and
        // 130% text, the instruction is whole and its drawn text ends with a period. Holds wall photo mode's choices; not
        // every other screen's room rule (cal.ts and the CSS keep its hideable texts whole sentences).
        {
          const choices = phone.page.locator('[data-calibrate="photo"] [role="radiogroup"]').first().locator('[role="radio"], button');
          await within(phone.page, 'wall photo mode\'s choices', choices.first().waitFor());
          const n = await choices.count();
          for (let i = 0; i < n; i++) {
            const was = (await cal()).photo?.scope;
            const pressed = (await choices.nth(i).getAttribute('aria-checked')) === 'true' || (await choices.nth(i).getAttribute('aria-pressed')) === 'true';
            if (!pressed) {
              await choices.nth(i).click();
              await until(phone.page, `wall photo mode's choice ${i + 1} taken`, async () => (await cal()).photo?.scope !== was);
            }
            for (const size of ['', '130%']) {
              await phone.page.evaluate((f) => { document.documentElement.style.fontSize = f; }, size);
              const says = phone.page.locator('[data-photo-says]');
              await within(phone.page, 'wall photo mode\'s instruction', says.waitFor());
              const r = await says.evaluate((p) => ({ text: p.innerText.trim(), shown: [...p.querySelectorAll('*')].every((e) => getComputedStyle(e).display !== 'none') }));
              assert.ok(r.shown && /\.$/.test(r.text), `wall photo mode, choice ${i + 1} at ${size || '100%'}: the instruction whole, ending with a period: ${JSON.stringify(r)}`);
            }
            await phone.page.evaluate(() => { document.documentElement.style.fontSize = ''; });
            await pillClear(phone.page, `wall photo mode, choice ${i + 1}`);
          }
        }
        await hittable(phone.page, 'Stop calibrating in wall photo mode', phone.page.locator('[data-lit-stop]').getByRole('button', { name: /^Stop calibrating/ }));
        await phone.page.getByRole('button', { name: 'Turn the blocks off' }).first().click();
        await within(phone.page, `back on the ${pointKind} after the blocks`, phone.page.locator(`[data-calibrate="${pointKind}"]`).waitFor());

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

        // WP21, F3: "Measure all again" from a stopped session lights nothing and holds the session on its strip. The
        // start screen says the pass is open, its Start goes on with it (it was aimed at the walk's next point, which the
        // server refuses while a pass is open: "… is being measured again; finish or stop that first", with no way out
        // on the screen), and "Stop measuring again" ends it.
        const passFromStopped = async () => {
          await goto(phone.page, `${gs.url}/v2/workshop/calibrate/strips?strip=${encodeURIComponent(measured.run)}`);
          const r = phone.page.locator(`[data-strip="${measured.run}"]`);
          await r.waitFor();
          if ((await r.getAttribute('aria-expanded')) !== 'true') await r.click();
          await phone.page.getByRole('button', { name: /^Measure all \d+ again/ }).click();
          await within(phone.page, 'the start screen says the pass is open', phone.page.locator('[data-pass-open]').waitFor());
          assert.equal((await cal()).pass?.run, measured.run, 'the pass is open on the strip');
          assert.equal((await cal()).lighting, false, 'measuring again lights nothing');
        };
        await passFromStopped();
        const passStart = phone.page.getByRole('button', { name: /again · lights the real house$/ });
        await within(phone.page, 'Start goes on with the pass', passStart.waitFor());
        await passStart.click();
        await within(phone.page, 'the pass\'s corner lit', phone.page.locator('[data-calibrate="corner"]').waitFor());
        await until(phone.page, 'lit on the pass\'s strip', async () => { const c = await cal(); return c.lighting && c.target?.run === measured.run; });
        await phone.page.locator('[data-x="stop"]').click();
        await until(phone.page, 'the X ends the light and the pass', async () => { const c = await cal(); return !c.lighting && !c.pass; });
        await passFromStopped();
        await phone.page.getByRole('button', { name: 'Stop measuring again' }).click();
        await until(phone.page, 'Stop measuring again ends the pass', async () => !(await cal()).pass);
        await within(phone.page, 'the start screen no longer says a pass is open', phone.page.locator('[data-pass-open]').waitFor({ state: 'detached' }));

        // Job O2 as the council did it (FX3b, WS5 and WS10): from progress by strip, a strip with three corners still
        // estimated; its first, Start; "It's on the corner" goes on to the strip's next corner (not back to the list),
        // the header saying so; a second; then Stop. The idle screen says it stopped and what was kept, the Start names
        // the strip's third corner, and the picture draws a tick for each corner measured; opened again from the
        // Workshop, the same.
        {
          const strips = (await cal()).strips;
          const s3 = strips.find((p) => p.lights && (p.corners ?? []).filter((c) => c.source !== 'measured').length >= 3);
          assert.ok(s3, 'the large site has a strip with three corners estimated');
          const est = s3.corners.filter((c) => c.source !== 'measured');
          await goto(phone.page, `${gs.url}/v2/workshop/calibrate/strips?strip=${encodeURIComponent(s3.run)}`);
          await within(phone.page, 'the strip\'s corners in progress by strip', phone.page.getByRole('button', { name: new RegExp(`^Corner ${est[0].number}\\b`) }).first().waitFor());
          await phone.page.getByRole('button', { name: new RegExp(`^Corner ${est[0].number}\\b`) }).first().click();
          const start2 = phone.page.getByRole('button', { name: /lights the real house$/ });
          await within(phone.page, 'the start screen on the strip\'s first corner', start2.filter({ hasText: `corner ${est[0].number}` }).waitFor());
          assert.ok(new URL(phone.page.url()).searchParams.has('corner'), `the start screen's address names the corner tapped: ${phone.page.url()}`);
          // By the keyboard (WP21): the screen changes with the session, not the address, and Start goes with the start
          // screen; the keyboard is given to the new screen's heading, never left fallen to the page.
          await start2.focus();
          await phone.page.keyboard.press('Enter');
          await within(phone.page, 'the first corner lit', phone.page.locator('[data-calibrate="corner"]').waitFor());
          await within(phone.page, 'the keyboard on the corner screen\'s heading', phone.page.waitForFunction(() => !!document.activeElement?.matches('[data-heading]')));
          // A Start that is done keeps of the address only its strip (WS10): opened again after a stop, the start screen
          // works out the strip's first corner not measured, never the corner it was first opened on.
          await within(phone.page, 'the address keeps only its strip once Start is done', phone.page.waitForURL((u) => !u.searchParams.has('corner') && u.searchParams.get('strip') === s3.run));
          const onCorner = phone.page.getByRole('button', { name: /^It’s on the corner/ });
          await onCorner.click();
          await until(phone.page, 'the walk gone on along the strip', async () => { const c = await cal(); return c.target?.node === est[1].node && c.origin === 'strip'; });
          await within(phone.page, 'still on a corner, not the list', phone.page.locator('[data-calibrate="corner"]').waitFor());
          assert.equal(await phone.page.locator('[data-calibrate="strips"]').count(), 0, 'the list is not back after an estimated corner');
          // The header says which corner the light is on, and only that; what comes next is in the line about the step
          // just made (FX6b, WT8). Holds a corner along a strip after a step; not the strip's last, where the list is back.
          const sub = phone.page.locator('[data-calibrate="corner"] header p').first();
          await within(phone.page, 'the header names the corner lit', sub.filter({ hasText: new RegExp(`^Corner ${est[1].number} of \\d+$`) }).waitFor());
          await within(phone.page, 'the line about the step just made says what is next', phone.page.locator('[data-calibrate="corner"] [data-done]', { hasText: new RegExp(`^Corner ${est[0].number} measured at light\\s[\\d,]+ · corner ${est[1].number} is next`) }).waitFor());
          // The line is drawn whole, at 100% and 130% text: what was measured, its light, and what is next, never broken
          // mid-phrase (FX6b, WT8; it was cut at its second line, which took "is next" at 130%).
          for (const size of ['', '130%']) {
            await phone.page.evaluate((f) => { document.documentElement.style.fontSize = f; }, size);
            await within(phone.page, `the line laid out at ${size || '100%'}`, phone.page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok())))));
            const d = await drawnOf(phone.page.locator('[data-calibrate="corner"] [data-done] p').first());
            const bare = d.text.replace(/\s/g, '');
            assert.ok(!d.cut && bare.includes(`Corner${est[0].number}measuredatlight`) && bare.endsWith(`corner${est[1].number}isnext`), `at ${size || '100%'}, the line drawn whole: ${JSON.stringify(d)}`);
            const next = await phone.page.locator('[data-calibrate="corner"] [data-done] p span').first().evaluate((e) => e.getClientRects().length);
            assert.equal(next, 1, `at ${size || '100%'}, what is next on one line`);
            assert.ok(/light[\d,]+·/.test(bare) && !/light·/.test(bare), `at ${size || '100%'}, the light's number with its word: ${JSON.stringify(d)}`);
            const apart = await phone.page.locator('[data-calibrate="corner"] [data-done] p').first().evaluate((p) => {
              const t = p.firstChild;
              const at = t.data.lastIndexOf('light ') + 'light '.length;
              const top = (i) => { const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 1); return Math.round(r.getBoundingClientRect().top); };
              return { word: top(at - 2), number: top(at) };
            });
            assert.equal(apart.word, apart.number, `at ${size || '100%'}, "light" and its number on one line: ${JSON.stringify(apart)}`);
          }
          await phone.page.evaluate(() => { document.documentElement.style.fontSize = ''; });
          // The list is one press away: "Back to the list", or, where it gives way to the mark's light (FX5b, WR2, WR38), the
          // count's menu, whose first row is progress by strip. It is never drawn cut by the screen's edge.
          const backList = phone.page.getByRole('button', { name: 'Back to the list' });
          const toList = async (what) => {
            if (await backList.isVisible()) {
              const b = await backList.boundingBox();
              assert.ok(b && b.y >= 0 && b.y + b.height <= 844, `${what}: Back to the list is whole on the screen: ${JSON.stringify(b)}`);
              await backList.click();
              return;
            }
            await within(phone.page, `${what}: the count's menu`, phone.page.locator('[data-progress-button]').waitFor());
            await phone.page.locator('[data-progress-button]').click();
            const first = phone.page.locator('dialog[open] button').filter({ hasText: /^Progress by strip/ }).first();
            await within(phone.page, `${what}: the menu's progress by strip`, first.waitFor());
            await first.click();
          };
          await fits(phone.page, 'a corner along its strip, after a step', ['[data-ruler]', '[data-instruction]'], { readout: true });
          await onCorner.click();
          await until(phone.page, 'the third corner next', async () => (await cal()).target?.node === est[2].node);
          // While lit, the header's X says Stop in a word (WS13); stopping is one press from progress by strip (WS12).
          assert.match(await phone.page.locator('[data-x="stop"]').innerText(), /Stop/);
          await toList('from the third corner');
          await within(phone.page, 'progress by strip, lit', phone.page.locator('[data-calibrate="strips"] [data-lit-stop]').waitFor());
          await phone.page.locator('[data-lit-stop]').getByRole('button', { name: /^Stop calibrating/ }).click();
          await until(phone.page, 'stopped from progress by strip', async () => !(await cal()).lighting);
          // Idle, one press leaves to the Workshop from progress by strip (WS12).
          await within(phone.page, 'progress by strip\'s Close, idle', phone.page.locator('[data-calibrate="strips"] [data-x="close"]').waitFor());
          await phone.page.locator('[data-calibrate="strips"] [data-x="close"]').click();
          await within(phone.page, 'the Workshop in one press', phone.page.waitForURL(/\/v2\/workshop$/));
          await goto(phone.page, `${gs.url}/v2/workshop/calibrate?strip=${encodeURIComponent(s3.run)}`);
          const idleRead = async (where) => {
            // A later arrival (by way of the Workshop), aimed at the strip: the stop carries its time, after what is left (FX5b, WR3).
            await within(phone.page, `the idle line says it stopped, with its time (${where})`, phone.page.locator('[data-idle-line]', { hasText: /^Nothing is lit\. .* Stopped at \d{1,2}:\d{2} (am|pm)\. 2 measurements kept; nothing measured is lost\./ }).waitFor());
            await within(phone.page, `the Start names the strip's third corner (${where})`, phone.page.getByRole('button', { name: /lights the real house$/ }).filter({ hasText: `corner ${est[2].number} ` }).waitFor());
            const measured = (await cal()).strips.find((p) => p.run === s3.run).corners.filter((c) => c.source === 'measured').length;
            await until(phone.page, `a tick for each corner measured (${where})`, async () => (await phone.page.locator('[data-locator] [data-tick]').count()) === measured);
          };
          await idleRead('after the stop');
          await goto(phone.page, `${gs.url}/v2/workshop`);
          await phone.page.getByRole('link', { name: /^Calibrate/ }).click();
          await idleRead('opened again from the Workshop');
          // What a stop says was kept is what is still held (FX5b, WR5): on a strip with two corners still estimated, a
          // corner confirmed and undone, then Stop: nothing was kept, and the header's count is what it was before Start.
          // Then two confirmed, one undone, Stop: one kept, one undone.
          {
            // The strip just measured, its two corners put back to estimated through the server (nothing is lit by it).
            for (const c of est.slice(0, 2)) {
              const res = await fetch(`${gs.url}/api/v1/calibration/forget`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ target: { kind: 'anchor', run: s3.run, node: c.node } }), signal: AbortSignal.timeout(5000) });
              assert.ok(res.ok, `forget ${c.node}: ${res.status}`);
            }
            const other = (await cal()).strips.find((p) => p.run === s3.run);
            assert.ok(other.corners.filter((c) => c.source !== 'measured').length >= 2, 'the strip has two corners estimated again');
            const count = phone.page.locator('[data-progress-button]');
            const lightAndDo = async (what, confirms, undos) => {
              await goto(phone.page, `${gs.url}/v2/workshop/calibrate?strip=${encodeURIComponent(other.run)}`);
              await within(phone.page, `${what}: the Start`, phone.page.getByRole('button', { name: /lights the real house$/ }).waitFor());
              const before = await count.getAttribute('aria-label');
              await phone.page.getByRole('button', { name: /lights the real house$/ }).click();
              await within(phone.page, `${what}: a corner lit`, phone.page.locator('[data-calibrate="corner"]').waitFor());
              for (let i = 0; i < confirms; i++) {
                const n = (await cal()).done?.seq ?? 0;
                await phone.page.getByRole('button', { name: /^It’s on the corner/ }).click();
                await until(phone.page, `${what}: confirm ${i + 1} saved`, async () => ((await cal()).done?.seq ?? 0) > n);
                await within(phone.page, `${what}: a corner after confirm ${i + 1}`, phone.page.locator('[data-calibrate="corner"]').waitFor());
              }
              for (let i = 0; i < undos; i++) {
                const n = (await cal()).done?.seq ?? 0;
                await within(phone.page, `${what}: Undo ${i + 1}`, phone.page.getByRole('button', { name: /^Undo calibration’s last step/ }).waitFor());
                await phone.page.getByRole('button', { name: /^Undo calibration’s last step/ }).click();
                await until(phone.page, `${what}: undo ${i + 1} made`, async () => ((await cal()).done?.seq ?? 0) > n);
              }
              // After an undo the line ("Undone: …") and what Undo would take back are two different steps (FX5b, WR9).
              // Read once the page shows the undo (its line, on the corner it went back to), not when the server has it.
              if (undos > 0) await within(phone.page, `${what}: the page shows the undo`, phone.page.locator('[data-calibrate="corner"] [data-done]', { hasText: /^Undone: / }).waitFor());
              if (undos > 0 && confirms === 1) await fits(phone.page, `${what}: a corner after an undo`, ['[data-ruler]', '[data-instruction]'], { readout: true });
              await within(phone.page, `${what}: the X says Stop`, phone.page.locator('[data-x="stop"]').waitFor());
              await phone.page.locator('[data-x="stop"]').click();
              await until(phone.page, `${what}: stopped`, async () => !(await cal()).lighting);
              const line = phone.page.locator('[data-idle-line]');
              await within(phone.page, `${what}: the idle line`, line.filter({ hasText: /^Stopped\. Nothing is lit\./ }).waitFor());
              return { line: await line.innerText(), before, after: await count.getAttribute('aria-label') };
            };
            const one = await lightAndDo('a corner confirmed and undone', 1, 1);
            assert.doesNotMatch(one.line, /1 (step|measurement)s? (saved|kept)|nothing measured is lost/i, `nothing undone is counted as kept: ${one.line}`);
            assert.match(one.line, /Nothing was kept: the one step made was undone\./, one.line);
            assert.equal(one.after, one.before, 'the header\'s count is what it was before Start');
            // WP21, F1: what is lit besides Calibrate's own light is the house's. A look put on while the stopped screen is
            // up: it says the looks stay on, never that nothing is lit; taken off, nothing is lit again. No page load.
            {
              const layer = async (method, path, body) => {
                const res = await fetch(`${gs.url}${path}`, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(5000) });
                assert.ok(res.ok, `${method} ${path}: ${res.status}`);
                return res.status === 204 ? null : res.json();
              };
              const idle = phone.page.locator('[data-idle-line]');
              const { id } = await layer('POST', '/api/v1/layers', { target: 'porch-rail', effect: 'solid', params: { color: '#ff0000' } });
              await within(phone.page, 'with a look on, the stopped line says the looks stay on', idle.filter({ hasText: /^Stopped\. Calibrate lights nothing now; the looks on the house stay on\./ }).waitFor());
              await layer('DELETE', `/api/v1/layers/${id}`);
              await within(phone.page, 'with nothing on, nothing is lit', idle.filter({ hasText: /^Stopped\. Nothing is lit\./ }).waitFor());
            }
            // An earlier lighting's step, once the house is lit again on another strip, is the quiet row with its strip and
            // its time, one line tall, until this lighting's first step takes its place (FX5b, WR3).
            {
              const second = (await cal()).strips.find((p) => p.run !== s3.run && p.lights && p.group !== 'waiting' && (p.corners ?? []).length > 0);
              assert.ok(second, 'the large site has a second strip that lights, with a corner');
              const c2 = second.corners.find((c) => c.source !== 'measured') ?? second.corners[0];
              await goto(phone.page, `${gs.url}/v2/workshop/calibrate?strip=${encodeURIComponent(second.run)}&corner=${encodeURIComponent(c2.node)}&from=progress`);
              await within(phone.page, 'the second strip\'s Start', phone.page.getByRole('button', { name: /lights the real house$/ }).waitFor());
              await phone.page.getByRole('button', { name: /lights the real house$/ }).click();
              await within(phone.page, 'the second strip\'s corner lit', phone.page.locator('[data-calibrate="corner"]').waitFor());
              const line = phone.page.locator('[data-done]').first();
              await within(phone.page, 'the earlier lighting\'s undo, quiet', line.filter({ hasText: /^Earlier, at \d{1,2}:\d{2} (am|pm), undone: / }).waitFor());
              assert.equal(await line.getAttribute('data-quiet'), 'true', 'the old step is in the quiet form');
              const words = await line.locator('p').innerText();
              assert.ok(words.includes(other.name), `it names its strip (${other.name}): ${words}`);
              // Lit, the quiet row is one line where it fits and two where its strip and corner need them, never cut: its
              // time gives way first (FX6b, WT1, as decided; it was one line cut at its end, FX5b).
              const tall = await drawnOf(line.locator('[data-done-lead]'));
              assert.ok(!tall.cut && tall.lines <= 2 && tall.text.includes(other.name), `the quiet row's strip and corner whole, on two lines at most: ${JSON.stringify(tall)}`);
              const head = await phone.page.locator('[data-calibrate="corner"] header').innerText();
              assert.ok(head.includes(second.name), `the header names the second strip: ${head}`);
              const n = (await cal()).done?.seq ?? 0;
              await phone.page.getByRole('button', { name: /^It’s on the corner/ }).click();
              await until(phone.page, 'the second strip\'s corner saved', async () => ((await cal()).done?.seq ?? 0) > n);
              await within(phone.page, 'this lighting\'s step, live', phone.page.locator('[data-done]:not([data-quiet])', { hasText: new RegExp(`^Corner ${c2.number}( of .+)? measured`) }).waitFor());
              assert.equal(await phone.page.locator('[data-done]', { hasText: /Earlier, at/ }).count(), 0, 'the old step is gone');
              // Stopped from where the step left it: the corner's X, or progress by strip's warm line (a corner measured again).
              const stop = phone.page.locator('[data-x="stop"], [data-lit-stop] button').first();
              await within(phone.page, 'a Stop after the second strip\'s step', stop.waitFor());
              await stop.click();
              await until(phone.page, 'stopped after the second strip', async () => !(await cal()).lighting);
            }
            const two = await lightAndDo('two confirmed, one undone', 2, 1);
            assert.match(two.line, /1 measurement kept; 1 step was undone\./, two.line);
          }
        }
        // At a desk nothing opens over the house (WS15): the menu's and Can't see it's addresses are the Calibrate page,
        // titled so; with no corner being measured, the page says there is none to answer for.
        for (const sub of ['menu', 'problem']) {
          await goto(desk.page, `${gs.url}/v2/workshop/calibrate/${sub}`);
          await within(desk.page, `the desk's Calibrate page at /${sub}`, desk.page.locator('[data-panel="idle"]').waitFor());
          assert.equal(await desk.page.locator('main h1').first().innerText(), 'Calibrate', `the heading at /${sub}`);
          assert.match(await desk.page.title(), /^Calibrate\b/, `the title at /${sub}`);
        }
        // "Can't see the white light?" is never a dead end (FX6b, WT11): while Calibrate is idle its address is the start
        // screen, with no sheet, on the phone and at a desk; the start button is in view and the page says how the light
        // ended. Holds the address reached while idle; not a sheet open at the moment the light ends (the same effect).
        for (const [who, page] of [['the phone', phone.page], ['the desk', desk.page]]) {
          await goto(page, `${gs.url}/v2/workshop/calibrate/problem`);
          await within(page, `${who}: Can't see it's address while idle is the start screen`, page.waitForURL(/\/v2\/workshop\/calibrate$/));
          await within(page, `${who}: the start button`, page.getByRole('button', { name: /lights the real house$/ }).waitFor());
          assert.equal(await page.locator('dialog[open]').count(), 0, `${who}: no sheet open`);
          const b = await page.getByRole('button', { name: /lights the real house$/ }).boundingBox();
          assert.ok(b && b.y >= 0 && b.y + b.height <= (who === 'the phone' ? 844 : 900), `${who}: the start button in view: ${JSON.stringify(b)}`);
          assert.match(await page.locator('[data-idle-line]').innerText(), /Stopped|Nothing is lit/, `${who}: the page says how the light ended`);
        }
        // The Workshop's one page header at a desk (FX3a, WS52), at each of Calibrate's desk addresses, read on the page
        // loaded: the name with no eyebrow over it, then its one line under it, as Health's.
        for (const [sub, name] of [['', 'Calibrate'], ['/menu', 'Calibrate'], ['/problem', 'Calibrate'], ['/strips', 'Progress by strip']]) {
          await goto(desk.page, `${gs.url}/v2/workshop/calibrate${sub}`);
          const head = desk.page.locator('main [data-page-header]');
          await within(desk.page, `the page header at /calibrate${sub}`, head.waitFor());
          const read = await head.evaluate((h) => {
            const name = h.querySelector('h1');
            const says = h.querySelector('p:last-child');
            return { name: name?.textContent, says: says?.textContent, under: !!name && !!says && says.getBoundingClientRect().top >= name.getBoundingClientRect().bottom, before: h.previousElementSibling?.textContent ?? null };
          });
          assert.deepEqual(read, { name, says: 'Move the mark onto the real corner while someone watches the house.', under: true, before: null }, `the page header at /calibrate${sub}`);
          assert.equal(await desk.page.locator('main').getByText('Workshop', { exact: true }).count(), 0, `no eyebrow at /calibrate${sub}`);
        }
        assert.deepEqual(desk.errors, []);
      } finally {
        await desk.ctx.close();
      }
      assert.deepEqual(phone.errors, []);
    } finally {
      await phone.ctx.close();
    }
  });

  // O2, a save's answer that never came (FX3b review 2, M1). A gap, a strip's end and an out record are each saved with
  // the answer lost after the server did it, four ways: the topic held and the read answering (the screen takes what
  // the read returns, as the topic would bring it: the step, the line and its controls agree with the alert while the
  // topic is still held); the topic held and the read held past its bound (the screen says the read got no answer and
  // stays not known until the topic brings the change); the topic held and the read failing (not known, until the
  // link comes back); and the read held with the topic bringing the change. While not known, nothing says saved or not
  // saved, the gap's typed length is labeled as sent, there is no Try again, and the controls that would act on the
  // session as it was wait. Then a gap saved that the server never saw: not known while it could still arrive (the
  // page's clock stopped), and not saved once it no longer can, with Try again.
  // After the link comes back, what settles it is the new socket's first state that carries the calibration topic: a
  // new socket's first packet does not (it comes in the next, once the page asks for it; FX3b review 3, N2). Every
  // settled read waits for the step and the line the server holds, so an empty page never passes it.
  test('O2: a save whose answer did not come is not known until the topic’s next calibration state, the read, or the link back says; one screen', { skip }, async () => {
    const get = (url) => fetch(url, { signal: AbortSignal.timeout(5000) });
    const cal = async () => (await get(`${gs.url}/api/v1/calibration`)).json();
    const api = async (path, body) => {
      const res = await fetch(`${gs.url}/api/v1/calibration/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
      const said = await res.text();
      assert.ok(res.ok, `POST ${path}: ${res.status} ${said}`);
      return JSON.parse(said);
    };
    const READ = /\/api\/v1\/calibration$/;
    const ctx = await browser.newContext(PHONE);
    await ctx.clock.install(); // the page's clock, stopped (paused) to read the window in which a save could still arrive
    await ctx.addInitScript(() => localStorage.setItem('glowstack.calibrate.unit', 'm'));
    const link = await socketSwitch(ctx);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    // Every command the page sends, with what it sent: what is shown as sent is compared with it.
    const sends = [];
    page.on('request', (r) => {
      if (r.url().includes('/api/ui/v1/do/')) sends.push({ name: r.url().split('/do/')[1], body: JSON.parse(r.postData() ?? '{}') });
    });
    try {
      let s = await cal();
      const strip = s.strips.find((p) => p.lights && p.group !== 'waiting' && (p.corners ?? []).length > 0 && p.end);
      assert.ok(strip, 'the large site has a strip that lights, with a corner and an end');
      const gapT = s.gaps?.[0]?.target;
      assert.ok(gapT, 'the large site has a gap');
      const endT = { kind: 'end', run: strip.run, end: strip.end.end };
      const cornerT = { kind: 'anchor', run: strip.run, node: strip.corners[0].node };
      await api(s.lighting ? 'target' : 'start', s.lighting ? gapT : { target: gapT });
      await goto(page, `${gs.url}/v2/workshop/calibrate`);

      const alert = page.getByRole('alert');
      /**
       * notKnown reads the screen while the outcome is not known: its words, and nothing that says saved or not saved.
       * at says what was pressed: the command, the sends before it, and for a gap the number shown when it was pressed.
       * The gap's number shown is what was sent, and nothing edits it; a point's pad waits; a press of either sends
       * nothing (FX3b review 3, M1).
       */
      const notKnown = async (what, words, main, at) => {
        await within(page, `${what}: not known (${words})`, alert.filter({ hasText: words }).waitFor());
        const said = await alert.allInnerTexts();
        for (const t of said) assert.doesNotMatch(t, /(?<!whether it )was (not )?(saved|done)\b|It is set at/, `${what}: nothing says saved or not saved: ${t}`);
        assert.equal(await page.getByRole('button', { name: /^Try again/ }).count(), 0, `${what}: no Try again while not known`);
        assert.equal(await page.getByText('Not saved', { exact: true }).count(), 0, `${what}: no "Not saved" while not known`);
        assert.ok(await main().evaluate((b) => b.hasAttribute('data-pending')), `${what}: the control that acts on the session as it was waits`);
        const went = sends.slice(at.from);
        assert.deepEqual(went.map((x) => x.name), [at.command], `${what}: one ${at.command} went`);
        if (at.gap !== undefined) {
          const number = page.locator('[data-gap-number]');
          assert.equal((await number.innerText()).trim(), at.gap, `${what}: the number shown as sent is the one shown at the press`);
          assert.equal(at.gap, lengthText(parseFloat(went[0].body.length), 'm'), `${what}: and the one the request sent (${went[0].body.length})`);
          const editors = page.locator('[aria-label="Change the length"] button');
          assert.ok((await editors.count()) === 4 && (await editors.evaluateAll((bs) => bs.every((b) => b.disabled))), `${what}: the length buttons wait`);
          assert.ok(await number.evaluate((b) => b.disabled), `${what}: the number's editor waits`);
          await page.getByRole('button', { name: /^One (inch|centimeter) longer$/ }).click({ force: true });
          await number.click({ force: true });
          assert.equal((await number.innerText()).trim(), at.gap, `${what}: a press of the length buttons or the number changes nothing`);
          assert.equal(await page.locator('[data-calibrate="gap"] input').count(), 0, `${what}: no editor opened`);
        } else {
          const pad = page.locator('[data-pad]');
          assert.ok((await pad.count()) === 4 && (await pad.evaluateAll((bs) => bs.every((b) => b.disabled))), `${what}: the pad waits`);
          // Pressed where it is in view; behind Can't see it's sheet a press would land on the sheet, so it is read only.
          if (!(await page.locator('dialog[open]').count())) {
            await page.locator('[data-pad="-10"]').click({ force: true });
            await page.locator('[data-pad="+1"]').click({ force: true });
          }
        }
        assert.deepEqual(sends.slice(at.from).map((x) => x.name), [at.command], `${what}: a press of what waits sends nothing`);
      };
      /** settled reads the screen once the save is found done: no alert, the step and the line as the server holds them. */
      const settled = async (what, { held = false } = {}) => {
        // Done: the alert, while its step is still shown, says only that it was done after all.
        await within(page, `${what}: found done`, page.waitForFunction(() => [...document.querySelectorAll('[role="alert"]')].every((a) => /^No answer came, but .+ was (saved|done)\./.test(a.textContent ?? ''))));
        const now = await cal();
        if (held) assert.ok(link.heldStates() > 0, `${what}: the topic is still held`);
        // The step the server holds, or progress by strip when the save, done, returns there (backFrom).
        const step = /\/calibrate\/strips/.test(page.url()) ? 'strips' : screenOf(now);
        await within(page, `${what}: the screen on the server's step (${step})`, page.locator(`[data-calibrate="${step}"]`).waitFor());
        await within(page, `${what}: the line as the server holds it`, page.locator('[data-done]', { hasText: doneLine(now, 'm', step === 'strips' ? 'list' : 'point').text }).first().waitFor());
        await within(page, `${what}: nothing waits once it is known`, page.waitForFunction(() => document.querySelectorAll('[data-calibrate] button[data-pending]').length === 0));
      };
      const ways = ['the topic held, the read answering', 'the topic held, the read held', 'the topic held, the read failing', 'the read held, the topic flowing'];
      /** lost saves one record (press) with its answer lost, the server having done it, the way way says. */
      const lost = async (what, way, command, press, main, sentLabel) => {
        const topicHeld = way.startsWith('the topic held');
        const read = way === ways[0] ? null : way === ways[2] ? await failAnswer(page, READ) : await holdAnswer(page, READ, { times: 0 });
        if (topicHeld) link.holdState();
        const answer = await commandAnswer(page, command, { lost: true });
        const at = { command, from: sends.length, gap: sentLabel ? (await page.locator('[data-gap-number]').innerText()).trim() : undefined };
        try {
          await press();
          await within(page, `${what}: sent, its answer lost`, answer.arrived);
        } finally {
          await answer.stop();
        }
        const name = `${what}, ${way}`;
        if (way === ways[0]) {
          await settled(name, { held: true });
        } else if (way === ways[1] || way === ways[2]) {
          await notKnown(name, /has not answered a read of what it holds, so it is not known whether it was (saved|done)\. Nothing is sent again until it is\.$/, main, at);
          if (sentLabel) assert.equal(await page.locator('[data-gap-entered]').getAttribute('data-gap-entered'), 'sent', `${name}: the typed length labeled as sent`);
          if (way === ways[1]) {
            link.releaseState();
          } else {
            // The link comes back: a new socket's first state.
            await link.down();
            link.releaseState();
            link.up();
          }
          await settled(name);
        } else {
          await settled(name);
        }
        await read?.stop();
        link.releaseState();
      };

      // The gap: each way, then its measurement forgotten and the gap aimed at again.
      const gapMain = () => page.getByRole('button', { name: /^That’s the gap/ });
      for (const way of ways) {
        await within(page, `the gap step (${way})`, page.locator('[data-calibrate="gap"]').waitFor());
        await lost('the gap', way, 'cal.confirm', () => gapMain().click(), gapMain, true);
        await api('forget', { target: gapT });
        await api('target', gapT);
        await goto(page, `${gs.url}/v2/workshop/calibrate`);
      }
      // The end: the same.
      const endMain = () => page.getByRole('button', { name: /^It’s the last light/ });
      for (const way of ways) {
        await api('target', endT);
        await goto(page, `${gs.url}/v2/workshop/calibrate`);
        await within(page, `the end step (${way})`, page.locator('[data-calibrate="end"]').waitFor());
        await lost('the end', way, 'cal.confirm', () => endMain().click(), endMain, false);
        await api('forget', { target: endT });
      }
      // The out record: That light is out, then That light works after all, by turns, from Can't see it on a corner.
      await api('target', cornerT);
      await goto(page, `${gs.url}/v2/workshop/calibrate`);
      for (const [i, way] of ways.entries()) {
        const words = i % 2 === 0 ? /^That light is out/ : /^That light works after all/;
        const answerOf = () => page.locator('dialog[open]').getByRole('button', { name: words });
        await within(page, `a corner (${way})`, page.locator('[data-calibrate="corner"]').waitFor());
        await page.getByRole('button', { name: 'Can’t see it' }).click();
        await within(page, `Can't see it (${way})`, answerOf().waitFor());
        await lost(i % 2 === 0 ? 'the light recorded as out' : 'the record taken back', way, 'cal.out', () => answerOf().click(), answerOf, false);
        if (await page.locator('dialog[open]').count()) await page.keyboard.press('Escape');
        await within(page, `Can't see it closed (${way})`, page.locator('dialog[open]').waitFor({ state: 'detached' }));
      }

      // A gap's save the server never saw: not known while it could still arrive (the page's clock stopped, the read
      // answering that nothing changed), then not saved, with what is set and Try again, once it no longer can.
      await api('target', gapT);
      await goto(page, `${gs.url}/v2/workshop/calibrate`);
      await within(page, 'the gap step, for a save never seen', page.locator('[data-calibrate="gap"]').waitFor());
      await paused(page, async () => {
        const unsent = await commandAnswer(page, 'cal.confirm', { unsent: true });
        const at = { command: 'cal.confirm', from: sends.length, gap: (await page.locator('[data-gap-number]').innerText()).trim() };
        try {
          await gapMain().click();
          await within(page, 'the save sent, never seen', unsent.arrived);
        } finally {
          await unsent.stop();
        }
        await notKnown('a save never seen, while it could still arrive', /^No answer came for the gap at .+, so it is not known yet whether it was saved\. Reading what Glowstack holds now…$/, gapMain, at);
        assert.equal(await page.locator('[data-gap-entered]').getAttribute('data-gap-entered'), 'sent', 'the typed length labeled as sent');
      }, { live: true });
      await within(page, 'not saved once it can no longer arrive', alert.filter({ hasText: /^No answer came, and the gap at .+ was not saved: Glowstack holds no such change\. It is set at .+\.$/ }).waitFor());
      await within(page, 'Try again, once it is known', page.getByRole('button', { name: /^Try again/ }).waitFor());
      assert.equal(await page.locator('[data-gap-entered]').getAttribute('data-gap-entered'), 'not-saved', 'the typed length labeled not saved');
      // A refusal's retry is the same on every save (FX3b review 3, S1): an end's, refused, says Try again.
      await api('target', endT);
      await goto(page, `${gs.url}/v2/workshop/calibrate`);
      await within(page, 'the end step, for a refusal', page.locator('[data-calibrate="end"]').waitFor());
      await paused(page, async () => {
        const refused = await commandAnswer(page, 'cal.confirm', { refuse: { code: 'changed', text: 'Calibrate moved on before this press arrived; nothing was done.' } });
        try {
          await endMain().click();
          await within(page, 'the end\'s save refused', refused.arrived);
          await within(page, 'the end\'s own words', alert.filter({ hasText: /^The end at light [\d,]+ was not saved/ }).waitFor());
        } finally {
          await refused.stop();
        }
      }, { live: true });
      await within(page, 'the end\'s Try again', page.getByRole('button', { name: /^Try again/ }).waitFor());
      assert.equal(await endMain().count(), 0, 'the end\'s button says Try again in place of its own words');
      assert.deepEqual(errors, []);
    } finally {
      link.releaseState();
      await api('end', {}).catch(() => {});
      await ctx.close();
    }
  });

  // O2, a corner confirmed again where it was (FX5b review 1, M1): measured in one lighting, chosen again from progress
  // in the next and confirmed without moving the mark, then Stop. Nothing was undone and the measurement is held: the
  // phone's start screen and the desk's say it was kept, never that a step was undone.
  test('O2: a corner confirmed again where it was is kept, and nothing says it was undone, on the phone and at a desk', { skip }, async () => {
    const cal = async () => (await fetch(`${gs.url}/api/v1/calibration`, { signal: AbortSignal.timeout(5000) })).json();
    await fetch(`${gs.url}/api/v1/calibration/end`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(5000) });
    const st = await cal();
    const strip = st.strips.find((p) => p.lights && p.group !== 'waiting' && (p.corners ?? []).length > 0);
    assert.ok(strip, 'a strip that lights, with a corner');
    const corner = strip.corners[0];
    const phone = await open(PHONE, 'workshop/calibrate');
    try {
      const lightConfirmStop = async (what) => {
        await goto(phone.page, `${gs.url}/v2/workshop/calibrate?strip=${encodeURIComponent(strip.run)}&corner=${encodeURIComponent(corner.node)}&from=progress`);
        const start = phone.page.getByRole('button', { name: /lights the real house$/ });
        await within(phone.page, `${what}: the Start`, start.waitFor());
        await start.click();
        const confirm = phone.page.getByRole('button', { name: /^It’s on the corner/ });
        await within(phone.page, `${what}: the corner lit`, confirm.waitFor());
        const n = (await cal()).done?.seq ?? 0;
        await confirm.click();
        await within(phone.page, `${what}: confirmed`, (async () => {
          for (;;) {
            if (((await cal()).done?.seq ?? 0) > n) return;
            await new Promise((ok) => setTimeout(ok, 100));
          }
        })());
        // The phone goes back to progress by strip once its own confirm is answered (Parts.tsx, backFrom), which can be
        // after the server has done it: the read waits for that state, never reads the address before it (WP21: a slow
        // page's answer came after the server's, and the read had already looked).
        await within(phone.page, `${what}: back on progress by strip`, phone.page.waitForURL(/\/workshop\/calibrate\/strips/));
        const stop = phone.page.locator('[data-x="stop"], [data-lit-stop] button').first();
        await within(phone.page, `${what}: a Stop`, stop.waitFor());
        await stop.click();
        await within(phone.page, `${what}: stopped`, (async () => {
          for (;;) {
            if (!(await cal()).lighting) return;
            await new Promise((ok) => setTimeout(ok, 100));
          }
        })());
      };
      await lightConfirmStop('measured');
      const light = (await cal()).strips.find((p) => p.run === strip.run).corners.find((c) => c.node === corner.node).light;
      await lightConfirmStop('confirmed again where it was');
      assert.equal((await cal()).strips.find((p) => p.run === strip.run).corners.find((c) => c.node === corner.node).light, light, 'the corner is where it was');
      await goto(phone.page, `${gs.url}/v2/workshop/calibrate`);
      const line = phone.page.locator('[data-idle-line]');
      await within(phone.page, 'the phone\'s start screen says it was kept', line.filter({ hasText: /1 measurement kept; nothing measured is lost\./ }).waitFor());
      assert.ok(!/undone/.test(await line.innerText()), `nothing says undone: ${await line.innerText()}`);
      // What Undo would take back can be read by eye while Calibrate is idle (FX6b, WT1): the line beside Undo is whole,
      // on three lines at most, and its drawn text (the characters inside its box, not the page's text) has the strip's
      // whole name and the light's number; the start button and "Progress by strip" stay in view, at 390x844, 100% text.
      // Holds the start screen after a stop on this arrival; not the lit forms (a corner, a gap, wall photo mode).
      {
        const row = phone.page.locator('[data-calibrate="idle"] [data-done]').first();
        await within(phone.page, 'the line beside Undo on the start screen', row.waitFor());
        const drawn = await drawnOf(row.locator('p').first());
        assert.ok(drawn.text.includes(strip.name), `the strip's whole name drawn beside Undo (${strip.name}): ${JSON.stringify(drawn)}`);
        assert.ok(drawn.text.includes(`light ${light.toLocaleString('en-US')}`), `the light's number drawn beside Undo: ${JSON.stringify(drawn)}`);
        assert.ok(!drawn.cut && drawn.lines <= 3, `the line whole, on three lines at most: ${JSON.stringify(drawn)}`);
        for (const [what, el] of [['the start button', phone.page.getByRole('button', { name: /lights the real house$/ })], ['Progress by strip', phone.page.getByRole('button', { name: /^Progress by strip/ })]]) {
          const b = await el.first().boundingBox();
          assert.ok(b && b.y >= 0 && b.y + b.height <= 844, `${what} in view with the whole line: ${JSON.stringify(b)}`);
        }
      }
      const desk = await open(DESK, 'workshop/calibrate');
      try {
        const deskLine = desk.page.locator('[data-idle-line]');
        await within(desk.page, 'the desk\'s start screen says it was kept', deskLine.filter({ hasText: /1 measurement kept; nothing measured is lost\./ }).waitFor());
        assert.ok(!/undone/.test(await deskLine.innerText()), `nothing says undone at the desk: ${await deskLine.innerText()}`);
        // At a 1024 px desk at 130% text the panel's column is narrowest: the line beside Undo is still whole (it takes a
        // fourth line there), and the Start's words are inside its pill, which the panel's scroller never squeezes (FX6b).
        await desk.page.setViewportSize({ width: 1024, height: 768 });
        await desk.page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
        await within(desk.page, 'the desk laid out at 1024 px, 130%', desk.page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok())))));
        const deskDrawn = await drawnOf(desk.page.locator('[data-panel="idle"] [data-done] p').first());
        assert.ok(deskDrawn.text.includes(strip.name) && deskDrawn.text.includes(`light ${light.toLocaleString('en-US')}`) && !deskDrawn.cut, `at 1024 px, 130%, the line beside Undo whole: ${JSON.stringify(deskDrawn)}`);
        // The panel's body scrolls when it has no room; it never squeezes the Start: at 768 px tall, and in a short window
        // (480 px), where the body is always fuller than its room. Aimed at the lightable strip with the longest name, so
        // the Start's words take three lines, more than its least height holds.
        const named = (await cal()).strips.filter((p) => p.lights && p.group !== 'waiting' && (p.corners ?? []).some((c) => c.source !== 'measured')).sort((a, b) => b.name.length - a.name.length)[0];
        await goto(desk.page, `${gs.url}/v2/workshop/calibrate?strip=${encodeURIComponent(named.run)}`);
        await desk.page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
        await within(desk.page, 'the desk\'s Start aimed at the longest name', desk.page.locator('[data-panel="idle"]').getByRole('button', { name: /lights the real house$/ }).filter({ hasText: named.name }).waitFor());
        for (const height of [768, 480]) {
          await desk.page.setViewportSize({ width: 1024, height });
          await within(desk.page, `the desk laid out at 1024x${height}, 130%`, desk.page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok())))));
          const startFits = await desk.page.locator('[data-panel="idle"]').getByRole('button', { name: /lights the real house$/ }).evaluate((b) => {
            const r = b.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(b);
            const t = range.getBoundingClientRect();
            return { button: [Math.round(r.top), Math.round(r.bottom)], words: [Math.round(t.top), Math.round(t.bottom)], inside: t.top >= r.top - 0.5 && t.bottom <= r.bottom + 0.5 };
          });
          assert.ok(startFits.words[1] - startFits.words[0] > 60, `the Start's words on three lines or more, so a squeeze would show: ${JSON.stringify(startFits)}`);
          assert.ok(startFits.inside, `at 1024x${height}, 130%, the Start's words inside its pill: ${JSON.stringify(startFits)}`);
        }
        await desk.page.evaluate(() => { document.documentElement.style.fontSize = ''; });
        assert.deepEqual(desk.errors, []);
        const s2 = (await cal()).stopped;
        assert.deepEqual([s2.saved, s2.made, s2.undone], [1, 1, 0], `kept, made, undone: ${JSON.stringify(s2)}`);
      } finally {
        await desk.ctx.close();
      }
      // Lit, the row about a step of the lighting before is one line: its strip and corner first, its time last, so a cut
      // takes only the time; where one line cannot hold the rest it takes a second, never cut (at 390 px beside Undo a strip
      // name of 15 letters already takes two, at 100% and 130% text). Its
      // whole words are its spoken name (FX6b, WT1). Holds a lit corner after a stop; a gap and wall photo mode draw the
      // same row (DoneLine).
      {
        await goto(phone.page, `${gs.url}/v2/workshop/calibrate`);
        const start = phone.page.getByRole('button', { name: /lights the real house$/ });
        await within(phone.page, 'lit again: the Start', start.waitFor());
        await start.click();
        const row = phone.page.locator('[data-calibrate="corner"] [data-done-drawn]');
        await within(phone.page, 'lit again: the row about the step before', row.waitFor());
        const want = `Corner ${corner.number} of ${strip.name} at light ${light.toLocaleString('en-US')}`;
        for (const size of ['', '130%']) {
          await phone.page.evaluate((f) => { document.documentElement.style.fontSize = f; }, size);
          await within(phone.page, `lit again at ${size || '100%'}: laid out`, phone.page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok())))));
          const d = await drawnOf(row.locator('[data-done-lead]'));
          assert.equal(d.text.replace(/\s+/g, ' ').trim(), want, `at ${size || '100%'}, the strip, the corner and the light drawn whole: ${JSON.stringify(d)}`);
          assert.ok(!d.cut && d.lines <= 2, `at ${size || '100%'}, on two lines at most: ${JSON.stringify(d)}`);
        }
        await phone.page.evaluate(() => { document.documentElement.style.fontSize = ''; });
        const spoken = (await row.locator('span').first().textContent()) ?? '';
        assert.ok(spoken.startsWith('Earlier, at ') && spoken.endsWith(`: Corner ${corner.number} of ${strip.name} measured at light ${light.toLocaleString('en-US')}`), `its whole words spoken: ${spoken}`);
        await phone.page.locator('[data-x="stop"]').click();
        await within(phone.page, 'lit again: stopped', (async () => {
          for (;;) {
            if (!(await cal()).lighting) return;
            await new Promise((ok) => setTimeout(ok, 100));
          }
        })());
      }
      assert.deepEqual(phone.errors, []);
    } finally {
      await phone.ctx.close();
    }
  });

  // O2 at a small desk (FX5b review 1, S4): at 1024x768, lit, the panel is never taller than its room, and its foot's
  // Stop calibrating is in the window and hit at its center, as the page opens and with the page scrolled to its foot.
  test('O2: at 1024x768, lit, the desk\'s Stop calibrating is in the window as the page opens and scrolled', { skip }, async () => {
    const post = async (path, body) => {
      const res = await fetch(`${gs.url}/api/v1/calibration/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
      assert.ok(res.ok, `POST ${path}: ${res.status}`);
    };
    const st = await (await fetch(`${gs.url}/api/v1/calibration`, { signal: AbortSignal.timeout(5000) })).json();
    const strip = st.strips.find((p) => p.lights && p.group !== 'waiting' && (p.corners ?? []).length > 0);
    await post('start', { target: { kind: 'anchor', run: strip.run, node: strip.corners[0].node } });
    const desk = await open({ viewport: { width: 1024, height: 768 } }, 'workshop/calibrate');
    try {
      const stop = desk.page.locator('[data-panel] button').filter({ hasText: /^Stop calibrating$/ });
      await within(desk.page, 'the lit panel\'s Stop', stop.waitFor());
      const read = async (where) => {
        const r = await stop.evaluate((b) => {
          const box = b.getBoundingClientRect();
          const at = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
          return { top: Math.round(box.top), bottom: Math.round(box.bottom), h: innerHeight, hit: at === b || b.contains(at) };
        });
        assert.ok(r.top >= 0 && r.bottom <= r.h && r.hit, `Stop calibrating in the window and hit at its center (${where}): ${JSON.stringify(r)}`);
      };
      await read('as the page opens');
      await stop.evaluate((b) => {
        let s = b.parentElement;
        while (s && !/(auto|scroll)/.test(getComputedStyle(s).overflowY)) s = s.parentElement;
        (s ?? document.scrollingElement).scrollTo(0, 1e6);
      });
      await desk.page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
      await read('the page scrolled to its foot');
      assert.deepEqual(desk.errors, []);
    } finally {
      await desk.ctx.close();
      await post('end', {});
    }
  });

  // O2, the walk's end (FX5b, WR8; the decision on the light's lifetime, its fourth way): a walk with one point left,
  // the rest measured through the server, is confirmed to its end on the phone. The light ends, the session records a
  // stop of the walk's own, and the start screen says what the design's last screen does: nothing is lit, what is left
  // (here, that all that can light is measured), when the walk ended and what was kept; never the first arrival's
  // words, never "Stopped.". The desk's start screen says the same.
  test('O2: a walk confirmed to its end ends the light, and the start screen says so as the design\'s last screen does, on the phone and at a desk', { skip }, async () => {
    const cal = async () => (await fetch(`${gs.url}/api/v1/calibration`, { signal: AbortSignal.timeout(5000) })).json();
    const post = async (path, body) => {
      const res = await fetch(`${gs.url}/api/v1/calibration/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
      const said = await res.text();
      assert.ok(res.ok, `POST ${path}: ${res.status} ${said}`);
      return JSON.parse(said);
    };
    await post('end', {});
    // Every point of the walk but one, measured through the server (the old API stays on its point; nothing walks).
    for (let i = 0; i < 100; i++) {
      const walk = (await cal()).walk ?? [];
      if (walk.length <= 1) break;
      const t = walk[0].target;
      await post('target', t);
      await post('confirm', t.kind === 'gap' ? { length: '1.5 m' } : {});
    }
    await post('end', {});
    const before = await cal();
    assert.equal((before.walk ?? []).length, 1, 'one point left on the walk');
    const phone = await open(PHONE, 'workshop/calibrate');
    const desk = await open(DESK, 'workshop/calibrate');
    try {
      const start = phone.page.getByRole('button', { name: /lights the real house$/ });
      await within(phone.page, 'the start screen with one point left', start.waitFor());
      await start.click();
      const main = phone.page.locator('[data-calibrate] button').filter({ hasText: /^(It’s on the corner|It’s the last light|That’s the gap)/ }).first();
      await within(phone.page, 'the walk\'s last point lit', main.waitFor());
      await main.click();
      await within(phone.page, 'the light ended by the walk\'s end', (async () => {
        for (;;) {
          if (!(await cal()).lighting) return;
          await new Promise((ok) => setTimeout(ok, 100));
        }
      })());
      if (/\/strips/.test(phone.page.url())) await goto(phone.page, `${gs.url}/v2/workshop/calibrate`);
      const said = /^Nothing is lit\. .*The walk ended at \d{1,2}:\d{2} (am|pm)\. \d+ measurements? kept; nothing measured is lost\./;
      const line = phone.page.locator('[data-idle-line]');
      await within(phone.page, 'the phone\'s start screen says the walk ended', line.filter({ hasText: said }).waitFor());
      const words = await line.innerText();
      assert.ok(!/\byet\b/.test(words) && !/Stopped\./.test(words), `never the first arrival's words, never "Stopped.": ${words}`);
      assert.ok(words.includes('All') && words.includes('that can light are measured'), `what is left, as the design's last screen: ${words}`);
      const st = await cal();
      assert.ok(st.stopped?.walk && !st.stopped.lease, `a stop of the walk's own: ${JSON.stringify(st.stopped)}`);
      const deskLine = desk.page.locator('[data-idle-line]');
      await within(desk.page, 'the desk\'s start screen says the same', deskLine.filter({ hasText: said }).waitFor());
      assert.equal(await deskLine.innerText(), words, 'the desk\'s sentence is the phone\'s');
      assert.deepEqual(phone.errors, []);
      assert.deepEqual(desk.errors, []);
    } finally {
      await phone.ctx.close();
      await desk.ctx.close();
    }
  });

  // O2 on the test server's clock (FX5b review 1, S3; FX5c's seam): every time Calibrate says is read as it must be,
  // on a clock the test sets and never waits on. A server of its own, its clock started at a made-up evening:
  //  - a Stop at a set instant, then a later arrival: "Stopped at {that time}.";
  //  - the lease's last minute, set to 40 s before stops_at: "Calibrate stops in N s" with Keep going, and Keep going
  //    ends it;
  //  - the lease's end, set past stops_at: the start screen says it stopped by itself, here; and on a later arrival,
  //    "Stopped by itself at {that time}, 10 minutes after the last touch.";
  //  - the walk's end, its last step at a set instant: "The walk ended at {that time}.".
  // Each time is the server's, written by the app's clockTime: the page and the test share the machine's zone.
  test('O2: on a set clock, the stop\'s, the lease\'s and the walk\'s end\'s times, and the last minute with Keep going', { skip }, async () => {
    const minute = (h, m) => `2026-03-02T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:05Z`;
    const gc = await startGlowstack(undefined, { fakes: true, clock: minute(20, 0) });
    const cal = async () => (await fetch(`${gc.url}/api/v1/calibration`, { signal: AbortSignal.timeout(5000) })).json();
    const post = async (path, body) => {
      const res = await fetch(`${gc.url}/api/v1/calibration/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
      const said = await res.text();
      assert.ok(res.ok, `POST ${path}: ${res.status} ${said}`);
      return JSON.parse(said);
    };
    const set = (at, what) => within(null, `the server's clock set to ${at} (${what})`, gc.setClock(at));
    const phone = await open(PHONE, 'workshop/calibrate', { server: gc });
    try {
      const page = phone.page;
      const until = (what, fn) => within(page, what, (async () => {
        for (;;) {
          if (await fn()) return;
          await new Promise((ok) => setTimeout(ok, 100));
        }
      })());
      const line = page.locator('[data-idle-line]');
      const start = async (what) => {
        const b = page.getByRole('button', { name: /lights the real house$/ });
        await within(page, `${what}: the Start`, b.waitFor());
        await b.click();
        await until(`${what}: lit`, async () => (await cal()).lighting);
      };
      const stop = async (what) => {
        const x = page.locator('[data-x="stop"], [data-lit-stop] button').first();
        await within(page, `${what}: a Stop`, x.waitFor());
        await x.click();
        await until(`${what}: stopped`, async () => !(await cal()).lighting);
      };
      const laterArrival = async () => {
        await goto(page, `${gc.url}/v2/workshop`);
        await goto(page, `${gc.url}/v2/workshop/calibrate`);
      };

      // A Stop at a set instant; a later arrival says its time.
      await start('a Stop at a set time');
      const stoppedAt = minute(20, 4); // inside the lease's ten minutes from the Start (20:00): a move past them would end the light first
      await set(stoppedAt, 'the Stop');
      await stop('a Stop at a set time');
      await laterArrival();
      await within(page, 'the stop\'s time on a later arrival', line.filter({ hasText: `Stopped at ${clockTime(stoppedAt)}.` }).waitFor());

      // The lease's last minute: 40 s before stops_at, the line and Keep going; Keep going ends it.
      await start('the last minute');
      const stopsAt = Date.parse((await cal()).stops_at);
      await set(new Date(stopsAt - 40_000), 'the last minute');
      const last = page.locator('[data-stops]');
      await within(page, 'the last minute\'s line', last.filter({ hasText: /^Calibrate stops in \d+ s/ }).waitFor());
      const left = Number(/stops in (\d+) s/.exec(await last.innerText())[1]);
      assert.ok(left > 0 && left <= 40, `the seconds left, on the server's clock: ${left}`);
      const keep = last.getByRole('button', { name: 'Keep going' });
      await within(page, 'Keep going', keep.waitFor());
      await keep.click();
      await until('Keep going renewed the lease', async () => Date.parse((await cal()).stops_at) > stopsAt);
      await within(page, 'the last minute\'s line gone', last.waitFor({ state: 'detached' }));
      assert.ok((await cal()).lighting, 'Keep going keeps it lit');

      // The lease's end: past stops_at, the light ends by itself; the start screen says so here, and with its time later.
      const renewedTo = Date.parse((await cal()).stops_at);
      const leaseAt = new Date(Math.ceil(renewedTo / 60_000) * 60_000 + 5_000); // past stops_at, at a minute's :05, so its minute is sure
      await set(leaseAt, 'the lease\'s end');
      await until('the lease ended the light', async () => !(await cal()).lighting);
      const ended = (await cal()).stopped;
      assert.ok(ended?.lease, `a stop of the lease's own: ${JSON.stringify(ended)}`);
      await within(page, 'the start screen after the lease, here', line.filter({ hasText: /^Stopped by itself, 10 minutes after the last touch\. Nothing is lit\./ }).waitFor());
      await laterArrival();
      await within(page, 'the lease\'s time on a later arrival', line.filter({ hasText: `Stopped by itself at ${clockTime(ended.at)}, 10 minutes after the last touch.` }).waitFor());
      assert.equal(clockTime(ended.at), clockTime(leaseAt.toISOString()), 'the lease ended at the time set');

      // The walk's end at a set instant: every point but one measured through the server, the last on the phone.
      for (let i = 0; i < 100; i++) {
        const walk = (await cal()).walk ?? [];
        if (walk.length <= 1) break;
        await post('target', walk[0].target);
        await post('confirm', walk[0].target.kind === 'gap' ? { length: '1.5 m' } : {});
      }
      await post('end', {});
      await goto(page, `${gc.url}/v2/workshop/calibrate`);
      // Set before Start: a move past the lease's ten minutes would end the light itself.
      const walkAt = minute(21, 37);
      await set(walkAt, 'the walk\'s last step');
      await start('the walk\'s last point');
      const main = page.locator('[data-calibrate] button').filter({ hasText: /^(It’s on the corner|It’s the last light|That’s the gap)/ }).first();
      await within(page, 'the walk\'s last point lit', main.waitFor());
      await main.click();
      await until('the walk ended', async () => !(await cal()).lighting);
      if (/\/strips/.test(page.url())) await goto(page, `${gc.url}/v2/workshop/calibrate`);
      await within(page, 'the walk\'s end with its time', line.filter({ hasText: `The walk ended at ${clockTime(walkAt)}.` }).waitFor());
      assert.deepEqual(phone.errors, []);
    } finally {
      await phone.ctx.close();
      await gc.stop();
    }
  });

  // W6a. Two real sessions: a rename on the Places page changes the studio's column on the other screen at once.
  // The page shows no control for strip membership, enabled or disabled: a row's menu lists only what can be done,
  // nothing on the page is disabled while the link is live, and the foot says where membership is set. The
  // "From the config files" tag is 13 px or more (R6). The name is put back by "Use the config's name".
  test('W6a: a place renamed on Places changes the studio’s column on another screen at once; no control for strip membership', { skip }, async () => {
    const studio = await open(DESK, '');
    const places = await open(DESK, 'workshop/places');
    try {
      const col = studio.page.locator('[data-col="loft-eave"]');
      await within(studio.page, 'the studio’s Loft eave column', col.filter({ hasText: 'Loft eave' }).waitFor());
      const { page } = places;
      const row = page.locator('[data-row="zone:shed/loft-eave"]');
      await within(page, 'the tree’s Loft eave row', row.waitFor());
      await row.getByRole('button', { name: 'What to do with Loft eave' }).click();
      const items = await page.getByRole('menuitem').allInnerTexts();
      assert.deepEqual(items, ['Rename', 'Give it other names', 'Move up', 'Move down', 'Add to Way in', 'New group with this']);
      // Chosen by the keys (K2f: a kit Menu's line acts on Enter's own down; React Aria's own click on it is refused).
      await page.getByRole('menuitem', { name: 'Rename' }).focus();
      await page.keyboard.press('Enter');
      await row.getByLabel('New name for Loft eave').fill('Hayloft eave');
      await row.getByRole('button', { name: 'Save' }).click();
      await within(studio.page, 'the other screen’s column renamed', col.filter({ hasText: 'Hayloft eave' }).waitFor());
      // The form itself, not its label: the label takes the new name from the topic before the command's answer.
      await within(page, 'the rename answered, its form closed', page.locator('[data-rename="loft-eave"]').waitFor({ state: 'detached' }));
      // Nothing for which strips make a place: no disabled control anywhere on the page, and the foot says so.
      const disabled = await page.locator('main [aria-disabled="true"], main :disabled').evaluateAll((els) => els.map((e) => e.outerHTML.slice(0, 160)));
      assert.deepEqual(disabled, [], 'no control is disabled');
      assert.match(await page.locator('[data-foot]').innerText(), /^Which strips make a place, and its zone, are set in the config files\.\n/);
      const tag = await page.getByText('From the config files').first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
      assert.ok(tag >= 13, `the config tag is ${tag} px`);
      // Other names (FX1's also), given on the row: shown under it. While the field is open again another screen
      // changes them: the field says so and keeps what was typed. Then cleared.
      await row.getByRole('button', { name: 'What to do with Hayloft eave' }).click();
      await page.getByRole('menuitem', { name: 'Give it other names' }).click();
      const others = page.locator('[data-also-editor="loft-eave"]');
      await others.getByRole('textbox').fill('Hayloft, Upper eave');
      await others.getByRole('button', { name: 'Save' }).click();
      await within(page, 'the other names on the row', page.locator('[data-also="loft-eave"]').filter({ hasText: 'Also found as Hayloft, Upper eave' }).waitFor());
      await row.getByRole('button', { name: 'What to do with Hayloft eave' }).click();
      await page.getByRole('menuitem', { name: 'Change its other names' }).click();
      await page.locator('[data-also-editor="loft-eave"]').getByRole('textbox').fill('Hayloft, Top eave');
      const other = await studio.page.evaluate(() => window.glowstack.send('place.also', { place: 'loft-eave', also: ['Hayloft'], expect: ['Hayloft', 'Upper eave'] }));
      assert.equal(other.kind, 'done', JSON.stringify(other));
      await within(page, 'the field says another screen changed them', page.locator('[data-also-editor="loft-eave"] [data-also-says]').filter({ hasText: 'Changed on another screen: now Hayloft.' }).waitFor());
      assert.equal(await page.locator('[data-also-editor="loft-eave"]').getByRole('textbox').inputValue(), 'Hayloft, Top eave', 'what was typed is kept');
      await page.locator('[data-also-editor="loft-eave"]').getByRole('textbox').fill('');
      await page.locator('[data-also-editor="loft-eave"]').getByRole('button', { name: 'Save' }).click();
      await within(page, 'the other names cleared', page.locator('[data-also="loft-eave"]').waitFor({ state: 'detached' }));
      // Review 1, S1: a chosen place's name is written on the house.
      await page.locator('[data-name="loft-eave"]').click();
      await within(page, 'the chosen place’s name on the house', page.locator('[data-name-on="loft-eave"]').first().waitFor());
      // Review 2, R2-S1: each name is whole inside its picture.
      const outside = await page.locator('[data-name-on]').evaluateAll((els) => els.filter((e) => {
        const r = e.getBoundingClientRect();
        const box = e.parentElement.getBoundingClientRect();
        return r.left < box.left - 0.5 || r.right > box.right + 0.5;
      }).map((e) => e.textContent));
      assert.deepEqual(outside, [], 'no name runs out of its picture');
      // Put back.
      await row.getByRole('button', { name: 'What to do with Hayloft eave' }).click();
      await page.getByRole('menuitem', { name: 'Use the config’s name' }).click();
      await within(studio.page, 'the column’s config name back', col.filter({ hasText: /^Loft eave$/ }).waitFor());
      assert.deepEqual(places.errors, []);
      assert.deepEqual(studio.errors, []);
    } finally {
      await places.ctx.close();
      await studio.ctx.close();
    }
  });

  // Decision 31's addendum, item 3: a list written whole ends its interaction when another hand changes it. A drag
  // of Shed ridge's grip is live (down, moved over Shed eave, the landing line drawn) when another screen swaps the
  // Shed's last two columns: the list is drawn again from the server, and the release sends nothing (the order is
  // the other hand's, Shed ridge where it was).
  test('W6a: a reorder dragged while another screen reorders the same list ends, and its release sends nothing', { skip }, async () => {
    const other = await open(DESK, 'workshop/places');
    const places = await open(DESK, 'workshop/places');
    try {
      const { page } = places;
      if (!REORDER) {
        // Until K2d lands the page offers no reorder (review 1, M4): no grip, nothing to drag. With K2d, REORDER is
        // turned on and the read below runs.
        await within(page, 'the Shed’s columns', page.locator('[data-row="zone:shed/shed-ridge"]').waitFor());
        assert.equal(await page.locator('[data-grip]').count(), 0, 'no grip is offered');
        return;
      }
      const order = () => page.locator('[data-move-row="zone:shed/columns"]').evaluateAll((els) => els.map((e) => e.dataset.place));
      await within(page, 'the Shed’s columns', page.locator('[data-grip="shed-ridge"]').waitFor());
      const before = await order();
      const grip = await page.locator('[data-grip="shed-ridge"]').boundingBox();
      const target = await page.locator('[data-row="zone:shed/shed-eave"]').boundingBox();
      await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
      await page.mouse.down();
      await page.mouse.move(grip.x + grip.width / 2, grip.y - 12, { steps: 3 });
      await page.mouse.move(grip.x + grip.width / 2, target.y + 6, { steps: 3 });
      await within(page, 'the landing line', page.locator('[data-row="zone:shed/shed-eave"][class*="landBefore"]').waitFor());
      // The other hand swaps the last two columns: a change of the list that leaves the dragged row where it is in
      // the page (a row moved in the page loses its pointer capture, which would end the drag by itself).
      const [last2, last1] = before.slice(-2);
      const moved = await other.page.evaluate(([place, before]) => window.glowstack.send('place.move', { place, before }), [last1, last2]);
      assert.equal(moved.kind, 'done', JSON.stringify(moved));
      const theirs = [...before.slice(0, -2), last1, last2];
      await within(page, 'the list drawn again from the server', page.waitForFunction((want) => JSON.stringify([...document.querySelectorAll('[data-move-row="zone:shed/columns"]')].map((e) => e.dataset.place)) === want, JSON.stringify(theirs)));
      assert.equal(await page.locator('[class*="landBefore"], [class*="landAfter"]').count(), 0, 'the drag ended: no landing line');
      // What the release sends, seen as the page issues it: a command sent from the pointerup is issued within
      // that event's handling (the one sender fires at once when nothing is in flight), so it is recorded by
      // the time mouse.up() has returned.
      const moves = [];
      page.on('request', (r) => r.url().includes('/do/place.move') && moves.push(r.postData()));
      await page.mouse.up();
      assert.deepEqual(moves, [], 'the release sent nothing');
      // And the server holds the other hand's order.
      const site = await (await fetch(`${gs.url}/api/ui/v1/site`)).json();
      const shed = site.zones.find((z) => z.id === 'shed').columns.map((c) => c.place).filter((p) => !p.startsWith('run:'));
      assert.deepEqual(shed, theirs);
      // Put back: the two as they were.
      await other.page.evaluate((place) => window.glowstack.send('place.move', { place, before: '' }), last2);
      assert.deepEqual(places.errors, []);
    } finally {
      await places.ctx.close();
      await other.ctx.close();
    }
  });

  // W7, the small site (its config has no location: plan 3.7): the page offers to set where the house is, in the
  // flags' line; set from the panel, the offer goes and the sunset flag is drawn.
  // Review 1, M5 and M6 on the same page: the screen's own zone (Honolulu here) is never the page's; the page says
  // whose clock its times are, and a start at 6:00 pm first runs at 6:00 pm. A sunset timed look made with no
  // location is waiting, under "What it is doing", never "On now".
  test('W7: with no location the Schedule offers to set one, and sets it; its times are the server’s clock; a waiting look is not on', { skip }, async () => {
    const small = await startGlowstack(join(ROOT, 'examples/fictional'));
    const desk = await open({ ...DESK, timezoneId: 'Pacific/Honolulu' }, 'workshop/schedule', { server: small });
    const other = await open(DESK, 'workshop/schedule', { server: small });
    try {
      const { page } = desk;
      const note = page.locator('[data-zone-note]');
      await within(page, 'the zone line', note.waitFor());
      assert.match(await note.innerText(), /^Times are Glowstack’s (own clock \((?!Pacific\/Honolulu)[^)]+\): no zone is set for the house|clock as it is now)/);
      const add = async (look, place, start) => {
        await page.getByRole('button', { name: 'Add a timed look' }).first().click();
        const ed = page.locator('[data-timed-editor=":new"]');
        await within(page, 'a new timed look', ed.waitFor());
        await ed.getByLabel('Look').selectOption(look);
        await ed.getByLabel('Place').selectOption(place);
        await start(ed);
        return ed;
      };
      const ed = await add('aurora-drift', 'porch', async (e) => {
        await e.getByLabel('Starts').selectOption('at');
        await e.getByLabel('Start time').fill('18:00');
        await e.getByLabel('Ends').selectOption('for:60');
      });
      await within(page, 'when it first runs, in the server’s clock', ed.locator('[data-first-runs]').filter({ hasText: /^First runs (\w{3}(, \w{3} \d+)? at )?6:00 pm$/ }).waitFor());
      await ed.getByRole('button', { name: 'Save' }).click();
      const sunset = await add('aurora-drift', 'yard', async (e) => e.getByLabel('Starts').selectOption('sunset:0'));
      // FX3c, WS42: with no location, nothing on the page states or implies a time of sunset. The panel's foot, once
      // the server's check has answered: "Waiting: no location", no first run, no dates; and the way to set it.
      await within(page, 'the check answered', page.locator('[data-timed-editor=":new"][data-checked="yes"]').waitFor());
      assert.match(await sunset.locator('[data-run-words="waiting"]').innerText(), /^Waiting: no location/);
      assert.equal(await sunset.locator('[data-first-runs], [data-run-words="skips"]').count(), 0, 'no first run and no dates');
      assert.doesNotMatch(await sunset.innerText(), /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d+\b/, 'no date anywhere in the panel');
      assert.equal(await sunset.locator('[data-waiting]').getByRole('button', { name: 'Set where the house is' }).count(), 1);
      await sunset.getByRole('button', { name: 'Save' }).click();
      const waits = page.locator('[data-timed]').filter({ has: page.locator('[data-status]', { hasText: 'Waiting: no location' }) });
      await within(page, 'the list says it waits', waits.first().waitFor());
      const waiting = await waits.first().getAttribute('data-timed');
      assert.equal(await page.locator(`[data-bar="${waiting}"]`).count(), 0, 'no bar at a guessed time');
      const facts = page.locator('[data-panel-status]');
      await within(page, 'the waiting timed look’s panel', facts.filter({ hasText: 'Waiting: no location' }).waitFor());
      assert.match(await facts.innerText(), /^What it is doing\nWaiting: no location/);
      const offer = page.locator('[data-no-location]');
      await within(page, 'the offer to set where the house is', offer.waitFor());
      // FX3c, WS67: the offer is in the flags' line and Now keeps its place beside it, on the same row (the page's now
      // is fixed an hour after its noon, near the offer); the Now line runs behind the last row's words, on their
      // plate: what is drawn at the line's x over "Nothing from …" is the words', never the line.
      const nowFlag = page.locator('[data-now]');
      await within(page, 'the Now flag laid out', page.waitForFunction(() => document.querySelector('[data-flag-rows]') !== null));
      const [offerBox, nowBox] = [await offer.boundingBox(), await nowFlag.boundingBox()];
      assert.ok(Math.abs(offerBox.y - nowBox.y) < 2, `Now on the offer's row: offer at ${offerBox.y}, Now at ${nowBox.y}`);
      const crossing = await page.evaluate(() => {
        const line = document.querySelector('[class*="nowLine"]')?.getBoundingClientRect();
        const words = [...document.querySelectorAll('[class*="markNone"]')].map((e) => e.getBoundingClientRect()).find((r) => line && r.left <= line.left && r.right >= line.left);
        if (!line || !words) return null;
        const at = document.elementFromPoint(line.left + 1, words.top + words.height / 2);
        return at?.className?.toString() ?? '';
      });
      if (crossing !== null) assert.doesNotMatch(crossing, /nowLine/, 'the Now line is behind the words, not through them');
      assert.match(await offer.innerText(), /^Set where the house is, to use sunset\n?Set where the house is$/);
      assert.equal(await page.locator('[data-sunset]').count(), 0, 'no sunset line without a location');
      await offer.getByRole('button', { name: 'Set where the house is' }).click();
      const form = page.locator('[data-locate]');
      // FX3c, WS44: the two figures in one paste, as a map copies them; read here, filling both fields.
      await form.getByLabel('Both, pasted').fill('52.0° N, 5.0° E');
      assert.equal(await form.getByLabel('Degrees north').inputValue(), '52');
      assert.equal(await form.getByLabel('Degrees east').inputValue(), '5');
      assert.match(await form.locator('[data-locate-help]').innerText(), /latitude, then longitude\. North and east are positive/);
      assert.match(await form.innerText(), /nothing is sent anywhere/);
      // WS69 (review 1, S5): the form's field names are the one field-label style: the page's text size, semibold.
      const label = await form.locator('[class*="fieldName"]').first().evaluate((e) => {
        const c = getComputedStyle(e);
        // The token as the page computes it (it is written in rem): a probe of that size.
        const probe = document.createElement('span');
        probe.style.fontSize = 'var(--type-m-size)';
        document.body.append(probe);
        const want = getComputedStyle(probe).fontSize;
        probe.remove();
        return { size: c.fontSize, want, weight: c.fontWeight };
      });
      assert.deepEqual({ size: label.size, weight: label.weight }, { size: label.want, weight: '600' }, 'the field-label style');
      // Review 1, M4: one validity for the form. A paste that cannot be read after a good one holds Save back with
      // its reason (never the pair from before it); typing a figure retires the paste, in view.
      const locates = [];
      page.on('request', (r) => r.url().endsWith('/do/schedule.locate') && locates.push(JSON.parse(r.postData())));
      const save = form.getByRole('button', { name: 'Save' });
      await form.getByLabel('Both, pasted').fill('(52.0, nonsense');
      await within(page, 'Save held back by the paste', page.waitForFunction(() => document.querySelector('[data-locate] button[type="submit"]')?.getAttribute('aria-disabled') === 'true' || document.querySelector('[data-locate] button[type="submit"]')?.disabled === true));
      assert.match(await form.innerText(), /Paste two figures, latitude then longitude, like 12\.5, -34\.25/);
      await form.getByLabel('Both, pasted').press('Enter');
      assert.deepEqual(locates, [], 'Enter sends nothing either');
      await form.getByLabel('Degrees north').fill('52.5'); // a figure that differs, so it is a change
      assert.equal(await form.getByLabel('Both, pasted').inputValue(), '', 'the paste retired by typing a figure');
      // A location set meanwhile on another screen, taken with Use theirs: their figures and no paste left looking
      // live, read or not (review 2, R2-M1); the form's validity is theirs. Twice: after a good paste, and after one
      // that cannot be read (the location moved again on the other screen).
      const free = () => form.locator('button[type="submit"]').evaluate((b) => !b.disabled && b.getAttribute('aria-disabled') !== 'true');
      const theirs = { latitude: 50, longitude: 5, time_zone: 'Europe/Amsterdam' };
      await form.getByLabel('Both, pasted').fill('52.0° N, 5.0° E');
      const set = await sendFrom(other.page, 'the house located on the other screen', 'schedule.locate', { location: theirs, expect: { location: null } });
      assert.equal(set.kind, 'done', JSON.stringify(set));
      await within(page, 'the form says it changed', form.locator('[data-locate-conflict]').waitFor());
      await form.getByRole('button', { name: 'Use theirs' }).click();
      assert.deepEqual([await form.getByLabel('Both, pasted').inputValue(), await form.getByLabel('Degrees north').inputValue(), await free()], ['', '50', true], 'after a good paste: theirs, no paste, Save free');
      await form.getByLabel('Both, pasted').fill('52°75\'N 5°0\'E');
      await within(page, 'Save held back by the paste again', form.getByText('Paste two figures, latitude then longitude, like 12.5, -34.25').first().waitFor());
      const moved = await sendFrom(other.page, 'the house moved on the other screen', 'schedule.locate', { location: { ...theirs, latitude: 51 }, expect: { location: theirs } });
      assert.equal(moved.kind, 'done', JSON.stringify(moved));
      await within(page, 'the form says it changed again', form.locator('[data-locate-conflict]').waitFor());
      await form.getByRole('button', { name: 'Use theirs' }).click();
      assert.deepEqual([await form.getByLabel('Both, pasted').inputValue(), await form.getByLabel('Degrees north').inputValue(), await free()], ['', '51', true], 'after a paste that could not be read: theirs, no dead paste holding Save back');
      assert.deepEqual(locates, [], 'nothing sent meanwhile');
      // A good paste then replaces theirs: Save sends what the fields show, naming the location it replaces.
      await form.getByLabel('Both, pasted').fill('52.0° N, 5.0° E');
      assert.equal(await form.getByLabel('Degrees north').inputValue(), '52');
      await form.getByLabel('Time zone').fill('Europe/Amsterdam');
      await save.click();
      await within(page, 'the sunset flag, once the house is located', page.locator('[data-sunset]').waitFor());
      assert.equal(await offer.count(), 0, 'the offer is gone');
      assert.deepEqual(locates.map((l) => [l.location.latitude, l.location.longitude, l.expect.location?.latitude ?? null]), [[52, 5, 51]], 'Save sent what the fields showed, naming the location it replaced');

      // Review 1, M2: the location set on another screen under an open draft. A sunset draft equal to the saved
      // timed look on the yard is open; every check it asks is held by one route of the test's (none with times), so
      // each answer is released when the case says. The location then moves on another screen; old and new answers
      // are released in both orders: nothing of an old answer is shown, nothing at all while the new one is asked,
      // and once answered the draft's first run is the saved row's.
      {
        const draft = await add('aurora-drift', 'yard', async (e) => e.getByLabel('Starts').selectOption('sunset:0'));
        const first = draft.locator('[data-first-runs]');
        await within(page, 'the draft’s first run', first.waitFor());
        const held = [];
        let came = null;
        const hold = async (route) => {
          const answer = await route.fetch();
          const body = await answer.body();
          held.push(() => route.fulfill({ status: answer.status(), headers: answer.headers(), body }));
          came?.();
        };
        const heldNow = (n) => within(page, `${n} checks held`, new Promise((ok) => { const look = () => (held.length >= n ? ok() : (came = look)); look(); }));
        const CHECK = /\/api\/ui\/v1\/schedule\/check$/;
        const checksHeld = await routed(page, CHECK, hold); // T-unroute: never left running or holding across its removal
        const shown = () => draft.locator('[data-first-runs], [data-run-words="skips"]').count();
        const settled = (what) => within(page, what, page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok())))));
        const saturday = draft.getByRole('button', { name: 'Saturday' });
        // Review 2, R2-M2: forced before sunset. Each location is set in a zone where the house's clock now reads
        // mid-afternoon (2 pm to 3 pm), its longitude the zone's (solar time near the clock's), so tonight's sunset run is
        // still ahead and the list says "Starts at": the status whose words differ most from the draft's "First runs".
        // The wall clock picks the zone only; what is asserted holds in any zone.
        const off = ((14 - new Date().getUTCHours() + 36) % 24) - 12;
        const zone = off === 0 ? 'Etc/UTC' : `Etc/GMT${off > 0 ? '-' : '+'}${Math.abs(off)}`;
        const where = (latitude) => ({ latitude, longitude: off * 15, time_zone: zone });
        const moveTo = async (latitude, from) => {
          const done = await sendFrom(other.page, `the house moved to ${latitude}° on the other screen`, 'schedule.locate', { location: where(latitude), expect: { location: from } });
          assert.equal(done.kind, 'done', JSON.stringify(done));
        };
        // New, then old.
        let base = held.length;
        await saturday.click();
        await saturday.click();
        await heldNow(base + 2);
        await moveTo(46, { latitude: 52, longitude: 5, time_zone: 'Europe/Amsterdam' });
        await heldNow(base + 3);
        assert.equal(await shown(), 0, 'nothing of the old answer while the new one is asked');
        await held[base + 2]();
        await within(page, 'the new answer drawn', first.waitFor());
        const answered = await first.innerText();
        await held[base + 1]();
        await held[base]();
        await settled('the old answers taken');
        assert.equal(await first.innerText(), answered, 'old answers change nothing');
        assert.equal(await draft.locator('[data-run-words="skips"]').filter({ hasText: 'any of its days' }).count(), 0);
        // Old, then new.
        base = held.length;
        await saturday.click();
        await saturday.click();
        await heldNow(base + 2);
        await moveTo(48, where(46));
        await heldNow(base + 3);
        await held[base]();
        await held[base + 1]();
        await settled('the old answers taken');
        assert.equal(await shown(), 0, 'old answers draw nothing while the new one is asked');
        await held[base + 2]();
        await within(page, 'the newest answer drawn', first.waitFor());
        await checksHeld.stop();
        // The saved row and the equal draft agree on the moment: the row's words name tonight's run ("Starts at"),
        // the draft's its first run from now; both are the same start (data-at), whatever words each status takes.
        const row = page.locator(`[data-timed="${waiting}"] [data-status]`);
        await within(page, 'the saved row says when it starts', page.waitForFunction((id) => !!document.querySelector(`[data-timed="${id}"] [data-status][data-at]`), waiting));
        assert.match(await row.innerText(), /^Starts at /, 'forced before sunset: tonight’s run is ahead');
        assert.match(await first.innerText(), /^First runs /);
        const [rowAt, draftAt] = [await row.getAttribute('data-at'), await first.getAttribute('data-at')];
        assert.ok(rowAt && draftAt, `both name a moment: ${rowAt}, ${draftAt}`);
        assert.equal(Date.parse(draftAt), Date.parse(rowAt), 'the draft and the saved row name one start');
        await draft.getByRole('button', { name: 'Discard' }).click();
        assert.deepEqual(other.errors, []);
      }
      // WS42, located, and review 2, R2-M3: a start at sunset ending at 8:00 pm. What the panel draws of the days it
      // does not run is held against the check's own reply, over the year the page looks ahead from its own day
      // (data-check-from): every returned stretch drawn as returned, or, where one does not lie in that year (the page
      // looking from the night before, before noon), nothing claimed. stretches.mjs says what must be drawn, apart
      // from the page's code; its unit tests hold the controls (a stretch left out, shifted dates, before noon).
      const replies = [];
      const heard = async (r) => {
        if (!/\/api\/ui\/v1\/schedule\/check$/.test(r.url())) return;
        try {
          replies.push({ asked: JSON.parse(r.request().postData() ?? '{}'), reply: await r.json() });
        } catch {
          // an answer that is not a reply is no reply to hold against
        }
      };
      page.on('response', heard);
      const summer = await add('aurora-drift', 'porch', async (e) => {
        await e.getByLabel('Starts').selectOption('sunset:0');
        await e.getByLabel('Ends').selectOption('at');
        await e.getByRole('textbox', { name: 'Until' }).fill('20:00');
      });
      await within(page, 'its first run', summer.locator('[data-first-runs]').waitFor());
      const basis = await summer.getAttribute('data-check-from');
      const skipsSaid = summer.locator('[data-run-words="skips"]');
      const replyFor = () => replies.filter((x) => x.asked.draft?.end?.at === '20:00' && x.asked.draft?.days?.length === 7).at(-1)?.reply;
      const holds = async (reply, what) => {
        const must = mustDraw(reply.skips, basis);
        if (must === null) assert.equal(await skipsSaid.count(), 0, `${what}: nothing claimed from stretches outside the year from ${basis}`);
        else if (must.length === 0) assert.equal(await skipsSaid.innerText(), 'It runs on every day it is set for.', what);
        else assert.equal(sameStretches(drawnStretches(await skipsSaid.innerText(), basis), must), null, what);
      };
      await holds(replyFor(), 'the server’s reply');
      // The matched split, replayed relative to the page's own day so it holds on any date: the rest of a season
      // from that day, and another ending on the last day of its year, across a year's turn.
      const real = replyFor();
      const split = { ...real, skips: [{ from: basis, to: addDays(basis, 88), why: 'sunset is not before 8:00 pm' }, { from: addDays(basis, 287), to: addDays(basis, 364), why: 'sunset is not before 8:00 pm' }] };
      let replayed = 0;
      let answered = null;
      const replay = async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(split) });
        replayed += 1;
        answered?.();
      };
      const replaying = await routed(page, /\/api\/ui\/v1\/schedule\/check$/, replay);
      const saturday = summer.getByRole('button', { name: 'Saturday' });
      await saturday.click();
      await saturday.click();
      await within(page, 'both checks answered with the split', new Promise((ok) => { const look = () => (replayed >= 2 ? ok() : (answered = look)); look(); }));
      await within(page, 'the split drawn', page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok())))));
      await holds(split, 'the split replayed');
      await replaying.stop();
      page.off('response', heard);
      assert.deepEqual(desk.errors, []);
    } finally {
      await desk.ctx.close();
      await other.ctx.close();
      await small.stop();
    }
  });

  // W7 on the large site. The home-automation system (a zone's WLED device on loopback) puts a look on a segment
  // and dims its zone, in one request. The last row is drawn from the record. Review 2, R2-M4: nothing here assumes
  // where the wall clock is, or that one request is one moment: its records may fall on either side of noon (each is
  // recorded when it is made), so the read takes the nights that hold them, today's (the page's own head) and the
  // one before, finds both changes across them, and on each such night's page (opened by its address) compares the
  // row with schedule.ts's marksOf over that night's recorded changes. Noon and midnight are the formatter's own
  // words; a midnight in between is inside one noon-to-noon night.
  test('W7: the home-automation row from the record', { skip }, async () => {
    const porch = await gs.wled('porch');
    const device = (body) => fetch(`http://${porch}/json/state`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await device({ bri: 51, seg: [{ id: 0, on: true, fx: 0, col: [[255, 120, 0]] }] })).ok, true);
    const first = await open(DESK, 'workshop/schedule');
    let desk = null;
    try {
      const head = first.page.locator('[data-page]');
      await within(first.page, 'the page’s day', head.waitFor());
      const today = await head.getAttribute('data-page');
      const zone = /\(([^)]+)\)/.exec(await first.page.locator('[data-zone-note]').innerText())[1].replace(/^UTC(?=[+-])/, '');
      await first.ctx.close();
      const { addDays, marksOf, zoneOf } = await import('../src/workshop/schedule.ts');
      const nights = [];
      for (const date of [addDays(today, -1), today]) {
        const n = await (await fetch(`${gs.url}/api/ui/v1/schedule/night?date=${date}`)).json();
        if (n.automation.length > 0) nights.push(n);
      }
      const all = nights.flatMap((n) => n.automation);
      assert.ok(all.some((c) => c.what === 'put_on') && all.some((c) => c.what === 'dimmer' && c.level === 0.2), `the record has the device's look and dimmer: ${JSON.stringify(all)}`);
      for (const n of nights) {
        desk = await open(DESK, `workshop/schedule?date=${n.date}`);
        const want = marksOf(n.automation, zoneOf(zone)).map((m) => m.words);
        const mark = desk.page.locator('[data-mark]');
        await within(desk.page, `the home-automation system’s marks on ${n.date}`, mark.first().waitFor());
        assert.deepEqual(await mark.allInnerTexts(), want);
        assert.deepEqual(desk.errors, []);
        await desk.ctx.close();
        desk = null;
      }
      // Both of the request's changes are said, on whichever night each was recorded.
      const words = nights.flatMap((n) => marksOf(n.automation, zoneOf(zone)).map((m) => m.words)).join(' | ');
      assert.match(words, / · put on .+/);
      assert.match(words, / · (a dimmer|dimmers) to 20%/);
    } finally {
      await desk?.ctx.close();
      await first.ctx.close().catch(() => {});
      await device({ bri: 255 });
    }
  });

  // W7: a timed look made on the page: Save is disabled until a look is chosen, says when it first runs, and the
  // list then says what the server kept, the times the page sent (schedule.ts's draftOf; the Go test fires the same
  // arguments on its fake clock). Remove takes it out. Its time words are about a start the test chose, read as
  // either the same day's or another's, so the time of day the test runs at decides nothing.
  test('W7: a timed look made on the Schedule page is kept as the page said', { skip }, async () => {
    const desk = await open(DESK, 'workshop/schedule');
    try {
      const { page } = desk;
      await page.getByRole('button', { name: 'Add a timed look' }).first().click();
      const ed = page.locator('[data-timed-editor=":new"]');
      await within(page, 'the new timed look’s panel', ed.waitFor());
      assert.equal(await ed.getByRole('button', { name: 'Save' }).isDisabled(), true, 'Save waits for a look');
      assert.match(await ed.innerText(), /Choose a look/);
      await ed.getByLabel('Look').selectOption('hearth-glow');
      await ed.getByLabel('Place').selectOption('porch-steps');
      await ed.getByLabel('Starts').selectOption('at');
      await ed.getByLabel('Start time').fill('21:15');
      await ed.getByLabel('Ends').selectOption('for:90');
      await within(page, 'when it first runs', ed.locator('[data-first-runs]').filter({ hasText: /^First runs (\w{3}(, \w{3} \d+)? at )?9:15 pm$/ }).waitFor());
      await ed.getByRole('button', { name: 'Save' }).click();
      const row = page.locator('[data-timed]', { hasText: 'Hearth glow on Porch steps' });
      await within(page, 'the timed look in the list', row.waitFor());
      assert.match(await row.innerText(), /9:15 pm, for 1 h 30 min\nEvery day\n/);
      const id = await row.getAttribute('data-timed');
      await page.locator(`[data-timed-editor="${id}"]`).getByRole('button', { name: 'Remove' }).click();
      await within(page, 'the timed look removed', page.waitForFunction((t) => !document.querySelector(`[data-timed="${t}"]`), id));
      assert.deepEqual(desk.errors, []);
    } finally {
      await desk.ctx.close();
    }
  });

  // Review 1, M1: A types a new length into a timed look's open form; B, on another screen, saves its place. A's
  // form says so, keeps what A typed, and Save waits for the choice; "Use theirs" shows B's. Nothing of A's is
  // sent with B's version.
  test('review 1, M1: a timed look saved on another screen under an open form is a choice, never a mix', { skip }, async () => {
    const a = await open(DESK, 'workshop/schedule');
    const b = await open(DESK, 'workshop/schedule');
    try {
      for (const s of [a, b]) {
        await within(s.page, 'the list', s.page.locator('[data-timed="t3"]').waitFor());
        await s.page.locator('[data-timed="t3"]').getByRole('button').first().click();
        await within(s.page, 'the panel', s.page.locator('[data-timed-editor="t3"]').waitFor());
      }
      const ea = a.page.locator('[data-timed-editor="t3"]');
      const eb = b.page.locator('[data-timed-editor="t3"]');
      const place = await ea.getByLabel('Place').inputValue();
      await ea.getByLabel('Ends').selectOption('for:90');
      const other = place === 'porch-rail' ? 'porch-posts' : 'porch-rail';
      const saves = [];
      a.page.on('request', (r) => r.url().includes('/do/schedule.save') && saves.push(r.postData()));
      await eb.getByLabel('Place').selectOption(other);
      await eb.getByRole('button', { name: 'Save' }).click();
      await within(a.page, 'the open form says another screen saved it', ea.locator('[data-timed-conflict]').waitFor());
      assert.equal(await ea.getByLabel('Ends').inputValue(), 'for:90', 'what A typed is kept');
      assert.equal(await ea.getByRole('button', { name: 'Save' }).isDisabled(), true, 'Save waits for the choice');
      await ea.getByRole('button', { name: 'Use theirs' }).click();
      assert.equal(await ea.getByLabel('Place').inputValue(), other, 'theirs shown');
      assert.deepEqual(saves, [], 'nothing of A’s was sent');
      // Review 2, R2-M1: A types again; B removes the timed look. A's form stays with what A typed, says the timed
      // look was removed, and offers to keep it as a new one or discard it; nothing is sent until A chooses.
      await ea.getByLabel('Ends').selectOption('for:120');
      await eb.getByRole('button', { name: 'Remove' }).click();
      const kept = a.page.locator('[data-timed-editor=":new"]');
      await within(a.page, 'the form says the timed look was removed', kept.locator('[data-timed-gone]').waitFor());
      assert.equal(await kept.getByLabel('Ends').inputValue(), 'for:120', 'what A typed is kept');
      assert.equal(await kept.getByLabel('Place').inputValue(), other, 'and the rest of the form');
      assert.deepEqual(saves, [], 'nothing was sent');
      await kept.getByRole('button', { name: 'Keep it as a new timed look' }).click();
      const row = a.page.locator('[data-timed]', { hasText: 'for 2 h' });
      await within(a.page, 'kept as a new timed look', row.waitFor());
      // Its panel is open now: Remove takes it out again.
      const made = await row.getAttribute('data-timed');
      await a.page.locator(`[data-timed-editor="${made}"]`).getByRole('button', { name: 'Remove' }).click();
      await within(a.page, 'the new one removed', a.page.waitForFunction((id) => !document.querySelector(`[data-timed="${id}"]`), made));
      assert.deepEqual(a.errors, []);
    } finally {
      await a.ctx.close();
      await b.ctx.close();
    }
  });

  // Review 1, M2 and M3 on Places. A changes the name of the group Way in in its editor; B adds a place to it: A's
  // editor says so, keeps A's name, and Save waits for the choice. A types half a new name for Loft eave; B swaps the
  // Shed's last two columns: the list is drawn again, and A's field still holds the text, has the keyboard, and
  // says the list changed.
  test('review 1, M2 and M3: a group changed under its editor is a choice; a reorder from elsewhere keeps a typed name', { skip }, async () => {
    const a = await open(DESK, 'workshop/places');
    const b = await open(DESK, 'workshop/places');
    try {
      const { page } = a;
      const way = page.locator('[data-row="group:group:way-in"]');
      await within(page, 'the group’s row', way.waitFor());
      await way.getByRole('button', { name: 'What to do with Way in' }).click();
      await page.getByRole('menuitem', { name: 'Change its places' }).click();
      const editor = page.locator('[data-group-editor="group:way-in"]');
      await within(page, 'the group’s editor', editor.waitFor());
      await editor.getByLabel('Name').fill('Front way');
      const added = await b.page.evaluate(() => window.glowstack.send('place.group', { place: 'group:way-in', name: 'Way in', places: ['porch-steps', 'awning-west', 'porch-rail'] }));
      assert.equal(added.kind, 'done', JSON.stringify(added));
      await within(page, 'the editor says another screen changed it', editor.locator('[data-group-conflict]').waitFor());
      assert.equal(await editor.getByLabel('Name').inputValue(), 'Front way', 'what A typed is kept');
      assert.equal(await editor.getByRole('button', { name: 'Save group' }).isDisabled(), true, 'Save waits for the choice');
      // Review 2, R2-M2: B deletes the group. A's editor stays, on its own, with what A typed and chose; it says so,
      // and Make it again makes it, after which the page is out of editing (New group is back).
      const deleted = await b.page.evaluate(() => window.glowstack.send('place.ungroup', { place: 'group:way-in' }));
      assert.equal(deleted.kind, 'done', JSON.stringify(deleted));
      const kept = page.locator('[data-group-editor=":new"]');
      await within(page, 'the editor says the group was deleted', kept.locator('[data-group-gone]').waitFor());
      assert.equal(await kept.getByLabel('Name').inputValue(), 'Front way', 'what A typed is kept');
      assert.deepEqual(await kept.getByRole('list', { name: 'Its places' }).locator('li').allInnerTexts(), ['Porch steps', 'Awning west']);
      await kept.getByRole('button', { name: 'Make it again' }).click();
      await within(page, 'the group made again', page.locator('[data-kind="group"]', { hasText: 'Front way' }).waitFor());
      await within(page, 'out of editing: New group is back', page.getByRole('button', { name: 'New group' }).waitFor());

      const row = page.locator('[data-row="zone:shed/loft-eave"]');
      await row.getByRole('button', { name: 'What to do with Loft eave' }).click();
      await page.getByRole('menuitem', { name: 'Rename' }).click();
      const field = page.locator('[data-rename="loft-eave"] input');
      await field.fill('Half typed');
      const order = await page.locator('[data-move-row="zone:shed/columns"]').evaluateAll((els) => els.map((e) => e.dataset.place));
      const [x, y] = order.slice(-2);
      const moved = await b.page.evaluate(([place, before]) => window.glowstack.send('place.move', { place, before }), [y, x]);
      assert.equal(moved.kind, 'done', JSON.stringify(moved));
      await within(page, 'the field says the list changed', page.locator('[data-rename="loft-eave"] [data-rename-says]').filter({ hasText: 'The order of this list changed' }).waitFor());
      assert.equal(await page.locator('[data-rename="loft-eave"] input').inputValue(), 'Half typed', 'the text typed is kept');
      assert.equal(await page.evaluate(() => document.activeElement?.closest('[data-rename]')?.getAttribute('data-rename') ?? null), 'loft-eave', 'the field has the keyboard');
      await b.page.evaluate((place) => window.glowstack.send('place.move', { place, before: '' }), x);
      assert.deepEqual(a.errors, []);
    } finally {
      await a.ctx.close();
      await b.ctx.close();
    }
  });

  // WP18c: the reorder back on. Helpers: a row's order in its list as drawn, and a drag of one row's grip onto another.
  const shownOrder = (page, list) => page.locator(`[data-move-row="${list}"]`).evaluateAll((els) => els.map((e) => e.dataset.place));
  const dragOnto = async (page, id, onto, { release = true } = {}) => {
    // Both where the pointer can reach them (a zone's row may be below an open zone's places): the target's top first.
    await page.locator(onto).evaluate((e) => e.scrollIntoView({ block: 'start' }));
    // The grip under the pointer, not only in the window: its panel scrolls, and a row above the panel's edge is
    // drawn under what is above it.
    const hit = () => page.locator(`[data-grip="${id}"]`).evaluate((e) => {
      const r = e.getBoundingClientRect();
      const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return !!at && e.contains(at);
    });
    let g = await page.locator(`[data-grip="${id}"]`).boundingBox();
    if (!(await hit())) {
      await page.locator(`[data-grip="${id}"]`).scrollIntoViewIfNeeded();
      g = await page.locator(`[data-grip="${id}"]`).boundingBox();
    }
    const t = await page.locator(onto).boundingBox();
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
    await page.mouse.down();
    await page.mouse.move(g.x + g.width / 2, g.y + (t.y < g.y ? -12 : 12), { steps: 3 });
    await page.mouse.move(g.x + g.width / 2, t.y + 6, { steps: 3 }); // its top
    if (release) await page.mouse.up();
  };

  // A drag in each kind of list the large site has one of (groups, zones, a zone's places), each sent once as the
  // place.move the page shows, and the keyboard's way: the row's menu by keys, Move down. Each put back after. (The
  // large site's one place across zones, North fence, has no sibling to move among: listThings's cross-zone scope is
  // unit-tested.)
  test('WP18c: a row is reordered by its grip in the groups, the zones and a zone’s places, and by the keyboard', { skip }, async () => {
    const { page, ctx, errors } = await open(DESK, 'workshop/places');
    try {
      const moves = [];
      page.on('request', (r) => r.url().includes('/do/place.move') && moves.push(JSON.parse(r.postData())));
      for (const [list, scope] of [['groups', '[data-move-list] > [data-move-row="groups"]'], ['zones', '[data-move-row="zones"]'], ['zone:shed/columns', '[data-move-row="zone:shed/columns"]']]) {
        await within(page, `the ${list} list`, page.locator(scope).nth(1).waitFor());
        const before = await shownOrder(page, list);
        const [first, second] = before;
        await dragOnto(page, second, `[data-move-row="${list}"][data-place="${first}"]`);
        const want = [second, first, ...before.slice(2)];
        await within(page, `${list}: the row moved, as the server keeps it`, page.waitForFunction(([l, w]) => JSON.stringify([...document.querySelectorAll(`[data-move-row="${l}"]`)].map((e) => e.dataset.place)) === w, [list, JSON.stringify(want)]));
        assert.deepEqual(moves.at(-1)?.place, second);
        assert.deepEqual(moves.at(-1)?.before, first);
        assert.ok(Array.isArray(moves.at(-1)?.expect) && moves.at(-1).expect.length >= 2, 'the move names the order shown');
        // Put back, by the keyboard: the row's menu, Move down, from the keys alone.
        await page.locator(`[data-move-row="${list}"][data-place="${second}"]`).getByRole('button', { name: /^What to do with / }).first().focus();
        await page.keyboard.press('Enter');
        await within(page, 'the menu', page.getByRole('menuitem', { name: 'Move down' }).waitFor());
        // Down the menu's lines to Move down by the arrow keys, then Enter (the guard takes the item's own click as Enter's).
        for (let i = 0; i < 8 && !(await page.getByRole('menuitem', { name: 'Move down' }).evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');
        await within(page, `${list}: put back by the keyboard`, page.waitForFunction(([l, w]) => JSON.stringify([...document.querySelectorAll(`[data-move-row="${l}"]`)].map((e) => e.dataset.place)) === w, [list, JSON.stringify(before)]));
      }
      assert.deepEqual(errors, []);
    } finally {
      await ctx.close();
    }
  });

  // WP18c: a command sent from the page, by name, bounded (review 1, M5: no evaluate waits unbounded).
  const sendFrom = (page, what, name, args) => within(page, what, page.evaluate(([n, a]) => window.glowstack.send(n, a), [name, args]));
  const orderIs = (page, what, list, want) => within(page, what, page.waitForFunction(([l, w]) => JSON.stringify([...document.querySelectorAll(`[data-move-row="${l}"]`)].map((e) => e.dataset.place)) === w, [list, JSON.stringify(want)]));
  const LANDING = '[class*="landBefore"], [class*="landAfter"]';

  // WP18c, this screen's own echo keeps the interaction: a drag is live (its landing line drawn) when this screen's
  // own write of the same list comes back (sent from this page, as a second hand on the same screen would); the drag
  // stays, its release is sent. All of it inside a live pause (review 1, M5): the link's evidence stays fresh however
  // slow this machine is between steps, so what is measured is the echo's attribution, not the freshness clock (its
  // own read follows). Then Escape during a drag ends it: the landing line goes, nothing is sent.
  test('WP18c: this screen’s own echo keeps a drag; Escape ends one, its line cleared, nothing sent', { skip }, async () => {
    const { page, ctx, errors } = await open(DESK, 'workshop/places');
    try {
      const list = 'zone:shed/columns';
      await within(page, 'the Shed’s columns', page.locator(`[data-move-row="${list}"]`).nth(3).waitFor());
      const before = await shownOrder(page, list);
      const sent = [];
      page.on('request', (r) => r.url().includes('/do/place.move') && sent.push(JSON.parse(r.postData())));
      await paused(page, async () => {
        await dragOnto(page, before[2], `[data-move-row="${list}"][data-place="${before[0]}"]`, { release: false });
        await within(page, 'the landing line', page.locator('[class*="landBefore"]').waitFor());
        // This screen's own write of the list: the last two swapped.
        const [x, y] = before.slice(-2);
        const own = await sendFrom(page, 'this screen’s own move answered', 'place.move', { place: y, before: x });
        assert.equal(own.kind, 'done', JSON.stringify(own));
        await orderIs(page, 'the own write drawn', list, [...before.slice(0, -2), y, x]);
        assert.equal(await page.locator('[class*="landBefore"]').count(), 1, 'the drag is still live after its own echo');
        const was = sent.length;
        await page.mouse.up();
        await within(page, 'the drag’s move drawn', page.waitForFunction(([l, w]) => [...document.querySelectorAll(`[data-move-row="${l}"]`)][0]?.dataset.place === w, [list, before[2]]));
        assert.equal(sent.length, was + 1, 'the release sent its move');
      }, { live: true });
      // Escape during a drag: the line goes, nothing is sent.
      const now = await shownOrder(page, list);
      const was = sent.length;
      await paused(page, async () => {
        await dragOnto(page, now[3], `[data-move-row="${list}"][data-place="${now[1]}"]`, { release: false });
        await within(page, 'a second landing line', page.locator('[class*="landBefore"]').waitFor());
        await page.keyboard.press('Escape');
        await within(page, 'the line cleared by Escape', page.locator(LANDING).first().waitFor({ state: 'detached' }));
        await page.mouse.up();
      }, { live: true });
      assert.equal(sent.length, was, 'nothing sent by the ended drag');
      // Put back.
      for (const id of before) await sendFrom(page, `${id} put back last`, 'place.move', { place: id, before: '' });
      assert.deepEqual(errors, []);
    } finally {
      await ctx.close();
    }
  });

  // WP18c review 1, M5's other half: the link's freshness ends a drag. A drag is held in a live pause, the link's
  // evidence dated at the stopped clock, and is still live there; then the page's time jumps 5 s (fastForward: the
  // page's own pings, its timers, do not run in it, so no pong is taken), longer than the link's evidence holds (3 s):
  // the link is no longer known live, the drag ends, its line goes, and its release sends nothing.
  test('WP18c: a drag held while the link goes quiet ends, its line cleared, and its release sends nothing', { skip }, async () => {
    const { page, ctx, errors } = await open(DESK, 'workshop/places');
    try {
      const list = 'zone:shed/columns';
      await within(page, 'the Shed’s columns', page.locator(`[data-move-row="${list}"]`).nth(3).waitFor());
      const before = await shownOrder(page, list);
      const sent = [];
      page.on('request', (r) => r.url().includes('/do/place.move') && sent.push(r.postData()));
      await paused(page, async () => {
        await dragOnto(page, before[2], `[data-move-row="${list}"][data-place="${before[0]}"]`, { release: false });
        await within(page, 'the landing line', page.locator('[class*="landBefore"]').waitFor());
        await page.clock.runFor(500);
        assert.equal(await page.locator('[class*="landBefore"]').count(), 1, 'the drag live while the link’s evidence is fresh');
        await page.clock.fastForward(5000);
        await within(page, 'the line cleared as the link goes quiet', page.locator(LANDING).first().waitFor({ state: 'detached' }));
        await page.mouse.up();
      }, { live: true });
      await within(page, 'the page live again', page.waitForFunction(() => !document.querySelector('[data-grip][class*="gripOff"]')));
      assert.deepEqual(sent, [], 'nothing sent by the ended drag');
      assert.deepEqual(await shownOrder(page, list), before, 'the order as it was');
      assert.deepEqual(errors, []);
    } finally {
      await ctx.close();
    }
  });

  // WP18c review 1, M2: a group's own change ends a drag in the groups. A group row's drag is held; another screen
  // changes that group by the real commands, its places and then its name (each listed as group:<id>/places and
  // group:<id>/name, not as the group's existence; internal/uiapi/wp18c_test.go keeps what they list). Each time the
  // drag ends, its line goes, and its release sends nothing, through the new document's commit (the lists remounted
  // on it). The groups' order is the same throughout, so the server's expect could not have refused the release.
  test('WP18c: another screen’s change of a group’s places or name ends a drag in the groups, and its release sends nothing', { skip }, async () => {
    const other = await open(DESK, 'workshop/places');
    const places = await open(DESK, 'workshop/places');
    try {
      const { page } = places;
      const list = 'groups';
      await within(page, 'the groups', page.locator('[data-move-list] > [data-move-row="groups"]').nth(1).waitFor());
      const before = await shownOrder(page, list);
      const site = await within(page, 'the site document', page.evaluate(() => fetch(new URL('site', new URL(document.querySelector('meta[name="glowstack-api"]')?.getAttribute('content') || '../api/ui/v1/', document.baseURI))).then((r) => r.json())));
      const group = (site.groups ?? []).find((g) => before.includes(g.id) && !g.config && (g.places ?? []).length >= 2);
      assert.ok(group, 'a group made here, in the list');
      const sent = [];
      page.on('request', (r) => r.url().includes('/do/place.move') && sent.push(r.postData()));
      const tree = page.locator('[data-epoch]');
      const changes = [
        ['its places', 'place.group', { place: group.id, name: group.name, places: [...group.places].reverse(), expect: { name: group.name, places: group.places } }],
        ['its name', 'place.rename', { place: group.id, name: `${group.name} again`, expect: group.name }],
      ];
      for (const [what, name, args] of changes) {
        const id = group.id;
        // A real move: onto the row above it, or for the first row onto the third (it would land after the second).
        const at = before.indexOf(id);
        const onto = at > 0 ? before[at - 1] : before[2];
        assert.ok(onto, 'a row to drag it onto');
        const epoch = Number(await tree.getAttribute('data-epoch'));
        await paused(page, async () => {
          await dragOnto(page, id, `[data-move-row="${list}"][data-place="${onto}"]`, { release: false });
          await within(page, `${what}: the landing line`, page.locator(LANDING).first().waitFor());
          const done = await sendFrom(other.page, `${what}: changed on the other screen`, name, args);
          assert.equal(done.kind, 'done', JSON.stringify(done));
          await within(page, `${what}: the line cleared`, page.locator(LANDING).first().waitFor({ state: 'detached' }));
          await within(page, `${what}: the lists remounted on the new document`, page.waitForFunction((e) => Number(document.querySelector('[data-epoch]')?.dataset.epoch) > e && !document.querySelector('[data-fenced]'), epoch));
          await page.mouse.up();
        }, { live: true });
        assert.deepEqual(sent, [], `${what}: nothing sent by the ended drag`);
        assert.deepEqual(await shownOrder(page, list), before, `${what}: the groups' order as it was`);
      }
      // Put back.
      const back = await sendFrom(other.page, 'the name put back', 'place.rename', { place: group.id, name: group.name, expect: `${group.name} again` });
      assert.equal(back.kind, 'done', JSON.stringify(back));
      const again = await sendFrom(other.page, 'the places put back', 'place.group', { place: group.id, name: group.name, places: group.places, expect: { name: group.name, places: [...group.places].reverse() } });
      assert.equal(again.kind, 'done', JSON.stringify(again));
      assert.deepEqual(places.errors, []);
    } finally {
      await places.ctx.close();
      await other.ctx.close();
    }
  });

  // WP18c review 1, M3: the site document's request after a notice fails, or never answers. The fence holds (the
  // grips off, the menu's moves disabled), the page says so with Read them again, which replaces the request, and the
  // rename typed meanwhile is kept. An older request answered under a newer notice lifts nothing. Every answer is the
  // test's to give: a 500 fulfilled, or a request held (holdAnswer) and released when the case says.
  test('WP18c: a site fetch that fails or never answers keeps the reorder waiting, says so, and is read again on Retry', { skip }, async () => {
    const other = await open(DESK, 'workshop/places');
    const places = await open(DESK, 'workshop/places');
    try {
      const { page } = places;
      const SITE = /\/api\/ui\/v1\/site\?gen=/;
      const zones = 'zones';
      await within(page, 'the zones', page.locator('[data-move-row="zones"]').nth(2).waitFor());
      const before = await shownOrder(page, zones);
      const row = page.locator('[data-row="zone:shed/loft-eave"]');
      await row.getByRole('button', { name: 'What to do with Loft eave' }).click();
      await page.getByRole('menuitem', { name: 'Rename' }).click();
      await page.locator('[data-rename="loft-eave"] input').fill('Typed through it all');
      const status = page.locator('[data-site-load]');
      const tree = page.locator('[data-epoch]');
      const unfenced = (what, e) => within(page, what, page.waitForFunction((x) => Number(document.querySelector('[data-epoch]')?.dataset.epoch) > x && !document.querySelector('[data-fenced]') && !document.querySelector('[data-site-load]'), e));

      // 1. It fails: a 500. The fence holds and the page says why, with Retry; Retry reads it again.
      let failedOnce = false;
      const fail = (route) => {
        failedOnce = true;
        return route.fulfill({ status: 500, contentType: 'text/plain', body: 'no' });
      };
      await page.route(SITE, fail, { times: 1 });
      let epoch = Number(await tree.getAttribute('data-epoch'));
      const a = await sendFrom(other.page, 'a zone moved on the other screen', 'place.move', { place: before[1], before: before[0] });
      assert.equal(a.kind, 'done', JSON.stringify(a));
      await within(page, 'the failure said', page.locator('[data-site-load="failed"]').waitFor());
      assert.ok(failedOnce, 'the request was the one failed');
      assert.match(await status.innerText(), /The places could not be read again\. The server answered 500\./);
      assert.ok(await page.locator('[data-fenced]').count(), 'the reorder still waits');
      await page.locator(`[data-move-row="zones"][data-place="${before[2]}"]`).getByRole('button', { name: /^What to do with / }).first().click();
      const up = page.getByRole('menuitem', { name: /^Move up/ });
      await within(page, 'the menu', up.waitFor());
      assert.equal(await up.getAttribute('aria-disabled'), 'true', 'Move up waits');
      assert.match(await up.innerText(), /could not be read again/);
      await page.keyboard.press('Escape');
      await status.getByRole('button', { name: 'Read them again' }).click();
      await unfenced('read again on Retry, the fence lifted', epoch);
      assert.deepEqual(await shownOrder(page, zones), [before[1], before[0], ...before.slice(2)], 'the new tree drawn');
      assert.equal(await page.locator('[data-rename="loft-eave"] input').inputValue(), 'Typed through it all', 'the typed name kept');

      // 2. It never answers: held. The page says it is reading; Retry replaces the request, and the new one is drawn.
      // The held one, answered after, changes nothing.
      const stuck = await holdAnswer(page, SITE);
      epoch = Number(await tree.getAttribute('data-epoch'));
      const b = await sendFrom(other.page, 'moved back on the other screen', 'place.move', { place: before[0], before: before[1] });
      assert.equal(b.kind, 'done', JSON.stringify(b));
      await stuck.arrived;
      await within(page, 'the reading said', page.locator('[data-site-load="loading"]').waitFor());
      assert.deepEqual(await shownOrder(page, zones), [before[1], before[0], ...before.slice(2)], 'the old tree still drawn');
      await status.getByRole('button', { name: 'Read them again' }).click();
      await unfenced('the new request drawn, the fence lifted', epoch);
      assert.deepEqual(await shownOrder(page, zones), before, 'the tree read on Retry');
      const settled = Number(await tree.getAttribute('data-epoch'));
      await stuck.release();
      assert.deepEqual(await shownOrder(page, zones), before, 'the old request’s answer changes nothing');
      assert.equal(Number(await tree.getAttribute('data-epoch')), settled, 'nor remounts anything');

      // 3. An older request answered under a newer notice: it lifts nothing. Each write's request is held, by one
      // route of the test's (a route with times expired lets the requests it held go when another is answered, so
      // each is released here alone); the first released, the reorder still waits; the second, it is drawn.
      const held = [];
      let came = null;
      const hold = async (route) => {
        const answer = await route.fetch();
        const body = await answer.body();
        held.push(() => route.fulfill({ status: answer.status(), headers: answer.headers(), body }));
        came?.();
      };
      const heldNow = (n) => within(page, `site request ${n} held`, new Promise((ok) => { const look = () => (held.length >= n ? ok() : (came = look)); look(); }));
      // Routed (harness.mjs): its held answers are given before it is removed, never after (T-unroute).
      const siteHeld = await routed(page, SITE, hold);
      epoch = Number(await tree.getAttribute('data-epoch'));
      const c = await sendFrom(other.page, 'a first write', 'place.move', { place: before[1], before: before[0] });
      assert.equal(c.kind, 'done', JSON.stringify(c));
      await heldNow(1);
      const d = await sendFrom(other.page, 'a second write', 'place.move', { place: before[2], before: before[1] });
      assert.equal(d.kind, 'done', JSON.stringify(d));
      await heldNow(2);
      const taken = page.waitForEvent('requestfinished', (r) => SITE.test(r.url()));
      await held[0]();
      await within(page, 'the older answer reaching the page', taken);
      await within(page, 'the page drawn twice since', page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok())))));
      assert.ok(await page.locator('[data-fenced]').count(), 'the older answer lifts nothing');
      assert.deepEqual(await shownOrder(page, zones), before, 'nor draws its tree');
      await held[1]();
      await unfenced('the newer request drawn, the fence lifted', epoch);
      for (const f of held.splice(2)) await f();
      await siteHeld.stop();
      assert.deepEqual(await shownOrder(page, zones), [before[2], before[1], before[0], ...before.slice(3)], 'both writes drawn');
      assert.equal(await page.locator('[data-rename="loft-eave"] input').inputValue(), 'Typed through it all', 'the typed name kept');

      // Put back.
      for (const id of before) await sendFrom(other.page, `${id} put back last`, 'place.move', { place: id, before: '' });
      await page.locator('[data-rename="loft-eave"]').getByRole('button', { name: 'Cancel' }).click();
      assert.deepEqual(places.errors, []);
    } finally {
      await places.ctx.close();
      await other.ctx.close();
    }
  });

  // WP18c review 1, M4: the keyboard across the remounts another screen's writes make. Focus on a row's menu button
  // stays on that button (the same row's) across a zone moved elsewhere (the tree read again, every list remounted)
  // and across the groups reordered elsewhere (the groups' own list remounted too); the group editor's Name field,
  // being typed in, keeps the keyboard and its caret; focus outside the tree is never taken. Each read is of the
  // element focused.
  test('WP18c: the keyboard stays on its control, and the group editor’s field, across another screen’s writes', { skip }, async () => {
    const other = await open(DESK, 'workshop/places');
    const places = await open(DESK, 'workshop/places');
    try {
      const { page } = places;
      await within(page, 'the zones', page.locator('[data-move-row="zones"]').nth(2).waitFor());
      const zones = await shownOrder(page, 'zones');
      const groups = await shownOrder(page, 'groups');
      const tree = page.locator('[data-epoch]');
      const focused = () => page.evaluate(() => {
        const a = document.activeElement;
        return { label: a?.getAttribute('aria-label') ?? null, row: a?.closest('[data-row]')?.getAttribute('data-row') ?? null, editor: a?.closest('[data-group-editor]')?.getAttribute('data-group-editor') ?? null, tag: a?.tagName ?? null, value: a instanceof HTMLInputElement ? a.value : null, caret: a instanceof HTMLInputElement ? [a.selectionStart, a.selectionEnd] : null };
      });
      // Every focusin from here on (review 2, R2-S1): focus lands only on the control it was on, once for each remount
      // that took it (another screen's write may remount the lists twice: on its notice, and on the tree read again),
      // and never passes by another row's on the way.
      await within(page, 'the focus path recorded', page.evaluate(() => {
        window.__focusPath = [];
        document.addEventListener('focusin', (e) => {
          const t = e.target instanceof Element ? e.target : null;
          window.__focusPath.push({ label: t?.getAttribute('aria-label') ?? null, row: t?.closest('[data-row]')?.getAttribute('data-row') ?? null, editor: t?.closest('[data-group-editor]')?.getAttribute('data-group-editor') ?? null, tag: t?.tagName ?? null });
        }, true);
      }));
      const path = () => page.evaluate(() => window.__focusPath.splice(0));
      const onlyOn = (got, want, what, { kept = false } = {}) => {
        // kept: the control is never remounted (the group's editor, docked outside every list since FX3c, WS45), so
        // focus does not move at all.
        if (!kept) assert.ok(got.length >= 1, `${what}: focus given back`);
        assert.deepEqual(got.filter((g) => JSON.stringify(g) !== JSON.stringify(want)), [], `${what}: by no other control`);
      };
      const after = async (what, fn) => {
        const epoch = Number(await tree.getAttribute('data-epoch'));
        await fn();
        await within(page, `${what}: the tree read again and remounted`, page.waitForFunction((e) => Number(document.querySelector('[data-epoch]')?.dataset.epoch) > e && !document.querySelector('[data-fenced]'), epoch));
      };
      const move = (what, args) => after(what, async () => {
        const done = await sendFrom(other.page, what, 'place.move', args);
        assert.equal(done.kind, 'done', JSON.stringify(done));
      });

      // A row's menu button, across a zone moved elsewhere.
      const button = `What to do with ${await page.locator(`[data-move-row="zones"][data-place="${zones[2]}"] [aria-label^="What to do with "]`).first().getAttribute('aria-label').then((l) => l.slice('What to do with '.length))}`;
      await page.getByRole('button', { name: button, exact: true }).first().focus();
      const zoneRow = (await focused()).row;
      await path();
      await move('a zone moved elsewhere', { place: zones[1], before: zones[0] });
      assert.deepEqual(await focused().then(({ label, row }) => ({ label, row })), { label: button, row: zoneRow }, 'the same button of the same row');
      onlyOn((await path()).map(({ label, row }) => ({ label, row })), { label: button, row: zoneRow }, 'a zone moved elsewhere');

      // A group row's menu button, across the groups reordered elsewhere (their own list remounted too).
      const gButton = (await page.locator(`[data-move-list] > [data-move-row="groups"][data-place="${groups[1]}"] [aria-label^="What to do with "]`).first().getAttribute('aria-label'));
      await page.locator(`[data-move-list] > [data-move-row="groups"][data-place="${groups[1]}"]`).getByRole('button', { name: gButton, exact: true }).first().focus();
      const groupRow = (await focused()).row;
      await path();
      await move('the groups reordered elsewhere', { place: groups[1], before: groups[0] });
      assert.deepEqual(await focused().then(({ label, row }) => ({ label, row })), { label: gButton, row: groupRow }, 'the same button of the same group row');
      onlyOn((await path()).map(({ label, row }) => ({ label, row })), { label: gButton, row: groupRow }, 'the groups reordered elsewhere');

      // The group editor's Name field, being typed in, its caret inside the name.
      const site = await within(page, 'the site document', page.evaluate(() => fetch(new URL('site', new URL(document.querySelector('meta[name="glowstack-api"]')?.getAttribute('content') || '../api/ui/v1/', document.baseURI))).then((r) => r.json())));
      const group = (site.groups ?? []).find((g) => !g.config);
      assert.ok(group, 'a group made here');
      await page.locator(`[data-move-list] > [data-move-row="groups"][data-place="${group.id}"]`).getByRole('button', { name: `What to do with ${group.name}`, exact: true }).first().click();
      await page.getByRole('menuitem', { name: 'Change its places' }).click();
      const editor = page.locator(`[data-group-editor="${group.id}"]`);
      const name = editor.getByRole('textbox', { name: 'Name' });
      await within(page, 'the group editor', name.waitFor());
      await name.fill('Way in, typed');
      await name.evaluate((e) => e.setSelectionRange(3, 3));
      await path();
      await move('a zone moved back elsewhere', { place: zones[0], before: zones[1] });
      onlyOn((await path()).map(({ editor, tag }) => ({ editor, tag })), { editor: group.id, tag: 'INPUT' }, 'the Name field', { kept: true });
      assert.deepEqual(await focused().then(({ editor, tag, value, caret }) => ({ editor, tag, value, caret })), { editor: group.id, tag: 'INPUT', value: 'Way in, typed', caret: [3, 3] }, 'the Name field keeps the keyboard, its text and its caret');
      await editor.getByRole('button', { name: 'Cancel' }).click();

      // Focus outside the tree: never taken.
      const outside = page.getByRole('link', { name: 'Schedule' }).first();
      await outside.focus();
      await path();
      await move('the groups put back elsewhere', { place: groups[0], before: groups[1] });
      assert.deepEqual(await path(), [], 'nothing in the tree took focus');
      assert.equal(await outside.evaluate((e) => e === document.activeElement), true, 'focus outside the tree stays there');

      // Put back.
      for (const id of zones) await sendFrom(other.page, `${id} put back last`, 'place.move', { place: id, before: '' });
      assert.deepEqual(places.errors, []);
    } finally {
      await places.ctx.close();
      await other.ctx.close();
    }
  });

  // WP18c, the site document's boundary (K2d review 2, Note 2): Places draws from the site document, fetched after the
  // server's notice. The fetch is held; another screen moves a zone; once the notice has come, a fresh press finds the
  // reorder waiting (the menu's moves disabled with the reason, the grips off), and a rename typed meanwhile is kept.
  // Released, the new tree is drawn, every list remounts on it, the rename's text and keyboard come back, and a fresh
  // press acts on what is now shown.
  test('WP18c: while the tree shown lags another screen’s write, a reorder waits; the new tree ends it and acts anew', { skip }, async () => {
    const other = await open(DESK, 'workshop/places');
    const places = await open(DESK, 'workshop/places');
    try {
      const { page } = places;
      await within(page, 'the zones', page.locator('[data-move-row="zones"]').nth(1).waitFor());
      const before = await shownOrder(page, 'zones');
      // A rename typed, to outlive the remounts.
      const row = page.locator('[data-row="zone:shed/loft-eave"]');
      await row.getByRole('button', { name: 'What to do with Loft eave' }).click();
      await page.getByRole('menuitem', { name: 'Rename' }).click();
      await page.locator('[data-rename="loft-eave"] input').fill('Typed while it waits');
      const held = await holdAnswer(page, /\/api\/ui\/v1\/site\?gen=/);
      const moved = await sendFrom(other.page, 'the zone moved on the other screen', 'place.move', { place: before[1], before: before[0] });
      assert.equal(moved.kind, 'done', JSON.stringify(moved));
      await held.arrived;
      // The notice has come and the document is held: the order shown is the old one, and a reorder waits.
      assert.deepEqual(await shownOrder(page, 'zones'), before, 'the old tree is still drawn');
      await within(page, 'the grips waiting', page.locator(`[data-grip="${before[0]}"][class*="gripOff"]`).waitFor());
      await page.locator(`[data-move-row="zones"][data-place="${before[2]}"]`).getByRole('button', { name: /^What to do with / }).first().click();
      const up = page.getByRole('menuitem', { name: /^Move up/ });
      await within(page, 'the menu', up.waitFor());
      assert.equal(await up.getAttribute('aria-disabled'), 'true', 'Move up waits');
      assert.match(await up.innerText(), /The order changed on another screen; this list is being read again\./);
      await page.keyboard.press('Escape');
      const sent = [];
      page.on('request', (r) => r.url().includes('/do/place.move') && sent.push(r.postData()));
      await dragOnto(page, before[2], `[data-move-row="zones"][data-place="${before[0]}"]`);
      assert.deepEqual(sent, [], 'a press on a waiting grip sends nothing');
      const tree = page.locator('[data-epoch]');
      const epoch = Number(await tree.getAttribute('data-epoch'));
      await held.release();
      const now = [before[1], before[0], ...before.slice(2)];
      await within(page, 'the new tree drawn', page.waitForFunction((w) => JSON.stringify([...document.querySelectorAll('[data-move-row="zones"]')].map((e) => e.dataset.place)) === w, JSON.stringify(now)));
      // Every list remounted on the new tree, at the commit that drew it unfenced (no press of the old tree lives on).
      await within(page, 'the lists remounted on the new tree', page.waitForFunction((e) => Number(document.querySelector('[data-epoch]')?.dataset.epoch) > e && !document.querySelector('[data-fenced]'), epoch));
      await within(page, 'the grips live again', page.locator(`[data-grip="${now[0]}"]:not([class*="gripOff"])`).waitFor());
      assert.equal(await page.locator('[data-rename="loft-eave"] input').inputValue(), 'Typed while it waits', 'the typed name is kept');
      // A fresh press acts on what is shown now, naming it.
      await dragOnto(page, now[2], `[data-move-row="zones"][data-place="${now[0]}"]`);
      await within(page, 'the fresh move drawn', page.waitForFunction((w) => [...document.querySelectorAll('[data-move-row="zones"]')][0]?.dataset.place === w, now[2]));
      assert.equal(sent.length, 1);
      assert.deepEqual(JSON.parse(sent[0]).expect, now, 'the move names the order now shown');
      // Put back.
      for (const id of before) await sendFrom(other.page, `${id} put back last`, 'place.move', { place: id, before: '' });
      await page.locator('[data-rename="loft-eave"]').getByRole('button', { name: 'Cancel' }).click();
      assert.deepEqual(places.errors, []);
    } finally {
      await places.ctx.close();
      await other.ctx.close();
    }
  });
  // FX3c on the large fictional site. WS4 and WS46: a zone's mark (its color and its shape) on the Places page is the
  // Places view's, read from both pages' drawn marks. WS45: while a group is made its editor stays in view with the
  // tree scrolled under it, and every row that cannot be added says why in its own line. WS68: the light counts keep
  // one right edge while places are added. One page of each; the reads are the elements' boxes and styles.
  test('FX3c: one zone mark on Places and in the Places view; the group editor stays in view and every row says why', { skip }, async () => {
    const places = await open(DESK, 'workshop/places');
    const view = await open(DESK, 'workshop/views/places');
    try {
      const { page } = places;
      const markOf = (p, sel) => p.locator(sel).first().evaluate((e) => ({ shape: e.getAttribute('data-shape'), ink: getComputedStyle(e).getPropertyValue('--ink').trim() }));
      await within(page, 'the Places key', page.locator('ul[aria-label="Zones on the house"] [data-shape]').first().waitFor());
      // WS52: the Workshop's one header (FX3a's PageHeader): the page's name, nothing over it, its line under it.
      const header = (p) => p.locator('[data-page-header]').evaluate((h) => ({ name: h.querySelector('h1, h2')?.textContent, above: h.previousElementSibling?.textContent ?? null, first: h.firstElementChild?.querySelector('h1, h2') !== null, says: h.querySelector('p')?.textContent }));
      assert.deepEqual(await header(page), { name: 'Places', above: null, first: true, says: 'What each part of the house is called, their order, and your groups.' });
      assert.equal(await page.locator('main').getByText('Workshop', { exact: true }).count(), 0, 'no eyebrow');
      // WS50: a strip's condition in the one phrase ("Not wired yet"), and nothing on the page about controllers.
      const tags = await page.locator('[data-tree] [class*="notWired"]').allInnerTexts();
      assert.ok(tags.length > 0 && tags.every((t) => t === 'Not wired yet'), `the condition's words: ${[...new Set(tags)]}`);
      assert.doesNotMatch(await page.locator('main').innerText(), /controller/i, 'Places says a strip’s condition, never its controller');
      await within(view.page, 'the Places view’s cards', view.page.locator('[data-zone] [data-shape]').first().waitFor());
      const keys = await page.locator('ul[aria-label="Zones on the house"] li').evaluateAll((els) => els.map((li) => { const m = li.querySelector('[data-shape]'); return { name: li.textContent?.trim(), shape: m?.getAttribute('data-shape'), ink: m ? getComputedStyle(m).getPropertyValue('--ink').trim() : null }; }));
      const cards = await view.page.locator('[data-zone]').evaluateAll((els) => els.map((c) => { const m = c.querySelector('[data-shape]'); return { name: c.querySelector('h2')?.firstChild?.parentElement?.textContent?.replace(/\s*\d[\d,]* strips?.*$/, '').trim(), shape: m?.getAttribute('data-shape'), ink: m ? getComputedStyle(m).getPropertyValue('--ink').trim() : null }; }));
      assert.ok(keys.length >= 2 && keys.length === cards.length, `as many zones on both: ${keys.length}, ${cards.length}`);
      for (let i = 0; i < keys.length; i++) assert.deepEqual({ shape: keys[i].shape, ink: keys[i].ink }, { shape: cards[i].shape, ink: cards[i].ink }, `zone ${i + 1}: one mark on both screens`);
      // The tree's zone rows carry the same mark.
      assert.deepEqual(await markOf(page, '[data-kind="zone"] [data-shape]'), { shape: keys[0].shape, ink: keys[0].ink });

      // WS45 and WS68: a new group, the tree scrolled to its end under the editor.
      await page.getByRole('button', { name: 'New group' }).click();
      const dock = page.locator('[data-editor-dock]');
      await within(page, 'the docked editor', dock.waitFor());
      const tree = page.locator('[data-tree]');
      // FX6c, WT3: as the form opens, the rows that cannot be added (Everything, the groups) are left out, one line says
      // why, once, and the first place that can be added is in the tree's box, under the editor, with no scrolling.
      assert.equal(await page.locator('[data-tree] [data-row^="group:"], [data-tree] [data-row="everything"], [data-tree] [data-kind="group"], [data-tree] [data-kind="everything"]').count(), 0, 'no row that cannot be added');
      assert.equal(await page.locator('[data-groups-left-out]').count(), 1, 'one line says why');
      assert.match(await page.locator('[data-groups-left-out]').innerText(), /a group holds places, not other groups/);
      const firstAdd = page.getByRole('button', { name: /^Add .* to the group$/ }).first();
      const [tb0, ab0, db0] = [await tree.boundingBox(), await firstAdd.boundingBox(), await dock.boundingBox()];
      assert.ok(ab0 && ab0.y >= db0.y + db0.height - 1 && ab0.y + ab0.height <= tb0.y + tb0.height, `the first Add in view as the form opens: tree ${JSON.stringify(tb0)}, dock ${JSON.stringify(db0)}, Add ${JSON.stringify(ab0)}`);
      await tree.evaluate((e) => { e.scrollTop = e.scrollHeight; });
      await within(page, 'the tree scrolled to its end', page.waitForFunction(() => { const t = document.querySelector('[data-tree]'); return !!t && t.scrollTop > 0 && t.scrollTop + t.clientHeight >= t.scrollHeight - 2; }));
      const [tb, eb] = [await tree.boundingBox(), await dock.locator('[data-group-editor]').boundingBox()];
      assert.ok(eb.y >= tb.y - 1 && eb.y + eb.height <= tb.y + tb.height, `the editor in view with the tree scrolled: tree ${JSON.stringify(tb)}, editor ${JSON.stringify(eb)}`);
      assert.equal(await dock.getByRole('textbox', { name: 'Name' }).isVisible(), true);
      // Every row says what it is in the group: Add, In the group, or why it cannot be added.
      const silent = await page.locator('[data-move-row], [data-row]').evaluateAll((rows) => rows.filter((r) => r.querySelector(':scope > div') && !r.querySelector(':scope > div [class*="end"] button') && !r.querySelector(':scope > p [data-join-why]')).map((r) => r.getAttribute('data-row')));
      assert.deepEqual(silent, [], 'no row simply lacks Add');
      // Lights keep one right edge, whatever the row's end says.
      const rights = await page.locator('[data-kind="zone"] > div [class*="lights"]').evaluateAll((els) => [...new Set(els.map((e) => Math.round(e.getBoundingClientRect().right)))]);
      assert.equal(rights.length, 1, `the zones' light counts at one right edge: ${rights}`);
      // Review 1, S2: the dock says what it is editing and where a new group goes; at 1024 px, six places chosen, it
      // keeps most of the tree for the tree; changing a group, it names the group as it was.
      assert.match(await dock.locator('[data-dock-says]').innerText(), /^New group · it goes (first among the groups|last among the groups|after .+?) · /i);
      await page.setViewportSize({ width: 1024, height: 900 });
      for (let i = 0; i < 6; i++) await page.getByRole('button', { name: /^Add .* to the group$/ }).first().click();
      const [d6, t6] = [await dock.boundingBox(), await tree.boundingBox()];
      assert.ok(d6.height < 0.6 * t6.height, `six places in the dock at 1024 px: ${Math.round(d6.height)} of ${Math.round(t6.height)} px`);
      await page.setViewportSize(DESK.viewport);
      await dock.getByRole('button', { name: 'Cancel' }).click();
      const changed = page.locator('[data-move-list] > [data-move-row="groups"]').first();
      const was = await changed.getAttribute('data-place');
      const wasName = (await changed.locator('[aria-label^="What to do with "]').first().getAttribute('aria-label')).slice('What to do with '.length);
      await changed.getByRole('button', { name: `What to do with ${wasName}`, exact: true }).first().click();
      const change = page.getByRole('menuitem', { name: 'Change its places' });
      if (await change.count()) {
        await change.click();
        await within(page, 'the docked editor for a group', dock.waitFor());
        await dock.getByRole('textbox', { name: 'Name' }).fill('Something else');
        assert.match(await dock.locator('[data-dock-says]').innerText(), new RegExp(`^Changing ${wasName}`, 'i'), `the dock names ${was} as it was`);
        await dock.getByRole('button', { name: 'Cancel' }).click();
      } else await page.keyboard.press('Escape');

      // FX5c, WR11: a group made with the tree scrolled to its end. After Save group its row is inside the tree's box,
      // chosen, and has the keyboard. Deleted, and brought back by Ctrl Z (FX11: the top bar's line says so): its row is
      // in view again.
      const inTree = async (row) => {
        const [t, r] = [await tree.boundingBox(), await row.boundingBox()];
        return !!r && r.y >= t.y - 1 && r.y + r.height <= t.y + t.height + 1;
      };
      await page.getByRole('button', { name: 'New group' }).click();
      await within(page, 'the docked editor', dock.waitFor());
      await dock.getByRole('textbox', { name: 'Name' }).fill('Side lane');
      // FX6c, WT2: where the dock says it goes, read before Save; checked against the tree after it.
      const goes = /^New group · it goes (first among the groups|last among the groups|after (.+?)) · /i.exec(await dock.locator('[data-dock-says]').innerText());
      assert.ok(goes, 'the dock says where it goes');
      const saveGroup = dock.getByRole('button', { name: 'Save group' });
      // Places added until the group is one Save takes (two or more, and not all of a place already named).
      for (let i = 0; i < 6 && (i < 2 || await saveGroup.isDisabled()); i++) await page.getByRole('button', { name: /^Add .* to the group$/ }).first().click();
      await tree.evaluate((e) => { e.scrollTop = e.scrollHeight; });
      await saveGroup.click();
      await within(page, 'out of editing', page.getByRole('button', { name: 'New group' }).waitFor());
      const made = page.locator('[data-tree] [data-row^="group:"]').filter({ has: page.locator('[data-name]', { hasText: /^Side lane$/ }) });
      await within(page, 'the new group’s row', made.waitFor());
      const name = made.locator('[data-name]').first();
      await within(page, 'the new group chosen', page.waitForFunction((n) => [...document.querySelectorAll('[data-tree] [data-name]')].some((b) => b.textContent === n && b.getAttribute('aria-pressed') === 'true'), 'Side lane'));
      assert.ok(await inTree(made.locator(':scope > div').first()), `the new group's row inside the tree's box: tree ${JSON.stringify(await tree.boundingBox())}, row ${JSON.stringify(await made.boundingBox())}`);
      assert.equal(await name.evaluate((b) => b === document.activeElement), true, 'the keyboard on the new group');
      // FX6c, WT2: the words were true. The groups' names in the tree's order, and where Side lane is among them.
      const order = await page.locator('[data-tree] [data-row^="group:"] > div [data-name]').allInnerTexts();
      const at = order.indexOf('Side lane');
      const said = goes[1].toLowerCase();
      if (said === 'first among the groups') assert.equal(at, 0, `said first; the groups are ${order}`);
      else if (said === 'last among the groups') assert.equal(at, order.length - 1, `said last; the groups are ${order}`);
      // The dock's line is drawn in capitals (innerText gives them so): the name is compared without case.
      else assert.equal(order[at - 1]?.toLowerCase(), goes[2].toLowerCase(), `said after ${goes[2]}; the groups are ${order}`);
      await made.getByRole('button', { name: 'What to do with Side lane', exact: true }).first().click();
      await page.getByRole('menuitem', { name: /^Delete/ }).click();
      await page.getByRole('group', { name: 'Delete Side lane' }).getByRole('button', { name: 'Delete group' }).click();
      await within(page, 'the group gone', made.waitFor({ state: 'detached' }));
      await tree.evaluate((e) => { e.scrollTop = e.scrollHeight; });
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('Control+z');
      await within(page, 'the line says the undo', page.locator('[data-house-steps] [data-step-said^="Undone: "]').waitFor());
      await within(page, 'the group back', made.waitFor());
      await within(page, 'its row in view', page.waitForFunction(() => {
        const t = document.querySelector('[data-tree]')?.getBoundingClientRect();
        const r = [...document.querySelectorAll('[data-tree] [data-row^="group:"]')].find((e) => e.querySelector('[data-name]')?.textContent === 'Side lane')?.querySelector(':scope > div')?.getBoundingClientRect();
        return !!t && !!r && r.top >= t.top - 1 && r.bottom <= t.bottom + 1;
      }));
      assert.deepEqual(places.errors, []);
      assert.deepEqual(view.errors, []);
    } finally {
      await places.ctx.close();
      await view.ctx.close();
    }
  });

  // FX3c on the Schedule at a desk (the large site, its location set). WS16: a new timed look opens at sunset here,
  // where the house is located. WS43: it can be backed out of: Discard from the start, and Escape does the same;
  // nothing is sent. WS7: its seven day chips are all inside the panel, at 1440 and 1024 px. WS65: its time fields
  // write a time as the page does and read one as a person types it. Then WS66, the phone: the three desk jobs mark
  // the Workshop tab.
  test('FX3c: a new timed look backs out, shows its seven days, and writes times as the page does; desk jobs keep the Workshop tab', { skip }, async () => {
    const desk = await open(DESK, 'workshop/schedule', { clock: true }); // the page's clock, for WR7's live pause
    try {
      const { page } = desk;
      const saves = [];
      page.on('request', (r) => r.url().includes('/do/schedule.') && saves.push(r.url()));
      const fresh = async () => {
        await page.getByRole('button', { name: 'Add a timed look' }).first().click();
        const ed = page.locator('[data-timed-editor=":new"]');
        await within(page, 'a new timed look', ed.waitFor());
        return ed;
      };
      // WS52: the Schedule's header is the Workshop's one header too.
      const head = await page.locator('[data-page-header]').evaluate((h) => ({ name: h.querySelector('h1, h2')?.textContent, above: h.previousElementSibling?.textContent ?? null, says: h.querySelector('p')?.textContent }));
      assert.deepEqual(head, { name: 'Schedule', above: null, says: 'Looks that go on and come off by themselves.' });
      assert.equal(await page.locator('main').getByText('Workshop', { exact: true }).count(), 0, 'no eyebrow');
      let ed = await fresh();
      assert.equal(await ed.getByLabel('Starts').inputValue(), 'sunset:0', 'located: a new one starts at sunset');
      assert.equal(await ed.getByRole('button', { name: 'Discard' }).count(), 1, 'Discard from the start');
      for (const width of [1440, 1024]) {
        await page.setViewportSize({ width, height: 900 });
        const panel = await page.locator('aside[aria-label="The timed look"]').boundingBox();
        const chips = await ed.locator('[data-days] button').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height, name: e.getAttribute('aria-label') }; }));
        assert.equal(chips.length, 7);
        for (const c of chips) {
          assert.ok(c.l >= panel.x && c.r <= panel.x + panel.width, `${c.name} inside the panel at ${width} px`);
          assert.ok(c.w >= 24 && c.h >= 24, `${c.name} 24 px or more`);
        }
        assert.equal(await ed.locator('[data-days]').evaluate((e) => e.scrollWidth <= e.clientWidth), true, `no scroller at ${width} px`);
      }
      await page.setViewportSize(DESK.viewport);
      // WS65: a time of day as the page writes it, and read as typed.
      await ed.getByLabel('Starts').selectOption('at');
      const start = ed.getByLabel('Start time');
      assert.equal(await start.inputValue(), '6:00 pm');
      await start.fill('7.30pm');
      await within(page, 'what it read, said back', ed.locator('[data-clock-reads]').filter({ hasText: '7:30 pm' }).waitFor());
      // Review 1, S1, and review 2, R2-S1: while typing, what the words are read as is tied to the field (its
      // aria-describedby), the rule for no am or pm said; Enter reads the field as leaving it does, before anything is
      // sent: the page's form, and a polite status that says so. Leaving the field does the same.
      await start.fill('730');
      const reads = ed.locator('[data-clock-field="Start time"] [data-clock-reads]');
      assert.equal(await reads.innerText(), '7:30 am: with no am or pm, the 24-hour clock');
      assert.equal(await start.getAttribute('aria-describedby'), await reads.getAttribute('id'), 'the reading tied to the field');
      await start.press('Enter');
      assert.equal(await start.inputValue(), '7:30 am');
      const said = ed.locator('[data-clock-field="Start time"] [data-clock-said][role="status"][aria-live="polite"]');
      assert.equal(await said.innerText(), 'Read “730” as 7:30 am.');
      assert.deepEqual(saves, [], 'Enter read the field, and sent nothing');
      await start.fill('1930');
      await start.press('Tab');
      assert.equal(await start.inputValue(), '7:30 pm');
      assert.equal(await said.innerText(), 'Read “1930” as 7:30 pm.');
      // Review 1, M6: what each time field shows is part of what Save checks. A look chosen, the start and then the
      // end each go valid → unreadable → cleared: Save is held back with the field's reason, by pointer and by
      // Enter, and nothing is sent; never the last time that read.
      const looks = await ed.getByLabel('Look').locator('option').evaluateAll((os) => os.map((o) => o.value).filter(Boolean));
      await ed.getByLabel('Look').selectOption(looks[0]);
      await ed.getByLabel('Ends').selectOption('at');
      const until = ed.getByRole('textbox', { name: 'Until' });
      const saveBtn = ed.getByRole('button', { name: 'Save' });
      const held = async (field, text, reason) => {
        await field.fill(text);
        await within(page, `Save held back: ${reason}`, ed.getByText(reason, { exact: true }).first().waitFor());
        await saveBtn.click({ force: true }).catch(() => {});
        await field.press('Enter');
        assert.deepEqual(saves, [], `nothing sent: ${text || 'cleared'}`);
      };
      await start.fill('7:30 pm');
      await held(start, '7:75', 'Write the start time as a time, like 6:30 pm');
      await held(start, '', 'Write the start time as a time, like 6:30 pm');
      await start.fill('7:30 pm');
      await held(until, 'nonsense', 'Write the end time as a time, like 6:30 pm');
      await held(until, '', 'Write the end time as a time, like 6:30 pm');
      await until.fill('11 pm');
      await within(page, 'Save free again', page.waitForFunction(() => { const b = [...document.querySelectorAll('[data-timed-editor=":new"] button')].find((x) => x.textContent?.trim() === 'Save'); return !!b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; }));
      // FX5c, WR1: each time field shows the whole of its time. With the start and the end at the longest times the
      // page writes, at 1440 and 1024 px and at 100% and 130% text, the time's width in the field's own font (measured)
      // with room for the caret fits inside the field's padding (an input's scroll width does not grow with its text,
      // so it cannot be the measure); then a time typed in a short form, with the reading said back.
      // (States held: a time set, a time typed and read back; not held: a field with the keyboard's selection moved
      // to its end by the arrow keys.)
      const fits = async (what) => {
        for (const [name, f] of [['Start time', start], ['Until', until]]) {
          const m = await f.evaluate((e) => {
            const c = getComputedStyle(e);
            const ctx = document.createElement('canvas').getContext('2d');
            ctx.font = `${c.fontStyle} ${c.fontWeight} ${c.fontSize} ${c.fontFamily}`;
            return { text: ctx.measureText(e.value).width, room: e.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight), value: e.value };
          });
          assert.ok(m.text + 2 <= m.room, `${what}: ${name} shows "${m.value}" whole (${m.text.toFixed(1)} px of text, ${m.room.toFixed(1)} px of room)`);
        }
      };
      await start.fill('12:45 pm');
      await start.press('Tab');
      await until.fill('10:55 pm');
      await until.press('Tab');
      for (const width of [1440, 1024]) {
        for (const size of ['100%', '130%']) {
          await page.setViewportSize({ width, height: 900 });
          await page.evaluate((z) => { document.documentElement.style.fontSize = z; }, size);
          await within(page, `laid out at ${width} px, ${size}`, page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok())))));
          await fits(`${width} px, ${size}`);
          await start.focus();
          await fits(`${width} px, ${size}, the keyboard in the start`);
        }
      }
      await start.fill('730');
      const readBack = ed.locator('[data-clock-field="Start time"] [data-clock-reads]');
      const r = await readBack.evaluate((e) => ({ scroll: e.scrollWidth, client: e.clientWidth, height: e.scrollHeight, box: e.clientHeight }));
      assert.ok(r.scroll <= r.client && r.height <= r.box, `the reading said back is whole: ${JSON.stringify(r)}`);
      await start.press('Tab');
      await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
      await page.setViewportSize(DESK.viewport);
      // WS43: Discard closes it; Escape does the same; nothing is sent.
      await ed.getByRole('button', { name: 'Discard' }).click();
      await within(page, 'discarded', ed.waitFor({ state: 'detached' }));
      ed = await fresh();
      await ed.getByRole('button', { name: 'Discard' }).focus();
      await page.keyboard.press('Escape');
      await within(page, 'Escape discards', ed.waitFor({ state: 'detached' }));
      // Review 1, S3: Escape from a closed list discards too (an open list takes its own Escape).
      ed = await fresh();
      await ed.getByLabel('Starts').focus();
      await page.keyboard.press('Escape');
      await within(page, 'Escape from a closed list discards', ed.waitFor({ state: 'detached' }));
      assert.deepEqual(saves, [], 'nothing sent');
      // FX5c, WR7: a new timed look whose save is not done says what was being done, adding a timed look, and what is
      // so now; never "moved". Not answered: not known, checked, and still not known (review 2, B3: its form offers only
      // to close; a fresh form has none of its words). Refused: not added, the
      // server's reason, what was entered still here, and Save sends it again. The list has no new row either way.
      // Then the save let through: its row. (States held: an add not answered, refused and done; not held: an add
      // whose answer comes after Glowstack restarted, which the sentences' table in schedule.test.ts holds.)
      ed = await fresh();
      const looks2 = await ed.getByLabel('Look').locator('option').evaluateAll((os) => os.map((o) => o.value).filter(Boolean));
      await ed.getByLabel('Look').selectOption(looks2[0]);
      await ed.getByLabel('Starts').selectOption('at');
      await ed.getByRole('textbox', { name: 'Start time' }).fill('5:15 pm');
      await ed.getByLabel('Ends').selectOption('at');
      await ed.getByRole('textbox', { name: 'Until' }).fill('9:45 pm');
      const rowsBefore = await page.locator('[data-timed]').count();
      // Not answered (the reviewer's case: the save's request fails before Glowstack has it): not known, and checked
      // (review 1, M4); then, the screen current and no write of it listed, not added, with what is still here; never
      // "moved".
      await paused(page, async () => {
        await commandAnswer(page, 'schedule.save', { unsent: true });
        await ed.getByRole('button', { name: 'Save' }).click();
        await within(page, 'the save not answered, said', ed.getByText('We couldn’t confirm the timed look was added. Checking…').waitFor());
      }, { live: true });
      // Not known (review 2, B3): a new timed look offers only to close, since Save again could add it twice.
      const lost = ed.getByText('We couldn’t confirm the timed look was added. The list shows it if it was: if it is not there, close this and add it again.');
      await within(page, 'not known', lost.waitFor());
      const lostWords = await lost.innerText();
      assert.doesNotMatch(lostWords, /\bmoved\b/i, `a save not answered says what was being done: ${lostWords}`);
      assert.equal(await page.locator('[data-timed]').count(), rowsBefore, 'no new row');
      await ed.getByRole('button', { name: 'Close' }).click();
      ed = await fresh();
      await ed.getByLabel('Look').selectOption(looks2[0]);
      await ed.getByLabel('Starts').selectOption('at');
      await ed.getByRole('textbox', { name: 'Start time' }).fill('5:15 pm');
      await ed.getByLabel('Ends').selectOption('at');
      await ed.getByRole('textbox', { name: 'Until' }).fill('9:45 pm');
      assert.equal(await ed.getByRole('alert').count(), 0, 'a fresh form has no words of the last one’s save');
      // Refused: not added, the server's reason, what is still here.
      await paused(page, async () => {
        await commandAnswer(page, 'schedule.save', { refuse: { code: 'not_saved', text: 'The schedule could not be saved.', fix: 'Try again.' } });
        await ed.getByRole('button', { name: 'Save' }).click();
        await within(page, 'the refusal said', ed.getByRole('alert').first().waitFor());
      }, { live: true });
      const refusedWords = await ed.getByRole('alert').first().innerText();
      assert.doesNotMatch(refusedWords, /\bmoved\b/i, `the refusal says what was done: ${refusedWords}`);
      assert.match(refusedWords, /^The timed look was not added/, refusedWords);
      assert.match(refusedWords, /What you entered is still here, and Save sends it again\./, refusedWords);
      assert.equal(await ed.getByRole('textbox', { name: 'Start time' }).inputValue(), '5:15 pm', 'what was entered is still here');
      assert.equal(await ed.getByRole('textbox', { name: 'Until' }).inputValue(), '9:45 pm');
      assert.equal(await ed.getByLabel('Look').inputValue(), looks2[0]);
      assert.equal(await page.locator('[data-timed]').count(), rowsBefore, 'no new row');
      await ed.getByRole('button', { name: 'Save' }).click();
      await within(page, 'the timed look added, its row', page.waitForFunction((n) => document.querySelectorAll('[data-timed]').length === n + 1, rowsBefore));
      const added = page.locator('[data-timed-editor]').first();
      await within(page, 'its panel', added.getByRole('button', { name: 'Remove' }).waitFor());
      await added.getByRole('button', { name: 'Remove' }).click();
      await within(page, 'removed again', page.waitForFunction((n) => document.querySelectorAll('[data-timed]').length === n, rowsBefore));
      assert.deepEqual(desk.errors, []);
    } finally {
      await desk.ctx.close();
    }
    // FX5c, WR22: under "This is done at a desk.", each says in one line where the phone shows what the page is
    // about, and its link goes there; the way back is kept. (Plant: no line for Travel paths fails there.)
    const also = {
      'workshop/places': ['A place’s strips and its zone are shown in the Places view. Open the Places view', 'Open the Places view', '/v2/workshop/views/places'],
      'workshop/travel': ['A path’s strips and its length are shown in the Travel view. Open the Travel view', 'Open the Travel view', '/v2/workshop/views/travel'],
      'workshop/schedule': ['A timed look that is on is tagged on Tonight; when one next runs is read at a desk. Open Tonight', 'Open Tonight', '/v2/'],
    };
    for (const path of ['workshop/places', 'workshop/travel', 'workshop/schedule']) {
      const phone = await open(PHONE, path);
      try {
        await within(phone.page, `${path}: the desk job`, phone.page.getByText('This is done at a desk.').waitFor());
        assert.equal(await phone.page.locator('a[aria-current]').filter({ hasText: 'Workshop' }).count(), 1, `${path}: the Workshop tab is marked`);
        const [line, action, to] = also[path];
        const said = phone.page.locator('[data-desk-job-also]');
        assert.equal(await said.count(), 1, `${path}: one line on where the phone shows it`);
        assert.equal((await said.innerText()).replace(/\s+/g, ' ').trim(), line, `${path}: where the phone shows it`);
        assert.equal(await phone.page.getByRole('link', { name: 'Back to the Workshop' }).count(), 1, `${path}: the way back kept`);
        const link = said.getByRole('link', { name: action });
        const box = await link.boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= PHONE.viewport.width, `${path}: the link inside the screen: ${JSON.stringify(box)}`);
        await link.click();
        await within(phone.page, `${path}: the link goes to ${to}`, phone.page.waitForFunction((want) => location.pathname === want, to));
      } finally {
        await phone.ctx.close();
      }
    }
  });

  // FX5c review 1, S2: the Schedule's name and its days hold while the page scrolls, at 1024x768 (the page taller than
  // the window), and at 1440x900 with a new timed look open the panel holds under them. Read: the page's scroller at
  // its end, the header at its top and its day controls in view; the panel's top below the header's bottom. (States
  // held: those two, this tip's shell; not held: FX5a's shell, which lands separately.)
  test('FX5c review 1, S2: the Schedule’s header and days hold while the page scrolls', { skip }, async () => {
    const desk = await open({ viewport: { width: 1024, height: 768 } }, 'workshop/schedule');
    try {
      const { page } = desk;
      const head = page.locator('[data-schedule-head]');
      await within(page, 'the Schedule', head.getByRole('button', { name: 'The day after' }).waitFor());
      await within(page, 'the list drawn', page.locator('[data-timed]').first().waitFor());
      const scrolled = () => within(page, 'the page scrolled to its end', page.evaluate(() => {
        const h = document.querySelector('[data-schedule-head]');
        let el = h?.parentElement ?? null;
        while (el && !(el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
        const box = el ?? document.scrollingElement;
        const room = box.scrollHeight - box.clientHeight;
        box.scrollTop = box.scrollHeight;
        const top = el ? el.getBoundingClientRect().top : 0;
        const hb = h.getBoundingClientRect();
        const day = h.querySelector('button[aria-label="The day after"]')?.getBoundingClientRect();
        return { room, scrolled: box.scrollTop, top: Math.round(top), head: [Math.round(hb.top), Math.round(hb.bottom)], day: day ? [Math.round(day.top), Math.round(day.bottom)] : null, height: innerHeight };
      }));
      const read = await scrolled();
      assert.ok(read.room > 200 && read.scrolled > 200, `the page scrolls at 1024x768: ${JSON.stringify(read)}`);
      assert.ok(Math.abs(read.head[0] - read.top) <= 1, `the header at the scroller's top: ${JSON.stringify(read)}`);
      assert.ok(read.day && read.day[0] >= read.top && read.day[1] <= read.height, `the day controls in view: ${JSON.stringify(read)}`);
      await head.getByRole('button', { name: 'The day after' }).click();
      await within(page, 'the next page, from the held header', page.locator('[data-page]').filter({ hasNotText: '' }).first().waitFor());
      // 1440x900, a new timed look open: the panel holds under the header.
      await page.setViewportSize({ width: 1440, height: 900 });
      await head.getByRole('button', { name: 'Add a timed look' }).click();
      await within(page, 'a new timed look', page.locator('[data-timed-editor=":new"]').waitFor());
      const wide = await scrolled();
      const panel = await page.locator('aside[aria-label="The timed look"]').boundingBox();
      assert.ok(Math.abs(wide.head[0] - wide.top) <= 1, `the header held at 1440: ${JSON.stringify(wide)}`);
      assert.ok(panel.y >= wide.head[1] - 1, `the panel under the header: panel ${panel.y}, header ${wide.head}`);
      await page.locator('[data-timed-editor=":new"]').getByRole('button', { name: 'Discard' }).click();
      assert.deepEqual(desk.errors, []);
    } finally {
      await desk.ctx.close();
    }
  });

  // FX5c review 1, M4: a save with no answer is checked against the server's own account (api/known.ts: the write
  // listed with this screen and the save's seq, once the screen is current), never by values, and never sent again by
  // itself. Three saves, each two ways: its answer held after the server did it, past the unconfirmed outcome, and let
  // go late (the form finishes once it is known, and the late answer changes nothing); and its answer never coming,
  // the link lost meanwhile and back (it says it is checking, its press held busy, until the link is back; then that
  // it was not done, with what is still here, and Save sends it once). A new timed look ends with one row each way.
  // (States held: those six; not held: a restart while checking, which the unit table holds and N1's read below.)
  test('FX5c review 1, M4: a save with no answer is known once the screen is current, and a new add is never doubled', { skip }, async () => {
    const pageWith = async (path) => {
      const ctx = await browser.newContext(DESK);
      await ctx.clock.install(); // the page's clock, stopped (paused) to read a save with no answer yet
      const fixed = fixedNowOf(`/v2/${path}`);
      if (fixed.now) await ctx.addInitScript((n) => { window.__glowstackNow = n; }, fixed.now);
      const link = await socketSwitch(ctx);
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await goto(page, `${gs.url}/v2/${path}`);
      return { ctx, page, link, errors };
    };
    const sched = await pageWith('workshop/schedule');
    try {
      const { page, link } = sched;
      const rows = () => page.locator('[data-timed]').count();
      const fresh = async () => {
        await page.getByRole('button', { name: 'Add a timed look' }).first().click();
        const ed = page.locator('[data-timed-editor=":new"]');
        await within(page, 'a new timed look', ed.waitFor());
        const looks = await within(page, 'the looks offered', ed.getByRole('combobox', { name: /^Look/ }).locator('option').evaluateAll((os) => os.map((o) => o.value).filter(Boolean)));
        await ed.getByRole('combobox', { name: /^Look/ }).selectOption(looks[0]);
        await ed.getByLabel('Starts').selectOption('at');
        await ed.getByRole('textbox', { name: 'Start time' }).fill('5:15 pm');
        await ed.getByLabel('Ends').selectOption('at');
        await ed.getByRole('textbox', { name: 'Until' }).fill('9:45 pm');
        await ed.getByRole('textbox', { name: 'Until' }).press('Tab');
        await within(page, 'its check answered', page.locator('[data-timed-editor=":new"][data-checked="yes"]').waitFor());
        return ed;
      };
      const savedPanel = page.locator('[data-timed-editor]:not([data-timed-editor=":new"])');
      const remove = async () => {
        const n = await rows();
        await savedPanel.getByRole('button', { name: 'Remove' }).click();
        await within(page, 'removed', page.waitForFunction((m) => document.querySelectorAll('[data-timed]').length === m - 1, n));
      };
      await within(page, 'the Schedule', page.getByRole('button', { name: 'Add a timed look' }).first().waitFor());
      const before = await rows();

      // A new timed look, its answer held after the server added it, and let go late.
      let ed = await fresh();
      await paused(page, async () => {
        const h = await commandAnswer(page, 'schedule.save', { hold: true });
        await ed.getByRole('button', { name: 'Save' }).click();
        await within(page, 'the save at the server, its answer held', h.arrived);
        await page.clock.runFor(CONFIRM); // past its confirm timer: no answer
        await within(page, 'the late answer let go', h.release());
        await h.stop();
      }, { live: true });
      await within(page, 'known: the form finishes on its saved look', savedPanel.getByRole('button', { name: 'Remove' }).waitFor());
      assert.equal(await page.locator('[data-timed-editor=":new"]').count(), 0, 'no new form left to add it again');
      assert.equal(await rows(), before + 1, 'one row: the late answer adds nothing');
      assert.equal(await savedPanel.getByRole('alert').count(), 0, 'nothing uncertain said once known');

      // The same look changed, its answer held late: the change is known, the form is the look as it is now.
      await savedPanel.getByRole('textbox', { name: 'Until' }).fill('10:15 pm');
      await savedPanel.getByRole('textbox', { name: 'Until' }).press('Tab');
      await paused(page, async () => {
        const h = await commandAnswer(page, 'schedule.save', { hold: true });
        await savedPanel.getByRole('button', { name: 'Save' }).click();
        await within(page, 'the change at the server, its answer held', h.arrived);
        await page.clock.runFor(CONFIRM);
        await within(page, 'the late answer let go', h.release());
        await h.stop();
      }, { live: true });
      await within(page, 'known: the change finishes (nothing left to save)', savedPanel.getByRole('button', { name: 'Save' }).waitFor({ state: 'detached' }));
      assert.equal(await savedPanel.getByRole('textbox', { name: 'Until' }).inputValue(), '10:15 pm');
      assert.equal(await savedPanel.getByRole('alert').count(), 0, 'nothing uncertain said once known');

      // The change again, its answer never coming, the link lost and back: not done, what was typed still here.
      await savedPanel.getByRole('textbox', { name: 'Until' }).fill('10:45 pm');
      await savedPanel.getByRole('textbox', { name: 'Until' }).press('Tab');
      await paused(page, async () => {
        const h = await commandAnswer(page, 'schedule.save', { unsent: true, hold: true });
        await savedPanel.getByRole('button', { name: 'Save' }).click();
        await within(page, 'the change held, unsent', h.arrived);
        await link.down();
        await page.clock.runFor(CONFIRM);
        await within(page, 'checking', savedPanel.getByText('We couldn’t confirm the timed look was changed. Checking…').waitFor());
        assert.match(await savedPanel.getByRole('button', { name: 'Save' }).getAttribute('class'), /_busy_/, 'Save held busy while it is checked');
        link.up();
        await within(page, 'the request let go: it fails', h.release());
        await h.stop();
      }, { live: true });
      // Not known (review 2, B3: no write found proves nothing): what was typed is kept, and Save offered, since it
      // sets the same timed look again.
      await within(page, 'once the link is back: not known', savedPanel.getByText('We couldn’t confirm the timed look was changed. The list shows it as it is kept. What you entered is still here, and Save sends it again.').waitFor());
      assert.equal(await savedPanel.getByRole('button', { name: 'Save' }).count(), 1, 'Save is offered: it sets the same thing again');
      assert.equal(await savedPanel.getByRole('textbox', { name: 'Until' }).inputValue(), '10:45 pm', 'what was typed is still here');
      await savedPanel.getByRole('button', { name: 'Discard' }).click();
      await remove();

      // A new timed look, its answer never coming, the link lost and back: not known, and (review 2, B3) its form
      // offers only to close: Save again could add it twice. Then (S1) the page left and come back to: a fresh form
      // has no words of that save, and adds its look once.
      ed = await fresh();
      await paused(page, async () => {
        const h = await commandAnswer(page, 'schedule.save', { unsent: true, hold: true });
        await ed.getByRole('button', { name: 'Save' }).click();
        await within(page, 'the add held, unsent', h.arrived);
        await link.down();
        await page.clock.runFor(CONFIRM);
        await within(page, 'checking', ed.getByText('We couldn’t confirm the timed look was added. Checking…').waitFor());
        assert.match(await ed.getByRole('button', { name: 'Save' }).getAttribute('class'), /_busy_/, 'Save held busy while it is checked: never a second add');
        link.up();
        await within(page, 'the request let go: it fails', h.release());
        await h.stop();
      }, { live: true });
      await within(page, 'once the link is back: not known', ed.getByText('We couldn’t confirm the timed look was added. The list shows it if it was: if it is not there, close this and add it again.').waitFor());
      assert.equal(await ed.getByRole('button', { name: 'Save' }).count(), 0, 'no Save: it could add it twice');
      assert.equal(await ed.getByRole('button', { name: 'Close' }).count(), 1, 'only Close');
      assert.equal(await rows(), before, 'no row');
      // The page left with that form open (the reviewer's case), and come back to.
      await page.locator('nav a', { hasText: 'Places' }).first().click();
      await within(page, 'Places', page.locator('[data-tree]').waitFor());
      await page.locator('nav a', { hasText: 'Schedule' }).first().click();
      await within(page, 'the Schedule again', page.getByRole('button', { name: 'Add a timed look' }).first().waitFor());
      ed = await fresh();
      assert.equal(await ed.getByRole('alert').count(), 0, 'a fresh form has no words of another draft’s save');
      await ed.getByRole('button', { name: 'Save' }).click();
      await within(page, 'added once', savedPanel.getByRole('button', { name: 'Remove' }).waitFor());
      assert.equal(await rows(), before + 1, 'one row');
      await remove();
      assert.deepEqual(sched.errors, []);
    } finally {
      await sched.ctx.close();
    }

    const places = await pageWith('workshop/places');
    try {
      const { page, link } = places;
      const row = page.locator('[data-row="zone:shed/shed-ridge"]');
      await within(page, 'the Shed ridge row', row.waitFor());
      const rename = async (from, to) => {
        await row.getByRole('button', { name: `What to do with ${from}` }).click();
        await page.getByRole('menuitem', { name: 'Rename' }).focus();
        await page.keyboard.press('Enter');
        await row.getByLabel(`New name for ${from}`).fill(to);
      };
      // Its answer held after the server renamed it, let go late: the field closes once it is known.
      await rename('Shed ridge', 'Ridge line');
      await paused(page, async () => {
        const h = await commandAnswer(page, 'place.rename', { hold: true });
        await row.getByRole('button', { name: 'Save' }).click();
        await within(page, 'the rename at the server, its answer held', h.arrived);
        await page.clock.runFor(CONFIRM);
        await within(page, 'the late answer let go', h.release());
        await h.stop();
      }, { live: true });
      await within(page, 'known: the field closes', page.locator('[data-rename="shed-ridge"]').waitFor({ state: 'detached' }));
      assert.equal(await row.getByRole('alert').count(), 0, 'nothing uncertain said once known');
      // Its answer never coming, the link lost and back: not renamed, what was typed still here.
      await rename('Ridge line', 'Ridge top');
      await paused(page, async () => {
        const h = await commandAnswer(page, 'place.rename', { unsent: true, hold: true });
        await row.getByRole('button', { name: 'Save' }).click();
        await within(page, 'the rename held, unsent', h.arrived);
        await link.down();
        await page.clock.runFor(CONFIRM);
        await within(page, 'checking', row.getByText('We couldn’t confirm it was renamed. Checking…').waitFor());
        link.up();
        await within(page, 'the request let go: it fails', h.release());
        await h.stop();
      }, { live: true });
      await within(page, 'once the link is back: not known', row.getByText('We couldn’t confirm it was renamed. The list shows the name that is kept. What you typed is still here, and Save sends it again.').waitFor());
      assert.equal(await row.getByLabel('New name for Ridge line').inputValue(), 'Ridge top', 'what was typed is still here');
      // Back to its name.
      await row.getByLabel('New name for Ridge line').fill('Shed ridge');
      await row.getByRole('button', { name: 'Save' }).click();
      await within(page, 'its name back', page.locator('[data-rename="shed-ridge"]').waitFor({ state: 'detached' }));
      assert.deepEqual(places.errors, []);
    } finally {
      await places.ctx.close();
    }
  });

  // FX5c review 3: the reviewer's four reproductions, each a read on its own server (the clock set; the page reading the
  // server's time), each planted against c0506104. The forms' drafts are the one unit's (draft.ts); what these hold is
  // that the unit governs every route. A schedule page, a places page, with the link under the test's hand.
  const review3 = async (path, clock = '2026-11-10T10:30:00Z', viewport = DESK.viewport, site = undefined) => {
    const server = await startGlowstack(site, { fakes: true, clock });
    const ctx = await browser.newContext({ viewport });
    await ctx.clock.install(); // the page's clock, stopped (paused) to hold a save unanswered
    const link = await socketSwitch(ctx);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await goto(page, `${server.url}/v2/${path}`);
    const other = async () => {
      const c = await browser.newContext({ viewport });
      const pg = await c.newPage();
      await goto(pg, `${server.url}/v2/${path}`);
      return { ctx: c, page: pg };
    };
    const close = async () => {
      await ctx.close();
      await server.stop();
    };
    return { server, ctx, page, link, errors, other, close };
  };
  const freshAt = async (page, from, until) => {
    await within(page, 'the Schedule', page.getByRole('button', { name: 'Add a timed look' }).first().waitFor());
    await page.getByRole('button', { name: 'Add a timed look' }).first().click();
    const ed = page.locator('[data-timed-editor=":new"]');
    await within(page, 'a new timed look', ed.waitFor());
    const looks = await within(page, 'the looks offered', ed.getByRole('combobox', { name: /^Look/ }).locator('option').evaluateAll((os) => os.map((o) => o.value).filter(Boolean)));
    await ed.getByRole('combobox', { name: /^Look/ }).selectOption(looks[0]);
    await ed.getByLabel('Starts').selectOption('at');
    await ed.getByRole('textbox', { name: 'Start time' }).fill(from);
    await ed.getByRole('textbox', { name: 'Start time' }).press('Tab');
    await ed.getByLabel('Ends').selectOption('at');
    await ed.getByRole('textbox', { name: 'Until' }).fill(until);
    await ed.getByRole('textbox', { name: 'Until' }).press('Tab');
    await within(page, 'its check answered', page.locator('[data-timed-editor=":new"][data-checked="yes"]').waitFor());
    return ed;
  };
  const sends = (page, name) => {
    const out = [];
    page.on('request', (r) => r.url().endsWith(`/do/${name}`) && out.push(r.postDataJSON()));
    return out;
  };

  // Review 3, M1: a make that is not known sends nothing by any route: Enter in a time field (its own requestSubmit),
  // in Start time, and in a new group's one Name field (the form's implicit submit). (Plant: c0506104's forms sent a
  // second schedule.save and a second place.group.)
  test('FX5c review 3, M1: a new timed look or group not known sends nothing on Enter', { skip }, async () => {
    const s = await review3('workshop/schedule#now=server');
    try {
      const { page, link } = s;
      const posts = sends(page, 'schedule.save');
      const ed = await freshAt(page, '11:00', '13:00');
      await paused(page, async () => {
        const h = await commandAnswer(page, 'schedule.save', { unsent: true, hold: true });
        await ed.getByRole('button', { name: 'Save', exact: true }).click();
        await within(page, 'the add held, unsent', h.arrived);
        await link.down();
        await page.clock.runFor(CONFIRM);
        await within(page, 'checking', ed.getByText(/Checking…/).waitFor());
        link.up();
        await within(page, 'the request let go: it fails', h.release());
        await h.stop();
      }, { live: true });
      await within(page, 'not known: only Close', ed.getByRole('button', { name: 'Close', exact: true }).waitFor());
      const before = posts.length;
      await ed.getByRole('textbox', { name: 'Until' }).press('Enter');
      await ed.getByRole('textbox', { name: 'Start time' }).press('Enter');
      await within(page, 'a pong after the presses', page.evaluate(() => new Promise((r) => setTimeout(r, 0))));
      assert.equal(posts.length, before, 'Enter in a time field sends nothing');
      assert.equal(await ed.getByRole('button', { name: 'Save', exact: true }).count(), 0, 'still only Close');
      assert.deepEqual(s.errors, []);
    } finally {
      await s.close();
    }
    const g = await review3('workshop/places', undefined, { width: 1024, height: 768 });
    try {
      const { page, link } = g;
      const posts = sends(page, 'place.group');
      const row = page.locator('[data-row="zone:shed/shed-ridge"]');
      await within(page, 'the Shed ridge row', row.waitFor());
      await row.getByRole('button', { name: 'What to do with Shed ridge' }).click();
      await page.getByRole('menuitem', { name: 'New group with this', exact: true }).click();
      await page.getByRole('button', { name: 'Add Porch rail to the group', exact: true }).click();
      const ed = page.locator('[data-group-editor=":new"]');
      await ed.getByRole('textbox', { name: 'Name', exact: true }).fill('Unknown group');
      await paused(page, async () => {
        const h = await commandAnswer(page, 'place.group', { unsent: true, hold: true });
        await ed.getByRole('button', { name: 'Save group', exact: true }).click();
        await within(page, 'the group held, unsent', h.arrived);
        await link.down();
        await page.clock.runFor(CONFIRM);
        await within(page, 'checking', ed.getByText(/Checking…/).waitFor());
        link.up();
        await within(page, 'the request let go: it fails', h.release());
        await h.stop();
      }, { live: true });
      await within(page, 'not known: only Close', ed.getByRole('button', { name: 'Close', exact: true }).waitFor());
      const before = posts.length;
      await ed.getByRole('textbox', { name: 'Name', exact: true }).press('Enter');
      await within(page, 'a turn after the press', page.evaluate(() => new Promise((r) => setTimeout(r, 0))));
      assert.equal(posts.length, before, 'Enter in Name sends nothing');
      assert.equal(await ed.getByRole('button', { name: 'Save group', exact: true }).count(), 0, 'still only Close');
      assert.deepEqual(g.errors, []);
    } finally {
      await g.close();
    }
  });

  // Review 3, M2: an existing look's save completed together with another screen's change of it: the draft's version is
  // its own write (the answer's), so the other one is said, and Save waits for the choice; it never replaces it.
  // (Plant: c0506104 took the other screen's 4 pm as its own and Save replaced it.)
  test('FX5c review 3, M2: a carried draft never takes another screen’s version as its own', { skip }, async () => {
    const s = await review3('workshop/schedule#now=server');
    const b = await s.other();
    try {
      const { page, link } = s;
      let ed = await freshAt(page, '11:00', '13:00');
      await ed.getByRole('button', { name: 'Save', exact: true }).click();
      ed = page.locator('[data-timed-editor]:not([data-timed-editor=":new"])');
      await within(page, 'its panel', ed.getByRole('button', { name: 'Remove' }).waitFor());
      const id = await ed.getAttribute('data-timed-editor');
      await ed.getByRole('textbox', { name: 'Until' }).fill('14:00');
      await ed.getByRole('textbox', { name: 'Until' }).press('Tab');
      await paused(page, async () => {
        link.holdState();
        const h = await commandAnswer(page, 'schedule.save', { hold: true });
        await ed.getByRole('button', { name: 'Save', exact: true }).click();
        await within(page, 'the save at the server, its answer held', h.arrived);
        await ed.getByRole('textbox', { name: 'Until' }).fill('15:00');
        await ed.getByRole('textbox', { name: 'Until' }).press('Tab');
        await within(b.page, 'its row there', b.page.locator(`[data-timed="${id}"]`).waitFor());
        await b.page.locator(`[data-timed="${id}"]`).getByRole('button').first().click();
        const be = b.page.locator(`[data-timed-editor="${id}"]`);
        await within(b.page, 'its panel there', be.waitFor());
        await be.getByRole('textbox', { name: 'Until' }).fill('16:00');
        await be.getByRole('textbox', { name: 'Until' }).press('Tab');
        await be.getByRole('button', { name: 'Save', exact: true }).click();
        await within(b.page, 'saved there', be.getByRole('button', { name: 'Save', exact: true }).waitFor({ state: 'detached' }));
        link.releaseState();
        await within(page, 'the answer let go', h.release());
        await h.stop();
      }, { live: true });
      await within(page, 'another screen’s version said', ed.locator('[data-timed-conflict]').filter({ hasText: 'on another screen' }).waitFor());
      assert.equal(await ed.getByRole('textbox', { name: 'Until' }).inputValue(), '3:00 pm', 'what was typed is kept');
      assert.equal(await ed.getByRole('button', { name: 'Save', exact: true }).isDisabled(), true, 'Save waits for the choice');
      await ed.getByRole('button', { name: 'Use theirs' }).click();
      assert.equal(await ed.getByRole('textbox', { name: 'Until' }).inputValue(), '4:00 pm', 'theirs shown');
      assert.deepEqual(s.errors, []);
    } finally {
      await b.ctx.close();
      await s.close();
    }
  });

  // Review 3, M3: a new group saved, typed on, its site document held: the group it made is waiting for the list, never
  // gone, never offered to be made again; its Save changes that group (place named), and only one group is made.
  // (Plant: c0506104 said deleted on another screen and Make it again made a second group.)
  test('FX5c review 3, M3: a saved new group waiting for its list is never gone, never made twice', { skip }, async () => {
    const g = await review3('workshop/places', undefined, { width: 1024, height: 768 });
    try {
      const { page } = g;
      const posts = sends(page, 'place.group');
      const row = page.locator('[data-row="zone:shed/shed-ridge"]');
      await within(page, 'the Shed ridge row', row.waitFor());
      await row.getByRole('button', { name: 'What to do with Shed ridge' }).click();
      await page.getByRole('menuitem', { name: 'New group with this', exact: true }).click();
      await page.getByRole('button', { name: 'Add Porch rail to the group', exact: true }).click();
      const ed = page.locator('[data-group-editor]');
      await ed.getByRole('textbox', { name: 'Name', exact: true }).fill('Group saved');
      const site = await holdAnswer(page, /\/api\/ui\/v1\/site\?gen=/, { times: 0 });
      await paused(page, async () => {
        const h = await commandAnswer(page, 'place.group', { hold: true });
        await ed.getByRole('button', { name: 'Save group', exact: true }).click();
        await within(page, 'the group made, its answer held', h.arrived);
        await within(page, 'its document held', site.arrived);
        await ed.getByRole('textbox', { name: 'Name', exact: true }).fill('Group typed');
        await page.getByRole('button', { name: 'Add Awning east to the group', exact: true }).click();
        await within(page, 'the answer let go', h.release());
        await h.stop();
      }, { live: true });
      await within(page, 'saved, waiting for the list', ed.locator('[data-group-waiting]').waitFor());
      assert.equal(await ed.locator('[data-group-gone]').count(), 0, 'never gone before its list');
      assert.equal(await ed.getByRole('button', { name: 'Make it again', exact: true }).count(), 0, 'never offered to make it again');
      assert.equal(await ed.getByRole('textbox', { name: 'Name', exact: true }).inputValue(), 'Group typed', 'what was typed is kept');
      await ed.getByRole('textbox', { name: 'Name', exact: true }).fill('Group after answer');
      const sent = page.waitForRequest((r) => r.url().endsWith('/do/place.group'));
      await ed.getByRole('button', { name: 'Save group', exact: true }).click();
      await within(page, 'the change sent', sent);
      await within(page, 'the document let go', site.release());
      await site.stop();
      await within(page, 'the group saved as typed', page.locator('[data-tree] [data-name]', { hasText: /^Group after answer$/ }).waitFor());
      assert.equal(posts.length, 2, `two sends: ${JSON.stringify(posts)}`);
      assert.ok(posts[1].place?.startsWith('group:'), `the second is a change of the group it made, never a make: ${JSON.stringify(posts[1])}`);
      assert.equal(await page.locator('[data-tree] [data-name]', { hasText: /^Group (saved|typed)$/ }).count(), 0, 'one group, not two');
      assert.deepEqual(g.errors, []);
    } finally {
      await g.close();
    }
  });

  // Review 3, M4: typing that does not read as a time is the draft too: kept through the save's completion, with
  // Save. (Plant: c0506104's completion closed the time field's words, Until back to the saved time, no Save.)
  test('FX5c review 3, M4: words typed in a time field that are not a time are kept through the save', { skip }, async () => {
    const s = await review3('workshop/schedule#now=server');
    try {
      const { page, link } = s;
      const ed = await freshAt(page, '11:00', '13:00');
      await paused(page, async () => {
        link.holdState();
        const h = await commandAnswer(page, 'schedule.save', { hold: true });
        await ed.getByRole('button', { name: 'Save', exact: true }).click();
        await within(page, 'the add at the server, its answer held', h.arrived);
        await page.clock.runFor(CONFIRM);
        await within(page, 'checking', ed.getByText('We couldn’t confirm the timed look was added. Checking…').waitFor());
        await ed.getByRole('textbox', { name: 'Until' }).fill('still typing');
        await ed.getByRole('textbox', { name: 'Until' }).press('Tab');
        link.releaseState();
        await within(page, 'the answer let go', h.release());
        await h.stop();
      }, { live: true });
      const saved = page.locator('[data-timed-editor]:not([data-timed-editor=":new"])');
      await within(page, 'the saved look', saved.getByRole('button', { name: 'Remove' }).waitFor());
      assert.equal(await saved.getByRole('textbox', { name: 'Until' }).inputValue(), 'still typing', 'what was typed is kept');
      assert.equal(await saved.getByRole('button', { name: 'Save', exact: true }).count(), 1, 'Save offered (held back by its reason)');
      assert.equal(await saved.getByRole('button', { name: 'Discard', exact: true }).count(), 1, 'and Discard');
      assert.deepEqual(s.errors, []);
    } finally {
      await s.close();
    }
  });

  // Review 3, M4 on the location form: a paste not yet read is the draft too: the form stays open over it. (Plant:
  // c0506104 closed the form.)
  test('FX5c review 3, M4: a paste not yet read keeps the location form open through its save', { skip }, async () => {
    // The small site has no location: its Schedule offers to set one.
    const s = await review3('workshop/schedule#now=server', undefined, { width: 1024, height: 768 }, join(ROOT, 'examples/fictional'));
    try {
      const { page } = s;
      await within(page, 'the Schedule', page.getByRole('button', { name: 'Add a timed look' }).first().waitFor());
      await page.getByRole('button', { name: 'Set where the house is', exact: true }).first().click();
      const ed = page.locator('[data-locate]');
      await within(page, 'the location form', ed.waitFor());
      await ed.getByLabel('Degrees north').fill('12');
      await ed.getByLabel('Degrees east').fill('34');
      await ed.getByLabel('Time zone').fill('UTC');
      await paused(page, async () => {
        const h = await commandAnswer(page, 'schedule.locate', { hold: true });
        await ed.getByRole('button', { name: 'Save', exact: true }).click();
        await within(page, 'the save at the server, its answer held', h.arrived);
        await ed.getByLabel('Both, pasted').fill('still typing');
        await within(page, 'the answer let go', h.release());
        await h.stop();
      }, { live: true });
      await within(page, 'the answer taken', page.waitForFunction(() => !document.querySelector('[data-locate] button[class*="_busy_"]')));
      assert.equal(await ed.count(), 1, 'the form is open');
      assert.equal(await ed.getByLabel('Both, pasted').inputValue(), 'still typing', 'the paste is kept');
      assert.deepEqual(s.errors, []);
    } finally {
      await s.close();
    }
  });

  // FX5c review 4, M1: a form's drafts live as the form does (useDraftBook): a save still on the way when its form left
  // is followed for its outcome, but closes, clears or moves nothing that opened since. The reviewer's order on the
  // location form (its save held; the panel changed; a new location form opened and typed in; the old answer let
  // go: the new form stays, with its text), and its like on the timed look (a new look's save held; another look
  // opened and typed in; the answer let go: the panel stays on that look, with its typing). (Plant: c0506104's and
  // 184e4f19's forms: the old answer closed the new form; ended moved the panel.)
  test('FX5c review 4, M1: a save still on the way never closes or moves a form opened since', { skip }, async () => {
    const s = await review3('workshop/schedule#now=server', undefined, { width: 1024, height: 768 }, join(ROOT, 'examples/fictional'));
    try {
      const { page, link } = s;
      await within(page, 'the Schedule', page.getByRole('button', { name: 'Add a timed look' }).first().waitFor());
      await page.getByRole('button', { name: 'Set where the house is', exact: true }).first().click();
      const ed = page.locator('[data-locate]');
      await within(page, 'the location form', ed.waitFor());
      await ed.getByLabel('Degrees north').fill('12');
      await ed.getByLabel('Degrees east').fill('34');
      await ed.getByLabel('Time zone').fill('UTC');
      await paused(page, async () => {
        link.holdState();
        const h = await commandAnswer(page, 'schedule.locate', { hold: true });
        await ed.getByRole('button', { name: 'Save', exact: true }).click();
        await within(page, 'the old save at the server, its answer held', h.arrived);
        await page.getByRole('button', { name: 'Add a timed look' }).first().click();
        await within(page, 'another panel', page.locator('[data-timed-editor]').waitFor());
        await page.getByRole('button', { name: 'Set where the house is', exact: true }).first().click();
        await within(page, 'a new location form', ed.waitFor());
        await ed.getByLabel('Both, pasted').fill('new visit unfinished text');
        link.releaseState();
        await within(page, 'the old answer let go', h.release());
        await h.stop();
      }, { live: true });
      await within(page, 'the old save’s outcome taken', page.waitForFunction(() => !document.querySelector('[data-locate] button[class*="_busy_"]')));
      assert.equal(await ed.count(), 1, 'the old save does not close the new form');
      assert.equal(await ed.getByLabel('Both, pasted').inputValue(), 'new visit unfinished text', 'its text is kept');
      assert.deepEqual(s.errors, []);
    } finally {
      await s.close();
    }
    const t = await review3('workshop/schedule#now=server');
    try {
      const { page } = t;
      const other = await freshAt(page, '9:00', '10:00');
      await other.getByRole('button', { name: 'Save', exact: true }).click();
      const otherPanel = page.locator('[data-timed-editor]:not([data-timed-editor=":new"])');
      await within(page, 'one look saved', otherPanel.getByRole('button', { name: 'Remove' }).waitFor());
      const otherId = await otherPanel.getAttribute('data-timed-editor');
      const before = await page.locator('[data-timed]').count();
      const ed = await freshAt(page, '11:00', '13:00');
      await paused(page, async () => {
        const h = await commandAnswer(page, 'schedule.save', { hold: true });
        await ed.getByRole('button', { name: 'Save', exact: true }).click();
        await within(page, 'the new look at the server, its answer held', h.arrived);
        await ed.getByRole('textbox', { name: 'Until' }).fill('2:00 pm');
        await ed.getByRole('textbox', { name: 'Until' }).press('Tab');
        await page.locator(`[data-timed="${otherId}"]`).getByRole('button').first().click();
        const op = page.locator(`[data-timed-editor="${otherId}"]`);
        await within(page, 'the other look open', op.waitFor());
        await op.getByRole('textbox', { name: 'Until' }).fill('10:30 am');
        await op.getByRole('textbox', { name: 'Until' }).press('Tab');
        await within(page, 'the answer let go', h.release());
        await h.stop();
      }, { live: true });
      await within(page, 'the new look in the list', page.waitForFunction((n) => document.querySelectorAll('[data-timed]').length === n + 1, before));
      const op = page.locator(`[data-timed-editor="${otherId}"]`);
      assert.equal(await op.count(), 1, 'the panel stays on the look opened since');
      assert.equal(await op.getByRole('textbox', { name: 'Until' }).inputValue(), '10:30 am', 'its typing is kept');
      assert.deepEqual(t.errors, []);
    } finally {
      await t.close();
    }
  });

  // FX5c review 4, M2: a list from a restarted Glowstack counts afresh: the draft is put against it (draft.ts, restart)
  // and another screen's name in it is said, never ignored because the old process's count was higher. The reviewer's
  // two orders: a carried rename (saved, typed on) across a restart, another screen then renaming it; and the same with
  // a second save of it in flight across the restart (not known, its typing kept). (Plant: 184e4f19's unit ignored the
  // new list.)
  test('FX5c review 4, M2: after a restart, another screen’s change is said to a carried draft', { skip }, async () => {
    for (const inflight of [false, true]) {
      const first = await startGlowstack(undefined, { fakes: true, clock: '2026-11-10T10:30:00Z' });
      let second = null;
      const ctx = await browser.newContext(DESK);
      await ctx.clock.install(); // the page's clock, stopped (paused) to hold a save unanswered
      const link = await socketSwitch(ctx);
      let b = null;
      try {
        const page = await ctx.newPage();
        await goto(page, `${first.url}/v2/workshop/places`);
        const row = page.locator('[data-row="zone:shed/shed-ridge"]');
        await within(page, 'the Shed ridge row', row.waitFor());
        const rename = async (pg, r, name) => {
          await r.getByRole('button', { name: /^What to do with / }).first().click();
          await pg.getByRole('menuitem', { name: 'Rename', exact: true }).click();
          const f = r.locator('[data-rename]');
          await f.locator('input').fill(name);
          await f.getByRole('button', { name: 'Save', exact: true }).click();
          await within(pg, `renamed ${name}`, f.waitFor({ state: 'detached' }));
        };
        // Renames enough that the old process's count is above the new one's.
        for (const name of ['Ridge one', 'Ridge two', 'Ridge three']) await rename(page, row, name);
        await row.getByRole('button', { name: /^What to do with / }).first().click();
        await page.getByRole('menuitem', { name: 'Rename', exact: true }).click();
        const ed = row.locator('[data-rename]');
        await ed.locator('input').fill('Own saved');
        await paused(page, async () => {
          const h = await commandAnswer(page, 'place.rename', { hold: true });
          await ed.getByRole('button', { name: 'Save', exact: true }).click();
          await within(page, 'its save at the server', h.arrived);
          await ed.locator('input').fill('Typed after save');
          await within(page, 'the answer let go', h.release());
          await h.stop();
        }, { live: true });
        await within(page, 'carried: saved as Own saved', ed.getByLabel('New name for Own saved').waitFor());
        if (inflight) {
          await paused(page, async () => {
            const h = await commandAnswer(page, 'place.rename', { unsent: true, hold: true });
            await ed.getByRole('button', { name: 'Save', exact: true }).click();
            await within(page, 'a second save held, unsent', h.arrived);
            await ed.locator('input').fill('Typed during restart');
            await link.down();
            await first.kill();
            second = await startGlowstack(undefined, { fakes: true, clock: '2026-11-10T10:30:00Z', data: first.data, addr: new URL(first.url).host });
            link.up();
            await within(page, 'the request let go: it fails', h.release());
            await h.stop();
          }, { live: true });
        } else {
          await first.kill();
          second = await startGlowstack(undefined, { fakes: true, clock: '2026-11-10T10:30:00Z', data: first.data, addr: new URL(first.url).host });
        }
        b = await browser.newContext(DESK);
        const bp = await b.newPage();
        await goto(bp, `${second.url}/v2/workshop/places`);
        const brow = bp.locator('[data-row="zone:shed/shed-ridge"]');
        await within(bp, 'the row there', brow.waitFor());
        await rename(bp, brow, 'Other after restart');
        const what = inflight ? 'a save in flight across the restart' : 'a carried draft across the restart';
        await within(page, `${what}: another screen’s name said`, ed.locator('[data-rename-says]').filter({ hasText: 'Renamed to Other after restart on another screen' }).waitFor());
        assert.equal(await ed.locator('input').inputValue(), inflight ? 'Typed during restart' : 'Typed after save', `${what}: what was typed is kept`);
      } finally {
        await b?.close();
        await ctx.close();
        if (second) await second.stop();
        await first.stop();
      }
    }
  });

  // FX5c review 2, B4 and S1: a completion is the completion of the draft that was sent: it clears that, and typing
  // made after the save stays as typing, on the saved thing (a new look's moves to the look it made: never a second
  // add), with Save and Discard. A new timed look, its answer held while a new end is typed and then let go (the
  // delayed-answer form); the same with its write held past its confirm timer, so it says Checking while the end is
  // typed (found done with no answer, it has no version of its own: it asks which to keep, review 3's rule 2); and a
  // Places rename typed on while its answer is held, in both forms. (States held: those four; not held:
  // a change of an existing look typed on, the same code path as the new look's once it has its id; a group's editor,
  // the same rule through finishEdit.)
  test('FX5c review 2, B4: a save’s completion keeps what was typed after it, as typing on the thing saved', { skip }, async () => {
    const pageWith = async (path) => {
      const ctx = await browser.newContext(DESK);
      await ctx.clock.install(); // the page's clock, stopped (paused) to hold a save unanswered
      const fixed = fixedNowOf(`/v2/${path}`);
      if (fixed.now) await ctx.addInitScript((n) => { window.__glowstackNow = n; }, fixed.now);
      const link = await socketSwitch(ctx);
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await goto(page, `${gs.url}/v2/${path}`);
      return { ctx, page, link, errors };
    };
    const sched = await pageWith('workshop/schedule');
    try {
      const { page, link } = sched;
      const rows = () => page.locator('[data-timed]').count();
      const savedPanel = page.locator('[data-timed-editor]:not([data-timed-editor=":new"])');
      const fresh = async () => {
        await page.getByRole('button', { name: 'Add a timed look' }).first().click();
        const ed = page.locator('[data-timed-editor=":new"]');
        await within(page, 'a new timed look', ed.waitFor());
        const looks = await within(page, 'the looks offered', ed.getByRole('combobox', { name: /^Look/ }).locator('option').evaluateAll((os) => os.map((o) => o.value).filter(Boolean)));
        await ed.getByRole('combobox', { name: /^Look/ }).selectOption(looks[0]);
        await ed.getByLabel('Starts').selectOption('at');
        await ed.getByRole('textbox', { name: 'Start time' }).fill('5:15 pm');
        await ed.getByLabel('Ends').selectOption('at');
        await ed.getByRole('textbox', { name: 'Until' }).fill('9:45 pm');
        await ed.getByRole('textbox', { name: 'Until' }).press('Tab');
        await within(page, 'its check answered', page.locator('[data-timed-editor=":new"][data-checked="yes"]').waitFor());
        return ed;
      };
      // unsure: found done with no answer, so no version of its own (draft.ts, rule 2): it asks, and Keep mine is pressed.
      const typedOn = async (until, what, unsure = false) => {
        await within(page, `${what}: the saved look, open`, savedPanel.getByRole('button', { name: 'Remove' }).waitFor());
        if (unsure) {
          await within(page, `${what}: it asks which to keep`, savedPanel.locator('[data-timed-conflict]').filter({ hasText: 'can’t tell' }).waitFor());
          await savedPanel.locator('[data-timed-conflict]').getByRole('button', { name: 'Keep mine' }).click();
        }
        const field = await within(page, `${what}: its Until field`, savedPanel.getByRole('textbox', { name: 'Until' }).elementHandle());
        await within(page, `${what}: what was typed after the save, kept`, page.waitForFunction(([e, u]) => e.value === u, [field, until]));
        assert.equal(await savedPanel.getByRole('button', { name: 'Save' }).count(), 1, `${what}: Save offered`);
        assert.equal(await savedPanel.getByRole('button', { name: 'Discard' }).count(), 1, `${what}: Discard offered`);
        assert.equal(await page.locator('[data-timed-editor=":new"]').count(), 0, `${what}: no new form left`);
        assert.equal(await savedPanel.getByRole('alert').count(), 0, `${what}: nothing said on it`);
      };
      const done = async (until) => {
        const why = await within(page, 'why Save waits, if it does', savedPanel.getByRole('button', { name: 'Save' }).evaluate((b) => (b.disabled ? document.getElementById(b.getAttribute('aria-describedby') ?? '')?.textContent ?? 'no reason' : null)));
        assert.equal(why, null, `Save offered on the saved look: ${why}`);
        await savedPanel.getByRole('button', { name: 'Save' }).click();
        await within(page, 'the typing saved: nothing left to save', savedPanel.getByRole('button', { name: 'Save' }).waitFor({ state: 'detached' }));
        assert.equal(await savedPanel.getByRole('textbox', { name: 'Until' }).inputValue(), until);
        const n = await rows();
        await savedPanel.getByRole('button', { name: 'Remove' }).click();
        await within(page, 'removed', page.waitForFunction((m) => document.querySelectorAll('[data-timed]').length === m - 1, n));
      };
      await within(page, 'the Schedule', page.getByRole('button', { name: 'Add a timed look' }).first().waitFor());
      const before = await rows();

      // The delayed-answer form.
      let ed = await fresh();
      await paused(page, async () => {
        const h = await commandAnswer(page, 'schedule.save', { hold: true });
        await ed.getByRole('button', { name: 'Save' }).click();
        await within(page, 'the add at the server, its answer held', h.arrived);
        await ed.getByRole('textbox', { name: 'Until' }).fill('11:30 pm');
        await ed.getByRole('textbox', { name: 'Until' }).press('Tab');
        await within(page, 'the answer let go', h.release());
        await h.stop();
      }, { live: true });
      await typedOn('11:30 pm', 'answer late');
      assert.equal(await rows(), before + 1, 'one row');
      await done('11:30 pm');

      // The Checking form: its write held past its confirm timer.
      ed = await fresh();
      await paused(page, async () => {
        const h = await commandAnswer(page, 'schedule.save', { hold: true });
        link.holdState();
        await ed.getByRole('button', { name: 'Save' }).click();
        await within(page, 'the add at the server, its answer held', h.arrived);
        await page.clock.runFor(CONFIRM);
        await within(page, 'checking', ed.getByText('We couldn’t confirm the timed look was added. Checking…').waitFor());
        await ed.getByRole('textbox', { name: 'Until' }).fill('11:45 pm');
        await ed.getByRole('textbox', { name: 'Until' }).press('Tab');
        link.releaseState();
        await within(page, 'the answer let go', h.release());
        await h.stop();
      }, { live: true });
      await typedOn('11:45 pm', 'checking', true);
      assert.equal(await rows(), before + 1, 'one row');
      await done('11:45 pm');
      assert.deepEqual(sched.errors, []);
    } finally {
      await sched.ctx.close();
    }

    const places = await pageWith('workshop/places');
    try {
      const { page, link } = places;
      const row = page.locator('[data-row="zone:shed/shed-ridge"]');
      await within(page, 'the Shed ridge row', row.waitFor());
      const field = () => row.locator('[data-rename="shed-ridge"] input');
      const renameTo = async (from, to) => {
        await row.getByRole('button', { name: `What to do with ${from}` }).click();
        await page.getByRole('menuitem', { name: 'Rename' }).focus();
        await page.keyboard.press('Enter');
        await field().fill(to);
      };
      const kept = async (name, typed, what, unsure = false) => {
        await within(page, `${what}: saved as ${name}`, row.getByLabel(`New name for ${name}`).waitFor());
        if (unsure) {
          await within(page, `${what}: it asks which to keep`, row.getByText(/can’t tell/).waitFor());
          await row.getByRole('button', { name: 'Keep mine' }).click();
        }
        // The save completed: its press no longer busy, nothing checking (the name can arrive before that).
        await within(page, `${what}: the save completed`, page.waitForFunction(() => {
          const r = document.querySelector('[data-row="zone:shed/shed-ridge"]');
          const save = [...(r?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'Save');
          return !!save && !/_busy_/.test(save.className) && !r.textContent.includes('Checking…');
        }));
        assert.equal(await field().inputValue(), typed, `${what}: what was typed after the save, kept`);
        assert.equal(await row.getByText(/on another screen/).count(), 0, `${what}: its own save is not another screen's`);
        assert.equal(await row.getByRole('button', { name: 'Save' }).count(), 1, `${what}: Save offered`);
      };
      await renameTo('Shed ridge', 'Ridge one');
      await paused(page, async () => {
        const h = await commandAnswer(page, 'place.rename', { hold: true });
        await row.getByRole('button', { name: 'Save' }).click();
        await within(page, 'the rename at the server, its answer held', h.arrived);
        await field().fill('Ridge two');
        await within(page, 'the answer let go', h.release());
        await h.stop();
      }, { live: true });
      await kept('Ridge one', 'Ridge two', 'answer late');
      await paused(page, async () => {
        const h = await commandAnswer(page, 'place.rename', { hold: true });
        link.holdState();
        await row.getByRole('button', { name: 'Save' }).click();
        await within(page, 'the rename at the server, its answer held', h.arrived);
        await page.clock.runFor(CONFIRM);
        await within(page, 'checking', row.getByText('We couldn’t confirm it was renamed. Checking…').waitFor());
        await field().fill('Ridge three');
        link.releaseState();
        await within(page, 'the answer let go', h.release());
        await h.stop();
      }, { live: true });
      await kept('Ridge two', 'Ridge three', 'checking', true);
      await field().fill('Shed ridge');
      await row.getByRole('button', { name: 'Save' }).click();
      await within(page, 'its name back', page.locator('[data-rename="shed-ridge"]').waitFor({ state: 'detached' }));
      assert.deepEqual(places.errors, []);
    } finally {
      await places.ctx.close();
    }
  });

  // FX5c review 1, N1: a restart is one more way an answer never comes. A Places rename, its answer held, Glowstack
  // restarted while it is checked, before the page can finish its check on the old one (review 2, B5: the restart is
  // made with the page's clock stopped): once the page has its new link, the row says it is not known (the restart's
  // words, kept by the place across the rows remounted on the new server), what was typed is still there, and nothing
  // says it was saved or not. (States held: a restart while it is checked; not held: one before the confirm timer,
  // which commands.ts settles as restarted and the unit tables hold.)
  test('FX5c review 1, N1: a save whose answer a restart ends says it is not known, what was typed kept', { skip }, async () => {
    const first = await startGlowstack(undefined);
    let gs2 = null;
    const ctx = await browser.newContext(DESK);
    await ctx.clock.install(); // the page's clock, stopped (paused) to read the save with no answer
    try {
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await goto(page, `${first.url}/v2/workshop/places`);
      const row = page.locator('[data-row="zone:shed/shed-ridge"]');
      await within(page, 'the Shed ridge row', row.waitFor());
      await row.getByRole('button', { name: 'What to do with Shed ridge' }).click();
      await page.getByRole('menuitem', { name: 'Rename' }).focus();
      await page.keyboard.press('Enter');
      await row.getByLabel('New name for Shed ridge').fill('Ridge after');
      await paused(page, async () => {
        const h = await commandAnswer(page, 'place.rename', { unsent: true, hold: true });
        await row.getByRole('button', { name: 'Save' }).click();
        await within(page, 'the rename held, unsent', h.arrived);
        await page.clock.runFor(CONFIRM);
        await within(page, 'checking', row.getByText('We couldn’t confirm it was renamed. Checking…').waitFor());
        await within(page, 'the request let go: it fails', h.release());
        await h.stop();
        // Restarted while the page's clock is stopped (FX5c review 2, B5): the page cannot finish its check on the old
        // server, whose process is gone before the clock runs again; its next link is to the new one. paused returns
        // once the page has a pong after its clock runs: from the new server.
        await first.kill();
        gs2 = await startGlowstack(undefined, { data: first.data, addr: new URL(first.url).host });
      }, { live: true });
      const said = 'Glowstack restarted before it answered, so it isn’t known. The list shows the name that is kept. What you typed is still here, and Save sends it again.';
      await within(page, 'the restart said at the row', row.getByText(said).waitFor(), 30_000);
      assert.equal(await row.getByLabel('New name for Shed ridge').inputValue(), 'Ridge after', 'what was typed is still there');
      assert.ok(!/was (not )?renamed\b/.test(await row.innerText()), 'nothing says saved or not saved');
      assert.deepEqual(errors, []);
    } finally {
      await ctx.close();
      if (gs2) await gs2.stop();
      await first.stop();
    }
  });

  // FX5c review 1, M5: a group landing belongs to its save and to the task still current. Saved with the site read
  // after it held; another screen deletes the group before its row arrives; a new draft is begun and typed into; the
  // other screen's Undo brings the group back: the keyboard stays in the new draft's Name field and the old group is
  // not chosen. Then the person starts something else before a held save's row arrives: the row arriving takes
  // nothing. (States held: those two; not held: the document's generation between the save and a write by another
  // screen, which retires a landing whose row had not yet come, a benign miss.)
  test('FX5c review 1, M5: a group landing ends with its group, or when the person starts something else', { skip }, async () => {
    const first = await open(DESK, 'workshop/places');
    const other = await open(DESK, 'workshop/places');
    let held = null;
    try {
      const p = first.page;
      for (const page of [p, other.page]) await within(page, 'the tree', page.locator('[data-tree] [data-name]').first().waitFor());
      const draft = async (name) => {
        await p.getByRole('button', { name: 'New group', exact: true }).click();
        const dock = p.locator('[data-editor-dock]');
        await within(p, 'the docked editor', dock.waitFor());
        await dock.getByRole('textbox', { name: 'Name', exact: true }).fill(name);
        const save = dock.getByRole('button', { name: 'Save group', exact: true });
        for (let i = 0; i < 6 && (i < 2 || await save.isDisabled()); i++) await p.getByRole('button', { name: /^Add .* to the group$/ }).first().click();
        return save;
      };
      const where = () => within(p, 'where the keyboard is', p.evaluate(() => ({ value: document.activeElement instanceof HTMLInputElement ? document.activeElement.value : null, name: document.activeElement?.getAttribute('data-name') ? document.activeElement.textContent : null })));
      const chosen = () => p.locator('[data-tree] [data-name][aria-pressed="true"]').allInnerTexts();
      // The reviewer's interleaving.
      let save = await draft('Race lane');
      held = await holdAnswer(p, /\/api\/ui\/v1\/site\?/, { times: 1 });
      await save.click();
      await within(p, 'the site read after the save, held', held.arrived);
      await other.page.getByRole('button', { name: 'What to do with Race lane', exact: true }).click();
      await other.page.getByRole('menuitem', { name: /^Delete/ }).click();
      await other.page.getByRole('group', { name: 'Delete Race lane', exact: true }).getByRole('button', { name: 'Delete group', exact: true }).click();
      await within(other.page, 'deleted there', other.page.getByRole('button', { name: 'Race lane', exact: true }).waitFor({ state: 'detached' }));
      await within(p, 'the held read let go', held.release());
      await held.stop();
      held = null;
      await within(p, 'out of editing', p.getByRole('button', { name: 'New group', exact: true }).waitFor());
      await within(p, 'no Race lane here', p.locator('[data-tree] [data-name]', { hasText: /^Race lane$/ }).waitFor({ state: 'detached' }));
      await p.getByRole('button', { name: 'New group', exact: true }).click();
      await within(p, 'a new draft', p.locator('[data-editor-dock]').waitFor());
      await p.locator('[data-editor-dock]').getByRole('textbox', { name: 'Name', exact: true }).fill('Another task');
      // The other screen's Ctrl Z (FX11), the keyboard off any field there.
      await within(other.page, 'the delete offered there', other.page.waitForFunction(() => window.glowstack.mine()?.undo_step));
      await other.page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      await other.page.keyboard.press('Control+z');
      // While a group is made the tree leaves the groups out (FX6c, WT3): Race lane is back on the other screen, and
      // here once the draft is cancelled, not chosen.
      await within(other.page, 'Race lane back there', other.page.locator('[data-tree] [data-name]', { hasText: /^Race lane$/ }).waitFor());
      const back = await other.page.evaluate(() => window.glowstack.v());
      await within(p, 'this screen holds the state with Race lane back', p.waitForFunction((v) => window.glowstack.v() >= v, back));
      await within(p, 'no landing pending', p.locator('[data-tree][data-landing=""]').waitFor());
      assert.deepEqual(await where(), { value: 'Another task', name: null }, 'the keyboard stays in the new draft');
      await p.locator('[data-editor-dock]').getByRole('button', { name: 'Cancel' }).click();
      await within(p, 'Race lane back here', p.locator('[data-tree] [data-name]', { hasText: /^Race lane$/ }).waitFor());
      assert.ok(!(await chosen()).includes('Race lane'), 'the old group is not chosen');
      // The person starts something else before a held save's row arrives.
      save = await draft('Lane two');
      held = await holdAnswer(p, /\/api\/ui\/v1\/site\?/, { times: 1 });
      await save.click();
      await within(p, 'the site read after the save, held', held.arrived);
      await within(p, 'out of editing', p.getByRole('button', { name: 'New group', exact: true }).waitFor());
      await p.getByRole('button', { name: 'New group', exact: true }).click();
      await p.locator('[data-editor-dock]').getByRole('textbox', { name: 'Name', exact: true }).fill('Third');
      await within(p, 'the held read let go', held.release());
      await held.stop();
      held = null;
      // The groups are left out while Third is made (WT3): Lane two is on the other screen, and here after Cancel.
      await within(other.page, 'Lane two there', other.page.locator('[data-tree] [data-name]', { hasText: /^Lane two$/ }).waitFor());
      const two = await other.page.evaluate(() => window.glowstack.v());
      await within(p, 'this screen holds the state with Lane two', p.waitForFunction((v) => window.glowstack.v() >= v, two));
      await within(p, 'no landing pending', p.locator('[data-tree][data-landing=""]').waitFor());
      assert.deepEqual(await where(), { value: 'Third', name: null }, 'the keyboard stays in the draft begun meanwhile');
      await p.locator('[data-editor-dock]').getByRole('button', { name: 'Cancel' }).click();
      await within(p, 'Lane two here', p.locator('[data-tree] [data-name]', { hasText: /^Lane two$/ }).waitFor());
      assert.ok(!(await chosen()).includes('Lane two'), 'the saved group is not chosen over it');
      // Tidy: the two groups go, so later tests read the groups as they were.
      for (const name of ['Race lane', 'Lane two']) {
        await other.page.getByRole('button', { name: `What to do with ${name}`, exact: true }).click();
        await other.page.getByRole('menuitem', { name: /^Delete/ }).click();
        await other.page.getByRole('group', { name: `Delete ${name}`, exact: true }).getByRole('button', { name: 'Delete group', exact: true }).click();
        await within(other.page, `${name} deleted`, other.page.getByRole('button', { name, exact: true }).waitFor({ state: 'detached' }));
      }
      assert.deepEqual(first.errors, []);
      assert.deepEqual(other.errors, []);
    } finally {
      if (held) await held.stop();
      await first.ctx.close();
      await other.ctx.close();
    }
  });

  // FX5c, WR40: with no location, the Now line never crosses a control or a word that is not on a plate: in the flags'
  // line it is behind the offer, which stands on its plate, and the Now flag is never drawn over the offer. Read at an
  // hour that puts the Now line under the offer's button and at one that does not, each at 100% text and again with
  // the text made 130% on the page already drawn (the state the reviewer's crossing is in: a layout kept from the old
  // sizes drew the Now flag over the offer): down the line's x across the flags' line, wherever the line is drawn on
  // top nothing of the offer is under it; across the button's box what is drawn is the button; the Now flag's box
  // and the offer's do not meet; the offer is inside the flags' line. (States held: no location, the page's now
  // pinned at those two hours, 1440 px, 100% and 130% text; not held: a location set, where the offer is gone; other
  // widths and every other hour, which the sweep under slices/WP18/fx5c read once, by hand.)
  test('FX5c, WR40: the Now line never crosses the offer to set where the house is', { skip }, async () => {
    const small = await startGlowstack(join(ROOT, 'examples/fictional'));
    try {
      // Where the offer's button is, as a fraction of the day's line, and the night's length: read at 6 pm, when the
      // offer has no room beside Now's flag and goes down a row at its own place (layFlags), where it stays later on.
      const probe = await open(DESK, 'workshop/schedule#now=from+360', { server: small });
      let under;
      try {
        const { page } = probe;
        const offer = page.locator('[data-no-location]');
        await within(page, 'the offer', offer.getByRole('button', { name: 'Set where the house is' }).waitFor());
        const date = await page.locator('[data-page]').getAttribute('data-page');
        const night = await within(page, 'the night read', fetch(`${small.url}/api/ui/v1/schedule/night?date=${date}`).then((r) => r.json()));
        const length = (Date.parse(night.to) - Date.parse(night.from)) / 60_000;
        // The line's place on its grid: past the names' column, by the fraction of the night (DeskSchedule.module.css).
        const at = await within(page, 'where the button is', page.evaluate(() => {
          const line = document.querySelector('[class*="nowLine"]');
          const grid = line.parentElement.getBoundingClientRect();
          const names = parseFloat(getComputedStyle(line.parentElement).getPropertyValue('--names'));
          const b = document.querySelector('[data-no-location] button').getBoundingClientRect();
          return (b.left + b.width / 2 - grid.left - names) / (grid.width - names);
        }));
        under = Math.round(at * length);
      } finally {
        await probe.ctx.close();
      }
      const crossings = (page, what) => within(page, what, page.evaluate(() => {
        const line = document.querySelector('[class*="nowLine"]');
        const offer = document.querySelector('[data-no-location]');
        const button = offer?.querySelector('button');
        const now = document.querySelector('[data-now]');
        const flagsBox = document.querySelector('[data-flag-rows]');
        if (!line || !offer || !button || !now || !flagsBox) return { missing: true };
        const flags = flagsBox.getBoundingClientRect();
        const x = line.getBoundingClientRect().left + 1;
        const [b, o, n] = [button, offer, now].map((e) => e.getBoundingClientRect());
        const across = [];
        for (let y = Math.ceil(flags.top); y < flags.bottom; y += 2) {
          const stack = document.elementsFromPoint(x, y);
          if (stack[0] === line && stack.slice(1).some((e) => offer.contains(e))) across.push(Math.round(y - flags.top));
        }
        const onButton = [];
        if (x >= b.left && x <= b.right) {
          for (let y = Math.ceil(b.top) + 1; y < b.bottom - 1; y += 2) {
            const top = document.elementFromPoint(x, y);
            if (!top || !button.contains(top)) onButton.push(`${(top?.getAttribute('class') ?? top?.tagName ?? '').slice(0, 40)} at ${Math.round(y - b.top)} px`);
          }
        }
        return {
          inButton: x >= b.left && x <= b.right,
          across, onButton: [...new Set(onButton.map((w) => w.replace(/ at \d+ px$/, '')))],
          nowOverOffer: n.left < o.right && n.right > o.left && n.top < o.bottom && n.bottom > o.top,
          offerOut: o.top < flags.top - 0.5 || o.bottom > flags.bottom + 0.5,
        };
      }));
      // Laid out from the flags' sizes as they are now: each flag's width is the one its layout was made with
      // (data-laid, DeskSchedule's Flags), so what is read is the layout of these sizes, never an earlier one.
      const laid = (page, what) => within(page, what, page.waitForFunction(() => {
        const box = document.querySelector('[data-flag-rows]');
        const used = box?.getAttribute('data-laid');
        if (!box || !used) return false;
        const widths = new Map(JSON.parse(used));
        return [...box.querySelectorAll('[data-flag]')].every((f) => widths.get(f.getAttribute('data-flag')) === f.offsetWidth);
      }));
      for (const [name, minutes] of [['under the offer', under], ['clear of the offer', 60]]) {
        const desk = await open(DESK, `workshop/schedule#now=from+${minutes}`, { server: small });
        try {
          const { page } = desk;
          await within(page, `${name}: the Now flag`, page.locator('[data-now]').waitFor());
          await within(page, `${name}: the offer`, page.locator('[data-no-location] button').waitFor());
          for (const size of ['100%', '130%']) {
            if (size !== '100%') await within(page, `the text made ${size}`, page.evaluate((z) => (document.documentElement.style.fontSize = z), size));
            await laid(page, `${name}, ${size} text: the flags laid out at their sizes`);
            const read = await crossings(page, `${name}, ${size} text: what is drawn down the line`);
            const what = `${name} (from+${minutes}), ${size} text: ${JSON.stringify(read)}`;
            assert.ok(!read.missing, what);
            if (name === 'under the offer' && size === '100%') assert.ok(read.inButton, `the Now line's x is in the button's box: ${what}`);
            assert.deepEqual(read.across, [], `the line drawn over the offer: ${what}`);
            assert.deepEqual(read.onButton, [], `what is drawn across the button at the line's x is the button: ${what}`);
            assert.equal(read.nowOverOffer, false, `the Now flag over the offer: ${what}`);
            assert.equal(read.offerOut, false, `the offer inside the flags' line: ${what}`);
          }
          assert.deepEqual(desk.errors, []);
        } finally {
          await desk.ctx.close();
        }
      }
    } finally {
      await small.stop();
    }
  });

  // FX5c, WR21, on a clock the test sets (review 1, M1): the server's one clock (startGlowstack's clock, --clock-at,
  // only with --loopback) on the large site (Europe/Amsterdam), and the page not pinned (#now=server is no pin): it
  // reads the server's time from its pongs, so what it says is the server's real inside. Nothing depends on when the
  // test runs. An 11 am to 1 pm look saved at 11:30 am on Nov 10: its row is chosen and in view; the list says when it
  // first runs; the panel says why it is not on, once, and where a look is put on now; Go to steps to the page of its
  // first run (Nov 10's, from Nov 9's: the local calendar's rule); no control on the page is warm. Then the clock moves
  // to 12:15 pm (review 1, M3): the page that holds now is the first run's, where its bar is ringed, and the reason is
  // still said; at 1:05 pm, past its hours, it is not. Then, across the clock change (review 1, M2), a 12:30 pm start
  // saved at 12:45 pm on Mar 28: Go to steps to Sun, Mar 29, where its bar is. (States held: those; not held: a look
  // switched back on inside its hours, which the status table holds; 1024 px.)
  test('FX5c, WR21: a timed look saved inside its own hours says why it is not on and steps to its first run', { skip }, async () => {
    const saveInside = async (page, from, until) => {
      await within(page, 'the Schedule', page.getByRole('button', { name: 'Add a timed look' }).first().waitFor());
      await page.getByRole('button', { name: 'Add a timed look' }).first().click();
      const ed = page.locator('[data-timed-editor=":new"]');
      await within(page, 'a new timed look', ed.waitFor());
      const looks = await within(page, 'the looks offered', ed.getByRole('combobox', { name: /^Look/ }).locator('option').evaluateAll((os) => os.map((o) => o.value).filter(Boolean)));
      await ed.getByRole('combobox', { name: /^Look/ }).selectOption(looks[0]);
      await ed.getByLabel('Starts').selectOption('at');
      await ed.getByRole('textbox', { name: 'Start time' }).fill(from);
      await ed.getByRole('textbox', { name: 'Start time' }).press('Tab');
      await ed.getByLabel('Ends').selectOption('at');
      await ed.getByRole('textbox', { name: 'Until' }).fill(until);
      await ed.getByRole('textbox', { name: 'Until' }).press('Tab');
      await within(page, 'its check answered', page.locator('[data-timed-editor=":new"][data-checked="yes"]').waitFor());
      await within(page, 'the page at its top', page.evaluate(() => window.scrollTo(0, 0)));
      await ed.getByRole('button', { name: 'Save' }).click();
      const saved = page.locator('[data-timed-editor]:not([data-timed-editor=":new"])');
      await within(page, 'the saved look’s panel', saved.getByRole('button', { name: 'Remove' }).waitFor());
      return { saved, id: await saved.getAttribute('data-timed-editor') };
    };
    const why = 'Saved or switched on after its 11:00 am start, so it first runs at the next one.';
    const gs = await startGlowstack(undefined, { fakes: true, clock: '2026-11-10T10:30:00Z' }); // 11:30 am in the site's zone
    try {
      const desk = await open(DESK, 'workshop/schedule#now=server', { server: gs });
      try {
        const { page } = desk;
        await within(page, 'the page that holds 11:30 am on Nov 10', page.locator('[data-page="2026-11-09"]').waitFor());
        const { saved, id } = await saveInside(page, '11:00', '13:00');
        const row = page.locator(`[data-timed="${id}"]`);
        await within(page, 'its row', row.waitFor());
        assert.equal(await row.locator('[aria-pressed]').first().getAttribute('aria-pressed'), 'true', 'its row is the chosen one');
        await within(page, 'its row in view', page.waitForFunction((sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); return !!r && r.top >= 0 && r.bottom <= window.innerHeight; }, `[data-timed="${id}"]`));
        // The list: when it first runs, short. The panel: the same, and why, once; where a look is put on now.
        const status = row.locator('[data-status]');
        assert.equal(await status.innerText(), 'First runs Wed at 11:00 am');
        assert.equal(await status.getAttribute('data-at'), '2026-11-11T10:00:00Z', 'its first run is the next day’s start');
        assert.equal(await saved.locator('[data-panel-words]').innerText(), 'First runs Wed at 11:00 am');
        assert.equal(await saved.locator('[data-panel-status]').getByText(why).count(), 1, 'why, once, in the panel');
        assert.equal((await saved.innerText()).split('Saved or switched on').length, 2, 'said once');
        assert.equal(await saved.locator('[data-put-on-now]').innerText(), 'A look is put on now, for a time, from the studio or the phone.');
        assert.equal(await page.locator('main button[class*="_primary_"]').count(), 0, 'no control on the page is warm');
        // Go to: Nov 10's page (its 11 am is before noon), where its bar is the chosen one, with its ring.
        await saved.getByRole('button', { name: 'Go to Tue, Nov 10' }).click();
        await within(page, 'the page of its first run', page.locator('[data-page="2026-11-10"]').waitFor());
        const bar = page.locator(`[data-bar="${id}"]`);
        await within(page, 'its bar there', bar.waitFor());
        assert.equal(await bar.getAttribute('aria-pressed'), 'true', 'its bar is the chosen one');
        assert.notEqual(await within(page, 'its bar’s ring read', bar.evaluate((e) => getComputedStyle(e).boxShadow)), 'none', 'its bar has the ring');
        assert.equal(await saved.getByRole('button', { name: /^Go to / }).count(), 0, 'on its page, no step');
        // 12:15 pm: still inside its hours, on the page that holds now (begun at noon, after the save): still said.
        await within(page, 'the clock at 12:15 pm', gs.setClock('2026-11-10T11:15:00Z'));
        await within(page, 'the page’s time at 12:15 pm', page.waitForFunction(() => /^Now 12:1\d pm$/.test(document.querySelector('[data-now]')?.textContent ?? '')));
        assert.equal(await saved.locator('[data-panel-status]').getByText(why).count(), 1, 'after noon, why is still said');
        assert.equal(await saved.locator('[data-put-on-now]').count(), 1);
        assert.equal(await status.innerText(), 'First runs Wed at 11:00 am');
        // 1:05 pm: past its hours, nothing to explain.
        await within(page, 'the clock at 1:05 pm', gs.setClock('2026-11-10T12:05:00Z'));
        await within(page, 'the reason gone past its hours', page.waitForFunction((w) => !document.querySelector('[data-panel-status]')?.textContent?.includes(w), why));
        assert.equal(await saved.locator('[data-put-on-now]').count(), 0);
        assert.deepEqual(desk.errors, []);
      } finally {
        await desk.ctx.close();
      }
    } finally {
      await gs.stop();
    }
    // Across the clock change: 12:45 pm on Mar 28 (CET); its next start, 12:30 pm on Mar 29 (CEST), is Mar 29's page.
    const spring = await startGlowstack(undefined, { fakes: true, clock: '2026-03-28T11:45:00Z' });
    try {
      const desk = await open(DESK, 'workshop/schedule#now=server', { server: spring });
      try {
        const { page } = desk;
        await within(page, 'the page that holds 12:45 pm on Mar 28', page.locator('[data-page="2026-03-28"]').waitFor());
        const { saved, id } = await saveInside(page, '12:30', '14:00');
        assert.equal(await page.locator(`[data-timed="${id}"] [data-status]`).getAttribute('data-at'), '2026-03-29T10:30:00Z', 'its next start, 23 hours on');
        await saved.getByRole('button', { name: 'Go to Sun, Mar 29' }).click();
        await within(page, 'Mar 29’s page', page.locator('[data-page="2026-03-29"]').waitFor());
        await within(page, 'its bar there', page.locator(`[data-bar="${id}"][aria-pressed="true"]`).waitFor());
        assert.deepEqual(desk.errors, []);
      } finally {
        await desk.ctx.close();
      }
    } finally {
      await spring.stop();
    }
  });
});
