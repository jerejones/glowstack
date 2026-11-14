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
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chrome, commandAnswer, glowctlBin, goto, holdAnswer, paused, playwright, ROOT, startGlowstack, within } from './harness.mjs';
import { ROUTES } from '../src/app/routes.ts';
import { fixedNowOf } from './sweep/sweep.mjs';
import { REORDER } from '../src/workshop/places.ts';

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
      await page.getByRole('menuitem', { name: 'Rename' }).click();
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
      await sunset.getByRole('button', { name: 'Save' }).click();
      const facts = page.locator('[data-panel-status]');
      await within(page, 'the waiting timed look’s panel', facts.filter({ hasText: 'Waiting: no location' }).waitFor());
      assert.match(await facts.innerText(), /^What it is doing\nWaiting: no location/);
      const offer = page.locator('[data-no-location]');
      await within(page, 'the offer to set where the house is', offer.waitFor());
      assert.match(await offer.innerText(), /^Set where the house is, to use sunset\n?Set where the house is$/);
      assert.equal(await page.locator('[data-sunset]').count(), 0, 'no sunset line without a location');
      await offer.getByRole('button', { name: 'Set where the house is' }).click();
      const form = page.locator('[data-locate]');
      await form.getByLabel('Degrees north').fill('52');
      await form.getByLabel('Degrees east').fill('5');
      await form.getByLabel('Time zone').fill('Europe/Amsterdam');
      await form.getByRole('button', { name: 'Save' }).click();
      await within(page, 'the sunset flag, once the house is located', page.locator('[data-sunset]').waitFor());
      assert.equal(await offer.count(), 0, 'the offer is gone');
      assert.deepEqual(desk.errors, []);
    } finally {
      await desk.ctx.close();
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
    const h = page.viewportSize()?.height ?? 900;
    let g = await page.locator(`[data-grip="${id}"]`).boundingBox();
    if (g.y < 0 || g.y + g.height > h) {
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
        const onto = before.find((g) => g !== id);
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
      await page.route(SITE, hold);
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
      await page.unroute(SITE, hold);
      for (const f of held.splice(2)) await f();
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
      await move('a zone moved elsewhere', { place: zones[1], before: zones[0] });
      assert.deepEqual(await focused().then(({ label, row }) => ({ label, row })), { label: button, row: zoneRow }, 'the same button of the same row');

      // A group row's menu button, across the groups reordered elsewhere (their own list remounted too).
      const gButton = (await page.locator(`[data-move-list] > [data-move-row="groups"][data-place="${groups[1]}"] [aria-label^="What to do with "]`).first().getAttribute('aria-label'));
      await page.locator(`[data-move-list] > [data-move-row="groups"][data-place="${groups[1]}"]`).getByRole('button', { name: gButton, exact: true }).first().focus();
      const groupRow = (await focused()).row;
      await move('the groups reordered elsewhere', { place: groups[1], before: groups[0] });
      assert.deepEqual(await focused().then(({ label, row }) => ({ label, row })), { label: gButton, row: groupRow }, 'the same button of the same group row');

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
      await move('a zone moved back elsewhere', { place: zones[0], before: zones[1] });
      assert.deepEqual(await focused().then(({ editor, tag, value, caret }) => ({ editor, tag, value, caret })), { editor: group.id, tag: 'INPUT', value: 'Way in, typed', caret: [3, 3] }, 'the Name field keeps the keyboard, its text and its caret');
      await editor.getByRole('button', { name: 'Cancel' }).click();

      // Focus outside the tree: never taken.
      const outside = page.getByRole('link', { name: 'Schedule' }).first();
      await outside.focus();
      await move('the groups put back elsewhere', { place: groups[0], before: groups[1] });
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
});
