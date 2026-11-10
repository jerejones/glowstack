// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The controls kit at /kit (slice F6): every control a thumb can reach is
// 44 px or more at 390 px; outlines and slider tracks reach 3 to 1 against
// what they sit on; the first control that changes the lights is disabled
// with the gate's reason while the connection is lost and sends nothing
// when it comes back; buttons that share a line take widths from their
// words; the sheet takes focus and gives it back.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chrome, playwright, startGlowstack, watch } from './harness.mjs';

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

async function open(options) {
  const ctx = await browser.newContext(options);
  const page = await ctx.newPage();
  const seen = watch(page);
  await page.goto(gs.url + '/v2/kit', { waitUntil: 'load' });
  await page.locator('main h1').waitFor();
  await page.getByText('Loaded fonts, all from this server: Inter').waitFor();
  return { ctx, page, seen };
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

    await page.route('**/api/ui/v1/server', (r) => r.abort());
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'false');
    assert.equal(await warm.isDisabled(), true, 'disabled while lost');
    const why = await warm.getAttribute('aria-describedby');
    assert.ok(why, 'the reason is linked to the button');
    assert.match(await page.locator(`[id="${why}"]`).innerText(), /Reconnecting to Glowstack…/);
    await warm.click({ force: true }).catch(() => {});
    await warm.press('Enter').catch(() => {});

    await page.unroute('**/api/ui/v1/server');
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true');
    await page.waitForTimeout(300);
    assert.equal(await warm.isEnabled(), true, 'live again');
    assert.equal(await warm.getAttribute('aria-describedby'), null, 'no reason left under it');
    await page.getByText('The warm buttons on this page change nothing').waitFor();
    assert.deepEqual(sent, [], 'nothing was sent');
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
        assert.equal(await strip.getAttribute('aria-valuetext'), '79%, held back by the power supply');
        await page.getByText('Let go at 79%.').waitFor(); // the change event: a key's step is a whole change
        await page.keyboard.press('End');
        assert.equal(await strip.inputValue(), '100');
        const speed = page.getByRole('slider', { name: 'Speed' });
        await speed.focus();
        await page.keyboard.press('Home');
        assert.equal(await speed.getAttribute('aria-valuetext'), '2.0 m/s, toward the gate');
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
    const chosen = await look(calm.locator('xpath=preceding-sibling::*[1]'));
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
    assert.equal(await page.getByRole('group', { name: 'Band width', exact: true }).locator('output').innerText(), '17 lights');
    const atLeast = page.getByRole('group', { name: 'Band width, at its least' });
    assert.equal(await atLeast.getByRole('button', { name: /One less/ }).isDisabled(), true);
    assert.match(await page.locator(`[id="${await atLeast.getAttribute('aria-describedby')}"]`).innerText(), /A band is at least 1 light/);
    // length: the three units at once, and typing one in
    await page.getByRole('radio', { name: '10 ft' }).click();
    await page.getByRole('button', { name: 'Type it in feet' }).click();
    const typed = page.getByRole('textbox', { name: 'Palette repeats every, in feet' });
    await typed.fill('20');
    await typed.press('Enter');
    await page.getByRole('radio', { name: '20 ft' }).waitFor();
    await page.getByRole('radio', { name: '6.1 m' }).waitFor();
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
