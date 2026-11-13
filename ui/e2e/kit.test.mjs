// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The controls kit at /kit (slice F6), on one page at 390 px: what only a
// browser shows of the kit, with every rule behind it held below the
// browser (rangeGesture.ts, pressRepeat.ts, units.ts, gestures.ts, chipRow.ts
// and their tests; tools/kitcss.test.ts and tools/style.ts). Kept here: a
// touch on a slider as Chrome orders its events (review 2, M1), the
// wiring the unit tests cannot see (a key's step heard as a whole change,
// a number editor taking focus, its keyboard, Enter and Escape, focus
// given back, a chip row's arrow pressed), the swatches on one line, and
// what the kit's stylesheets promise of a computed value (computed, below:
// touch-action, ring offsets, the disabled fill).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, chrome, playwright, startGlowstack, touchActions, watch } from './harness.mjs';

/** Every touch path's events as Chrome sent them to a slider's grip: rangeGesture.ts's input. */
const TRACES = join(ROOT, 'ui/src/kit/touchTraces.json');

describe('the controls kit', () => {
  const pw = playwright();
  const skip = pw ? false : 'PLAYWRIGHT is not set';

  const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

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

  /** open loads /kit, and waits for its fonts and for the link to be up (until it is, a control that changes the lights refuses its keys). */
  async function open(options) {
    const ctx = await browser.newContext(options);
    // what is scrolling: each target from its scroll until the browser says that scroll ended (a fling's too)
    await ctx.addInitScript(() => {
      const moving = new Set();
      addEventListener('scroll', (e) => moving.add(e.target), true);
      addEventListener('scrollend', (e) => moving.delete(e.target), true);
      window.__scrolling = () => moving.size;
    });
    const page = await ctx.newPage();
    const seen = watch(page);
    await page.goto(gs.url + '/v2/kit', { waitUntil: 'load' });
    await page.locator('main h1').waitFor();
    await page.getByText('Loaded fonts, all from this server: Inter').waitFor();
    await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true');
    return { ctx, page, seen };
  }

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

  /**
   * computed holds what the kit's stylesheets promise of a value as the browser's cascade applied
   * it (getComputedStyle), so a declaration repeated, nested in @media or @supports, in a later rule
   * or behind a brace in a string is held by what it does (reviews 1 to 3 each found a spelling the
   * stylesheet reads in tools/kitcss.test.ts did not see; those are a lint now, for what no loaded
   * page shows). At the width the page is at now:
   *   - touch-action (F6.11): every range's grip pan-y, and nothing else on the page but auto;
   *   - a range's and a switch's ring 3 px outside the part drawn: the outline's offset plus the
   *     range's padding at its ends, or the switch track's inset (their focus demos, and a range
   *     with keyboard focus when there is one);
   *   - a disabled token and a disabled chip are the disabled fill (a chosen chip its own), with no
   *     ring, border or shadow (S3, S8).
   * Returns the problems found, each with the width.
   */
  async function computed(page) {
    const problems = [];
    const touch = await touchActions(page);
    const ranges = await page.locator('input[type="range"]').count();
    const grips = touch.filter((t) => t === "a range's grip: pan-y").length;
    if (grips !== ranges || touch.length !== ranges) {
      const counts = {};
      for (const t of touch) counts[t] = (counts[t] ?? 0) + 1;
      problems.push(`touch-action: ${ranges} ranges, and the cascade gave ${JSON.stringify(counts)} (wanted only "a range's grip: pan-y", once for each)`);
    }
    problems.push(...(await page.evaluate(() => {
      const out = [];
      const cs = (e, p) => getComputedStyle(e, p);
      const px = (v) => parseFloat(v);
      const name = (e) => e.getAttribute('aria-label') || (e.getAttribute('aria-labelledby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent.trim()).filter(Boolean).join(' ') || e.labels?.[0]?.textContent.trim() || e.textContent.trim().slice(0, 30);
      const ring = (e, inside, what) => {
        const s = cs(e);
        if (s.outlineStyle !== 'solid') out.push(`${what}: no ring (outline-style ${s.outlineStyle})`);
        const off = px(s.outlineOffset) + inside;
        if (!(Math.abs(off - 3) < 0.01)) out.push(`${what}: its ring is ${off} px outside the part drawn, not 3`);
      };
      const focused = document.activeElement?.matches('input[type="range"]:focus-visible') ? [document.activeElement] : [];
      const ranges = [...document.querySelectorAll('input[type="range"][data-demo="focus"]'), ...focused];
      if (ranges.length < 2) out.push(`only ${ranges.length} focused ranges to read`);
      for (const r of ranges) {
        const s = cs(r);
        if (s.paddingLeft !== s.paddingRight) out.push(`the range "${name(r)}": padded ${s.paddingLeft} and ${s.paddingRight} at its ends`);
        ring(r, px(s.paddingLeft), `the range "${name(r)}"`);
      }
      const switches = [...document.querySelectorAll('[role="switch"][data-demo="focus"]')];
      if (!switches.length) out.push('no focused switch to read');
      for (const sw of switches) ring(sw, px(cs(sw, '::before').left), `the switch "${name(sw)}"`);
      // The disabled fill as this element's parent resolves it.
      const fill = (e, token) => {
        const probe = document.createElement('div');
        probe.style.background = `var(${token})`;
        e.parentElement.append(probe);
        const v = cs(probe).backgroundColor;
        probe.remove();
        return v;
      };
      const flat = (e, token, what) => {
        const s = cs(e);
        if (s.backgroundColor !== fill(e, token)) out.push(`${what}: filled ${s.backgroundColor}, not ${token} (${fill(e, token)})`);
        if (s.outlineStyle !== 'none') out.push(`${what}: a ring (outline ${s.outlineStyle})`);
        if (s.boxShadow !== 'none') out.push(`${what}: a shadow (${s.boxShadow})`);
        for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
          if (s[`border${side}Style`] !== 'none' && px(s[`border${side}Width`]) > 0 && s[`border${side}Color`] !== 'rgba(0, 0, 0, 0)') out.push(`${what}: an edge (${side.toLowerCase()} border ${s[`border${side}Color`]})`);
        }
      };
      // A CSS module's class is _name_hash_line in the build.
      const tokens = [...document.querySelectorAll('button[data-disabled]')].filter((b) => b.querySelector(':scope > [class*="_tokenWords_"]'));
      const chips = [...document.querySelectorAll('[data-disabled]')].filter((e) => /(^|\s)_chip_/.test(e.className));
      if (!tokens.length || chips.length < 2) out.push(`${tokens.length} disabled tokens and ${chips.length} disabled chips to read`);
      for (const t of tokens) flat(t, '--dis-fill', `the disabled token "${name(t)}"`);
      for (const c of chips) flat(c, c.hasAttribute('data-selected') ? '--dis-chosen-fill' : '--dis-fill', `the disabled chip "${name(c)}"`);
      return out;
    })));
    const width = await page.evaluate(() => innerWidth);
    return problems.map((p) => `at ${width} px: ${p}`);
  }

  const GESTURES = [
    // [name, path, what must happen: 'scroll' or 'drag']
    ['vertical', [[0, -20], [0, -60], [1, -100], [1, -140]], 'scroll'],
    ['horizontal', [[-20, 0], [-60, 1], [-100, 1], [-140, 2]], 'drag'],
    ['slow start, then up', [[1, 0], [2, 0], [3, -1], [4, -1], [5, -2], [6, -2], [6, -40], [6, -90], [6, -140]], 'scroll'],
    ['slow start, then sideways', [[0, 1], [1, 1], [1, 2], [2, 2], [2, 3], [-40, 3], [-90, 4], [-140, 4]], 'drag'],
  ];

  /**
   * shape is a recorded trace's events by type, each run of one type once: Chrome's order, without
   * how many moves it sent. The kept case compares its own with the fixture's, so a Chrome that
   * orders a touch's events otherwise fails here, where the unit tests replaying the fixture cannot see it.
   */
  const shape = (events) => events.map((e) => e[0]).filter((t, i, a) => t !== a[i - 1]).join(' ');

  // The one touch case kept in a browser (review 2, M1): who owns a touch is Chrome's decision, and
  // rangeGesture.ts reads it from the order of the events Chrome sends the grip. Two paths on one
  // range: a slow start then up (the page's scroll) and a slow start then sideways (the slider's
  // drag), where small moves reach the grip before the browser has decided. Every path's trace, as
  // recorded from Chrome, is replayed against the rule in touchTraces.test.ts; this case holds that
  // the recording is still Chrome's order (GLOWSTACK_RECORD_TOUCH=1 records them again, every path,
  // into ui/src/kit/touchTraces.json). A key's step reports as a whole change (the input's change event).
  test('a touch is the page\'s scroll or the slider\'s drag, as Chrome orders its events; a key\'s step is a whole change; a number editor\'s focus and keys; the swatches on one line; a chip row\'s arrow', { skip }, async () => {
    const record = !!process.env.GLOWSTACK_RECORD_TOUCH;
    const { ctx, page } = await open(PHONE);
    try {
      const range = page.getByRole('slider', { name: 'Brightness of Plum dusk' });
      await range.focus();
      await page.keyboard.press('ArrowLeft');
      await page.getByText('Let go at 79%.').waitFor(); // the change event: a key's step is a whole change
      const problems = await computed(page); // with the range's keyboard focus on
      const fixture = JSON.parse(readFileSync(TRACES, 'utf8'));
      const cdp = await page.context().newCDPSession(page);
      const send = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
      const paths = record ? GESTURES : GESTURES.filter(([name]) => name.startsWith('slow start'));
      const traces = {};
      for (const [name, path, want] of paths) {
        await range.focus();
        await page.keyboard.press(path.at(-1)[0] > 0 ? 'Home' : 'End');
        await range.evaluate((e) => e.scrollIntoView({ block: 'center' }));
        await presented(page);
        const before = await range.inputValue();
        const top = await page.evaluate(() => scrollY);
        const b = await range.boundingBox();
        const x = b.x + b.width * 0.6;
        const y = b.y + b.height / 2;
        // what reaches the grip: each pointer event with its pointer, button and x from the touchdown, and each touch event
        await range.evaluate((e, x0) => {
          window.__trace = [];
          window.__traceStop?.abort();
          window.__traceStop = new AbortController();
          for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'touchmove', 'touchend']) {
            e.parentElement.addEventListener(type, (ev) => window.__trace.push(type.startsWith('touch') ? [type] : [type, ev.pointerType, ev.pointerId, ev.button, type === 'pointercancel' ? 0 : Math.round((ev.clientX - x0) * 10) / 10]), { passive: true, signal: window.__traceStop.signal });
          }
        }, x);
        await send('touchStart', x, y);
        for (const [dx, dy] of path) await send('touchMove', x + dx, y + dy);
        await send('touchEnd');
        await presented(page); // the browser's scroll, drawn
        const events = await page.evaluate(() => { window.__traceStop.abort(); return window.__trace; });
        traces[name] = { want, events };
        const scrolled = (await page.evaluate(() => scrollY)) !== top;
        const changed = (await range.inputValue()) !== before;
        const what = scrolled && changed ? 'both' : scrolled ? 'scroll' : changed ? 'drag' : 'neither';
        if (what !== want) problems.push(`${name}: ${what} (wanted ${want})`);
        const recorded = fixture.traces[name];
        if (!record && shape(events) !== shape(recorded.events)) problems.push(`${name}: Chrome ${browser.version()} sent ${shape(events)}; touchTraces.json (Chrome ${fixture.chrome}) has ${shape(recorded.events)}: record it again (GLOWSTACK_RECORD_TOUCH=1)`);
      }
      // The swatches and the wheel fit one line at 390 px (layout).
      const colors = page.getByRole('radiogroup', { name: 'Color' }).first();
      const tops = await colors.locator('xpath=..').locator('button').evaluateAll((bs) => new Set(bs.map((b) => Math.round(b.getBoundingClientRect().top))).size);
      if (tops !== 1) problems.push(`the swatches on ${tops} lines at 390 px`);
      // A number editor's wiring (Settings.tsx): it takes focus, opens the keyboard for its unit, Enter
      // applies and Escape leaves, and focus goes back to what opened it. What it reads is units.test.ts's.
      const slider = page.getByRole('slider', { name: 'Palette repeats every' });
      const trigger = page.getByRole('button', { name: 'Type it in meters' });
      const focused = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent);
      await trigger.click();
      const field = page.getByRole('textbox', { name: 'Palette repeats every, in meters' });
      await field.waitFor();
      if ((await focused()) !== 'Palette repeats every, in meters') problems.push(`the editor did not take focus: ${await focused()}`);
      if ((await field.getAttribute('inputmode')) !== 'decimal') problems.push(`meters open the ${await field.getAttribute('inputmode')} keyboard`);
      await field.fill('4.5');
      await page.keyboard.press('Enter');
      await field.waitFor({ state: 'detached' });
      if (!/^4\.5 meters/.test(await slider.getAttribute('aria-valuetext'))) problems.push(`Enter did not apply: ${await slider.getAttribute('aria-valuetext')}`);
      if (!(await focused())?.startsWith('Type it in meters')) problems.push(`focus after Enter: ${await focused()}`);
      await trigger.click();
      await field.fill('9');
      await page.keyboard.press('Escape');
      await field.waitFor({ state: 'detached' });
      if (!/^4\.5 meters/.test(await slider.getAttribute('aria-valuetext'))) problems.push('Escape applied');
      if (!(await focused())?.startsWith('Type it in meters')) problems.push(`focus after Escape: ${await focused()}`);
      // A stepper's button pressed steps once, with the permit its press took (pressRepeat.ts holds the rule).
      const band = page.getByRole('group', { name: 'Band width', exact: true });
      const was = await band.getByRole('button', { name: /Type a number/ }).getAttribute('aria-label');
      await band.getByRole('button', { name: /^One more/ }).click();
      await page.waitForFunction((was) => [...document.querySelectorAll('[aria-label$="Type a number"]')].some((b) => b.getAttribute('aria-label') !== was && b.closest('[aria-label="Band width"]')), was);
      // A chip row wider than its room shows its arrows at a desk's width: pressing one moves the row on (chipRow.ts says how far).
      await page.setViewportSize({ width: 1440, height: 900 });
      problems.push(...(await computed(page)));
      const more = page.getByRole('button', { name: 'More filters', exact: true });
      await more.scrollIntoViewIfNeeded();
      const row = await more.evaluateHandle((b) => b.closest('div:has(> [role=group])').querySelector(':scope > [role=group]'));
      const at = await row.evaluate((r) => r.scrollLeft);
      await more.click();
      try {
        await row.evaluate((r, at) => new Promise((ok, no) => { const end = performance.now() + 3000; const t = () => (r.scrollLeft > at ? ok() : performance.now() > end ? no() : requestAnimationFrame(t)); t(); }), at);
      } catch {
        problems.push('the chip row\'s arrow moved nothing');
      }
      if (record) writeFileSync(TRACES, JSON.stringify({ chrome: browser.version(), recorded: 'kit.test.mjs with GLOWSTACK_RECORD_TOUCH=1: CDP touch events on the page\'s "Brightness of Plum dusk" at 390 px; each event as it reached the grip', traces }, null, 1) + '\n');
      assert.deepEqual(problems, []);
    } finally {
      await ctx.close();
    }
  });

  // Held below the browser now (each case's defect planted, red in the case and in its holder; the
  // seventh pass's report has the table):
  //   - a slider's keys (its ring, 3 px outside the painted part, is read computed above);
  //   - the kinds of setting: six travels, one choice each (tools/kitcss.test.ts), a stepper's
  //     limits and their words (units.test.ts, stepLimits; that the words describe the control is the
  //     sweep's undescribed), a length typed in feet (units.test.ts, readLength);
  //   - M1's other paths and ranges: touchTraces.test.ts replays Chrome's events for every path;
  //   - M2 and S1, a typed length or number: readLength, readWhole and typedDecimal (units.test.ts);
  //   - M4: the card waits collapseMs() (styles/motion.test.ts), never a number written in
  //     (tools/style.ts), and its pulse names a motion token (rule 4; tokens.test.ts holds it 0s
  //     under reduced motion);
  //   - M5, M6, M9: a mouse drag reports at its release and nothing once the slider went off
  //     (rangeGesture.test.ts), a permit is the gesture's (gestures.test.ts), a chip row's step
  //     (chipRow.test.ts);
  //   - M7, M8: a stepper's tap, hold, repeat, and a scroll begun on it (pressRepeat.test.ts), its
  //     touch held only where tools/style.ts's HOLDS_TOUCH says, with { passive: false }.
  // Review 6, M12 (busy is inert: a press on a waiting submit button, begun or held while it waited,
  // never sends its form) is the guard's rule: gestures.test.ts ("a press begun while the control is
  // inert never acts…", "inert: disabled for a reason, busy or read-only"). The permit's age check
  // dropped, and busy not counted as inert, were each red here and there.
  // M5, M6, M9 and M11 (a press begun disabled or cut while held, by any path, a typed number's
  // Apply or Enter while the link is lost, a refused Apply's delayed click) are the guard's rule too:
  // gestures.test.ts holds it for every order of events; that every control on /kit reports through
  // its guard is tools/style.ts's guardProblems (F6.11). M1's "a scroll reports nothing at all" is
  // the touch-action and passive-listener rules' (F6.11) and M1's case above.
});
