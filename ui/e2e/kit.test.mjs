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
    // what is scrolling: each target from its scroll until the browser says that scroll ended (a fling's too)
    await ctx.addInitScript(() => {
      const moving = new Set();
      addEventListener('scroll', (e) => moving.add(e.target), true);
      addEventListener('scrollend', (e) => moving.delete(e.target), true);
      window.__scrolling = () => moving.size;
    });
    const link = await socketSwitch(ctx);
    const page = await ctx.newPage();
    links.set(page, link);
    const seen = watch(page);
    await page.goto(gs.url + '/v2/kit', { waitUntil: 'load' });
    await page.locator('main h1').waitFor();
    await page.getByText('Loaded fonts, all from this server: Inter').waitFor();
    // Every test begins with the link up: until it is, a control that changes the lights refuses its keys
    // and presses, and a busy machine can bring it up after the test's first one.
    await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true');
    if (stopped) await stopClock(page);
    return { ctx, page, seen };
  }

  /** downs is how many pointers have gone down on the page; pressing(page, n) waits until it is past n: a touch reaches the page after CDP returns. */
  const downs = (page) => page.evaluate(() => window.__downs ?? 0);
  const pressing = (page, n) => page.waitForFunction((n) => (window.__downs ?? 0) > n, n);

  /**
   * presented waits until what the browser draws on its own has come to
   * rest: no scroll the browser has not said has ended (scrollend: a
   * swipe's fling goes on after the finger lifts), and every scroll
   * position on the page the same in three reads in a row. The browser's
   * own events, not the page's clock, which may be stopped. Positions alone
   * are not enough: on a busy machine a fling can miss the browser's frames
   * for longer than three reads and go on into the next gesture.
   */
  async function presented(page) {
    const at = () => page.evaluate(() => (window.__scrolling() ? null : [document.scrollingElement, ...document.querySelectorAll('body *')].filter((e) => e.scrollTop || e.scrollLeft).map((e) => `${e.scrollTop},${e.scrollLeft}`).join('|')));
    let last = await at();
    for (let same = 0; same < 3; ) {
      await page.waitForTimeout(30);
      const now = await at();
      same = now !== null && now === last ? same + 1 : 0;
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
  // Outlines and tracks reach 3 to 1: tokens.test.ts holds the edge tokens at 3 to 1 on every surface,
  // and tools/kitcss.test.ts that every opaque edge, outline and track names one of them. A quiet
  // button's edge in a surface color, and a slider's track in one, were red there and here.

  test('the first control that changes the lights: disabled with the gate\'s reason while lost, and nothing sent when it is back', { skip }, async () => {
    const { ctx, page } = await open(PHONE);
    try {
      await page.waitForLoadState('networkidle');
      const sent = [];
      page.on('request', (r) => {
        if (r.method() !== 'GET') sent.push(r.url());
      });
      const warm = page.getByRole('button', { name: 'Put on the house' }).first();
      await warm.evaluate((e) => { e.dataset.first = ''; });
      // live while connected: read with the gate, in one look (on a busy machine the link can be
      // coming up, or blink, as the test starts)
      const live = await page.waitForFunction(() => {
        if (document.querySelector('[data-gate]')?.getAttribute('data-live') !== 'true') return null;
        const b = document.querySelector('[data-first]');
        return { disabled: b.disabled || b.getAttribute('aria-disabled') === 'true' };
      });
      assert.deepEqual(await live.jsonValue(), { disabled: false }, 'live while connected');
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

  // Three buttons on one line take unequal widths from their words, none touching its edge:
  // tools/kitcss.test.ts (grown from their words, 12 px inside their ends). Equal shares were red
  // there and here.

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
      // the ring is 3 px outside the drawn switch, which is 6 px in from the box. It is read with the switch
      // live and focused (the modality still the keys'): on a busy machine the gate can shut for a moment,
      // and a focused button that is disabled loses its focus.
      await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true');
      await sw.focus();
      const ring = await sw.evaluate((e) => [getComputedStyle(e).outlineStyle, parseFloat(getComputedStyle(e).outlineOffset)]);
      assert.deepEqual(ring, ['solid', -3]);
      const off = page.getByRole('switch', { name: 'Bounces at the ends' }).nth(4);
      assert.equal(await off.isDisabled(), true);
      assert.match(await page.locator(`[id="${await off.getAttribute('aria-describedby')}"]`).innerText(), /This pattern does not bounce/);
    } finally {
      await ctx.close();
    }
  });

  // Chosen and focused look different, and both show at once: tools/kitcss.test.ts (chosen a fill,
  // focus the ring, neither touching the other's). A focus ring that also fills was red there and here.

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
  // Every Tab stop shows the warm ring: base.css's :focus-visible draws it, and only an element that
  // says where focus shows instead draws none (tools/kitcss.test.ts); the sweep walks every Tab stop of
  // every route for the ring as drawn. A button's ring taken off was red there and here.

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
  // The browser decides from the grip's touch-action (pan-y, tools/kitcss.test.ts) and the
  // path's first movement; rangeInput.ts reports nothing until it has decided. So the paths
  // that can differ are four: one it hands to the scroller (vertical), one it hands to the
  // slider (horizontal), and each of those after a slow start, whose small moves reach
  // rangeInput before the browser has decided. A diagonal or a fling is decided as one of the
  // two, and reaches rangeInput the same way (its pointercancel, or its moves); it is Chrome's
  // own choice of which, not Glowstack's. Each path on both kinds of range (the slider and the
  // strip) in both kinds of scroller (the page and a sheet).
  const GESTURES = [
    // [name, path, what must happen: 'scroll' or 'drag']
    ['vertical', [[0, -20], [0, -60], [1, -100], [1, -140]], 'scroll'],
    ['horizontal', [[-20, 0], [-60, 1], [-100, 1], [-140, 2]], 'drag'],
    ['slow start, then up', [[1, 0], [2, 0], [3, -1], [4, -1], [5, -2], [6, -2], [6, -40], [6, -90], [6, -140]], 'scroll'],
    ['slow start, then sideways', [[0, 1], [1, 1], [1, 2], [2, 2], [2, 3], [-40, 3], [-90, 4], [-140, 4]], 'drag'],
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

  // M4's first half, the pointer and the keyboard drawing what /kit draws with demo, is
  // tools/kitcss.test.ts's: each control's real state is listed with its demo in one rule. A gray
  // button's hover drawn apart from its demo was red there and here. The card waits in script
  // (collapseMs) for what the stylesheet draws, so it stays here.
  test('M4: reduced motion stills the card, and nothing waits for its collapse', { skip }, async () => {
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

  // S5, sliders speak their values as words: the words are units.test.ts's
  // (spoken, spokenSpeed, spokenPercent), and a native range's aria-valuetext names them
  // (tools/style.ts). Each, planted, was red there and here.

  // S3, S8: a disabled token is a flat fill with no ring, and a menu line's ring is 3 px outside it:
  // tools/kitcss.test.ts and tokens.test.ts (--focus-offset). A disabled token keeping its outline, and
  // the menu's ring 1 px out, were red there and here.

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

  // The guard's rule is gestures.test.ts's; these are its wiring for a mouse, which the walks do not
  // reach: a slider's mouse drag to its release, its moves after the slider went off, and a click on a form's submit that the guard
  // refuses (the browser's own default, a form submit, is what it holds back). Nothing happening is
  // read by order: what an enabled key or Enter does next shows what the refused gesture left.
  test('M5, M6, M9: with a mouse, a drag reports at its release, and one under way when the link goes moves nothing after; Apply pressed while lost and released once it is back applies nothing', { skip }, async () => {
    const { ctx, page } = await open(DESK);
    try {
      // A chip row wider than its room shows its arrows (on the desktop): a click on one moves the row on (Chip.tsx, step).
      const more = await page.getByRole('button', { name: 'More filters', exact: true }).elementHandle();
      await more.scrollIntoViewIfNeeded();
      const along = (b) => b.closest('div:has(> [role=group])')?.querySelector(':scope > [role=group]')?.scrollLeft ?? -1;
      const at = await more.evaluate(along);
      await more.click();
      await page.waitForFunction(([b, a, f]) => (0, eval)(f)(b) > a, [more, at, along.toString()]);
      await page.waitForLoadState('networkidle');
      const kit = await watchKit(page);
      for (const name of ['Speed', 'Brightness of Plum dusk']) {
        const range = page.getByRole('slider', { name, exact: true }).first();
        await range.evaluate((e) => e.scrollIntoView({ block: 'center' }));
        const b = await range.boundingBox();
        const to = (f) => page.mouse.move(b.x + b.width * f, b.y + b.height / 2);
        // a whole drag, live: it moves the value and its release reports it
        const done = await kit.heard();
        await to(0.2);
        await page.mouse.down();
        await to(0.5);
        await page.mouse.up();
        await page.waitForFunction((n) => window.__heard > n, done);
        // a drag cut by the link
        await to(0.3);
        await page.mouse.down();
        const start = await range.inputValue();
        await to(0.6);
        await range.evaluate((e, start) => new Promise((ok) => { const t = () => (e.value !== start ? ok() : requestAnimationFrame(t)); t(); }), start);
        await lose(page);
        const v = await range.inputValue();
        await to(0.9);
        await page.mouse.up();
        await back(page);
        const heard = await kit.heard();
        await range.focus();
        await page.keyboard.press('ArrowLeft');
        await page.waitForFunction((n) => window.__heard > n, heard);
        const step = Number(await range.getAttribute('step')) || 1;
        const now = Number(await range.inputValue());
        assert.ok(Math.abs(now - (Number(v) - step)) < step / 2, `${name}: the key stepped from where the drag was when the link went (${v}), to ${now}`);
      }

      const stepper = page.getByRole('group', { name: 'Band width', exact: true });
      const number = () => stepper.getByRole('button', { name: /Type a number/ }).getAttribute('aria-label');
      const was = await number();
      await stepper.getByRole('button', { name: /Type a number/ }).click();
      await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Band width, typed');
      await page.evaluate(() => { document.activeElement.dataset.m9 = ''; });
      const field = page.locator('[data-m9]');
      await field.fill('24');
      const apply = field.locator('xpath=ancestor::form').getByRole('button', { name: 'Apply' });
      await lose(page);
      const a = await apply.boundingBox();
      await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
      await page.mouse.down();
      await back(page);
      await page.mouse.up();
      assert.equal(await field.count(), 1, 'the editor is still open');
      // Applying closes the editor and reports once: Enter, enabled now, must find it open and be the one report.
      const heard = await kit.heard();
      await field.press('Enter');
      await field.waitFor({ state: 'detached' });
      await page.waitForFunction((n) => window.__heard > n, heard);
      assert.equal(await kit.heard(), heard + 1, 'one report: Enter\'s');
      assert.notEqual(await number(), was, 'Enter applied');
    } finally {
      await ctx.close();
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

  // Review 6, M12 (busy is inert: a press on a waiting submit button, begun or held while it waited,
  // never sends its form) is the guard's rule: gestures.test.ts ("a press begun while the control is
  // inert never acts…", "inert: disabled for a reason, busy or read-only"). The permit's age check
  // dropped, and busy not counted as inert, were each red here and there. A waiting form's button is
  // pressed by the kit's disabled walk (data-pends), with its press when it is not waiting.
  // M5, M6, M9 and M11 (a press begun disabled or cut while held, by any path, a typed number's
  // Apply or Enter while the link is lost, a refused Apply's delayed click) are the guard's rule too:
  // gestures.test.ts holds it for every order of events, and the kit walks press every kind of
  // control on /kit with it (kit-walk-disabled-*); the mouse's wiring the walks do not reach is the
  // M5, M6, M9 test above. M1's "a scroll reports nothing at all" is the scroll walks' property, on
  // every kind of part, in the page and in every opened state.
});
