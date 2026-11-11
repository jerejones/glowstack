// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The controls kit at /kit (slice F6): every control a thumb can reach is
// 44 px or more at 390 px; outlines and slider tracks reach 3 to 1 against
// what they sit on; the first control that changes the lights is disabled
// with the gate's reason while the connection is lost and sends nothing
// when it comes back; buttons that share a line take widths from their
// words; the sheet takes focus and gives it back.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { chrome, playwright, socketSwitch, startGlowstack, stopClock, watch } from './harness.mjs';
import { still, watchKit } from './kitwalk.mjs';

// Its tests share the server and the browser, and nothing else: they run side by side, seven at once (each holds one or two of the server's sixteen screens).
describe('the controls kit', { concurrency: 7 }, () => {
  const pw = playwright();
  const skip = pw ? false : 'PLAYWRIGHT is not set';

  const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
  const DESK = { viewport: { width: 1440, height: 900 } };

  let gs, browser;
  before(async () => {
    if (skip) return;
    gs = await startGlowstack();
    browser = await chrome(pw);
  });
  after(async () => {
    await browser?.close();
    await gs?.stop();
  });

  // Each page's socket switch (harness socketSwitch): lose() and back() cut and restore its link.
  const links = new WeakMap();

  /**
   * open loads /kit with its socket under the test's hand, on Playwright's
   * clock. stopped: the clock stops once the page has loaded, for the tests
   * whose subject is a race with a timer (React Aria's delayed click, a
   * stepper's hold and its repeats): those timers then run only as the
   * test moves the clock (clock.runFor), so a busy machine can never
   * stretch a gesture past one of them. What the browser itself draws (a
   * scroll) is waited for with presented(). Elsewhere the clock runs, as
   * the page's frames (React Aria restores focus on one) need it to.
   */
  async function open(options, { stopped = false } = {}) {
    const ctx = await browser.newContext(options);
    await ctx.clock.install();
    await ctx.addInitScript(() => addEventListener('pointerdown', () => { window.__downs = (window.__downs ?? 0) + 1; }, true));
    const link = await socketSwitch(ctx);
    const page = await ctx.newPage();
    links.set(page, link);
    const seen = watch(page);
    await page.goto(gs.url + '/v2/kit', { waitUntil: 'load' });
    await page.locator('main h1').waitFor();
    await page.getByText('Loaded fonts, all from this server: Inter').waitFor();
    if (stopped) await stopClock(page);
    return { ctx, page, seen };
  }

  /** downs is how many pointers have gone down on the page; pressing(page, n) waits until it is past n: a touch reaches the page after CDP returns. */
  const downs = (page) => page.evaluate(() => window.__downs ?? 0);
  const pressing = (page, n) => page.waitForFunction((n) => (window.__downs ?? 0) > n, n);

  /**
   * presented waits until what the browser draws on its own has come to
   * rest: every scroll position on the page (a swipe's fling goes on after
   * the finger lifts) the same in three reads in a row. The browser's own
   * frames, not the page's clock, which may be stopped.
   */
  async function presented(page) {
    const at = () => page.evaluate(() => [document.scrollingElement, ...document.querySelectorAll('body *')].filter((e) => e.scrollTop || e.scrollLeft).map((e) => `${e.scrollTop},${e.scrollLeft}`).join('|'));
    let last = await at();
    for (let same = 0; same < 3; ) {
      await page.waitForTimeout(30);
      const now = await at();
      same = now === last ? same + 1 : 0;
      last = now;
    }
  }

  // What a thumb or a pointer can reach: the sweep's own list of controls.
  const CONTROLS = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=switch], [role=slider], [role=checkbox], [role=radio], [role=menuitem], [role=option], [role=link], [tabindex]:not([tabindex="-1"])';

  test('at 390 px every control on the page is 44 px or more, the whole page down', { skip }, async () => {
    const { ctx, page, seen } = await open(PHONE);
    try {
      const small = await page.evaluate((sel) => {
        const out = [];
        let n = 0;
        for (const e of document.querySelectorAll(sel)) {
          if (e.closest('dialog:not([open])')) continue;
          const r = e.getBoundingClientRect();
          if (r.width === 0 && r.height === 0) continue;
          n++;
          if (r.width < 43.5 || r.height < 43.5) out.push(`${e.tagName.toLowerCase()} "${(e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 30)}" ${Math.round(r.width)}×${Math.round(r.height)}`);
        }
        return { out, n };
      }, CONTROLS);
      assert.ok(small.n >= 30, `measured ${small.n} controls`);
      assert.deepEqual(small.out, []);
      assert.deepEqual(seen.errors, []);
    } finally {
      await ctx.close();
    }
  });

  // An outline a control is known by, and a slider's track, against the
  // surface under it: 3 to 1, computed from what the browser draws.
  test('outlines and tracks reach 3 to 1 against what they sit on', { skip }, async (t) => {
    for (const vp of [PHONE, DESK]) {
      await t.test(`${vp.viewport.width} px`, async () => {
        const { ctx, page } = await open(vp);
        try {
          const report = await page.evaluate(() => {
            const parse = (c) => {
              const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/.exec(c);
              return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] } : null;
            };
            const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
            const lum = (c) => {
              const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
              return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
            };
            const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
            // the opaque color behind an element, from its ancestors' backgrounds
            const behind = (el) => {
              const layers = [];
              for (let e = el; e; e = e.parentElement) {
                const c = parse(getComputedStyle(e).backgroundColor);
                if (c && c.a > 0) layers.push(c);
                if (c?.a === 1) break;
              }
              let out = parse(getComputedStyle(document.body).backgroundColor);
              for (const c of layers.reverse()) out = over(c, out);
              return out;
            };
            const out = [];
            // every enabled control known by its outline: the outline against the surface outside it. Such an
            // outline is an opaque token (--edge, --warn-line, --bad); a translucent border is a card's or a
            // tile's hairline on a filled control, which is known by its fill and words, not its edge
            // (Night Glass, "Edges and tracks").
            for (const e of document.querySelectorAll('main button:not([disabled]), main input:not([disabled]), main [role=switch]')) {
              const st = getComputedStyle(e);
              const edge = parse(st.borderTopColor);
              if (st.borderTopStyle === 'none' || parseFloat(st.borderTopWidth) === 0 || !edge || edge.a < 1) continue;
              if (e.dataset.demo === 'focus') continue; // the ring is the focus ring, measured as --focus
              const bg = behind(e.parentElement);
              out.push({ what: `${e.tagName.toLowerCase()} "${(e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 24)}"`, ratio: ratio(over(edge, bg), bg) });
            }
            // a slider's track, which a control marks with data-track: its color against the surface outside it
            const probe = document.createElement('span');
            document.body.append(probe);
            for (const e of document.querySelectorAll('main [data-track]')) {
              if (e.disabled) continue; // a disabled strip keeps only a hairline, as a disabled outline does
              probe.style.setProperty('color', getComputedStyle(e).getPropertyValue('--track-color').trim());
              const c = parse(getComputedStyle(probe).color);
              if (!c) continue;
              const bg = behind(e.parentElement);
              out.push({ what: `track ${e.dataset.track}`, ratio: ratio(over(c, bg), bg) });
            }
            probe.remove();
            return out;
          });
          assert.ok(report.some((r) => r.what.startsWith('track slider')) && report.some((r) => r.what.startsWith('track strip')), 'sliders and strips measured');
          assert.ok(report.length >= 6, `measured ${report.length} outlines and tracks`);
          const low = report.filter((r) => r.ratio < 3).map((r) => `${r.what}: ${r.ratio.toFixed(2)} to 1`);
          assert.deepEqual(low, []);
        } finally {
          await ctx.close();
        }
      });
    }
  });

  test('the first control that changes the lights: disabled with the gate\'s reason while lost, and nothing sent when it is back', { skip }, async () => {
    const { ctx, page } = await open(PHONE);
    try {
      await page.waitForLoadState('networkidle');
      const sent = [];
      page.on('request', (r) => {
        if (r.method() !== 'GET') sent.push(r.url());
      });
      const warm = page.getByRole('button', { name: 'Put on the house' }).first();
      assert.equal(await warm.isEnabled(), true, 'live while connected');
      assert.equal(await page.getByRole('status').filter({ hasText: 'Reconnecting' }).count(), 0, '/kit has no reconnecting bar');

      await lose(page);
      assert.equal(await warm.isDisabled(), true, 'disabled while lost');
      const why = await warm.getAttribute('aria-describedby');
      assert.ok(why, 'the reason is linked to the button');
      assert.match(await page.locator(`[id="${why}"]`).innerText(), /Reconnecting to Glowstack…/);
      await warm.click({ force: true }).catch(() => {});
      await warm.press('Enter').catch(() => {});

      const link = links.get(page);
      const said = link.sent.length;
      await back(page);
      await page.clock.runFor(300);
      assert.equal(await warm.isEnabled(), true, 'live again');
      assert.equal(await warm.getAttribute('aria-describedby'), null, 'no reason left under it');
      await page.getByText('The warm buttons on this page change nothing').waitFor();
      // On the way back the page asks for its session and says what it watches (shells.test.mjs); nothing else.
      assert.deepEqual(sent.filter((u) => !u.endsWith('/api/ui/v1/sessions')), [], 'nothing was sent');
      assert.deepEqual([...new Set(link.sent.slice(said).map((m) => m.type))].filter((t) => !['watch', 'ack', 'ping'].includes(t)), [], 'nothing on the socket either');
    } finally {
      await ctx.close();
    }
  });

  test('three buttons on one line at 390 px take unequal widths from their words, none touching its edge', { skip }, async () => {
    const { ctx, page } = await open(PHONE);
    try {
      const boxes = await Promise.all(['Skip', 'Strip ends early', 'Can’t see it'].map(async (name) => {
        const b = page.getByRole('button', { name, exact: true });
        const box = await b.boundingBox();
        const words = await b.locator('span').last().boundingBox();
        return { name, box, inset: Math.min(words.x - box.x, box.x + box.width - (words.x + words.width)) };
      }));
      assert.equal(new Set(boxes.map((b) => Math.round(b.box.y))).size, 1, 'one line');
      assert.equal(new Set(boxes.map((b) => Math.round(b.box.width))).size, 3, 'three widths');
      for (const b of boxes) assert.ok(b.inset >= 12, `${b.name}: ${b.inset} px from its edge`);
    } finally {
      await ctx.close();
    }
  });

  test('the sheet takes focus on its title and gives it back to its opener', { skip }, async () => {
    const { ctx, page } = await open({ ...DESK });
    try {
      const opener = page.getByRole('button', { name: 'Open a sheet' });
      await opener.focus();
      await page.keyboard.press('Enter');
      const sheet = page.locator('dialog[open]');
      await sheet.waitFor();
      assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'A sheet');
      await page.keyboard.press('Escape');
      await sheet.waitFor({ state: 'detached' });
      assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Open a sheet');
    } finally {
      await ctx.close();
    }
  });

  test('a slider is a native range: the keys step it, it reports, and its ring is the painted part\'s, not the row\'s', { skip }, async (t) => {
    for (const vp of [PHONE, DESK]) {
      await t.test(`${vp.viewport.width} px`, async () => {
        const { ctx, page } = await open(vp);
        try {
          const strip = page.getByRole('slider', { name: 'Brightness of Plum dusk' });
          await strip.focus();
          await page.keyboard.press('ArrowLeft');
          assert.equal(await strip.inputValue(), '79');
          assert.equal(await strip.getAttribute('aria-valuetext'), '79 percent, held back by the power supply');
          await page.getByText('Let go at 79%.').waitFor(); // the change event: a key's step is a whole change
          await page.keyboard.press('End');
          assert.equal(await strip.inputValue(), '100');
          const speed = page.getByRole('slider', { name: 'Speed' });
          await speed.focus();
          await page.keyboard.press('Home');
          assert.equal(await speed.getAttribute('aria-valuetext'), '2 meters a second, toward the gate');
          // the ring: an outline on the input itself (what the review's measure.js reads), drawn 3 px
          // outside the painted part, which is inset from the row by the same amount on every side
          for (const name of ['Speed', 'Brightness of Plum dusk', 'Brightness of Hearth glow']) {
            const el = page.getByRole('slider', { name }).first();
            await el.focus();
            await page.keyboard.press('Shift+Tab');
            await page.keyboard.press('Tab');
            const ring = await el.evaluate((e) => {
              const st = getComputedStyle(e);
              return { style: st.outlineStyle, offset: parseFloat(st.outlineOffset), pad: parseFloat(st.paddingLeft), h: e.getBoundingClientRect().height, focused: document.activeElement === e };
            });
            assert.ok(ring.focused, `${name} has focus`);
            assert.equal(ring.style, 'solid', `${name} shows its ring`);
            assert.equal(ring.offset, 3 - ring.pad, `${name}: 3 px outside the painted part`);
            assert.ok(ring.h >= (vp === PHONE ? 44 : 24), `${name}: the row is ${ring.h} px`);
          }
        } finally {
          await ctx.close();
        }
      });
    }
  });

  test('a switch is a button with role="switch" that says whether it is on, and Space flips it', { skip }, async () => {
    const { ctx, page } = await open(DESK);
    try {
      const sw = page.getByRole('switch', { name: 'Bounces at the ends' }).first();
      assert.equal(await sw.evaluate((e) => e.tagName), 'BUTTON');
      assert.equal(await sw.getAttribute('aria-checked'), 'false');
      await sw.focus();
      await page.keyboard.press('Space');
      assert.equal(await sw.getAttribute('aria-checked'), 'true');
      // the ring is 3 px outside the drawn switch, which is 6 px in from the box
      const ring = await sw.evaluate((e) => [getComputedStyle(e).outlineStyle, parseFloat(getComputedStyle(e).outlineOffset)]);
      assert.deepEqual(ring, ['solid', -3]);
      const off = page.getByRole('switch', { name: 'Bounces at the ends' }).nth(4);
      assert.equal(await off.isDisabled(), true);
      assert.match(await page.locator(`[id="${await off.getAttribute('aria-describedby')}"]`).innerText(), /This pattern does not bounce/);
    } finally {
      await ctx.close();
    }
  });

  test('chosen and focused look different side by side, and both show at once', { skip }, async () => {
    const { ctx, page } = await open(DESK);
    try {
      // the chip cell "Chosen, beside focused": a chosen chip and a focused one
      const look = (loc) => loc.evaluate((e) => {
        const st = getComputedStyle(e);
        return { fill: st.backgroundColor, ring: st.outlineStyle !== 'none' && parseFloat(st.outlineWidth) > 0, check: !!e.querySelector('svg') };
      });
      const calm = page.locator('[data-demo="focus"]', { hasText: 'Calm' }).first();
      // each chip sits in its guard's wrapper (control.tsx), so its neighbor is the wrapper's
      const chosen = await look(calm.locator('xpath=../preceding-sibling::*[1]').locator('button'));
      const focused = await look(calm);
      assert.equal(chosen.check, true, 'chosen has a check');
      assert.equal(chosen.ring, false, 'chosen has no ring');
      assert.equal(focused.check, false, 'focused has no check');
      assert.equal(focused.ring, true, 'focused has the ring');
      assert.notEqual(chosen.fill, focused.fill, 'chosen is a fill; focus is not');
      // both at once: the chosen segment that is focused keeps its fill and check, and has the ring
      const both = await look(page.locator('[data-demo="focus"][data-selected]').first());
      assert.deepEqual([both.check, both.ring], [true, true]);
      assert.equal(both.fill, chosen.fill);
    } finally {
      await ctx.close();
    }
  });

  test('a menu, a tip and a question each open from the keyboard and give focus back', { skip }, async () => {
    const { ctx, page } = await open(DESK);
    try {
      const more = page.getByRole('button', { name: 'More for Hearth glow' });
      await more.focus();
      await page.keyboard.press('Enter');
      const menu = page.getByRole('menu', { name: 'More for Hearth glow' });
      await menu.waitFor();
      const off = page.getByRole('menuitem', { name: /Take off/ });
      assert.equal(await off.getAttribute('aria-disabled'), 'true', 'an action that cannot be done now is disabled');
      assert.match(await off.innerText(), /Nothing is on here/, 'and says why');
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'detached' });
      await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'More for Hearth glow', null, { timeout: 2000 });

      await page.keyboard.press('Tab'); // to the button with a tip
      const tip = page.getByRole('tooltip');
      await tip.waitFor();
      assert.equal(await tip.innerText(), 'Lanterns drifting past the far cart gate');

      const restore = page.getByRole('button', { name: 'Restore original' });
      await restore.focus();
      await page.keyboard.press('Enter');
      const dialog = page.getByRole('dialog', { name: 'Restore the original?' });
      await dialog.waitFor();
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
      await page.waitForFunction(() => document.activeElement?.textContent === 'Restore original', null, { timeout: 2000 });
    } finally {
      await ctx.close();
    }
  });

  test('the kinds of setting: travels and swatches are one choice each, the stepper stops at its least and says why', { skip }, async () => {
    const { ctx, page } = await open(PHONE);
    try {
      const travels = page.getByRole('radiogroup', { name: 'Travels' }).first();
      assert.equal(await travels.getByRole('radio').count(), 6, 'six ways to travel');
      await travels.getByRole('radio', { name: 'Ripple' }).click();
      assert.equal(await travels.getByRole('radio', { name: 'Ripple' }).getAttribute('aria-checked'), 'true');
      const colors = page.getByRole('radiogroup', { name: 'Color' }).first();
      await colors.getByRole('radio', { name: 'Warm white, with the white LED' }).click();
      await page.locator('p', { hasText: /^Warm white\s*W$/ }).waitFor(); // the name, and the W beside it
      // the swatches and the wheel fit one line at 390 px
      const tops = await colors.locator('xpath=..').locator('button').evaluateAll((bs) => new Set(bs.map((b) => Math.round(b.getBoundingClientRect().top))).size);
      assert.equal(tops, 1, 'one line of swatches');
      const less = page.getByRole('button', { name: /^One less: 17 lights/ });
      await less.click();
      await page.getByRole('group', { name: 'Band width', exact: true }).getByRole('button', { name: '17 lights. Type a number' }).waitFor();
      const atLeast = page.getByRole('group', { name: 'Band width, at its least' });
      assert.equal(await atLeast.getByRole('button', { name: /One less/ }).isDisabled(), true);
      assert.match(await page.locator(`[id="${await atLeast.getAttribute('aria-describedby')}"]`).innerText(), /A band is at least 1 light/);
      // length: the three units at once, and typing one in
      const units = page.getByRole('radiogroup', { name: 'Palette repeats every, typed in' });
      await units.getByRole('radio', { name: '10 ft' }).click();
      await units.locator("xpath=ancestor::div[contains(@class, 'length')][1]").getByRole('button', { name: 'Type it in feet' }).click(); // the live length's, not a specimen's
      const typed = page.getByRole('textbox', { name: 'Palette repeats every, in feet' });
      await typed.fill('20');
      await typed.press('Enter');
      await units.getByRole('radio', { name: '20 ft' }).waitFor();
      await units.getByRole('radio', { name: '6.1 m' }).waitFor();
    } finally {
      await ctx.close();
    }
  });

  // measure.js and the sweep stop after 60 Tab stops; /kit has more, so this
  // walks every one of them and checks each shows its ring (an outline on the
  // focused element, as measure.js reads it).
  test('every Tab stop on the whole page shows the warm ring', { skip }, async (t) => {
    for (const vp of [PHONE, DESK]) {
      await t.test(`${vp.viewport.width} px`, async () => {
        const { ctx, page } = await open(vp);
        try {
          const seen = new Set();
          const bare = [];
          for (let i = 0; i < 400; i++) {
            await page.keyboard.press('Tab');
            const f = await page.evaluate(() => {
              const e = document.activeElement;
              if (!e || e === document.body) return null;
              const st = getComputedStyle(e);
              const r = e.getBoundingClientRect();
              const key = e.tagName + '|' + (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 40) + '|' + Math.round(r.left + scrollX) + ',' + Math.round(r.top + scrollY);
              return { key, ring: st.outlineStyle !== 'none' && parseFloat(st.outlineWidth) >= 2 && st.outlineColor !== 'rgba(0, 0, 0, 0)', what: e.tagName.toLowerCase() + ' ' + key.split('|')[1] };
            });
            if (!f || seen.has(f.key)) break; // back at the top
            seen.add(f.key);
            if (!f.ring) bare.push(f.what);
          }
          assert.ok(seen.size > 60, `walked ${seen.size} Tab stops`);
          assert.deepEqual(bare, []);
        } finally {
          await ctx.close();
        }
      });
    }
  });

  // ---- Review 1 of F6 ----

  /** touches drives real touch events through the browser (CDP), as a finger would. */
  async function touches(page) {
    const cdp = await page.context().newCDPSession(page);
    const send = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    return {
      async swipe(x, y, dx, dy, steps = 10) {
        await send('touchStart', x, y);
        for (let i = 1; i <= steps; i++) await send('touchMove', x + (dx * i) / steps, y + (dy * i) / steps);
      },
      end: () => send('touchEnd'),
      async tap(x, y) {
        await send('touchStart', x, y);
        await send('touchEnd');
      },
    };
  }

  // Review 2, M1: the browser decides who owns a touch. Each gesture is a path of
  // cumulative offsets from touchdown, sent as real touch events; after it, either the
  // page scrolled and the value never moved, or the value moved and nothing scrolled.
  const GESTURES = [
    // [name, path, what must happen: 'scroll', 'drag', or 'one' (either, never both)]
    ['vertical', [[0, -20], [0, -60], [1, -100], [1, -140]], 'scroll'],
    ['horizontal', [[-20, 0], [-60, 1], [-100, 1], [-140, 2]], 'drag'],
    ['diagonal, mostly up', [[6, -20], [14, -60], [24, -100], [30, -140]], 'one'],
    ['diagonal, mostly sideways', [[-20, -6], [-50, -14], [-90, -22], [-120, -30]], 'one'],
    ['diagonal, the other way', [[20, 8], [50, 18], [90, 26], [120, 34]], 'one'],
    ['slow start, then up', [[1, 0], [2, 0], [3, -1], [4, -1], [5, -2], [6, -2], [6, -40], [6, -90], [6, -140]], 'scroll'],
    ['slow start, then sideways', [[0, 1], [1, 1], [1, 2], [2, 2], [2, 3], [-40, 3], [-90, 4], [-140, 4]], 'drag'],
    ['sideways first, then up (review 2)', [[9, -2], [10, -20], [12, -60], [14, -140]], 'one'],
    ['near diagonal (review 2)', [[9, -8], [18, -20], [40, -70], [60, -140]], 'one'],
    ['a fling up', [[0, -120], [0, -300]], 'scroll'],
    ['a fling sideways', [[-90, 0], [-160, 2]], 'drag'],
  ];

  async function gestureCases(page, scroller, ranges, settle) {
    const cdp = await page.context().newCDPSession(page);
    const send = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    const problems = [];
    for (const range of ranges) {
      const name = await range.getAttribute('aria-label') ?? await range.evaluate((e) => e.labels?.[0]?.textContent ?? e.id);
      for (const [gesture, path, want] of GESTURES) {
        // start at the end the gesture moves away from, so a drag always changes the value
        await range.focus();
        await page.keyboard.press(path.at(-1)[0] > 0 ? 'Home' : 'End');
        await settle(range);
        const before = await range.inputValue();
        const top = await scroller();
        const b = await range.boundingBox();
        const x = b.x + b.width * 0.6;
        const y = b.y + b.height / 2;
        await send('touchStart', x, y);
        for (const [dx, dy] of path) await send('touchMove', x + dx, y + dy);
        await send('touchEnd');
        await page.clock.runFor(150);
        await presented(page); // the browser's scroll, drawn
        const scrolled = (await scroller()) !== top;
        const changed = (await range.inputValue()) !== before;
        const what = scrolled && changed ? 'both' : scrolled ? 'scroll' : changed ? 'drag' : 'neither';
        if (what === 'both' || (want !== 'one' && what !== want) || (want === 'one' && what === 'neither')) problems.push(`${name}, ${gesture}: ${what} (wanted ${want})`);
      }
    }
    return problems;
  }

  test('M1: a gesture is the page\'s scroll or the slider\'s drag, never both; the browser decides, in a sheet and on the page', { skip }, async () => {
    const { ctx, page } = await open(PHONE);
    try {
      // in the scrolling sheet: the speed slider and the large strip
      await page.getByRole('button', { name: 'Open a sheet' }).click();
      const sheet = page.locator('dialog[open]');
      await sheet.waitFor();
      const panel = sheet.locator(':scope > div');
      const inSheet = await gestureCases(page, () => panel.evaluate((e) => e.scrollTop), [sheet.getByRole('slider', { name: 'Speed' }), sheet.getByRole('slider', { name: 'Brightness of Hearth glow, in the sheet' })], async (r) => {
        await panel.evaluate((e) => { e.scrollTop = 0; });
        await r.scrollIntoViewIfNeeded();
        await r.evaluate((e) => e.closest('dialog > div').scrollBy(0, -10)); // room to scroll both ways
      });
      // the sheet's counters: no commit without a drag
      await page.keyboard.press('Escape');
      await sheet.waitFor({ state: 'detached' });
      // on the page: the speed slider and the large strip of the sliders section
      const onPage = await gestureCases(page, () => page.evaluate(() => scrollY), [page.getByRole('slider', { name: 'Speed', exact: true }).first(), page.getByRole('slider', { name: 'Brightness of Plum dusk' })], async (r) => {
        await r.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      });
      assert.deepEqual([...inSheet, ...onPage], []);
    } finally {
      await ctx.close();
    }
  });

  test('M1: a scroll the browser takes reports nothing at all, not even a change undone', { skip }, async () => {
    const { ctx, page } = await open(PHONE);
    try {
      await page.getByRole('button', { name: 'Open a sheet' }).click();
      const sheet = page.locator('dialog[open]');
      await sheet.waitFor();
      const counts = () => sheet.getByTestId('sheet-counts').innerText();
      const cdp = await page.context().newCDPSession(page);
      const send = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
      for (const name of ['Speed', 'Brightness of Hearth glow, in the sheet']) {
        const range = sheet.getByRole('slider', { name });
        await range.scrollIntoViewIfNeeded();
        const before = await counts();
        const b = await range.boundingBox();
        const x = b.x + b.width * 0.3;
        const y = b.y + b.height / 2;
        // review 2's path: sideways inside the browser's slop, then up
        await send('touchStart', x, y);
        for (const [dx, dy] of [[9, -2], [10, -20], [12, -60], [14, -140]]) await send('touchMove', x + dx, y + dy);
        await send('touchEnd');
        await page.clock.runFor(150);
        await presented(page); // the browser's scroll, drawn
        assert.equal(await counts(), before, `${name}: no change and no commit was reported`);
      }
    } finally {
      await ctx.close();
    }
  });

  test('M2: typing a length: the field takes focus, Apply sets it, Escape or Cancel leaves it, focus goes back; the right keyboard for each unit', { skip }, async () => {
    for (const vp of [PHONE, DESK]) {
      const { ctx, page } = await open(vp);
      try {
        const slider = page.getByRole('slider', { name: 'Palette repeats every' });
        const trigger = page.getByRole('button', { name: 'Type it in meters' });
        await trigger.click();
        const field = page.getByRole('textbox', { name: 'Palette repeats every, in meters' });
        await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Palette repeats every, in meters');
        assert.equal(await field.getAttribute('inputmode'), 'decimal');
        await field.fill('4.5');
        const form = field.locator('xpath=ancestor::form');
        await form.getByRole('button', { name: 'Apply' }).click();
        await page.waitForFunction(() => document.activeElement?.textContent?.startsWith('Type it in meters'));
        assert.match(await slider.getAttribute('aria-valuetext'), /^4\.5 meters, 15 feet, 270 lights$/);
        // Escape cancels the editor only
        await trigger.click();
        await field.fill('9');
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => document.activeElement?.textContent?.startsWith('Type it in meters'));
        assert.match(await slider.getAttribute('aria-valuetext'), /^4\.5 meters/);
        // out of range: Apply is disabled and says why
        await trigger.click();
        await field.fill('900');
        const apply = form.getByRole('button', { name: 'Apply' });
        assert.equal(await apply.isDisabled(), true);
        assert.match(await page.locator(`[id="${await field.getAttribute('aria-describedby')}"]`).innerText(), /Between 50 cm and 20 m/);
        assert.equal(await apply.getAttribute('aria-describedby'), await field.getAttribute('aria-describedby'), 'Apply is described by the same line');
        await form.getByRole('button', { name: 'Cancel' }).click();
        // lights type whole numbers
        await page.getByRole('radiogroup', { name: 'Palette repeats every, typed in' }).getByRole('radio', { name: '270 lights' }).click();
        await page.getByRole('button', { name: 'Type it in lights' }).click();
        assert.equal(await page.getByRole('textbox', { name: 'Palette repeats every, in lights' }).getAttribute('inputmode'), 'numeric');
        await page.keyboard.press('Escape');
      } finally {
        await ctx.close();
      }
    }
  });

  /** described maps each control's accessible name to its accessible description, as Chrome computes them. */
  async function described(page) {
    const cdp = await page.context().newCDPSession(page);
    const { nodes } = await cdp.send('Accessibility.getFullAXTree');
    const out = new Map();
    for (const n of nodes) {
      const name = n.name?.value;
      if (!name || n.ignored) continue;
      const desc = n.description?.value ?? '';
      const disabled = n.properties?.some((p) => p.name === 'disabled' && p.value.value);
      out.set(`${n.role?.value}:${name}`, [...(out.get(`${n.role?.value}:${name}`) ?? []), { desc, disabled }]);
    }
    return out;
  }

  test('M3: every disabled control says why to assistive technology, one visible line shared by a group', { skip }, async () => {
    const { ctx, page } = await open(DESK);
    try {
      const ax = await described(page);
      const want = [
        ['group:Filters, none to choose', 'No looks in that group'],
        ['button:Favorites', 'No looks in that group'],
        ['group:Filters, while reconnecting', 'Lost touch with Glowstack'],
        ['radiogroup:Where, disabled', 'Lost touch with Glowstack'],
        ['button:Type it in feet', 'This pattern has no tail'],
        ['radiogroup:Tail, typed in', 'This pattern has no tail'],
        ['slider:Tail', 'This pattern has no tail'],
        ['button:Any color: the wheel', 'Lost touch with Glowstack'],
        ['button:One more: 13 bands', '12 bands is the most'],
        ['button:One less: 0 lights', 'A band is at least 1 light'],
      ];
      const missing = [];
      for (const [key, why] of want) {
        const found = (ax.get(key) ?? []).filter((n) => n.disabled || key.startsWith('group') || key.startsWith('radiogroup'));
        if (!found.some((n) => n.desc.includes(why))) missing.push(`${key}: ${JSON.stringify(ax.get(key))}`);
      }
      assert.deepEqual(missing, []);
      // and no disabled control anywhere on the page goes without a description
      const bare = [];
      for (const [key, list] of ax) for (const n of list) if (n.disabled && !n.desc && !key.endsWith('…') && /^(button|slider|textbox|radio|switch|link):/.test(key)) bare.push(key); // a button that is waiting ("Putting on…") is busy, not disabled for a reason
      assert.deepEqual(bare, []);
    } finally {
      await ctx.close();
    }
  });

  test('M4: the pointer and the keyboard draw what /kit draws with demo; reduced motion stills the card', { skip }, async () => {
    const { ctx, page } = await open(DESK);
    try {
      const fill = (loc) => loc.evaluate((e) => getComputedStyle(e).backgroundColor);
      // a gray button: pointer over it, then pressed, as the demo cells draw them
      const live = page.getByRole('button', { name: 'Save as a look' }).first();
      const hoverDemo = page.locator('[data-demo="hover"]', { hasText: 'Save as a look' });
      const pressDemo = page.locator('[data-demo="pressed"]', { hasText: 'Save as a look' });
      const settles = async (loc, want) => {
        const goal = await fill(want);
        await loc.evaluate((e, g) => new Promise((done) => {
          const t0 = performance.now();
          const t = () => (getComputedStyle(e).backgroundColor === g || performance.now() - t0 > 3000 ? done() : requestAnimationFrame(t));
          t();
        }), goal);
        assert.equal(await fill(loc), goal);
      };
      await live.hover();
      await settles(live, hoverDemo);
      const b = await live.boundingBox();
      await page.mouse.down();
      await settles(live, pressDemo);
      await page.mouse.up();
      await page.mouse.move(b.x - 40, b.y - 40);
      // keyboard focus: the same ring as the demo's
      const ring = (loc) => loc.evaluate((e) => { const s = getComputedStyle(e); return [s.outlineStyle, s.outlineWidth, s.outlineOffset, s.outlineColor].join(' '); });
      await live.focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      assert.equal(await ring(live), await ring(page.locator('[data-demo="focus"]', { hasText: 'Save as a look' })));
      // a chip pressed by the pointer
      const calm = page.getByRole('button', { name: 'Calm', exact: true }).first();
      await calm.hover();
      await page.mouse.down();
      await settles(calm, page.locator('[data-demo="pressed"]', { hasText: 'Calm' }));
      await page.mouse.up();
    } finally {
      await ctx.close();
    }
    // the card: a pulse, and taken off, with and without motion
    for (const reducedMotion of ['no-preference', 'reduce']) {
      const { ctx: c2, page: p2 } = await open({ ...DESK, reducedMotion });
      try {
        const cards = p2.getByRole('region', { name: 'Cards: a pulse, and taken off' });
        await cards.getByRole('button', { name: 'Someone else changed it' }).click();
        const card = cards.getByRole('group', { name: 'Hearth glow on Porch' });
        const anim = await card.evaluate((e) => getComputedStyle(e).animationDuration);
        assert.equal(anim, reducedMotion === 'reduce' ? '0s' : '0.6s');
        await cards.getByRole('button', { name: 'Take off' }).click();
        await cards.getByText('Taken off.').waitFor({ timeout: reducedMotion === 'reduce' ? 300 : 3000 });
        await cards.getByRole('button', { name: 'Put it back' }).click();
        await card.waitFor();
      } finally {
        await c2.close();
      }
    }
  });

  test('S1: the stepper\'s number types it, and each limit says why', { skip }, async () => {
    const { ctx, page } = await open(PHONE);
    try {
      const number = page.getByRole('button', { name: '18 lights. Type a number' });
      await number.click();
      const field = page.getByRole('textbox', { name: 'Band width, typed' }).first();
      await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Band width, typed');
      await field.fill('24');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '24 lights. Type a number');
      await page.getByRole('button', { name: '24 lights. Type a number' }).click();
      const typed = page.getByRole('textbox', { name: 'Band width, typed' }).first();
      await typed.fill('0');
      assert.equal(await typed.locator('xpath=ancestor::form').getByRole('button', { name: 'Apply' }).isDisabled(), true);
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: '24 lights. Type a number' }).waitFor();
      const most = page.getByRole('group', { name: 'Bands, at the most' });
      assert.equal(await most.getByRole('button', { name: /One more/ }).isDisabled(), true);
      assert.match(await page.locator(`[id="${await most.getAttribute('aria-describedby')}"]`).innerText(), /12 bands is the most/);
    } finally {
      await ctx.close();
    }
  });

  test('S5: sliders speak their values as words', { skip }, async () => {
    const { ctx, page } = await open(DESK);
    try {
      const text = (name) => page.getByRole('slider', { name, exact: true }).first().getAttribute('aria-valuetext');
      const strip = page.getByRole('slider', { name: 'Brightness of Plum dusk' });
      await strip.focus();
      await page.keyboard.press('Home');
      assert.equal(await text('Brightness of Plum dusk'), '0 percent');
      await page.keyboard.press('End');
      assert.equal(await text('Brightness of Plum dusk'), '100 percent, held back by the power supply');
      const speed = page.getByRole('slider', { name: 'Speed', exact: true }).first();
      await speed.focus();
      await page.keyboard.press('Home');
      assert.equal(await text('Speed'), '2 meters a second, toward the gate');
      await page.keyboard.press('End');
      assert.equal(await text('Speed'), '2 meters a second, toward the shed');
      for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowLeft');
      assert.equal(await text('Speed'), 'Stopped');
      assert.equal(await text('Palette repeats every'), '3 meters, 10 feet, 180 lights');
    } finally {
      await ctx.close();
    }
  });

  test('S3, S8: a disabled token is a flat fill with no ring; a menu line\'s ring is 3 px outside it', { skip }, async () => {
    const { ctx, page } = await open(DESK);
    try {
      const token = page.getByRole('button', { name: 'Porch' }).last();
      const st = await token.evaluate((e) => { const s = getComputedStyle(e); return { disabled: e.disabled, bg: s.backgroundColor, border: s.borderTopColor }; });
      assert.equal(st.disabled, true);
      const disFill = await page.evaluate(() => { const p = document.createElement('i'); p.style.setProperty('background-color', 'var(--dis-fill)'); document.body.append(p); const c = getComputedStyle(p).backgroundColor; p.remove(); return c; });
      assert.equal(st.bg, disFill);
      assert.equal(st.border, 'rgba(0, 0, 0, 0)');
      const more = page.getByRole('button', { name: 'More for Hearth glow' });
      await more.focus();
      await page.keyboard.press('Enter');
      await page.getByRole('menu').waitFor();
      await page.keyboard.press('ArrowDown');
      const item = page.getByRole('menuitem', { name: /Move to the top/ });
      assert.equal(await item.evaluate((e) => getComputedStyle(e).outlineOffset), '3px');
    } finally {
      await ctx.close();
    }
  });

  /** lose cuts the link the way the kit's gate test does, and waits for the gate to close; back reopens it. */
  async function lose(page) {
    await links.get(page).down();
    await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'false');
  }
  async function back(page) {
    links.get(page).up();
    await page.evaluate(() => dispatchEvent(new Event('online'))); // try now rather than at the end of the wait
    await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true');
  }

  test('M5: a typed number opened before the link is lost applies nothing, by Apply or Enter, then or later', { skip }, async (t) => {
    for (const vp of [PHONE, DESK]) {
      await t.test(`${vp.viewport.width} px`, async () => {
        const { ctx, page } = await open(vp, { stopped: true });
        try {
          await page.waitForLoadState('networkidle');
          // Length
          const slider = page.getByRole('slider', { name: 'Palette repeats every' });
          const was = await slider.getAttribute('aria-valuetext');
          await page.getByRole('button', { name: 'Type it in meters' }).click();
          const field = page.getByRole('textbox', { name: 'Palette repeats every, in meters' });
          await field.fill('5');
          await lose(page);
          const form = field.locator('xpath=ancestor::form');
          const apply = form.getByRole('button', { name: 'Apply' });
          assert.equal(await apply.isDisabled(), true, 'Apply waits while the link is lost');
          assert.match(await page.locator(`[id="${await apply.getAttribute('aria-describedby')}"]`).innerText(), /Reconnecting to Glowstack/);
          await field.press('Enter');
          assert.equal(await slider.getAttribute('aria-valuetext'), was, 'Enter applied nothing');
          await back(page);
          await page.clock.runFor(200);
          assert.equal(await slider.getAttribute('aria-valuetext'), was, 'nothing was applied when the link came back');
          await form.getByRole('button', { name: 'Cancel' }).click();
          // Stepper
          await page.getByRole('button', { name: /^\d+ lights\. Type a number$/ }).first().click();
          const typed = page.getByRole('textbox', { name: 'Band width, typed' }).first();
          await typed.fill('24');
          await lose(page);
          await typed.press('Enter');
          await back(page);
          await page.clock.runFor(200);
          await typed.waitFor(); // still the editor: nothing was applied
          assert.equal(await typed.inputValue(), '24');
          await typed.press('Escape');
          await page.getByRole('button', { name: '18 lights. Type a number' }).waitFor();
        } finally {
          await ctx.close();
        }
      });
    }
  });

  test('M5: no control reports a change while the link is lost, by any path: a held stepper, a drag under way, a press, a key', { skip }, async () => {
    const { ctx, page } = await open(DESK, { stopped: true });
    try {
      await page.waitForLoadState('networkidle');
      // a held stepper: it stops when the link goes, and does not start again when it is back
      const stepper = page.getByRole('group', { name: 'Band width', exact: true });
      const number = () => stepper.getByRole('button', { name: /Type a number/ }).getAttribute('aria-label');
      await stepper.getByRole('button', { name: /^One more/ }).hover();
      await page.mouse.down();
      await page.clock.runFor(700); // the hold repeats
      await lose(page);
      const held = await number();
      await page.clock.runFor(500);
      assert.equal(await number(), held, 'the hold stopped with the link');
      await back(page);
      await page.clock.runFor(500);
      assert.equal(await number(), held, 'and did not start again');
      await page.mouse.up();
      // a mouse drag under way on a slider and on a strip
      for (const name of ['Speed', 'Brightness of Plum dusk']) {
        const range = page.getByRole('slider', { name, exact: true }).first();
        await range.evaluate((e) => e.scrollIntoView({ block: 'center' }));
        const b = await range.boundingBox();
        await page.mouse.move(b.x + b.width * 0.5, b.y + b.height / 2);
        await page.mouse.down();
        await page.mouse.move(b.x + b.width * 0.6, b.y + b.height / 2);
        await lose(page);
        const v = await range.inputValue();
        await page.mouse.move(b.x + b.width * 0.9, b.y + b.height / 2);
        await page.mouse.up();
        assert.equal(await range.inputValue(), v, `${name}: nothing after the link went`);
        await back(page);
      }
      // a press or a key on each other kind that changes the lights
      await lose(page);
      const kinds = [
        ['switch', 'Bounces at the ends', (l) => l.getAttribute('aria-checked')],
        ['radio', '1 hour', (l) => l.getAttribute('aria-checked')],
        ['radio', 'Adds its light The two add up: brightest where both are lit', (l) => l.getAttribute('aria-checked')],
        ['radio', 'Ripple', (l) => l.getAttribute('aria-checked')],
        ['radio', 'Orange', (l) => l.getAttribute('aria-checked')],
      ];
      for (const [role, name, read] of kinds) {
        const l = page.getByRole(role, { name, exact: true }).first();
        const before = await read(l);
        await l.click({ force: true }).catch(() => {});
        await l.press('Space').catch(() => {});
        assert.equal(await read(l), before, `${role} ${name}: unchanged while the link is lost`);
      }
      const before = await page.getByText(/warm buttons on this page|Pressed/).first().innerText();
      await page.getByRole('button', { name: 'Put on the house' }).first().click({ force: true }).catch(() => {});
      assert.equal(await page.getByText(/warm buttons on this page|Pressed/).first().innerText(), before, 'the warm button: unchanged');
      await back(page);
    } finally {
      await ctx.close();
    }
  });

  // Review 3, M6: a press belongs to an enabled control. One that begins while the
  // control is disabled, or is under way when it becomes disabled, reports nothing,
  // then or after the link is back; a fresh press afterwards works.
  test('M6: a slider pressed while disabled, or disabled mid-drag, reports nothing, even after the link is back', { skip }, async (t) => {
    for (const vp of [DESK, PHONE]) {
      await t.test(vp === DESK ? 'mouse, 1440 px' : 'touch, 390 px', async () => {
        const { ctx, page } = await open(vp, { stopped: true });
        try {
          await page.waitForLoadState('networkidle');
          const cdp = vp === PHONE ? await page.context().newCDPSession(page) : null;
          const finger = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
          const down = (x, y) => (cdp ? finger('touchStart', x, y) : page.mouse.move(x, y).then(() => page.mouse.down()));
          const move = (x, y) => (cdp ? finger('touchMove', x, y) : page.mouse.move(x, y));
          const up = () => (cdp ? finger('touchEnd') : page.mouse.up());
          const letGo = () => page.getByText(/Let go at|Each strip reports/).first().innerText();
          for (const name of ['Brightness of Plum dusk', 'Speed']) {
            const range = page.getByRole('slider', { name, exact: true }).first();
            await range.evaluate((e) => e.scrollIntoView({ block: 'center' }));
            const b = await range.boundingBox();
            const y = b.y + b.height / 2;
            const at = (f) => b.x + b.width * f;

            // pressed while disabled, released after the link is back
            let value = await range.inputValue();
            let said = await letGo();
            await lose(page);
            await down(at(0.25), y);
            await back(page);
            await up();
            await page.clock.runFor(150);
            assert.equal(await range.inputValue(), value, `${name}: a press begun while disabled changed nothing`);
            assert.equal(await letGo(), said, `${name}: and committed nothing`);

            // disabled mid-drag, moved while disabled, released after the link is back
            said = await letGo();
            await down(at(0.5), y);
            for (const f of [0.55, 0.6, 0.65]) await move(at(f), y + 1); // sideways: the browser leaves it to the slider
            await lose(page);
            value = await range.inputValue();
            await move(at(0.9), y + 1);
            await back(page);
            await move(at(0.15), y + 1);
            await up();
            await page.clock.runFor(150);
            assert.equal(await range.inputValue(), value, `${name}: nothing moved after the slider was disabled`);
            assert.equal(await letGo(), said, `${name}: the cancelled drag committed nothing`);

            // a fresh press now works
            await down(at(0.3), y);
            await up();
            await page.clock.runFor(150);
            assert.notEqual(await range.inputValue(), value, `${name}: a fresh press sets the value`);
          }
          assert.match(await letGo(), /^Let go at \d+%\.$/, 'and the strip\'s fresh press committed');
        } finally {
          await ctx.close();
        }
      });
    }
  });

  test('M6: a press on a button, a switch or a choice that began disabled, or was interrupted, reports nothing after the link is back', { skip }, async (t) => {
    for (const vp of [DESK, PHONE]) {
      await t.test(vp === DESK ? 'mouse, 1440 px' : 'touch, 390 px', async () => {
        const { ctx, page } = await open(vp, { stopped: true });
        try {
          await page.waitForLoadState('networkidle');
          const cdp = vp === PHONE ? await page.context().newCDPSession(page) : null;
          const finger = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
          const count = () => page.getByText(/warm buttons on this page|Pressed/).first().innerText();
          const sw = page.getByRole('switch', { name: 'Bounces at the ends' }).first();
          const hour = page.getByRole('radio', { name: '1 hour', exact: true }).first();
          const kinds = [
            ['the warm button', page.getByRole('button', { name: 'Put on the house' }).first(), count],
            ['a switch', sw, () => sw.getAttribute('aria-checked')],
            ['a segment', hour, () => hour.getAttribute('aria-checked')],
          ];
          for (const [what, loc, read] of kinds) {
            for (const when of ['began disabled', 'interrupted']) {
              await loc.scrollIntoViewIfNeeded();
              const before = await read();
              const b = await loc.boundingBox();
              const x = b.x + b.width / 2;
              const y = b.y + b.height / 2;
              if (when === 'began disabled') await lose(page);
              if (cdp) await finger('touchStart', x, y);
              else {
                await page.mouse.move(x, y);
                await page.mouse.down();
              }
              if (when === 'interrupted') await lose(page);
              await back(page);
              if (cdp) await finger('touchEnd');
              else await page.mouse.up();
              await page.clock.runFor(150);
              assert.equal(await read(), before, `${what}, ${when}: nothing reported`);
            }
          }
        } finally {
          await ctx.close();
        }
      });
    }
  });

  test('M7: a scroll that begins on a stepper button steps nothing, in the page and in a sheet; a tap steps once, a hold repeats', { skip }, async () => {
    const { ctx, page } = await open(PHONE, { stopped: true });
    try {
      await page.waitForLoadState('networkidle');
      const reports = (await watchKit(page)).heard;
      const cdp = await page.context().newCDPSession(page);
      const send = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
      const paths = {
        'a vertical swipe': [[0, -20], [0, -60], [0, -100], [0, -140]],
        'a small move first, then a scroll': [[3, -2], [5, -4], [6, -40], [6, -100], [6, -140]],
      };
      const check = async (where, group, scroller) => {
        for (const which of ['One less', 'One more']) {
          for (const [how, path] of Object.entries(paths)) {
            const button = group.getByRole('button', { name: new RegExp(`^${which}`) });
            await button.evaluate((e) => e.scrollIntoView({ block: 'center' }));
            await presented(page);
            const number = await group.getByRole('button', { name: /Type a number/ }).getAttribute('aria-label');
            const before = { n: await reports(), top: await scroller.evaluate((s) => s.scrollTop) };
            const b = await button.boundingBox();
            const x = b.x + b.width / 2;
            const y = b.y + b.height / 2;
            const [below, above] = await scroller.evaluate((s) => [s.scrollHeight - s.clientHeight - s.scrollTop, s.scrollTop]);
            const dir = below >= above ? 1 : -1;
            await send('touchStart', x, y);
            for (const [dx, dy] of path) {
              await send('touchMove', x + dx, y + dir * dy);
              await page.clock.runFor(40);
            }
            await send('touchEnd');
            await page.clock.runFor(600); // past the hold's 450 ms
            await presented(page); // the browser's scroll, drawn
            assert.equal(await reports(), before.n, `${where}, ${which}, ${how}: no step reported`);
            assert.equal(await group.getByRole('button', { name: /Type a number/ }).getAttribute('aria-label'), number, `${where}, ${which}, ${how}: the number did not change`);
            assert.notEqual(await scroller.evaluate((s) => s.scrollTop), before.top, `${where}, ${which}, ${how}: it scrolled`);
          }
        }
        // M8: held still, then panned: the hold owns the touch, it steps and the page does not
        // scroll. A slow start, then a pan: the page scrolls and nothing steps.
        for (const which of ['One less', 'One more']) {
          for (const [how, wait, steps, owned] of [
            ['held, then a pan', 600, [[0, 20], [0, 60], [0, 100], [0, 140]], true],
            ['a slow start, then a pan', 0, [[1, 0], [2, 1], [3, 1], [4, 2], [5, 40], [6, 90], [6, 140]], false],
          ]) {
            const button = group.getByRole('button', { name: new RegExp(`^${which}`) });
            await button.evaluate((e) => e.scrollIntoView({ block: 'center' }));
            await presented(page);
            const before = { n: await reports(), top: await scroller.evaluate((s) => s.scrollTop) };
            const b = await button.boundingBox();
            const x = b.x + b.width / 2;
            const y = b.y + b.height / 2;
            const [below, above] = await scroller.evaluate((s) => [s.scrollHeight - s.clientHeight - s.scrollTop, s.scrollTop]);
            const dir = below >= above ? -1 : 1;
            const n = await downs(page);
            await send('touchStart', x, y);
            await pressing(page, n); // the page has the press before its time moves
            await page.clock.runFor(wait);
            for (const [dx, dy] of steps) {
              await send('touchMove', x + dx, y + dir * dy);
              await page.clock.runFor(40);
            }
            await send('touchEnd');
            await page.clock.runFor(200);
            await presented(page); // the browser's scroll, drawn
            const stepped = (await reports()) - before.n;
            const scrolled = (await scroller.evaluate((s) => s.scrollTop)) !== before.top;
            if (owned) {
              assert.ok(stepped >= 1, `${where}, ${which}, ${how}: the hold stepped`);
              assert.equal(scrolled, false, `${where}, ${which}, ${how}: and the page did not scroll`);
            } else {
              assert.equal(stepped, 0, `${where}, ${which}, ${how}: nothing stepped`);
              assert.equal(scrolled, true, `${where}, ${which}, ${how}: it scrolled`);
            }
          }
        }
        // a tap steps once; a finger held still repeats
        const more = group.getByRole('button', { name: /^One more/ });
        await more.evaluate((e) => e.scrollIntoView({ block: 'center' }));
        const b = await more.boundingBox();
        let n = await reports();
        await send('touchStart', b.x + b.width / 2, b.y + b.height / 2);
        await send('touchEnd');
        await page.clock.runFor(150);
        assert.equal(await reports(), n + 1, `${where}: a tap steps once`);
        n = await reports();
        const down = await downs(page);
        await send('touchStart', b.x + b.width / 2, b.y + b.height / 2);
        await pressing(page, down);
        await page.clock.runFor(900);
        await send('touchEnd');
        assert.ok((await reports()) >= n + 3, `${where}: a finger held still repeats`);
      };
      await check('the page', page.getByRole('group', { name: 'Band width', exact: true }), await page.evaluateHandle(() => document.scrollingElement));
      await page.getByRole('button', { name: 'Open a sheet' }).click();
      const sheet = page.locator('dialog[open]');
      await sheet.waitFor();
      await still(page); // the sheet slides up
      await check('a sheet', sheet.getByRole('group', { name: 'Band width, in the sheet' }), await page.evaluateHandle(() => document.querySelector('dialog[open] > div')));
    } finally {
      await ctx.close();
    }
  });


  // Review 5, M9: a press on a disabled Apply never applies, whether the link comes back
  // before React Aria's delayed click or while the press is held; an enabled Enter after does.
  test('M9: a press on a disabled Apply applies nothing, released before or after the link is back; Enter applies after', { skip }, async (t) => {
    for (const vp of [PHONE, DESK]) {
      await t.test(vp === PHONE ? 'touch, 390 px' : 'mouse, 1440 px', async () => {
        const { ctx, page } = await open(vp, { stopped: true });
        try {
          await page.waitForLoadState('networkidle');
          const cdp = vp === PHONE ? await page.context().newCDPSession(page) : null;
          const finger = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
          const press = async (x, y) => (cdp ? finger('touchStart', x, y) : page.mouse.move(x, y).then(() => page.mouse.down()));
          const release = async () => (cdp ? finger('touchEnd') : page.mouse.up());
          const editors = [
            ['the stepper', () => page.getByRole('group', { name: 'Band width', exact: true }).getByRole('button', { name: /Type a number/ }), 'Band width, typed', '24', () => page.getByRole('group', { name: 'Band width', exact: true }).getByRole('button', { name: /Type a number/ }).getAttribute('aria-label')],
            ['the length', () => page.getByRole('button', { name: 'Type it in meters' }), 'Palette repeats every, in meters', '4.5', () => page.getByRole('slider', { name: 'Palette repeats every' }).getAttribute('aria-valuetext')],
          ];
          for (const [what, opener, fieldName, number, read] of editors) {
            const was = await read();
            await opener().click();
            // the editor's field takes focus as it opens (specimens on /kit share its name)
            await page.waitForFunction((name) => document.activeElement?.getAttribute('aria-label') === name, fieldName);
            await page.evaluate((what) => { document.activeElement.dataset.m9 = what; }, what);
            const field = page.locator(`[data-m9="${what}"]`);
            await field.fill(number);
            const apply = field.locator('xpath=ancestor::form').getByRole('button', { name: 'Apply' });
            for (const [how, point] of [['its words', (b) => [b.x + b.width / 2, b.y + b.height / 2]], ['its padding', (b) => [b.x + 6, b.y + b.height / 2]]]) {
              // tapped while disabled, the link back at once (before React Aria's delayed click)
              await lose(page);
              let [x, y] = point(await apply.boundingBox());
              await press(x, y);
              await release();
              await back(page);
              await page.clock.runFor(300);
              assert.equal(await field.count(), 1, `${what}, ${how}, tapped then the link back: the editor is still open`);
              // pressed while disabled, the link back while held, released in place
              await lose(page);
              [x, y] = point(await apply.boundingBox());
              await press(x, y);
              await back(page);
              await release();
              await page.clock.runFor(300);
              // applying closes the editor: still open is nothing applied
              assert.equal(await field.count(), 1, `${what}, ${how}, held across the link's return: the editor is still open`);
            }
            // an enabled action now applies
            await field.press('Enter');
            await field.waitFor({ state: 'detached' });
            assert.notEqual(await read(), was, `${what}: Enter, enabled, applies`);
          }
        } finally {
          await ctx.close();
        }
      });
    }
  });

  // Review 6, M11: a permit belongs to one gesture. A press on Apply refused while the link
  // was lost, or begun enabled and voided by the loss, stays refused when another gesture
  // comes between: keyboard navigation to Apply and a Shift on it, while the press is held.
  // A fresh Enter on Apply then applies.
  test('M11: a refused or voided press on Apply borrows no permit from a later key, and a fresh Enter applies', { skip }, async (t) => {
    for (const vp of [PHONE, DESK]) {
      await t.test(vp === PHONE ? 'touch and keys, 390 px' : 'mouse and keys, 1440 px', async () => {
        const { ctx, page } = await open(vp, { stopped: true });
        try {
          await page.waitForLoadState('networkidle');
          const kit = await watchKit(page);
          const cdp = vp === PHONE ? await page.context().newCDPSession(page) : null;
          const finger = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
          const press = async (x, y) => (cdp ? finger('touchStart', x, y) : page.mouse.move(x, y).then(() => page.mouse.down()));
          const release = async () => (cdp ? finger('touchEnd') : page.mouse.up());
          const editors = [
            ['the stepper', () => page.getByRole('group', { name: 'Band width', exact: true }).getByRole('button', { name: /Type a number/ }), 'Band width, typed', ['24', '27'], () => page.getByRole('group', { name: 'Band width', exact: true }).getByRole('button', { name: /Type a number/ }).getAttribute('aria-label')],
            ['the length', () => page.getByRole('button', { name: 'Type it in meters' }), 'Palette repeats every, in meters', ['4.5', '5.5'], () => page.getByRole('slider', { name: 'Palette repeats every' }).getAttribute('aria-valuetext')],
          ];
          for (const [what, opener, fieldName, numbers, read] of editors) {
            for (const [round, how] of ['pressed while disabled', 'pressed enabled, voided by the loss'].entries()) {
              const number = numbers[round];
              const was = await read();
              await opener().click();
              await page.waitForFunction((name) => document.activeElement?.getAttribute('aria-label') === name, fieldName);
              await page.evaluate((what) => { document.activeElement.dataset.m11 = what; }, what);
              const field = page.locator(`[data-m11="${what}"]`);
              await field.fill(number);
              const apply = field.locator('xpath=ancestor::form').getByRole('button', { name: 'Apply' });
              await apply.evaluate((e) => e.scrollIntoView({ block: 'center' }));
              const b = await apply.boundingBox();
              const heard = await kit.heard();
              if (how === 'pressed while disabled') {
                await lose(page);
                await press(b.x + b.width / 2, b.y + b.height / 2);
              } else {
                await press(b.x + b.width / 2, b.y + b.height / 2);
                await lose(page);
              }
              await back(page);
              // the keys reach Apply by navigation, from the field, and press Shift on it
              await field.focus();
              for (let i = 0; i < 6 && !(await apply.evaluate((e) => document.activeElement === e)); i++) await page.keyboard.press('Tab');
              assert.ok(await apply.evaluate((e) => document.activeElement === e), `${what}, ${how}: Tab reaches Apply`);
              await page.keyboard.press('Shift');
              await release();
              await page.clock.runFor(300);
              assert.equal(await field.count(), 1, `${what}, ${how}, then Shift, released: the editor is still open`);
              assert.equal(await kit.heard(), heard, `${what}, ${how}, then Shift, released: nothing reached the consumer`);
              // a fresh key on Apply is its own gesture: it applies
              await apply.focus();
              await page.keyboard.press('Enter');
              await field.waitFor({ state: 'detached' });
              assert.notEqual(await read(), was, `${what}: a fresh Enter on Apply applies`);
            }
          }
        } finally {
          await ctx.close();
        }
      });
    }
  });

  // Review 6, M12: busy is inert. A press on a submit button that began while it waited,
  // or was held when it started waiting, never sends its form when the wait is over.
  test('M12: a waiting submit button sends nothing from a press begun or held while it waited; a fresh press and Enter send', { skip }, async (t) => {
    for (const vp of [PHONE, DESK]) {
      await t.test(vp === PHONE ? 'touch, 390 px' : 'mouse, 1440 px', async () => {
        const { ctx, page } = await open(vp, { stopped: true });
        try {
          await page.waitForLoadState('networkidle');
          const kit = await watchKit(page);
          const cdp = vp === PHONE ? await page.context().newCDPSession(page) : null;
          const finger = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
          const press = async (x, y) => (cdp ? finger('touchStart', x, y) : page.mouse.move(x, y).then(() => page.mouse.down()));
          const release = async () => (cdp ? finger('touchEnd') : page.mouse.up());
          const form = page.locator('form[data-pends]');
          const send = form.getByRole('button');
          const wait = async (on) => {
            await page.evaluate((on) => dispatchEvent(new CustomEvent('kit-pending', { detail: on })), on);
            await page.waitForFunction((on) => document.querySelector('form[data-pends] button')?.hasAttribute('data-pending') === on, on);
          };
          await send.evaluate((e) => e.scrollIntoView({ block: 'center' }));
          const b = await send.boundingBox();
          const cases = [
            ['pressed while waiting, released when it is over', async () => { await wait(true); await press(b.x + b.width / 2, b.y + b.height / 2); await wait(false); await release(); }],
            ['pressed, then waiting while held, released when it is over', async () => { await press(b.x + b.width / 2, b.y + b.height / 2); await wait(true); await wait(false); await release(); }],
            ['tapped while waiting, over at once', async () => { await wait(true); await press(b.x + 8, b.y + b.height / 2); await release(); await wait(false); }],
          ];
          for (const [how, act] of cases) {
            await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
            const heard = await kit.heard();
            await act();
            await page.clock.runFor(300);
            assert.equal(await kit.heard(), heard, `${how}: the form was not sent`);
          }
          assert.equal(await send.getAttribute('aria-disabled'), null, 'not waiting now');
          let heard = await kit.heard();
          await press(b.x + b.width / 2, b.y + b.height / 2);
          await release();
          await page.waitForFunction((n) => window.__heard > n, heard);
          heard = await kit.heard();
          await send.focus();
          await page.keyboard.press('Enter');
          await page.waitForFunction((n) => window.__heard > n, heard);
        } finally {
          await ctx.close();
        }
      });
    }
  });
});
