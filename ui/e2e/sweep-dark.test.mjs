// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The sweep's second pass (sweep.test.mjs is the first), on a dark house
// (every dimmer, the whole house's too, at 0%, as scripts/dev.sh --dark):
// the try-on routes, among them a try-on on the whole house, whose amber
// line names every dimmer. Its own server, so it runs beside the first.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { listRoutes } from '../tools/routes.ts';
import { busy, chrome, commandAnswer, glowctlBin, playwright, startGlowstack, goto, within } from './harness.mjs';
import { appExpect } from './sweep/app.mjs';
import { NO_BOOT, findings, report, sweep } from './sweep/sweep.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

let gs, browser;
before(async () => {
  if (skip) return;
  gs = await startGlowstack();
  busy(gs.url);
  browser = await chrome(pw);
});
after(async () => {
  await browser?.close();
  await gs?.stop();
});

test('on a dark house, the try-on routes pass the sweep, the amber line with every dimmer among them', { skip, timeout: 15 * 60_000 }, async () => {
  const ctl = (...args) => execFileSync(glowctlBin(), ['--server', gs.url, ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
  const site = await (await fetch(gs.url + '/api/ui/v1/site')).json();
  ctl('bri', '0');
  for (const z of site.zones) ctl('bri', z.id, '0');
  try {
    const routes = (await listRoutes(gs.url)).filter((r) => /\/try\?/.test(r));
    const all = routes.find((r) => r.includes('on=' + encodeURIComponent(site.everything)));
    assert.ok(all, `a try-on on the whole house is among the routes (${routes.join(', ')})`);
    // The state is there: the amber line lists every dimmer, the whole house's with the zones'.
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const page = await ctx.newPage();
      await goto(page, gs.url + all, { waitUntil: 'load' });
      await page.locator('[data-dark] li').nth(site.zones.length).waitFor({ timeout: 20_000 });
      assert.equal(await page.locator('[data-dark] li').count(), site.zones.length + 1, 'every dimmer is named under the raise');
    } finally {
      await ctx.close();
    }
    const result = await sweep(browser, gs.url, routes, { boots: NO_BOOT, expect: appExpect(site) }); // sweep.mjs, BOOT: why none
    const text = report(result);
    console.log(text);
    assert.equal(findings(result).length, 0, '\n' + text);
  } finally {
    ctl('bri', '1');
    for (const z of site.zones) ctl('bri', z.id, '1');
  }
});

// A button's change of state is instant, fill and words together (kit/Button.module.css): forced, on a dark house at
// 390 px, the try-on's seed answer held (Put on and Raise drawn disabled) and then let go. Every frame from the hold
// through 600 ms after both are enabled again, each control's words read against its own fill: never under 4.5 to 1
// (with the fill fading under words that did not, the worst frame read 1.00 to 1). Then, at a desk, pointer-over still
// eases in and out (review of FX1b, S2): the fill's own transition is gone, the overlay's is its opacity, and a frame
// after the pointer leaves the overlay is part-way out, not gone at once.
test("a held try-on's Put on and Raise read on their fill at every frame as the hold ends; pointer-over eases both ways", { skip, timeout: 3 * 60_000 }, async () => {
  const ctl = (...args) => execFileSync(glowctlBin(), ['--server', gs.url, ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
  const site = await (await fetch(gs.url + '/api/ui/v1/site')).json();
  ctl('bri', '0');
  for (const z of site.zones) ctl('bri', z.id, '0');
  try {
    const route = (await listRoutes(gs.url)).find((r) => r.includes('/try?') && r.includes('on=' + encodeURIComponent(site.everything)));
    assert.ok(route, 'a try-on on the whole house is among the routes');
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'no-preference' });
    try {
      const page = await ctx.newPage();
      const held = await commandAnswer(page, 'tryon.start', { hold: true });
      await goto(page, gs.url + route, { waitUntil: 'load' });
      await held.arrived;
      const disabled = (name) => page.getByRole('button', { name }).first().and(page.locator('[data-disabled]'));
      await within(page, 'Put on and Raise drawn disabled while the seed is held', Promise.all([disabled(/^Put (all \d+ )?on/).waitFor({ timeout: 0 }), disabled(/^Raise/).waitFor({ timeout: 0 })]));
      // The recorder, in the page, every frame: each control's state, and its words against its fill as computed then.
      await page.evaluate(() => {
        const lum = (c) => {
          const [r, g, b] = c.match(/[\d.]+/g).slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
        const rec = { frames: 0, worst: {}, states: {}, done: false };
        window.__buttonRead = rec;
        let enabledAt = null;
        const frame = () => {
          rec.frames++;
          const controls = [...document.querySelectorAll('button')].filter((b) => /^(Raise|Put )/.test(b.textContent.trim()));
          for (const b of controls) {
            const k = b.textContent.trim().split(' ')[0];
            const c = getComputedStyle(b);
            const r = ratio(c.backgroundColor, getComputedStyle(b.querySelector('span') ?? b).color);
            const st = b.hasAttribute('data-disabled') ? 'disabled' : 'enabled';
            rec.states[k] = [...new Set([...(rec.states[k] ?? []), st])];
            if (!(k in rec.worst) || r < rec.worst[k].ratio) rec.worst[k] = { ratio: Math.round(r * 100) / 100, state: st, bg: c.backgroundColor };
          }
          const allOn = controls.length >= 2 && controls.every((b) => !b.hasAttribute('data-disabled'));
          if (allOn && enabledAt === null) enabledAt = performance.now();
          if (enabledAt !== null && performance.now() - enabledAt > 600) rec.done = true;
          else requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      });
      await held.release();
      await within(page, 'the recorder through 600 ms after both are enabled', page.waitForFunction(() => window.__buttonRead?.done, null, { timeout: 0 }));
      const read = await page.evaluate(() => window.__buttonRead);
      console.log('every frame, worst words-on-fill:', JSON.stringify(read));
      assert.deepEqual([read.states.Put?.sort(), read.states.Raise?.sort()], [['disabled', 'enabled'], ['disabled', 'enabled']], 'both read held and released');
      for (const k of ['Put', 'Raise']) assert.ok(read.worst[k].ratio >= 4.5, `${k}'s words read on its fill at every frame: worst ${JSON.stringify(read.worst[k])}`);
    } finally {
      await ctx.close();
    }
    // Pointer-over eases in and out, at a desk.
    const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' });
    try {
      const page = await desk.newPage();
      await goto(page, gs.url + '/v2/kit', { waitUntil: 'load' });
      const b = page.locator('button:not([data-disabled])').filter({ hasText: /\S/ }).first();
      await within(page, 'a button on /kit', b.waitFor({ timeout: 0 }));
      const css = await b.evaluate((e) => ({ own: getComputedStyle(e).transitionProperty, over: getComputedStyle(e, '::before').transitionProperty }));
      assert.ok(!/background/.test(css.own) && !/color/.test(css.own.replace('box-shadow', '')), `the button's own fill and words never fade: ${css.own}`);
      assert.equal(css.over, 'opacity', "pointer-over's fill fades by its opacity");
      await b.hover();
      await within(page, 'pointer-over shown in full', page.waitForFunction((e) => getComputedStyle(e, '::before').opacity === '1', await b.elementHandle(), { timeout: 0 }));
      // In the page, every frame for 300 ms after the pointer leaves (the real one, which React Aria hears): whether the
      // button is still pointer-over, and the overlay's opacity. Once it is not, the overlay fades out: some frame then
      // holds it part-way, where a snap would go from 1 to 0.
      await b.evaluate((e) => {
        window.__leaving = null;
        e.addEventListener('pointerout', () => {
          const t0 = performance.now();
          const seen = [];
          const f = () => {
            seen.push([e.hasAttribute('data-hovered'), Number(getComputedStyle(e, '::before').opacity)]);
            if (performance.now() - t0 < 300) requestAnimationFrame(f);
            else window.__leaving = seen;
          };
          requestAnimationFrame(f);
        }, { once: true });
      });
      await page.mouse.move(5, 5);
      const leaving = await within(page, 'the overlay read for 300 ms after the pointer left', page.waitForFunction(() => window.__leaving !== null, null, { timeout: 0 }).then(() => page.evaluate(() => window.__leaving)));
      const after = leaving.filter(([hovered]) => !hovered).map(([, o]) => o);
      assert.ok(after.length > 0 && after.at(-1) === 0, `pointer-over ends, its overlay gone at the end: ${JSON.stringify(leaving)}`);
      assert.ok(after.some((o) => o > 0 && o < 1), `as pointer-over ends its overlay fades out, part-way in some frame, not gone at once: ${JSON.stringify(leaving)}`);
    } finally {
      await desk.close();
    }
  } finally {
    ctl('bri', '1');
    for (const z of site.zones) ctl('bri', z.id, '1');
  }
});
