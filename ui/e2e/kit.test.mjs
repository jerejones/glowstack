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
// given back, at 390 and 1440 px; a length typed in each unit; both editors
// keeping their numbers while the link is lost; the stepper's typed number;
// a tap on a stepper heard once, in the page and in a sheet; a question
// dismissed with Escape; a chip row's arrow pressed), each disabled
// control's reason in its words, rendered and in the accessibility tree
// (a disabled menu line's too),
// the swatches on one line, and
// what the kit's stylesheets promise of a computed value (computed and
// states, below: touch-action, ring offsets, the disabled fill, chosen and
// focused, edges and tracks at 3 to 1, a row of buttons, the pointer's and
// the keyboard's states against their demos, a menu line's ring, reduced
// motion's card and sheet, a sheet's title with the link lost), and every Tab stop's ring on the
// whole page at 390 and 1440 px (everyStop: the sweep reads a route's first 60).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { livePage, paused, ROOT, chrome, playwright, socketSwitch, startGlowstack, touchActions, watch, goto, within } from './harness.mjs';
import { THRESHOLDS, focusState } from './sweep/inspect.mjs';
import { moreOf } from '../src/kit/chipRow.ts';
import { sections } from '../src/kit/settings.ts';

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

  /**
   * open loads /kit, and waits for its fonts and for the link to be up (until it is, a control that
   * changes the lights refuses its keys). Its socket runs through socketSwitch, so a case can cut
   * the link and give it back (link.down(), link.up()).
   */
  async function open(options) {
    const ctx = await browser.newContext(options);
    // The page's clock: Playwright's, installed before the page loads and running as real time does, so a
    // read can stop the page's timers (paused) while a gesture is sent, or advance them (runFor).
    await ctx.clock.install();
    const link = await socketSwitch(ctx);
    // what is scrolling: each target from its scroll until the browser says that scroll ended (a fling's too).
    // A target taken out of the document before its scrollend never hears it (the event goes to a detached
    // node, which no listener here hears), so one no longer in the document is not counted (review 10).
    await ctx.addInitScript(() => {
      const moving = new Set();
      addEventListener('scroll', (e) => moving.add(e.target), true);
      addEventListener('scrollend', (e) => moving.delete(e.target), true);
      window.__scrolling = () => {
        for (const t of moving) if (t !== document && !t.isConnected) moving.delete(t);
        return moving.size;
      };
    });
    const page = await ctx.newPage();
    const seen = watch(page);
    await goto(page, gs.url + '/v2/kit', { waitUntil: 'load' });
    await page.locator('main h1').waitFor();
    await page.getByText('Loaded fonts, all from this server: Inter').waitFor();
    await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true');
    return { ctx, page, seen, link };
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
   * or behind a brace in a string is held by what it does (reviews 1 to 4 each found a spelling the
   * stylesheet reads in tools/kitcss.test.ts did not see; those are a lint now, for what no loaded
   * page shows). At the width the page is at now:
   *   - touch-action (F6.11): every range's grip and every drag surface (the wheel, the dial, a band
   *     strip and its handles) pan-y, and nothing else on the page but auto;
   *   - a range's and a switch's ring 3 px outside the part drawn: the outline's offset plus the
   *     range's padding at its ends, or the switch track's inset (their focus demos, and a range or
   *     a switch with keyboard focus when there is one, as the deleted kit cases pressed them);
   *   - a disabled token and a disabled chip are the disabled fill (a chosen chip its own), with no
   *     ring, border or shadow (S3, S8);
   *   - a disabled Button's label and icons, in every tone, at 4.5 to 1 against its own fill as drawn,
   *     with the opacity round them (WR43);
   *   - one meaning, one mark (WR24): a light that is out (the dot-cross-dot), a gap between strips and
   *     no controller yet are three drawings in the family's stroke, and no two icons are one drawing;
   *   - chosen is a fill and focus a ring, in the chips and the segments: a focused one keeps the
   *     fill it has unfocused, which is not the chosen fill; a chosen one has no ring; a chosen
   *     focused one is both; a chosen chip has its check and a focused one none;
   *   - every enabled control known by its outline, and every enabled slider's and strip's track,
   *     reaches 3 to 1 against the surface outside it, as drawn (the deleted kit case's reading:
   *     the outline's or the track's color laid over the opaque fill behind the control).
   * Every value read is settled: still() is on (no transition runs), and none of these properties
   * is animated. Returns the problems found, each with the width.
   */
  async function computed(page, { liveSwitch = false } = {}) {
    const problems = [];
    const touch = await touchActions(page);
    const ranges = await page.locator('input[type="range"]').count();
    const drags = await page.locator('[data-drag]').count();
    const grips = touch.filter((t) => t === "a range's grip: pan-y").length;
    const surfaces = touch.filter((t) => t === 'a drag surface: pan-y').length;
    if (grips !== ranges || surfaces !== drags || touch.length !== ranges + drags) {
      const counts = {};
      for (const t of touch) counts[t] = (counts[t] ?? 0) + 1;
      problems.push(`touch-action: ${ranges} ranges and ${drags} drag surfaces, and the cascade gave ${JSON.stringify(counts)} (wanted only "a range's grip: pan-y" and "a drag surface: pan-y", once for each)`);
    }
    problems.push(...(await page.evaluate((liveSwitch) => {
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
      const live = document.activeElement?.matches('[role="switch"]:not([data-demo]):focus-visible') ? [document.activeElement] : [];
      if (liveSwitch && !live.length) out.push(`the live switch has no keyboard focus to read (focus is on ${document.activeElement?.tagName})`);
      const switches = [...document.querySelectorAll('[role="switch"][data-demo="focus"]'), ...live];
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

      // Chosen is a fill, focus a ring (the deleted "chosen and focused look different" case). Each
      // focus demo's twins are the parts of its own kind (the same class list), enabled and not demos:
      // one chosen and one not, resting.
      const ringed = (e) => { const s = cs(e); return s.outlineStyle !== 'none' && px(s.outlineWidth) > 0; };
      const kind = (e) => /(^|\s)_(chip|seg)_/.exec(e.className)?.[2];
      const resting = (e, chosen) => [...document.querySelectorAll('button, [role=radio], [role=checkbox]')].find((x) => x.className === e.className && !x.hasAttribute('data-demo') && !x.hasAttribute('data-disabled') && !x.hasAttribute('data-hovered') && !x.hasAttribute('data-pressed') && !x.hasAttribute('data-focus-visible') && x.hasAttribute('data-selected') === chosen);
      const demos = [...document.querySelectorAll('[data-demo="focus"]')].filter(kind);
      const kinds = new Set(demos.map(kind));
      if (!kinds.has('chip') || !kinds.has('seg') || !demos.some((d) => d.hasAttribute('data-selected'))) out.push(`focus demos to read: ${demos.length} (${[...kinds].join(', ')}), wanted chips and segments, one chosen`);
      for (const d of demos) {
        const what = `the focused ${kind(d) === 'chip' ? 'chip' : 'segment'} "${name(d)}"${d.hasAttribute('data-selected') ? ', chosen' : ''}`;
        const chosen = resting(d, true), plain = resting(d, false);
        if (!chosen || !plain) { out.push(`${what}: no resting ${chosen ? 'unchosen' : 'chosen'} one of its kind to compare`); continue; }
        if (!ringed(d)) out.push(`${what}: no ring`);
        const noun = kind(d) === 'chip' ? 'chip' : 'segment';
        if (ringed(chosen)) out.push(`the chosen ${noun} "${name(chosen)}": a ring`);
        if (!chosen.querySelector('svg')) out.push(`the chosen ${noun} "${name(chosen)}": no check`);
        if (plain.querySelector('svg')) out.push(`the unchosen ${noun} "${name(plain)}": a check`);
        const fill = cs(d).backgroundColor;
        if (d.hasAttribute('data-selected')) {
          if (fill !== cs(chosen).backgroundColor) out.push(`${what}: filled ${fill}, not as chosen (${cs(chosen).backgroundColor})`);
        } else {
          if (fill !== cs(plain).backgroundColor) out.push(`${what}: filled ${fill}, not as unfocused (${cs(plain).backgroundColor}): focus is a ring, not a fill`);
          if (fill === cs(chosen).backgroundColor) out.push(`${what}: filled as chosen (${fill})`);
        }
        if (!!d.querySelector('svg') !== d.hasAttribute('data-selected')) out.push(`${what}: ${d.hasAttribute('data-selected') ? 'no check' : 'a check'}`);
        // The deleted case's "both at once": the focused chosen segment keeps its check, and only it in its row has one.
        if (kind(d) === 'seg') {
          const row = [...(d.closest('[role=radiogroup]')?.querySelectorAll('[role=radio]') ?? [])];
          if (row.length < 2) out.push(`${what}: ${row.length} segments in its row to read`);
          for (const x of row) if (x !== d && !!x.querySelector('svg') !== x.hasAttribute('data-selected')) out.push(`${what}: its row's ${x.hasAttribute('data-selected') ? 'chosen' : 'unchosen'} segment "${name(x)}" ${x.hasAttribute('data-selected') ? 'has no check' : 'has a check'}`);
        }
      }

      // Outlines and tracks at 3 to 1 against what they sit on (the deleted kit case, as it read them).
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
      const behind = (el) => {
        const layers = [];
        for (let e = el; e; e = e.parentElement) {
          const c = parse(cs(e).backgroundColor);
          if (c && c.a > 0) layers.push(c);
          if (c?.a === 1) break;
        }
        let o = parse(cs(document.body).backgroundColor);
        for (const c of layers.reverse()) o = over(c, o);
        return o;
      };
      // WR43: a disabled kit Button's label, and its icons, at 4.5 to 1 against its own fill as drawn: a filled tone's
      // --dis-fill, an outlined or quiet one's surface under it. Each color carries the opacity of the button and of
      // everything round it, so faded words are read as drawn. Every tone is read: /kit draws each one disabled.
      const faded = (e) => { let a = 1; for (let x = e; x; x = x.parentElement) a *= parseFloat(cs(x).opacity); return a; };
      const tones = ['primary', 'gray', 'cool', 'warn', 'pill', 'quiet'];
      const tone = (e) => tones.find((t) => new RegExp(`(^|\\s)_${t}_`).test(e.className));
      const read = new Set();
      for (const b of document.querySelectorAll('main button[data-disabled]')) {
        if (!/(^|\s)_btn_/.test(b.className)) continue;
        const t = tone(b);
        if (!t) { out.push(`the disabled button "${name(b)}": no tone in its classes (${b.className})`); continue; }
        read.add(t);
        const bg = behind(b);
        const words = b.querySelector(':scope > [class*="_words_"]');
        for (const part of [words, ...b.querySelectorAll('svg')]) {
          if (!part) { out.push(`the disabled ${t} button "${name(b)}": no words`); continue; }
          const c = parse(cs(part).color);
          const shown = over({ ...c, a: c.a * faded(part) }, bg);
          const r = ratio(shown, bg);
          if (r < 4.5) out.push(`the disabled ${t} button "${name(b)}": its ${part === words ? 'label' : 'icon'} ${r.toFixed(2)} to 1 against its fill, not 4.5`);
        }
      }
      for (const t of tones) if (!read.has(t)) out.push(`no disabled ${t} button to read`);

      // WR24: one meaning, one mark. The three meanings' marks are three drawings, the first the dot-cross-dot, each in
      // the family's stroke (no fill, round ends, the width every other icon of the grid is drawn at); and no two icons
      // in the family are one drawing under two names.
      const drawing = (svg) => svg.innerHTML.replace(/\s+/g, ' ').trim();
      const marks = [...document.querySelectorAll('[data-marks] [data-mark]')].map((li) => ({ meaning: li.dataset.mark, svg: li.querySelector('svg') }));
      if (marks.length !== 3 || marks.some((m) => !m.svg)) out.push(`${marks.length} marks to read, wanted three, each with its icon`);
      const stroke = (svg) => { const s = cs(svg); return `fill ${s.fill}, ends ${s.strokeLinecap}, width ${s.strokeWidth}`; };
      const cells = [...document.querySelectorAll('[data-icons] li')];
      const family = new Map(cells.map((li) => [li.textContent.trim(), li.querySelector('svg')]).filter(([, svg]) => svg));
      const theStroke = stroke(family.get('x') ?? document.createElementNS('http://www.w3.org/2000/svg', 'svg'));
      if (!/^fill none, ends round, width /.test(theStroke)) out.push(`the family's stroke: ${theStroke}`);
      const seen = new Map();
      for (const m of marks) {
        if (!m.svg) continue;
        if (stroke(m.svg) !== theStroke) out.push(`the mark for "${m.meaning}": ${stroke(m.svg)}, not the family's ${theStroke}`);
        const d = drawing(m.svg);
        if (seen.has(d)) out.push(`the marks for "${seen.get(d)}" and "${m.meaning}" are one drawing`);
        seen.set(d, m.meaning);
      }
      const lightOut = marks.find((m) => m.meaning === 'lightOut')?.svg;
      if (!lightOut || !family.get('stripgap') || drawing(lightOut) !== drawing(family.get('stripgap'))) out.push("a light that is out is not the dot-cross-dot (the family's stripgap)");
      const named = new Map();
      for (const [n, svg] of family) {
        const d = drawing(svg);
        if (named.has(d)) out.push(`the icons "${named.get(d)}" and "${n}" are one drawing`);
        named.set(d, n);
      }
      if (family.size < 40) out.push(`only ${family.size} icons in the family to read`);
      // HS2: the show's timeline mark (FX4b's TB4), in the family's stroke.
      if (!family.get('timeline')) out.push('no timeline mark in the family');
      else if (stroke(family.get('timeline')) !== theStroke) out.push(`the timeline mark: ${stroke(family.get('timeline'))}, not the family's ${theStroke}`);

      const edges = [];
      // every enabled control known by its outline: an opaque border (a translucent one is a filled control's hairline)
      for (const e of document.querySelectorAll('main button:not([disabled]), main input:not([disabled]), main [role=switch]')) {
        const st = cs(e);
        const edge = parse(st.borderTopColor);
        if (st.borderTopStyle === 'none' || px(st.borderTopWidth) === 0 || !edge || edge.a < 1) continue;
        if (e.dataset.demo === 'focus') continue; // its ring is the focus ring, read above
        const bg = behind(e.parentElement);
        edges.push({ what: `the edge of ${e.tagName.toLowerCase()} "${name(e)}"`, ratio: ratio(over(edge, bg), bg) });
      }
      // a slider's and a strip's track (data-track): its --track-color, as the element resolves it, against the surface outside it
      for (const e of document.querySelectorAll('main [data-track]')) {
        if (e.disabled) continue; // a disabled strip keeps only a hairline, as a disabled outline does
        const probe = document.createElement('span');
        probe.style.color = cs(e).getPropertyValue('--track-color').trim();
        e.parentElement.append(probe);
        const c = parse(cs(probe).color);
        probe.remove();
        if (!c) { out.push(`the ${e.dataset.track} track "${name(e)}": no track color`); continue; }
        const bg = behind(e.parentElement);
        edges.push({ what: `the ${e.dataset.track} track "${name(e)}"`, ratio: ratio(over(c, bg), bg) });
      }
      if (!edges.some((x) => x.what.startsWith('the slider track')) || !edges.some((x) => x.what.startsWith('the strip track')) || edges.length < 6) out.push(`only ${edges.length} outlines and tracks to read, sliders' and strips' among them`);
      for (const x of edges) if (x.ratio < 3) out.push(`${x.what}: ${x.ratio.toFixed(2)} to 1 against what it sits on, not 3`);
      return out;
    }, liveSwitch)));
    const width = await page.evaluate(() => innerWidth);
    return problems.map((p) => `at ${width} px: ${p}`);
  }

  /**
   * states reads what the kit promises of a state a person puts a control in, entered here as a
   * person would and read once the state is on (each waited for by its own attribute; still() is on,
   * so the value is the state's, not part of the way there). At 1440 px:
   *   - M4, the pointer and the keyboard draw what /kit draws with demo: a gray button pointed at,
   *     then pressed, then focused from the keyboard, against its demo cells; a chip pressed;
   *   - S8, a menu line's ring 3 px outside it: a menu opened from the keyboard, a line arrowed to;
   *   - the menu's Escape giving focus back to its button, a tip shown on keyboard focus with its
   *     words, and a question opened from the keyboard, dismissed with Escape, focus back on its opener;
   *   - the type scale at 100% and 130% (typeScale), and at each a label longer than its room (labels, WR9);
   *   - motion with and without reduced motion, the card's pulse, and the sheet's slide and title
   *     with the link up and lost (reduced, with card).
   * Returns the problems found.
   */
  async function states(page, link) {
    const problems = [];
    const handle = (loc) => loc.elementHandle({ timeout: 5000 });
    const when = async (loc, test) => page.waitForFunction(test, await handle(loc));
    const fill = (loc) => loc.evaluate((e) => getComputedStyle(e).backgroundColor);
    const ring = (loc) => loc.evaluate((e) => { const s = getComputedStyle(e); return [s.outlineStyle, s.outlineWidth, s.outlineOffset, s.outlineColor].join(' '); });
    const demo = (state, text) => page.locator(`[data-demo="${state}"]`, { hasText: text }).first();
    const away = async () => { await page.mouse.up(); await page.mouse.move(2, 2); };
    // A gray button: pointer over it, then pressed, then focused from the keyboard.
    const live = page.getByRole('button', { name: 'Save as a look', exact: true }).first();
    await paused(page, async () => {
      await live.scrollIntoViewIfNeeded();
      await live.hover();
      await when(live, (e) => e.hasAttribute('data-hovered'));
      if ((await fill(live)) !== (await fill(demo('hover', 'Save as a look')))) problems.push(`"Save as a look" pointed at: filled ${await fill(live)}, its demo ${await fill(demo('hover', 'Save as a look'))}`);
      await page.mouse.down();
      await when(live, (e) => e.hasAttribute('data-pressed'));
      if ((await fill(live)) !== (await fill(demo('pressed', 'Save as a look')))) problems.push(`"Save as a look" pressed: filled ${await fill(live)}, its demo ${await fill(demo('pressed', 'Save as a look'))}`);
      await away();
      await when(live, (e) => !e.hasAttribute('data-pressed') && !e.hasAttribute('data-hovered'));
      await live.focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await when(live, (e) => e === document.activeElement && e.matches(':focus-visible'));
      if ((await ring(live)) !== (await ring(demo('focus', 'Save as a look')))) problems.push(`"Save as a look" focused from the keyboard: ring ${await ring(live)}, its demo's ${await ring(demo('focus', 'Save as a look'))}`);
      // A chip pressed by the pointer.
      const calm = page.getByRole('button', { name: 'Calm', exact: true }).first();
      await calm.scrollIntoViewIfNeeded();
      await calm.hover();
      await page.mouse.down();
      await when(calm, (e) => e.hasAttribute('data-pressed'));
      if ((await fill(calm)) !== (await fill(demo('pressed', 'Calm')))) problems.push(`"Calm" pressed: filled ${await fill(calm)}, its demo ${await fill(demo('pressed', 'Calm'))}`);
      await away();
      await when(calm, (e) => !e.hasAttribute('data-pressed'));
    }, { live: true }); // what a control that changes the lights shows, read on a page that can act (review 10)
    // A menu opened from the keyboard, a line arrowed to: its ring 3 px outside it.
    const opener = page.getByRole('button', { name: 'More for Hearth glow' });
    await opener.focus();
    await page.keyboard.press('Enter');
    const menu = page.getByRole('menu', { name: 'More for Hearth glow' });
    await menu.waitFor();
    // An action that cannot be done now is disabled and says why, in its line (the deleted keyboard case:
    // menu.test.ts holds the line menuOf gives; this is Menu rendering it).
    const off = page.getByRole('menuitem', { name: /Take off/ });
    const offSays = await off.innerText();
    if ((await off.getAttribute('aria-disabled')) !== 'true' || !/Nothing is on here/.test(offSays)) problems.push(`the menu's "Take off": aria-disabled ${await off.getAttribute('aria-disabled')}, and it says ${JSON.stringify(offSays)}, not disabled with "Nothing is on here"`);
    const item = page.getByRole('menuitem', { name: /Move to the top/ });
    await page.keyboard.press('ArrowDown');
    await when(item, (e) => e === document.activeElement && e.hasAttribute('data-focus-visible'));
    const line = await item.evaluate((e) => { const s = getComputedStyle(e); return { style: s.outlineStyle, offset: parseFloat(s.outlineOffset) }; });
    if (line.style !== 'solid' || line.offset !== 3) problems.push(`a menu line with focus: ring ${line.style}, ${line.offset} px outside it, not solid and 3`);
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    // Escape gives focus back to the menu's button (the deleted keyboard case): our Menu's trigger is our
    // IconButton, inside the guard's span, and the menu's FocusScope restores focus to it.
    await when(opener, (e) => e === document.activeElement);
    // A tip shown on keyboard focus, with its words (the deleted case): Tip makes its one child the trigger.
    const tipped = page.getByRole('button', { name: 'Lanterns drifting…', exact: true });
    await tipped.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    const tip = page.getByRole('tooltip');
    await tip.waitFor();
    if ((await tip.innerText()) !== 'Lanterns drifting past the far cart gate') problems.push(`the tip on keyboard focus says ${JSON.stringify(await tip.innerText())}`);
    await page.keyboard.press('Escape');
    await tip.waitFor({ state: 'detached' });
    // The question (ConfirmDialog) opened from the keyboard and dismissed with Escape: our onOpenChange
    // closes it (asking false), which React commits before the key returns (no exit animation), and
    // focus goes back to "Restore original", the control that opened it (the deleted case's last two waits).
    const restore = page.getByRole('button', { name: 'Restore original', exact: true }).first();
    await restore.focus();
    await page.keyboard.press('Enter');
    const question = page.getByRole('dialog', { name: 'Restore the original?' });
    await question.waitFor();
    await page.keyboard.press('Escape');
    if (await question.count()) {
      problems.push('the question "Restore the original?" is still open after Escape');
      await question.getByRole('button', { name: 'Cancel' }).click(); // Cancel's own path closes it
      await question.waitFor({ state: 'detached' });
    } else {
      await when(restore, (e) => e === document.activeElement);
    }
    problems.push(...(await typeScale(page)));
    problems.push(...(await reduced(page, link, { card: true })));
    return problems;
  }

  /** The six type styles' size and line in px at the browser's 16 px root (the deleted styles case's SIZES). */
  const SIZES = { d1: [30, 34], d2: [22, 28], h: [17, 22], b: [15, 20], m: [13, 18], cap: [12, 16] };

  /**
   * typeScale holds every type specimen on /kit at 100% and at 130% root size to its style's size
   * and line times the scale, as computed, and the page's readout following the size (the deleted
   * styles case, which read it at both widths). Returns the problems found, each with the width.
   */
  /**
   * labels holds the kit's rule for a label longer than its room (WR9), at the text size the page is at now: every
   * kit Button on /kit is inside its container and its label inside it, never drawn past either; and in the cell of
   * a 60-character label in a 240 px box laid out as Calibrate's line (white-space: nowrap), the label that wraps is
   * whole, and each cut one keeps its lines (one, two), is cut in its middle with one "…", its start and end the
   * whole label's, and has the whole label as its spoken name and as its tip, which the pointer over it shows.
   */
  async function labels(page, scale) {
    const problems = await page.evaluate(() => {
      const out = [];
      const box = (e) => { let c = e.parentElement; while (c && getComputedStyle(c).display === 'contents') c = c.parentElement; return c; };
      const name = (b) => b.getAttribute('aria-label') || b.textContent.trim().slice(0, 40);
      for (const b of document.querySelectorAll('main button')) {
        if (!/(^|\s)_btn_/.test(b.className) || !b.getClientRects().length) continue;
        const r = b.getBoundingClientRect();
        const c = box(b).getBoundingClientRect();
        if (r.left < c.left - 0.5 || r.right > c.right + 0.5) out.push(`the button "${name(b)}": ${Math.round(r.left)} to ${Math.round(r.right)} px, outside its container's ${Math.round(c.left)} to ${Math.round(c.right)}`);
        const w = b.querySelector(':scope > [class*="_words_"]');
        if (!w) continue;
        const wr = w.getBoundingClientRect();
        if (w.scrollWidth > w.clientWidth + 1 && getComputedStyle(w).overflowX !== 'hidden') out.push(`the button "${name(b)}": its label is ${w.scrollWidth} px wide in ${w.clientWidth}, drawn past its box`);
        if (wr.left < r.left - 0.5 || wr.right > r.right + 0.5 || wr.bottom > r.bottom + 0.5) out.push(`the button "${name(b)}": its label (${Math.round(wr.left)} to ${Math.round(wr.right)} px) outside the button (${Math.round(r.left)} to ${Math.round(r.right)})`);
      }
      const cell = [...document.querySelectorAll('[data-long-labels] button')];
      if (cell.length !== 3) { out.push(`${cell.length} buttons in the long labels' cell, not 3`); return out; }
      const [wrap, two, one] = cell;
      const words = (b) => b.querySelector(':scope > [class*="_words_"]');
      const whole = words(wrap).textContent;
      if (whole.length !== 60 || whole.includes('…') || wrap.hasAttribute('aria-label')) out.push(`the wrapping label: ${JSON.stringify(whole)} (${whole.length} characters), named ${wrap.getAttribute('aria-label')}: not the whole 60, unnamed beyond its words`);
      for (const [b, lines] of [[two, 2], [one, 1]]) {
        const w = words(b);
        const shown = w.textContent;
        const line = parseFloat(getComputedStyle(w).lineHeight);
        const [head, tail, more] = shown.split('…');
        if (more !== undefined || tail === undefined || !whole.startsWith(head) || !whole.endsWith(tail) || shown.length >= whole.length) out.push(`the label cut to ${lines}: ${JSON.stringify(shown)}, not the whole label cut once in its middle`);
        if (w.scrollHeight > line * lines + 1 || (lines === 1 && w.scrollWidth > w.clientWidth + 1)) out.push(`the label cut to ${lines}: ${w.scrollWidth}x${w.scrollHeight} px in ${w.clientWidth}, more than ${lines} line(s) of ${line} px`);
        if (b.getAttribute('aria-label') !== whole) out.push(`the label cut to ${lines}: named ${JSON.stringify(b.getAttribute('aria-label'))}, not its whole words`);
        if (b.querySelector('[data-cut-tip]')?.textContent !== whole) out.push(`the label cut to ${lines}: its tip says ${JSON.stringify(b.querySelector('[data-cut-tip]')?.textContent)}`);
      }
      return out;
    });
    if (scale === 1 && !(await page.locator('[data-long-labels] button').nth(2).locator('[data-cut-tip]').count())) problems.push('the label cut to 1 has no tip to show');
    else if (scale === 1) {
      const one = page.locator('[data-long-labels] button').nth(2);
      const shown = () => one.locator('[data-cut-tip]').evaluate((e) => getComputedStyle(e).visibility);
      if ((await shown()) !== 'hidden') problems.push('the cut label\'s tip is shown with no pointer over it');
      await one.hover();
      await within(page, "the cut label's tip, the pointer over it", page.waitForFunction((e) => getComputedStyle(e).visibility === 'visible', await one.locator('[data-cut-tip]').elementHandle({ timeout: 5000 })));
      await page.mouse.move(2, 2);
    }
    return problems;
  }

  async function typeScale(page) {
    const problems = [];
    const width = await page.evaluate(() => innerWidth);
    const tenth = (n) => Math.round(n * 10) / 10;
    try {
      for (const scale of [1, 1.3]) {
        await page.evaluate((s) => { document.documentElement.style.fontSize = s === 1 ? '' : `${s * 100}%`; }, scale);
        await page.getByText(`d1, display: ${tenth(30 * scale)} px`).waitFor(); // the readout follows the size
        const got = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-type]')].map((e) => { const st = getComputedStyle(e); return [e.dataset.type, [parseFloat(st.fontSize), parseFloat(st.lineHeight)]]; })));
        for (const [name, [size, line]] of Object.entries(SIZES)) {
          const [s, l] = got[name] ?? [];
          if (tenth(s) !== tenth(size * scale) || tenth(l) !== tenth(line * scale)) problems.push(`at ${width} px: the type style ${name} at ${scale * 100}%: ${s}/${l} px, not ${tenth(size * scale)}/${tenth(line * scale)}`);
        }
        problems.push(...(await labels(page, scale)).map((p) => `at ${width} px, ${scale * 100}% text: ${p}`));
      }
    } finally {
      await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
      await page.getByText('d1, display: 30 px').waitFor();
    }
    return problems;
  }

  /**
   * reduced reads motion as the root and the kit compute it, with still() off (what is read is the
   * motion's own time): the root's motion tokens with motion and under reduced motion, as the deleted
   * styles case read them; with card, the card's pulse with motion and under reduced motion (the
   * deleted M4 case, at a desk); and under reduced motion the sheet's slide 0 s and its title --t1,
   * then --step-t1 with the link lost (the deleted shells cases, on a phone), the link cut and given
   * back; with tap, a tap on the sheet's stepper (tapOnce). Returns the problems found, each with the width.
   */
  async function reduced(page, link, { card = false, tap = false } = {}) {
    const problems = [];
    const width = await page.evaluate(() => innerWidth);
    const when = async (loc, test) => page.waitForFunction(test, await loc.elementHandle({ timeout: 5000 }));
    const motion = () => page.evaluate(() => {
      const st = getComputedStyle(document.documentElement);
      const ms = (v) => (v.endsWith('ms') ? parseFloat(v) : parseFloat(v) * 1000); // the minifier writes 240ms as .24s
      return [...['--dur-sheet', '--dur-pulse', '--dur-collapse', '--dur-step', '--dur-path'].map((k) => ms(st.getPropertyValue(k).trim())), parseFloat(st.getPropertyValue('--press-scale'))];
    });
    const cards = page.getByRole('region', { name: 'Cards: a pulse, and taken off' });
    const theCard = cards.getByRole('group', { name: 'Hearth glow on Porch' });
    // The card taken off says "Taken off." once collapseMs() has passed on the page's clock (the deleted M4
    // case's bounds, on a controlled clock: review 9): with motion not before the collapse token's 200 ms and
    // at it; under reduced motion at once. Put back after.
    const takeOff = (collapse) => paused(page, async () => {
      const out = [];
      const shown = async () => (await cards.getByText('Taken off.').count()) > 0;
      await cards.getByRole('button', { name: 'Take off', exact: true }).click();
      if (collapse > 0) {
        await page.clock.runFor(collapse - 1);
        await committed(page);
        if (await shown()) out.push(`at ${width} px: the card says "Taken off." ${collapse - 1} ms after Take off, before its ${collapse} ms`);
      }
      await page.clock.runFor(collapse > 0 ? 1 : 0);
      await committed(page);
      if (!(await shown())) out.push(`at ${width} px: the card does not say "Taken off." ${collapse} ms after Take off${collapse ? '' : ', under reduced motion'}`);
      const putBack = cards.getByRole('button', { name: 'Put it back', exact: true });
      if (await putBack.count()) await putBack.click();
      await page.clock.runFor(collapse);
      await committed(page);
      return out;
    });
    const pulse = async () => {
      await cards.getByRole('button', { name: 'Someone else changed it' }).click();
      await when(theCard, (e) => getComputedStyle(e).animationName !== 'none');
      return theCard.evaluate((e) => getComputedStyle(e).animationDuration);
    };
    await still(page, false);
    try {
      const moving = await motion();
      if (JSON.stringify(moving) !== JSON.stringify([240, 600, 200, 80, 500, 0.98])) problems.push(`at ${width} px: with motion, the motion tokens (sheet, pulse, collapse, step, path, press) are ${moving.join(', ')}, not 240, 600, 200, 80, 500, 0.98`);
      if (card) {
        const was = await pulse();
        if (was !== '0.6s') problems.push(`at ${width} px: with motion the card pulses for ${was}, not 0.6s`);
        problems.push(...(await takeOff(200)));
      }
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const still0 = await motion();
      if (JSON.stringify(still0) !== JSON.stringify([0, 0, 0, 0, 0, 1])) problems.push(`at ${width} px: under reduced motion the motion tokens are ${still0.join(', ')}: every duration 0, the press 1`);
      if (card) {
        const was = await pulse();
        if (was !== '0s') problems.push(`at ${width} px: under reduced motion the card pulses for ${was}`);
        problems.push(...(await takeOff(0)));
      }
      await page.getByRole('button', { name: 'Open a sheet' }).click();
      const panel = page.locator('dialog[open] > div');
      await panel.waitFor();
      const slide = await panel.evaluate((e) => getComputedStyle(e).transitionDuration);
      if (slide !== '0s') problems.push(`at ${width} px: under reduced motion the sheet slides for ${slide}`);
      // With tap, a tap on the sheet's own stepper reaches the consumer once (the deleted M7 case, in a sheet).
      if (tap) {
        problems.push(...(await tapOnce(page, page.getByRole('group', { name: 'Band width, in the sheet', exact: true }), `at ${width} px: the sheet`)));
        // The sheet's own stepper and sliders, in the sheet's scroller (the deleted M1, M7 and M8 cases ran there too).
        const send = await toucher(page);
        const sheetPanel = await page.evaluateHandle(() => document.querySelector('dialog[open] > div'));
        problems.push(...(await stepperGestures(page, send, page.getByRole('group', { name: 'Band width, in the sheet', exact: true }), sheetPanel, `at ${width} px: the sheet`)));
        problems.push(...(await rangeScrolls(page, send, page.locator('dialog[open]'), ['Speed', 'Brightness of Hearth glow, in the sheet'], sheetPanel, `at ${width} px: the sheet`)));
        await sheetPanel.dispose();
        await send.detach();
      }
      // The sheet's title as the link goes and comes back: --t1, then --step-t1 (each as the root resolves it).
      const title = () => page.evaluate(() => {
        const as = (v) => { const p = document.createElement('span'); p.style.color = v; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; };
        return { title: getComputedStyle(document.querySelector('dialog[open] h2')).color, t1: as('var(--t1)'), step: as('var(--step-t1)') };
      });
      await paused(page, async () => {
        const up = await title();
        if (up.title !== up.t1) problems.push(`at ${width} px: the sheet's title while the link is up: ${up.title}, not --t1 (${up.t1})`);
      }, { live: true }); // what a control that changes the lights shows, read on a page that can act (review 10)
      await link.down();
      await page.waitForFunction(() => document.querySelector('dialog[open] [data-gate]')?.hasAttribute('data-stale'));
      const lost = await title();
      if (lost.title !== lost.step) problems.push(`at ${width} px: the sheet's title while the link is lost: ${lost.title}, not --step-t1 (${lost.step})`);
      // The sheet says so itself, above its backdrop, in full (the deleted shells case): /kit's page has had
      // the house (its socket's first message, before the gate was live), so the looked-at line is required.
      // /kit has no bar of its own.
      const sheetBar = page.locator('dialog[open] [role="status"][data-shell]');
      const said = (await sheetBar.count()) === 1 ? await sheetBar.innerText() : `${await sheetBar.count()} bars`;
      if (!(await sheetBar.isVisible()) || !/^Reconnecting to Glowstack…\s+This is how the house looked at \d{1,2}:\d\d [ap]m\.\s+Nothing can be changed from this phone until it is back\.$/.test(said)) problems.push(`at ${width} px: the sheet's bar while the link is lost: ${JSON.stringify(said)}${(await sheetBar.isVisible()) ? '' : ', not shown'}`);
      const outside = await page.evaluate(() => [...document.querySelectorAll('[role="status"][data-shell]')].filter((e) => !e.closest('dialog') && e.textContent).length);
      if (outside) problems.push(`at ${width} px: /kit draws ${outside} reconnecting bar(s) outside the sheet`);
      link.up();
      await page.evaluate(() => dispatchEvent(new Event('online'))); // try now rather than at the end of the wait
      await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true' && !document.querySelector('dialog[open] [data-gate][data-stale]'));
      await page.keyboard.press('Escape');
      await page.locator('dialog[open]').waitFor({ state: 'detached' });
      // Focus back on what opened it (Sheet takes its opener; followDialog gives focus back, dialog.test.ts).
      const back = await focusedName(page);
      if (back !== 'Open a sheet') problems.push(`at ${width} px: the sheet closed, and focus is on ${JSON.stringify(back)}, not "Open a sheet"`);
    } finally {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await still(page, true);
    }
    return problems;
  }

  /**
   * liveRanges focuses each of the three sliders the deleted slider case pressed from the keyboard
   * (focus, Shift+Tab, Tab) and holds its ring solid, 3 px outside the painted part (the outline's
   * offset plus the range's padding at its ends), at the width the page is at: the case read all three
   * at both widths. Returns the problems found, each with the width.
   */
  async function liveRanges(page) {
    const problems = [];
    const width = await page.evaluate(() => innerWidth);
    for (const name of ['Speed', 'Brightness of Plum dusk', 'Brightness of Hearth glow']) {
      const el = page.getByRole('slider', { name, exact: true }).first();
      await el.focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await page.waitForFunction((e) => e === document.activeElement && e.matches(':focus-visible'), await el.elementHandle());
      const ring = await el.evaluate((e) => { const st = getComputedStyle(e); return { style: st.outlineStyle, off: parseFloat(st.outlineOffset) + parseFloat(st.paddingLeft) }; });
      if (ring.style !== 'solid' || !(Math.abs(ring.off - 3) < 0.01)) problems.push(`at ${width} px: the slider "${name}" with keyboard focus: ring ${ring.style}, ${ring.off} px outside the painted part, not solid and 3`);
    }
    return problems;
  }

  /**
   * everyStop walks every Tab stop on the page, from its start to its end, and holds each one's
   * ring as the deleted whole-page case did ("every Tab stop on the whole page shows the warm
   * ring"): an outline, of a style that is not none or hidden, at least 2 px wide, that shows by the
   * sweep's own focusState (inspect.mjs: one definition of a ring that can be seen). The sweep walks
   * only the first THRESHOLDS.tabStops (60) stops of a route, and /kit has about 185, so this is
   * /kit's whole walk (review 5, finding 2). Each stop is known by its element.
   *
   * Its start and end are its own: a span before everything on the page, focused (not a stop), and a
   * sentinel after everything, a Tab stop. The walk ends only when the sentinel has focus, with no
   * control after it in the document. Focus falling to the page, which is what removing the focused
   * element does, fails ("fell to the page"), and so does coming back to a stop already visited, or
   * not reaching the end in BOUND presses (far above the page's count: a failure, never where the
   * walk stops). The caller's count floor is a second defense.
   *
   * Settled reads (review 6, finding 4). The page changes what can be tabbed to in one way while it
   * is walked: a chip row (ChipRow) shows an arrow at each end that has more, from its measured
   * scroll position (moreOf: from its scroll events and its ResizeObserver), and focusing a chip
   * scrolls its row. Before a stop is read, every chip row's arrows must agree with moreOf of the
   * row as it now measures, whatever has yet to tell React; the walk waits, frame by frame, until
   * they do, and fails if they do not within ROW_FRAMES. still() is on, and focusState waits out any
   * transition of the ring. It leaves focus on the page itself and every scroll as it found it.
   * Returns { stops, end: how the walk ended, problems }.
   */
  async function everyStop(page) {
    const BOUND = 2000;
    const ROW_FRAMES = 120;
    const problems = [];
    // Every scroll position, put back after the walk (as the sweep's walk does): focus scrolls what it reaches.
    const before = await page.evaluateHandle(() => [document.scrollingElement, ...document.querySelectorAll('body *')].filter((e) => e && (e.scrollTop || e.scrollLeft)).map((e) => [e, e.scrollTop, e.scrollLeft]));
    const setup = await page.evaluate((more) => {
      document.activeElement?.blur();
      window.__walked = new Map();
      // ChipRow's own measure (chipRow.ts), and each row's arrows against it: a row is ChipRow's
      // scroller (role group, in its wrap), its arrows the wrap's "Earlier …" and "More …" buttons.
      const moreOf = new Function(`return (${more})`)();
      const rows = () => [...document.querySelectorAll('[role="group"]')].filter((r) => /(^|\s)_row_/.test(r.className) && /(^|\s)_rowWrap_/.test(r.parentElement?.className ?? ''));
      window.__walkRowsOff = () => {
        const off = [];
        for (const r of rows()) {
          const want = moreOf({ at: r.scrollLeft, shown: r.clientWidth, whole: r.scrollWidth });
          const label = (r.getAttribute('aria-label') ?? '').toLowerCase();
          const has = (w) => [...r.parentElement.querySelectorAll('[aria-label]')].some((b) => b.getAttribute('aria-label') === `${w} ${label}`);
          if (has('Earlier') !== want.left || has('More') !== want.right) off.push(`"${label}" at ${r.scrollLeft} of ${r.scrollWidth - r.clientWidth}: arrows ${has('Earlier') ? 'earlier' : '-'}/${has('More') ? 'more' : '-'}, measured ${want.left ? 'earlier' : '-'}/${want.right ? 'more' : '-'}`);
        }
        return off;
      };
      const a = document.createElement('span'); // the start: nothing before it on the page
      a.tabIndex = -1;
      a.id = 'kit-walk-start';
      document.body.prepend(a);
      const z = document.createElement('span'); // the end: after everything; fixed, so focusing it scrolls nothing
      z.tabIndex = 0;
      z.id = 'kit-walk-end';
      z.style.cssText = 'position: fixed; left: 0; top: 0; width: 1px; height: 1px;';
      document.body.append(z);
      a.focus({ preventScroll: true });
      return { width: innerWidth, rows: rows().length };
    }, moreOf.toString());
    const { width } = setup;
    if (!setup.rows) problems.push('no chip row found to wait on (ChipRow\'s scroller, role group in its wrap)');
    let stops = 0, last = null, end = '';
    const after = () => (last ? `stop ${stops}, ${last.el} "${last.text}"` : 'no stop');
    for (let i = 0; ; i++) {
      if (i === BOUND) { problems.push(`the Tab walk did not reach its end after ${BOUND} presses (${stops} stops)`); end = 'did not end'; break; }
      await page.keyboard.press('Tab');
      const at = await page.evaluate(async (frames) => {
        // Settled first: every chip row's arrows agree with its position as it measures now.
        for (let k = 0; window.__walkRowsOff().length; k++) {
          if (k === frames) return { off: window.__walkRowsOff() };
          await new Promise((done) => requestAnimationFrame(done));
        }
        const e = document.activeElement;
        if (e?.id === 'kit-walk-end') {
          const later = [...document.querySelectorAll('a[href], button, input, select, textarea, [tabindex], [contenteditable]')]
            .filter((x) => x !== e && e.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING && x.tabIndex >= 0 && !x.disabled && x.getClientRects().length);
          return { end: true, later: later.map((x) => `${x.tagName.toLowerCase()} "${(x.getAttribute('aria-label') ?? x.textContent ?? '').trim().slice(0, 40)}"`) };
        }
        if (!e || e === document.body || e === document.documentElement) return { fell: true };
        if (window.__walked.has(e)) return { again: window.__walked.get(e) + 1 };
        window.__walked.set(e, window.__walked.size);
        return null;
      }, ROW_FRAMES);
      if (at?.off) { problems.push(`after ${after()}: a chip row's arrows did not agree with its scroll position within ${ROW_FRAMES} frames: ${at.off.join('; ')}`); end = 'waited on a chip row'; break; }
      if (at?.fell) { problems.push(`after ${after()}: focus fell to the page before the walk's end (the focused element was removed, or gave focus up)`); end = 'fell to the page'; break; }
      if (at?.again) { problems.push(`after ${after()}: the Tab walk came back to stop ${at.again} before its end`); end = `came back to stop ${at.again}`; break; }
      if (at?.end) {
        if (at.later.length) problems.push(`the walk's end has ${at.later.length} control(s) after it: ${at.later.join(', ')}`);
        end = `reached its end after ${after()}`;
        break;
      }
      stops++;
      const f = (last = await page.evaluate(focusState, THRESHOLDS));
      if (!f) { problems.push(`Tab stop ${stops}: focus left it for the page before its ring was read`); end = 'lost focus'; break; }
      if (!f.shown || ['none', 'hidden'].includes(f.outline.style) || !(f.outline.width >= 2)) problems.push(`Tab stop ${stops}, ${f.el} "${f.text}": ring ${f.outline.style} ${f.outline.width} px${f.shown ? '' : ', not seen'}`);
    }
    await page.evaluate((list) => {
      document.activeElement?.blur();
      document.getElementById('kit-walk-start')?.remove();
      document.getElementById('kit-walk-end')?.remove();
      delete window.__walked;
      delete window.__walkRowsOff;
      for (const e of [document.scrollingElement, ...document.querySelectorAll('body *')]) if (e) { e.scrollTop = 0; e.scrollLeft = 0; }
      for (const [e, top, left] of list) { e.scrollTop = top; e.scrollLeft = left; }
    }, before);
    await before.dispose();
    return { stops, end, problems: problems.map((p) => `at ${width} px: ${p}`) };
  }

  /**
   * still turns every transition off, as the sweep's sweep-still does for what it reads, so a value
   * read after a state is entered (pointer over, pressed, focus, a menu open) is the state's own and
   * not part of the way there (review 4: a fill read mid-transition). It is put on before any such
   * state is entered: a duration changes no transition already running. Off again for what reads a
   * transition's own duration.
   */
  const still = (page, on) => page.evaluate((on) => {
    document.getElementById('kit-still')?.remove();
    if (!on) return;
    const st = document.createElement('style');
    st.id = 'kit-still';
    st.textContent = '*, *::before, *::after { transition-duration: 0s !important; transition-delay: 0s !important; }';
    document.head.append(st);
  }, on);

  /** The palette length's words at each value the editors below apply (units.test.ts holds the rule; this is Length's wiring of it). */
  const PALETTE = { '4.5': '4.5 meters, 15 feet, 270 lights', 6: '6 meters, 20 feet, 360 lights' };

  /**
   * focusedName is what has focus, by its accessible name: aria-label, else its words. Read after a
   * press or a key: React commits a discrete event's update and runs its effects (the editors'
   * autofocus and useReturnFocus) before the press returns, so the value is settled.
   */
  const focusedName = (page) => page.evaluate(() => { const e = document.activeElement; return !e || e === document.body ? 'the page' : e.getAttribute('aria-label') ?? e.textContent; });

  /**
   * lengthEditor types a length in meters, as the deleted M2 case did at 390 and at 1440: the field
   * shown and taking focus, the decimal keyboard, Tab from the field reaching Apply and Enter on it
   * applying `value` (the slider then says its words in full, PALETTE), focus back on the opener, out of range Apply off and described by its
   * field's line, which says the range, and Escape leaving with nothing applied and focus back. What
   * it reads is units.test.ts's; this is NumberEditor's and Length's wiring, at the width the page
   * is at. Returns the problems found, each with the width.
   */
  async function lengthEditor(page, value) {
    const problems = [];
    const width = await page.evaluate(() => innerWidth);
    const slider = page.getByRole('slider', { name: 'Palette repeats every' });
    const trigger = page.getByRole('button', { name: 'Type it in meters' }).first(); // the kinds' own: the generated settings below have more
    await trigger.click();
    // By its label, not its role: a field drawn hidden has no role to find, and is read as not shown.
    const field = page.locator('input[aria-label="Palette repeats every, in meters"]');
    await field.waitFor({ state: 'attached' });
    const took = await focusedName(page);
    if (!(await field.isVisible()) || took !== 'Palette repeats every, in meters') {
      problems.push(`at ${width} px: the length's editor ${(await field.isVisible()) ? 'is shown' : 'is not shown'}, and focus is on ${JSON.stringify(took)}, not its field`);
      // Nothing below can be typed. Leave by Cancel, which needs neither the field's focus nor its being
      // shown, so the next read finds the editor closed and this problem is reported, not a timeout.
      try {
        await field.locator('xpath=ancestor::form').getByRole('button', { name: 'Cancel' }).click({ timeout: 5000 });
        await field.waitFor({ state: 'detached', timeout: 5000 });
      } catch (err) {
        problems.push(`at ${width} px: the length's editor could not be left by Cancel either (${String(err).split('\n')[0]})`);
      }
      return problems;
    }
    if ((await field.getAttribute('inputmode')) !== 'decimal') problems.push(`at ${width} px: meters open the ${await field.getAttribute('inputmode')} keyboard`);
    await field.fill(value);
    // The keys reach Apply from the field, within a few Tabs (the deleted M11 case, at both widths); Enter on it applies.
    const apply = field.locator('xpath=ancestor::form').getByRole('button', { name: 'Apply' });
    const reached = await paused(page, async () => {
      for (let i = 0; i < 6 && !(await apply.evaluate((e) => document.activeElement === e)); i++) await page.keyboard.press('Tab');
      if (!(await apply.evaluate((e) => document.activeElement === e))) return false;
      await page.keyboard.press('Enter');
      await committed(page);
      return true;
    }, { live: true });
    if (!reached) {
      problems.push(`at ${width} px: six Tabs from the length's field do not reach its Apply (focus on ${JSON.stringify(await focusedName(page))})`);
      await field.focus(); // Escape in the field leaves the editor, so the rest of the case goes on
      await page.keyboard.press('Escape');
      await leaves(page, field, problems, `at ${width} px: Escape in the length's field`);
      return problems;
    }
    if (!(await leaves(page, field, problems, `at ${width} px: Enter on the length's Apply`))) return problems;
    const said = await slider.getAttribute('aria-valuetext');
    if (said !== PALETTE[value]) problems.push(`at ${width} px: Enter on Apply with ${value}: the slider says ${JSON.stringify(said)}, not "${PALETTE[value]}"`);
    if (!(await focusedName(page))?.startsWith('Type it in meters')) problems.push(`at ${width} px: focus after Apply: ${await focusedName(page)}`);
    await trigger.click();
    // Out of range, Apply is off and says why, by the same line as its field (the deleted M2 case).
    await paused(page, async () => {
      await field.fill('99');
      await page.waitForFunction((e) => e.disabled || e.getAttribute('aria-disabled') === 'true', await apply.elementHandle());
      const line = await field.getAttribute('aria-describedby');
      if (!line || (await apply.getAttribute('aria-describedby')) !== line) problems.push(`at ${width} px: out of range, Apply is described by ${await apply.getAttribute('aria-describedby')}, its field by ${line}: not the same line`);
      else if (!/Between 50 cm and 20 m/.test(await page.locator(`[id="${line}"]`).innerText())) problems.push(`at ${width} px: out of range, the line says ${JSON.stringify(await page.locator(`[id="${line}"]`).innerText())}`);
    }, { live: true }); // what a control that changes the lights shows, read on a page that can act (review 10)
    await field.fill('9');
    await page.keyboard.press('Escape');
    await leaves(page, field, problems, `at ${width} px: Escape in the length's field`);
    if ((await slider.getAttribute('aria-valuetext')) !== PALETTE[value]) problems.push(`at ${width} px: Escape applied: ${await slider.getAttribute('aria-valuetext')}`);
    if (!(await focusedName(page))?.startsWith('Type it in meters')) problems.push(`at ${width} px: focus after Escape: ${await focusedName(page)}`);
    return problems;
  }

  /**
   * lengthUnits types the length in its other units, as the deleted kinds-of-setting and M2 cases did
   * at 390: in feet, 20 typed and applied offers "20 ft" and "6.1 m" (Length handing readLength the
   * unit chosen); in lights, the field opens the numeric keyboard (Length handing typedDecimal the
   * unit), and Escape leaves it. The rules are units.test.ts's; this is Length's wiring of them. It
   * leaves the length typed in meters again. Returns the problems found.
   */
  async function lengthUnits(page) {
    const problems = [];
    const width = await page.evaluate(() => innerWidth);
    const units = page.getByRole('radiogroup', { name: 'Palette repeats every, typed in', exact: true });
    // The live length's, not a specimen's: by its slider, which stays while the editor takes the units' place.
    const length = page.getByRole('slider', { name: 'Palette repeats every', exact: true }).locator("xpath=ancestor::div[contains(@class, 'length')][1]");
    const unit = async (name) => {
      const r = units.getByRole('radio', { name });
      await r.click();
      if ((await r.getAttribute('aria-checked')) !== 'true') problems.push(`at ${width} px: the length's unit ${name} pressed, and not chosen`);
    };
    await unit(/^ft$/);
    await length.getByRole('button', { name: 'Type it in feet' }).click();
    const feet = length.getByRole('textbox', { name: 'Palette repeats every, in feet' });
    await feet.fill('20');
    await paused(page, async () => {
      await feet.press('Enter');
      await committed(page);
    }, { live: true });
    await leaves(page, feet, problems, `at ${width} px: Enter in feet`);
    // The switch names units, never values (FX1, D15): what was typed is read from the slider's words, in feet first.
    const offered = await units.getByRole('radio').evaluateAll((rs) => rs.map((r) => r.textContent.trim()));
    if (offered.join(' ') !== 'ft m lights') problems.push(`at ${width} px: the unit switch offers ${JSON.stringify(offered)}, not its units`);
    const said = await page.getByRole('slider', { name: 'Palette repeats every', exact: true }).getAttribute('aria-valuetext');
    if (!/^20 feet, 6\.1 meters, /.test(said ?? '')) problems.push(`at ${width} px: 20 typed in feet: the length says ${JSON.stringify(said)}`);
    await unit(/^lights$/);
    await length.getByRole('button', { name: 'Type it in lights' }).click();
    const lights = length.getByRole('textbox', { name: 'Palette repeats every, in lights' });
    const keyboard = await lights.getAttribute('inputmode');
    if (keyboard !== 'numeric') problems.push(`at ${width} px: lights open the ${keyboard} keyboard, not the numeric one`);
    await lights.press('Escape');
    await leaves(page, lights, problems, `at ${width} px: Escape in lights`);
    await unit(/^m$/);
    return problems;
  }

  /**
   * lostEditors replays the deleted M5 case at 390: a length typed in meters and a number typed in the
   * stepper, each editor open when the link is lost. While lost, each Apply is off and says the gate's
   * reason, Enter in each field applies nothing, and each keeps its typed number; when the link is
   * back, still nothing was applied and each field still holds it (a refused number is neither applied
   * later nor thrown away), and each Apply is on again with no reason under it; Cancel and Escape then
   * leave with the values as they were. NumberEditor
   * keeps its own text (Settings.tsx); gestures.test.ts holds the guard's refusal. The link's loss and
   * the controls going off are one render (LightsGate), so each read once the page is stale is settled;
   * once the gate is live again, two frames let React's effects of that render run. It leaves both
   * editors closed and the link up. Returns the problems found.
   */
  async function lostEditors(page, link) {
    const problems = [];
    const width = await page.evaluate(() => innerWidth);
    const frames = () => page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
    const slider = page.getByRole('slider', { name: 'Palette repeats every', exact: true });
    const band = page.getByRole('group', { name: 'Band width', exact: true });
    const length = slider.locator("xpath=ancestor::div[contains(@class, 'length')][1]");
    const was = { length: await slider.getAttribute('aria-valuetext'), band: await band.getByRole('button', { name: /Type a number$/ }).getAttribute('aria-label') };
    await length.getByRole('button', { name: 'Type it in meters' }).click();
    const meters = length.getByRole('textbox', { name: 'Palette repeats every, in meters' });
    await meters.fill('5');
    await band.getByRole('button', { name: /Type a number$/ }).click();
    const typed = page.getByRole('textbox', { name: 'Band width, typed', exact: true }).first(); // the live one: a specimen below draws one open
    const pending = was.band.startsWith('24 ') ? '7' : '24';
    await typed.fill(pending);
    const kept = async (when) => {
      if ((await slider.getAttribute('aria-valuetext')) !== was.length) problems.push(`at ${width} px: ${when}: the length says ${await slider.getAttribute('aria-valuetext')}, not ${was.length}`);
      if ((await meters.count()) !== 1 || (await meters.inputValue()) !== '5') problems.push(`at ${width} px: ${when}: the length's field ${(await meters.count()) ? `holds ${JSON.stringify(await meters.inputValue())}` : 'is gone'}, not the 5 typed`);
      if ((await typed.count()) !== 1 || (await typed.inputValue()) !== pending) problems.push(`at ${width} px: ${when}: the stepper's field ${(await typed.count()) ? `holds ${JSON.stringify(await typed.inputValue())}` : 'is gone'}, not the ${pending} typed`);
    };
    await link.down();
    try {
      await page.waitForFunction(() => document.querySelector('[data-gate]')?.hasAttribute('data-stale'));
      for (const [field, what] of [[meters, 'the length'], [typed, 'the stepper']]) {
        const apply = field.locator('xpath=ancestor::form').getByRole('button', { name: 'Apply' });
        const line = await apply.getAttribute('aria-describedby');
        const says = line ? await page.locator(`[id="${line}"]`).innerText() : '';
        if (!(await apply.isDisabled()) || !/Reconnecting to Glowstack/.test(says)) problems.push(`at ${width} px: with the link lost, ${what}'s Apply is ${(await apply.isDisabled()) ? 'off' : 'on'}, and says ${JSON.stringify(says)}`);
        if (await field.count()) await field.press('Enter');
      }
      await kept('Enter pressed in each field with the link lost');
    } finally {
      link.up();
    }
    await page.evaluate(() => dispatchEvent(new Event('online'))); // try now rather than at the end of the wait
    await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true' && !document.querySelector('[data-gate][data-stale]'));
    await frames();
    await kept('the link back');
    await paused(page, async () => {
      // Live again: each Apply on, and no reason left under it (the deleted case of the first control that changes the lights).
      for (const [field, what] of [[meters, 'the length'], [typed, 'the stepper']]) {
        const apply = field.locator('xpath=ancestor::form').getByRole('button', { name: 'Apply' });
        const line = await apply.getAttribute('aria-describedby');
        const says = line ? await page.locator(`[id="${line}"]`).innerText() : '';
        if ((await apply.isDisabled()) || /Reconnecting|Lost touch/.test(says)) problems.push(`at ${width} px: the link back, ${what}'s Apply is ${(await apply.isDisabled()) ? 'off' : 'on'}${says ? `, and says ${JSON.stringify(says)}` : ''}`);
      }
    }, { live: true }); // what a control that changes the lights shows, read on a page that can act (review 10)
    if (await meters.count()) {
      await meters.locator('xpath=ancestor::form').getByRole('button', { name: 'Cancel' }).click();
      await leaves(page, meters, problems, `at ${width} px: the length's Cancel`);
    }
    if ((await page.getByRole('textbox', { name: 'Band width, typed', exact: true }).count()) > 1) {
      await typed.press('Escape');
      await band.waitFor();
    }
    const now = { length: await slider.getAttribute('aria-valuetext'), band: await band.getByRole('button', { name: /Type a number$/ }).getAttribute('aria-label') };
    if (JSON.stringify(now) !== JSON.stringify(was)) problems.push(`at ${width} px: left by Cancel and Escape: ${JSON.stringify(now)}, not ${JSON.stringify(was)}`);
    return problems;
  }

  /**
   * stepperEditor types a number into the Band width stepper, as the deleted S1 case did at 390: its
   * number pressed opens the typed field with focus in it (NumberEditor's autofocus), 24 and Enter
   * apply it, and focus is back on the number button, now "24 lights" (Stepper's useReturnFocus).
   * Returns the problems found.
   */
  async function stepperEditor(page) {
    const problems = [];
    const band = page.getByRole('group', { name: 'Band width', exact: true });
    await band.getByRole('button', { name: /Type a number$/ }).click();
    const field = page.getByRole('textbox', { name: 'Band width, typed', exact: true }).first(); // the live one: a specimen below draws one open
    await field.waitFor({ state: 'attached' });
    const took = await focusedName(page);
    if (took !== 'Band width, typed') problems.push(`the stepper's typed field opened, and focus is on ${JSON.stringify(took)}, not "Band width, typed"`);
    // Below its least, Apply is off and the line says why (the deleted S1 case typed 0; readWhole's words are
    // units.test.ts's, this is Stepper handing it its least and most).
    await paused(page, async () => {
      await field.fill('0');
      const apply = field.locator('xpath=ancestor::form').getByRole('button', { name: 'Apply' });
      const line = await field.getAttribute('aria-describedby');
      const says = line ? await page.locator(`[id="${line}"]`).innerText() : null;
      if (!(await apply.isDisabled()) || says !== '1 or more') problems.push(`0 typed in the stepper: Apply is ${(await apply.isDisabled()) ? 'off' : 'on'}, and the line says ${JSON.stringify(says)}, not "1 or more"`);
    }, { live: true }); // what a control that changes the lights shows, read on a page that can act (review 10)
    const live = await field.elementHandle();
    await field.fill('24');
    await paused(page, async () => {
      await field.press('Enter');
      await committed(page);
    }, { live: true });
    // the live editor closed (the specimen's stays): read by its element, once the key has committed
    await committed(page);
    if (await live.evaluate((e) => e.isConnected)) {
      problems.push('24 and Enter in the stepper: the editor is still open');
      await live.evaluate((e) => e.form?.querySelector('button[type="button"], button:not([type])')?.click());
      await committed(page);
    }
    await live.dispose();
    const back = await focusedName(page);
    if (back !== '24 lights. Type a number') problems.push(`24 applied to the stepper, and focus is on ${JSON.stringify(back)}, not its number button "24 lights. Type a number"`);
    return problems;
  }

  /** listen counts what reaches /kit's consumers (KitPage's heard dispatches 'kit-heard'); heardSoFar reads the count. */
  const listen = (page) => page.evaluate(() => {
    if (window.__heard !== undefined) return;
    window.__heard = 0;
    document.addEventListener('kit-heard', () => { window.__heard++; });
  });
  const heardSoFar = (page) => page.evaluate(() => window.__heard);

  // paused and livePage: harness.mjs (the one place a test stops a page's clock).

  /**
   * committed waits until React has committed what the page's events and timers asked of it: two of the
   * page's own task turns, after React's scheduler task (a MessageChannel message, which the clock does not
   * hold). Not a wait for time: it ends as soon as the page has run what was already queued.
   */
  const committed = (page) => page.evaluate(async () => {
    for (let i = 0; i < 2; i++) await new Promise((ok) => { const c = new MessageChannel(); c.port1.onmessage = () => ok(); c.port2.postMessage(0); });
  });

  /**
   * leaves holds that a key or press closed an editor (review 9, finding 5: not a wait for the very thing
   * read). An editor closes in the commit of the key that closes it, which committed lets run; one still
   * open is a problem, named, and is left by Escape in its field, else by its Cancel, so what follows finds
   * it closed. Returns whether it closed by itself.
   */
  async function leaves(page, field, problems, what) {
    await committed(page);
    if ((await field.count()) === 0 || !(await field.evaluate((e) => e.isConnected))) return true;
    problems.push(`${what}: the editor is still open`);
    await field.press('Escape').catch(() => {});
    await committed(page);
    if (await field.count()) await field.locator('xpath=ancestor::form').getByRole('button', { name: 'Cancel' }).click().catch(() => {});
    await committed(page);
    return false;
  }

  /** toucher sends CDP touch events to the page: send(type, x, y); send.detach() when done. */
  async function toucher(page) {
    const cdp = await page.context().newCDPSession(page);
    const send = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    send.detach = () => cdp.detach();
    return send;
  }

  /** The number a stepper shows (its number button's words). */
  const shownNumber = async (group) => Number(/^(\d+)/.exec((await group.getByRole('button', { name: /Type a number$/ }).getAttribute('aria-label')) ?? '')?.[1]);

  /**
   * tapOnce taps a stepper's "One more" with a real touch (CDP touch events, as the deleted M7 case
   * did) and counts what reached the page's consumer: /kit wraps each handler it gives a control in
   * heard, which dispatches 'kit-heard' (KitPage.tsx). One tap is one report, and the number one
   * more (the deleted case's "a tap steps once", counted, in the page and in the sheet): a report
   * made twice with the same value shows one more but is two. The touch's start and end are sent with
   * the page's clock stopped (paused), so the tap is a tap however slow this process is. Read once a
   * report has arrived or the number has changed (either ends the wait, so a report that changes
   * nothing is named, review 9 finding 5): the press reports and React commits in the one event, so
   * the count is settled then. A later, delayed report is not looked for. Returns the problems.
   */
  async function tapOnce(page, group, where) {
    await listen(page);
    const more = group.getByRole('button', { name: /^One more/ });
    const number = group.getByRole('button', { name: /Type a number$/ });
    await more.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await presented(page);
    const was = await number.getAttribute('aria-label');
    const before = await heardSoFar(page);
    const b = await more.boundingBox();
    const send = await toucher(page);
    await paused(page, async () => {
      await send('touchStart', b.x + b.width / 2, b.y + b.height / 2);
      await send('touchEnd');
    }, { live: true });
    await send.detach();
    const read = async () => ({ heard: (await heardSoFar(page)) - before, now: await number.getAttribute('aria-label') });
    try {
      await page.waitForFunction(([e, was, before]) => window.__heard > before || e.getAttribute('aria-label') !== was, [await number.elementHandle(), was, before]);
    } catch (err) {
      const r = await read();
      return [`${where}: a tap on "One more" at "${was}": nothing came of it (${r.heard} reports, the number "${r.now}"; ${String(err).split('\n')[0]})`];
    }
    const { heard, now } = await read();
    const once = `${Number(/^(\d+)/.exec(was)?.[1]) + 1} lights. Type a number`;
    return heard === 1 && now === once ? [] : [`${where}: a tap on "One more" at "${was}" reached the consumer ${heard} times, and the number says "${now}": not once, and "${once}"`];
  }

  /**
   * stepperGestures holds what the deleted M7 and M8 cases held of each of a stepper's two buttons, in
   * the scroller it is in (the page, or a sheet's panel): a vertical swipe begun on the button scrolls
   * and steps nothing, and reaches no consumer; a finger held on it steps three times or more (the rule's
   * 450 and 80 ms are pressRepeat.test.ts's; here 730 ms of the page's clock), and a pan after that is
   * the hold's, so nothing scrolls (the touchmove listener each button carries, Settings.tsx). Each
   * gesture is sent with the page's clock stopped, so no hold can start inside a swipe however slow
   * this process is, and the hold's time is exactly what runFor gives it. Returns the problems.
   */
  async function stepperGestures(page, send, group, scroller, where) {
    const problems = [];
    const top = () => scroller.evaluate((s) => s.scrollTop);
    const down = () => scroller.evaluate((s) => (s.scrollHeight - s.clientHeight - s.scrollTop >= s.scrollTop ? 1 : -1));
    for (const which of ['One less', 'One more']) {
      const button = group.getByRole('button', { name: new RegExp(`^${which}`) });
      const place = async () => {
        await button.evaluate((e) => e.scrollIntoView({ block: 'center' }));
        await presented(page);
        const b = await button.boundingBox();
        return { x: b.x + b.width / 2, y: b.y + b.height / 2, dir: await down(), top: await top(), n: await shownNumber(group), heard: await heardSoFar(page) };
      };
      // A swipe.
      let at = await place();
      await paused(page, async () => {
        await send('touchStart', at.x, at.y);
        for (const dy of [-20, -60, -100, -140]) await send('touchMove', at.x, at.y + at.dir * dy);
        await send('touchEnd');
      });
      await presented(page);
      if ((await top()) === at.top) problems.push(`${where}: a swipe begun on "${which}" did not scroll`);
      if ((await shownNumber(group)) !== at.n) problems.push(`${where}: a swipe begun on "${which}" stepped: ${at.n} to ${await shownNumber(group)}`);
      const heard = (await heardSoFar(page)) - at.heard;
      if (heard) problems.push(`${where}: a swipe begun on "${which}": ${heard} reports reached the consumer`);
      // A hold, then a pan.
      at = await place();
      const held = await paused(page, async () => {
        await send('touchStart', at.x, at.y);
        await page.clock.runFor(450 + 3 * 80 + 40);
        await committed(page);
        const n = await shownNumber(group);
        for (const dy of [-20, -60, -100, -140]) await send('touchMove', at.x, at.y + at.dir * dy);
        await send('touchEnd');
        return n;
      }, { live: true });
      await presented(page);
      const steps = which === 'One more' ? held - at.n : at.n - held;
      if (steps < 3) problems.push(`${where}: a finger held on "${which}" for 730 ms of the page's clock: ${at.n} to ${held}, not three steps or more`);
      if ((await top()) !== at.top) problems.push(`${where}: a finger held on "${which}", then panned: it scrolled`);
    }
    return problems;
  }

  /**
   * rangeScrolls sends the slow-start-then-up path (the kept case's, Chrome's own order) to each named
   * slider in a scroller, as the deleted M1 case did to the sheet's two: the scroller scrolls, the value
   * stays, and no report reaches the consumer. Sent with the page's clock stopped. Returns the problems.
   */
  async function rangeScrolls(page, send, within, names, scroller, where) {
    const problems = [];
    for (const name of names) {
      const range = within.getByRole('slider', { name, exact: true });
      await range.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await presented(page);
      const b = await range.boundingBox();
      const x = b.x + b.width * 0.6;
      const y = b.y + b.height / 2;
      const was = { value: await range.inputValue(), top: await scroller.evaluate((s) => s.scrollTop), heard: await heardSoFar(page) };
      const dir = await scroller.evaluate((s) => (s.scrollHeight - s.clientHeight - s.scrollTop >= s.scrollTop ? 1 : -1));
      await paused(page, async () => {
        await send('touchStart', x, y);
        for (const [dx, dy] of [[1, 0], [2, 0], [3, -1], [4, -1], [5, -2], [6, -2], [6, -40], [6, -90], [6, -140]]) await send('touchMove', x + dx, y + dir * dy);
        await send('touchEnd');
      });
      await presented(page);
      if ((await scroller.evaluate((s) => s.scrollTop)) === was.top) problems.push(`${where}: a slow start then up on "${name}" did not scroll`);
      if ((await range.inputValue()) !== was.value) problems.push(`${where}: a slow start then up on "${name}" moved it: ${was.value} to ${await range.inputValue()}`);
      const heard = (await heardSoFar(page)) - was.heard;
      if (heard) problems.push(`${where}: a slow start then up on "${name}": ${heard} reports reached the consumer`);
    }
    return problems;
  }

  /** linkLost and linkBack cut the page's socket and give it back, each settled on the gate (the stale mark; live again). */
  const linkLost = async (page, link) => {
    await link.down();
    await page.waitForFunction(() => document.querySelector('[data-gate]')?.hasAttribute('data-stale'));
  };
  const linkBack = async (page, link) => {
    link.up();
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true' && !document.querySelector('[data-gate][data-stale]'));
  };

  /**
   * pointer is one finger or the mouse, at a point: down(x, y), to(x, y), up(). A finger's first moves on a
   * range are sideways and small, so the browser declines the pan and the touch is the slider's drag.
   */
  function pointer(page, send) {
    if (!send) return { kind: 'mouse', down: async (x, y) => { await page.mouse.move(x, y); await page.mouse.down(); }, to: (x, y) => page.mouse.move(x, y), up: () => page.mouse.up() };
    return {
      kind: 'touch',
      down: async (x, y) => { await send('touchStart', x, y); for (const dx of [1, 2, 3, 12]) await send('touchMove', x + dx, y); },
      to: (x, y) => send('touchMove', x, y),
      up: () => send('touchEnd'),
    };
  }

  /**
   * cutHold holds the deleted M5 case's held stepper on the page's clock: a hold on "One more" steps; the
   * link is lost while it is held, and in a further second of the page's clock nothing more is stepped; the
   * link comes back with it still down, and in another second nothing starts again; it lifts, and still
   * nothing. By a finger at 390, and by the mouse at 1440 as the deleted case held it (review 10, finding
   * 6). usePressRepeat stops its machine when the control goes off, React Aria ends the press, and the
   * press's permit is void from then (gestures.ts): the read holds that the page shows none defeated.
   * Leaves the link up. Returns the problems.
   */
  async function cutHold(page, link, send) {
    const problems = [];
    const width = await page.evaluate(() => innerWidth);
    const p = pointer(page, send);
    const where = `at ${width} px, by ${p.kind === 'mouse' ? 'the mouse' : 'a finger'}`;
    const group = page.getByRole('group', { name: 'Band width', exact: true });
    const more = group.getByRole('button', { name: /^One more/ });
    await more.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await presented(page);
    const b = await more.boundingBox();
    const x = b.x + b.width / 2;
    const y = b.y + b.height / 2;
    const start = await shownNumber(group);
    const seen = {};
    try {
      await paused(page, async () => {
        if (p.kind === 'mouse') await page.mouse.move(x, y);
        if (p.kind === 'mouse') await page.mouse.down();
        else await send('touchStart', x, y);
        await page.clock.runFor(450 + 2 * 80 + 40);
        await committed(page);
        await link.down();
        await page.waitForFunction(() => document.querySelector('[data-gate]')?.hasAttribute('data-stale'));
        await committed(page);
        seen.cut = await shownNumber(group);
        await page.clock.runFor(1000);
        await committed(page);
        seen.lost = await shownNumber(group);
      }, { live: true });
    } finally {
      link.up();
    }
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true' && !document.querySelector('[data-gate][data-stale]'));
    await paused(page, async () => {
      await page.clock.runFor(1000);
      await committed(page);
      seen.back = await shownNumber(group);
      await p.up();
      await page.clock.runFor(200);
      await committed(page);
      seen.lifted = await shownNumber(group);
    });
    if (!(seen.cut >= start + 2)) problems.push(`${where}: held on "One more": ${start} to ${seen.cut} before the link was lost, not two steps or more`);
    for (const [when, n] of [['in the second after the link was lost', seen.lost], ['in the second after it came back', seen.back], ['when it lifted', seen.lifted]]) {
      if (n !== seen.cut) problems.push(`${where}: the hold cut by the link: ${seen.cut} to ${n} ${when}`);
    }
    return problems;
  }

  /**
   * cutDrag holds the deleted M5 and M6 cases on one range, by the mouse (at 1440) or a finger (at 390), as
   * those cases ran them on the brightness strip and on Speed (review 10, finding 6), counting what reaches
   * the consumer (kit-heard):
   *   - a drag under way when the link is lost moves and reports nothing after the cut, moved while lost and
   *     moved and released once the link is back (the deleted M6 interrupted drag's recovery);
   *   - a press begun while the link is lost, moved and released once it is back, changes and reports nothing;
   *   - then a fresh press and release, on a page that can act and with its clock stopped from the press to
   *     the read (review 10, finding 1: the gate's evidence runs out while this process is held up), sets
   *     the value and reports it, and on the strip commits "Let go at N%." (review 9 finding 11).
   * Each read follows the event it reads, settled: a range reports in the event. Leaves the link up.
   */
  /**
   * settingKinds reads what only a browser shows of WP5's kinds of setting on /kit, at the width the
   * page is at (390 px), each the rendered read of a rule held below the browser:
   *   - the generated screen draws a control for each row its pattern's schema gives (catalog.test.ts
   *     holds every pattern's rows; this is SettingsColumn drawing Chase's);
   *   - the wheel, the palette list and its stars, the dial, a band handle and See-through by the
   *     keyboard alone (their wiring; the steps are their components');
   *   - Seed (gesture.ts, review 3's M2): a number it cannot take, then Tab, shows the kit's seed again
   *     and reports nothing; a good one is reported;
   *   - a release-only setting (Bursts) whose drag lost its pointer capture and was released outside,
   *     and one whose drag was cut by the link (gesture.ts's lapse, review 3's M3 and M1): each shows
   *     the kit's value again and reports nothing; the next key is reported;
   *   - a band: a click with a 3 px tremble on the chosen band opens its color and reorders nothing
   *     (arbiter.ts, review 2's R2), a drag past its neighbor's middle reorders (the strip's layout);
   *   - a finger moving up from the dial scrolls and turns nothing; one moving sideways turns it
   *     (arbiter.ts and the drag surface's pan-y, review 1's M2);
   *   - warm white's strip takes most of its row, its percentage at the row's end, at 100% and 130%
   *     text (review 1's S1); the palette names end before their stars at 130% (review 2's S2).
   * Returns the problems found.
   */
  /**
   * FX4 review 2, R2-M4 (decision 36): the settings column hands on a stepped value's adjustment as its setting gives
   * it (the cell: data-last-adjustment on the generated column). Keys on one of its sliders are one adjustment; the
   * keyboard leaving and coming back begins another.
   */
  async function settingAdjustment(page) {
    const problems = [];
    const gen = page.locator('[data-generated]');
    await within(page, 'the generated column', page.locator('[data-generated][data-pattern]').first().waitFor({ timeout: 0 }));
    const slider = gen.locator('input[type=range]').first();
    await slider.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    const adj = () => gen.getAttribute('data-last-adjustment');
    await slider.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    const first = await adj();
    await page.keyboard.press('ArrowLeft');
    const same = await adj();
    await page.locator('body').focus();
    await slider.evaluate((e) => e.blur());
    await slider.focus();
    await page.keyboard.press('ArrowRight');
    const next = await adj();
    if (!first) problems.push('the settings column handed on no adjustment for a slider\'s keys');
    if (first !== same) problems.push(`one visit's keys are two adjustments: ${first} then ${same}`);
    if (!next || next === first) problems.push(`the keyboard left and came back: the same adjustment (${first}, ${next})`);
    return problems;
  }

  async function settingKinds(page, link, send) {
    const problems = [];
    await listen(page);
    const center = async (loc) => {
      await loc.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await presented(page);
      const b = await loc.boundingBox();
      return [b.x + b.width / 2, b.y + b.height / 2];
    };

    // The generated screen: a control for each row of Chase.
    const site = await (await fetch(gs.url + '/api/ui/v1/site')).json();
    const chase = site.patterns.find((p) => p.id === 'chase');
    const want = sections(chase.name, chase.settings ?? [], site.common_settings ?? []).flatMap((x) => x.rows.map((r) => r.key)).sort();
    const gen = page.locator('[data-generated]');
    await page.locator('[data-generated][data-pattern="chase"]').waitFor();
    const keys = await gen.locator('[data-setting]').evaluateAll((els) => els.map((e) => [e.getAttribute('data-setting'), !!e.querySelector('button, input, [role="slider"]')]));
    const drawn = keys.map(([k]) => k).sort();
    if (JSON.stringify(drawn) !== JSON.stringify(want)) problems.push(`the generated screen draws ${JSON.stringify(drawn)} for Chase, not its rows ${JSON.stringify(want)}`);
    for (const [k, control] of keys) if (!control) problems.push(`the generated screen's ${k} has nothing to press`);

    // By the keyboard alone.
    const color = page.locator('section[aria-labelledby="kit-color"]');
    const wheel = color.getByRole('slider', { name: 'Color wheel' }).first();
    const rows = color.getByRole('radiogroup', { name: 'Palette', exact: true });
    const star = color.getByRole('button', { name: 'Favorite: Autumn' }).first();
    const dial = page.getByRole('slider', { name: 'Direction', exact: true });
    const bands = page.locator('section[aria-labelledby="kit-bands"]');
    const right = bands.getByRole('slider', { name: 'Right edge of band 1' }).first();
    const see = page.locator('section[aria-labelledby="kit-see-through"]');
    const keyed = await paused(page, async () => {
      const got = {};
      await wheel.focus();
      got.wheelAt = await wheel.getAttribute('aria-valuetext');
      for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
      got.around = await wheel.getAttribute('aria-valuetext');
      for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowDown');
      got.inward = await wheel.getAttribute('aria-valuetext');
      await rows.getByRole('radio', { name: 'Rainbow' }).focus();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Space');
      got.palette = await rows.getByRole('radio', { name: 'Autumn' }).getAttribute('aria-checked');
      await star.focus();
      await page.keyboard.press('Enter');
      got.star = await star.getAttribute('aria-pressed');
      await dial.focus();
      await page.keyboard.press('ArrowRight');
      got.dial = await dial.getAttribute('aria-valuenow');
      await bands.getByRole('button', { name: /^Orange/ }).first().focus();
      await page.keyboard.press('Enter');
      await right.focus();
      await page.keyboard.press('ArrowRight');
      got.edge = await right.getAttribute('aria-valuenow');
      await see.getByRole('radio', { name: /^Mixes with it/ }).first().focus();
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('Space');
      await committed(page);
      got.written = (await see.getByText(/^Writes blend/).first().innerText()).trim();
      got.says = await color.getByText('Orange, a little pale + 10% warm white').count();
      return got;
    }, { live: true });
    const wantKeys = { wheelAt: 'Red', around: 'Orange', inward: 'Orange, a little pale', palette: 'true', star: 'true', dial: '41', edge: '25', written: 'Writes blend replace, opacity 1', says: 1 };
    for (const [k, v] of Object.entries(wantKeys)) if (keyed[k] !== v) problems.push(`by the keyboard: ${k} is ${JSON.stringify(keyed[k])}, not ${JSON.stringify(v)}`);

    // Seed: a number it cannot take, then Tab: the kit's seed again, nothing reported; a good one is.
    // the kinds' Seed (the Rows section's "Seed" is a plain field, which holds no value of its own)
    const seed = page.locator('section[aria-labelledby="kit-kinds"]').getByRole('textbox', { name: 'Seed' });
    await seed.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    const seedWas = await seed.inputValue();
    const seeded = await paused(page, async () => {
      const heard = await heardSoFar(page);
      await seed.fill('70000');
      await page.keyboard.press('Tab');
      await committed(page);
      const bad = { shown: await seed.inputValue(), heard: (await heardSoFar(page)) - heard };
      await seed.fill('123');
      await page.keyboard.press('Tab');
      await committed(page);
      return { bad, good: { shown: await seed.inputValue(), heard: (await heardSoFar(page)) - heard } };
    }, { live: true });
    if (seeded.bad.shown !== seedWas || seeded.bad.heard !== 0) problems.push(`Seed: 70000 typed, then Tab, shows ${JSON.stringify(seeded.bad.shown)} and reported ${seeded.bad.heard} times, not ${JSON.stringify(seedWas)} and none`);
    if (seeded.good.shown !== '123' || seeded.good.heard < 1) problems.push(`Seed: 123 typed, then Tab, shows ${JSON.stringify(seeded.good.shown)} and reported ${seeded.good.heard} times`);

    // Bursts, which goes only on release: its drag ended by a lost capture, then by the link.
    await gen.getByRole('button', { name: /^Pattern/ }).click();
    await page.locator('dialog[open]').getByRole('radio', { name: 'Burst', exact: true }).click();
    await page.locator('[data-generated][data-pattern="burst"]').waitFor();
    if (await page.locator('dialog[open]').count()) await page.keyboard.press('Escape');
    const bursts = gen.getByRole('slider', { name: 'Bursts', exact: true });
    const [bx, by] = await center(bursts);
    const bw = (await bursts.boundingBox()).width;
    const was = await bursts.getAttribute('aria-valuetext');
    // Each gesture is pressed and read with the page's clock stopped and the link live (paused), so a test
    // process held up cannot let the link's deadline end it; the turn after a release in which the gesture
    // lapses (gesture.ts, watchEnds) is run by hand. The link's loss, on the second route, is its own step.
    const read = async (heard) => {
      await page.clock.runFor(1); // the turn after the release, in which the gesture lapses
      await committed(page);
      return { shown: await bursts.getAttribute('aria-valuetext'), heard: (await heardSoFar(page)) - heard };
    };
    for (const route of ['its capture lost, released outside', 'the link lost, released once it is back']) {
      const heard = await heardSoFar(page);
      const press = async () => {
        await page.mouse.move(bx - bw * 0.3, by);
        await page.mouse.down();
        await page.mouse.move(bx + bw * 0.3, by, { steps: 5 });
        return bursts.getAttribute('aria-valuetext');
      };
      let moved, after;
      if (route.startsWith('its capture')) {
        after = await paused(page, async () => {
          moved = await press();
          await page.evaluate(() => { for (const e of document.querySelectorAll('*')) if (e.hasPointerCapture?.(1)) e.releasePointerCapture(1); });
          await page.mouse.move(5, 5, { steps: 3 });
          await page.mouse.up();
          return read(heard);
        }, { live: true });
      } else {
        moved = await paused(page, press, { live: true });
        await linkLost(page, link); // the route itself: the link goes while the drag is held
        await linkBack(page, link);
        after = await paused(page, async () => {
          await page.mouse.move(bx + bw * 0.35, by);
          await page.mouse.up();
          return read(heard);
        }, { live: true });
      }
      if (moved === was) problems.push(`Bursts, ${route}: the drag never moved it from ${was}`);
      if (after.shown !== was || after.heard !== 0) problems.push(`Bursts, ${route}: shows ${JSON.stringify(after.shown)} and reported ${after.heard} times, not the kit's ${JSON.stringify(was)} and none`);
    }
    const next = await paused(page, async () => {
      const heard = await heardSoFar(page);
      await bursts.focus();
      await page.keyboard.press('ArrowRight');
      await committed(page);
      return { shown: await bursts.getAttribute('aria-valuetext'), heard: (await heardSoFar(page)) - heard };
    }, { live: true });
    if (next.heard !== 1 || next.shown === was) problems.push(`Bursts: the key after shows ${JSON.stringify(next.shown)} and was reported ${next.heard} times, not once`);
    await gen.getByRole('button', { name: /^Pattern/ }).click();
    await page.locator('dialog[open]').getByRole('radio', { name: 'Chase', exact: true }).click();
    await page.locator('[data-generated][data-pattern="chase"]').waitFor();
    if (await page.locator('dialog[open]').count()) await page.keyboard.press('Escape');

    // A band: a click with a tremble opens its color and reorders nothing; a drag past its neighbor reorders.
    const order = () => bands.locator('[data-band]').first().evaluate((e) => [...e.parentElement.querySelectorAll('[data-band]')].map((b) => getComputedStyle(b).backgroundColor).join());
    const band = (i) => bands.locator(`[data-band="${i}"]`).first();
    const before = await order();
    const [x0, y0] = await center(band(0));
    const opened = page.locator('dialog[open]');
    const tremble = await paused(page, async () => {
      await page.mouse.move(x0, y0);
      await page.mouse.down();
      await page.mouse.move(x0 + 3, y0);
      await page.mouse.up();
      await committed(page);
      return { open: (await opened.count()) === 1, order: await order() };
    }, { live: true });
    if (!tremble.open) problems.push('a click with a 3 px tremble on the chosen band did not open its color');
    if (tremble.order !== before) problems.push('a click on a band reordered the bands');
    if (tremble.open) {
      // The color it opened waits for the link like the bands it edits (review 2's S1): with the link
      // lost, its swatches are disabled and say why, and a press on one reaches nothing.
      await linkLost(page, link);
      const green = opened.getByRole('radio', { name: 'Green' });
      const lost = await green.evaluate((e) => {
        const ids = [e, ...e.querySelectorAll('*'), e.closest('[aria-describedby]')].flatMap((x) => (x?.getAttribute('aria-describedby') ?? '').split(' ')).filter(Boolean);
        return { disabled: e.matches(':disabled, [aria-disabled="true"], [data-disabled]'), why: ids.map((id) => document.getElementById(id)?.textContent.trim()).filter(Boolean).join(' ') };
      });
      const heardThen = await heardSoFar(page);
      await green.click({ force: true }).catch(() => {});
      await committed(page);
      if (!lost.disabled) problems.push("with the link lost, the band's color dialog's Green is not disabled");
      if (!lost.why) problems.push("with the link lost, the band's color dialog's Green says no reason");
      if ((await heardSoFar(page)) !== heardThen) problems.push(`with the link lost, a press on the band's color dialog's Green was reported`);
      await linkBack(page, link);
      await page.keyboard.press('Escape');
    }
    await opened.waitFor({ state: 'detached' }).catch(() => problems.push('the band\'s color did not close on Escape'));
    const b0 = await band(0).boundingBox();
    const b1 = await band(1).boundingBox();
    const dragged = await paused(page, async () => {
      await page.mouse.move(b0.x + b0.width / 2, b0.y + b0.height / 2);
      await page.mouse.down();
      await page.mouse.move(b1.x + b1.width / 2 + b0.width / 2 + 4, b0.y + b0.height / 2, { steps: 8 });
      await page.mouse.up();
      await committed(page);
      return order();
    }, { live: true });
    if (dragged === before) problems.push('a drag of band 1 past its neighbor\'s middle reordered nothing');

    // The dial by a finger: up scrolls and turns nothing; sideways turns it.
    const [dx, dy] = await center(dial);
    const up = await paused(page, async () => {
      const turned = await dial.getAttribute('aria-valuenow');
      const heard = await heardSoFar(page);
      const top = await page.evaluate(() => scrollY);
      await send('touchStart', dx, dy + 40);
      for (let i = 1; i <= 6; i++) await send('touchMove', dx + i, dy + 40 - i * 16);
      await send('touchEnd');
      await presented(page);
      return { scrolled: (await page.evaluate(() => scrollY)) !== top, turned: (await dial.getAttribute('aria-valuenow')) !== turned, heard: (await heardSoFar(page)) - heard, at: await dial.getAttribute('aria-valuenow') };
    }, { live: true });
    if (!up.scrolled) problems.push('a finger moving up from the dial did not scroll the page');
    if (up.turned || up.heard) problems.push(`a finger moving up from the dial turned it to ${up.at}`);
    const [sx, sy] = await center(dial);
    const sideways = await paused(page, async () => {
      const heard = await heardSoFar(page);
      await send('touchStart', sx - 40, sy - 30);
      for (let i = 1; i <= 6; i++) await send('touchMove', sx - 40 + i * 14, sy - 30);
      await send('touchEnd');
      await committed(page);
      return (await heardSoFar(page)) - heard;
    }, { live: true });
    if (!sideways) problems.push('a finger moving sideways on the dial did not turn it');

    // Warm white's strip, and the palette names beside their stars, as laid out.
    const warm = color.getByRole('slider', { name: 'Warm white' }).first();
    for (const scale of [1, 1.3]) {
      await page.evaluate((s) => { document.documentElement.style.fontSize = s === 1 ? '' : `${s * 100}%`; }, scale);
      await warm.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await presented(page);
      const fit = await warm.evaluate((input) => {
        // its block: the one under the "Warm white" heading; its percentage: the strip's number, at the end
        let block = input.parentElement;
        while (block && ![...block.querySelectorAll('h3')].some((h) => h.textContent.trim() === 'Warm white')) block = block.parentElement;
        const pct = [...block.querySelectorAll('[aria-hidden="true"]')].find((e) => /\d%$/.test(e.textContent.trim()));
        const r = block.getBoundingClientRect();
        return { strip: input.parentElement.getBoundingClientRect().width, row: r.width, pctEnd: pct?.getBoundingClientRect().right ?? 0, rowEnd: r.right };
      });
      if (fit.strip < fit.row * 0.55) problems.push(`at ${scale * 100}% text, warm white's strip is ${Math.round(fit.strip)} px of its ${Math.round(fit.row)} px row`);
      if (fit.pctEnd < fit.rowEnd - 40) problems.push(`at ${scale * 100}% text, warm white's percentage ends ${Math.round(fit.rowEnd - fit.pctEnd)} px before its row's end`);
      if (scale === 1) continue;
      await rows.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await presented(page);
      problems.push(...(await color.evaluate((sec) => {
        const out = [];
        const stars = [...sec.querySelectorAll('button[aria-label^="Favorite: "]')];
        for (const r of sec.querySelectorAll('[role=radiogroup][aria-label="Palette"] [role=radio]')) {
          const name = r.lastElementChild;
          const label = name.textContent.trim();
          const st = stars.find((x) => x.getAttribute('aria-label') === `Favorite: ${label}`);
          if (!st) continue;
          const range = document.createRange();
          range.selectNodeContents(name);
          const words = [...range.getClientRects()].reduce((m, x) => Math.max(m, x.right), 0);
          if (words > st.getBoundingClientRect().left - 4) out.push(`at 130% text, the palette "${label}": its words end at ${Math.round(words)}, its star begins at ${Math.round(st.getBoundingClientRect().left)}`);
        }
        return out;
      })));
    }
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
    return problems;
  }

  async function cutDrag(page, link, name, send) {
    const problems = [];
    const width = await page.evaluate(() => innerWidth);
    const p = pointer(page, send);
    const where = `at ${width} px, "${name}" by ${p.kind === 'mouse' ? 'the mouse' : 'a finger'}`;
    const range = page.getByRole('slider', { name, exact: true }).first();
    const strip = name === 'Brightness of Plum dusk';
    const letGo = () => page.getByText(/Let go at|Each strip reports|Abandoned: nothing set/).first().innerText();
    await listen(page);
    await range.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await presented(page);
    const b = await range.boundingBox();
    const at = (f) => [b.x + b.width * f, b.y + b.height / 2];
    const value = () => range.inputValue();
    try {
      // A drag under way when the link goes, moved while lost, then moved and released once it is back.
      await p.down(...at(0.3));
      await p.to(...at(0.4));
      await linkLost(page, link);
      const cut = { value: await value(), heard: await heardSoFar(page), said: strip ? await letGo() : null };
      await p.to(...at(0.7));
      if ((await value()) !== cut.value) problems.push(`${where}: a drag under way when the link was lost moved on: ${cut.value} to ${await value()}`);
      await linkBack(page, link);
      await p.to(...at(0.75));
      await p.up();
      if ((await value()) !== cut.value) problems.push(`${where}: the drag cut by the link, moved and released once it was back: ${cut.value} to ${await value()}`);
      if ((await heardSoFar(page)) !== cut.heard) problems.push(`${where}: the drag cut by the link reported ${(await heardSoFar(page)) - cut.heard} times after the cut`);
      if (strip && (await letGo()) !== cut.said) problems.push(`${where}: the drag cut by the link committed: ${JSON.stringify(await letGo())}`);
      // A press begun while the link is lost, moved and released once it is back.
      await linkLost(page, link);
      const was = { value: await value(), heard: await heardSoFar(page) };
      await p.down(...at(0.2));
      await linkBack(page, link);
      await p.to(...at(0.25));
      await p.up();
      if ((await value()) !== was.value) problems.push(`${where}: a press begun while the link was lost changed it: ${was.value} to ${await value()}`);
      if ((await heardSoFar(page)) !== was.heard) problems.push(`${where}: a press begun while the link was lost reported ${(await heardSoFar(page)) - was.heard} times`);
    } finally {
      await p.up().catch(() => {});
      if (await page.evaluate(() => !!document.querySelector('[data-gate][data-stale]'))) await linkBack(page, link);
    }
    // A fresh press and release, from the press to the read with the page's clock stopped.
    const fresh = await paused(page, async () => {
      const before = { value: await value(), heard: await heardSoFar(page) };
      if (p.kind === 'mouse') {
        await page.mouse.move(...at(0.8));
        await page.mouse.down();
        await page.mouse.up();
      } else {
        await send('touchStart', ...at(0.8));
        await send('touchEnd');
      }
      await committed(page);
      return { before, after: await value(), heard: (await heardSoFar(page)) - before.heard, said: strip ? await letGo() : null };
    }, { live: true });
    if (fresh.after === fresh.before.value) problems.push(`${where}: a fresh press at 80% left it at ${fresh.before.value}`);
    if (fresh.heard < 1) problems.push(`${where}: a fresh press and release reported nothing`);
    if (strip && fresh.said !== `Let go at ${fresh.after}%.`) problems.push(`${where}: a fresh press and release at ${fresh.after}% committed ${JSON.stringify(fresh.said)}, not "Let go at ${fresh.after}%."`);
    return problems;
  }

  /**
   * limitWords reads, as rendered, why each stepper limit is off (the deleted kinds-of-setting and S1
   * cases, at 390): the least's "One less" disabled and its group described by "A band is at least 1
   * light", the most's "One more" disabled and its group by "12 bands is the most". Returns the problems.
   */
  async function limitWords(page) {
    const problems = [];
    for (const [group, button, why] of [['Band width, at its least', /^One less/, 'A band is at least 1 light'], ['Bands, at the most', /^One more/, '12 bands is the most']]) {
      const g = page.getByRole('group', { name: group, exact: true });
      if (!(await g.getByRole('button', { name: button }).isDisabled())) problems.push(`"${group}": its ${button.source.slice(1)} is not disabled`);
      const line = await g.getAttribute('aria-describedby');
      const said = line ? await page.locator(`[id="${line}"]`).innerText() : null;
      if (said !== why) problems.push(`"${group}": its line says ${JSON.stringify(said)}, not "${why}"`);
    }
    return problems;
  }

  /**
   * reasons reads each disabled control's description as Chrome's accessibility tree computes it
   * (CDP Accessibility.getFullAXTree), the deleted M3 case's ten and the switch case's one, at the width the page is at: each
   * must be disabled (a group, or a radio group, carries it for its parts) and its description must
   * say this reason, not merely something (the sweep's undescribed holds only that one exists). A
   * group's one line is shared: "Favorites" in "Filters, none to choose" says its group's reason.
   * Returns the problems found, each with the width.
   */
  async function reasons(page) {
    const width = await page.evaluate(() => innerWidth);
    const cdp = await page.context().newCDPSession(page);
    const { nodes } = await cdp.send('Accessibility.getFullAXTree');
    await cdp.detach();
    const ax = new Map();
    for (const n of nodes) {
      const name = n.name?.value;
      if (!name || n.ignored) continue;
      const key = `${n.role?.value}:${name}`;
      ax.set(key, [...(ax.get(key) ?? []), { desc: n.description?.value ?? '', disabled: !!n.properties?.some((p) => p.name === 'disabled' && p.value.value) }]);
    }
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
      ['switch:Bounces at the ends', 'This pattern does not bounce'], // the deleted switch case, at 1440
    ];
    const problems = [];
    for (const [key, why] of want) {
      const found = (ax.get(key) ?? []).filter((n) => n.disabled || key.startsWith('group') || key.startsWith('radiogroup'));
      if (!found.some((n) => n.desc === why)) problems.push(`at ${width} px: ${key} is described ${JSON.stringify(ax.get(key) ?? 'by nothing: not found')}, not "${why}"`);
    }
    return problems;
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
    const { ctx, page, link } = await open(PHONE);
    try {
      await still(page, true);
      const range = page.getByRole('slider', { name: 'Brightness of Plum dusk' });
      await range.focus();
      await paused(page, async () => {
        await page.keyboard.press('ArrowLeft');
        await page.getByText('Let go at 79%.').waitFor(); // the change event: a key's step is a whole change
      }, { live: true });
      const problems = await computed(page); // with the range's keyboard focus on
      // The range speaks its value as words (S5): the strip's, held back by the power supply (the words are units.test.ts's).
      const spoken = await range.getAttribute('aria-valuetext');
      if (spoken !== '79 percent, held back by the power supply') problems.push(`the strip says ${JSON.stringify(spoken)}`);
      // The Palette slider's words before the editor below changes it (the deleted S5 case).
      const palette = await page.getByRole('slider', { name: 'Palette repeats every', exact: true }).first().getAttribute('aria-valuetext');
      if (palette !== '3 meters, 10 feet, 180 lights') problems.push(`the Palette slider says ${JSON.stringify(palette)}, not "3 meters, 10 feet, 180 lights"`);
      // What the deleted cases read at 390 px too: each slider's live ring, the type scale, and the
      // motion tokens and the sheet under reduced motion.
      problems.push(...(await liveRanges(page)), ...(await typeScale(page)), ...(await reduced(page, link, { tap: true })));
      await listen(page);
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
        const heardBefore = await heardSoFar(page);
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
        await paused(page, async () => {
          await send('touchStart', x, y);
          for (const [dx, dy] of path) await send('touchMove', x + dx, y + dy);
          await send('touchEnd');
        }, { live: true });
        await presented(page); // the browser's scroll, drawn
        const events = await page.evaluate(() => { window.__traceStop.abort(); return window.__trace; });
        traces[name] = { want, events };
        const scrolled = (await page.evaluate(() => scrollY)) !== top;
        const changed = (await range.inputValue()) !== before;
        const what = scrolled && changed ? 'both' : scrolled ? 'scroll' : changed ? 'drag' : 'neither';
        if (what !== want) problems.push(`${name}: ${what} (wanted ${want})`);
        // A scroll the browser takes reports nothing at all, not even a change undone (the deleted M1 case counted reports).
        const heard = (await heardSoFar(page)) - heardBefore;
        if (want === 'scroll' && heard) problems.push(`${name}: the page scrolled, and ${heard} reports reached the consumer`);
        const recorded = fixture.traces[name];
        if (!record && shape(events) !== shape(recorded.events)) problems.push(`${name}: Chrome ${browser.version()} sent ${shape(events)}; touchTraces.json (Chrome ${fixture.chrome}) has ${shape(recorded.events)}: record it again (GLOWSTACK_RECORD_TOUCH=1)`);
      }
      // Each of a stepper's buttons, in the page: a swipe scrolls and steps nothing; a hold steps, and a pan after it
      // is the hold's (the deleted M7 and M8 cases; the sheet's in reduced, above).
      problems.push(...(await stepperGestures(page, send, page.getByRole('group', { name: 'Band width', exact: true }), await page.evaluateHandle(() => document.scrollingElement), 'at 390 px: the page')));
      // Travels: six, one chosen, and a press chooses Ripple (the deleted kinds-of-setting case; the
      // rule's source is tools/kitcss.test.ts's, this is TravelTiles drawing every one and its selection wired).
      const travels = page.getByRole('radiogroup', { name: 'Travels' }).first();
      if ((await travels.getByRole('radio').count()) !== 6) problems.push(`${await travels.getByRole('radio').count()} travels, not 6`);
      await travels.getByRole('radio', { name: 'Ripple' }).click();
      if ((await travels.getByRole('radio', { name: 'Ripple' }).getAttribute('aria-checked')) !== 'true') problems.push('Ripple pressed, and not chosen');
      // The swatches and the wheel fit one line at 390 px (layout).
      const colors = page.getByRole('radiogroup', { name: 'Color' }).first();
      const tops = await colors.locator('xpath=..').locator('button').evaluateAll((bs) => new Set(bs.map((b) => Math.round(b.getBoundingClientRect().top))).size);
      if (tops !== 1) problems.push(`the swatches on ${tops} lines at 390 px`);
      // The W is drawn on a swatch whose color uses the white LED, and on no other (Swatches, Settings.tsx).
      const ws = await colors.getByRole('radio').evaluateAll((rs) => rs.map((r) => [r.getAttribute('aria-label'), /\bW\b/.test(r.textContent)]));
      if (!ws.some(([n]) => / with the white LED$/.test(n))) problems.push(`no swatch with the white LED to read: ${JSON.stringify(ws)}`);
      for (const [n, w] of ws) if (w !== / with the white LED$/.test(n)) problems.push(`the swatch "${n}" ${w ? 'draws' : 'does not draw'} the W`);
      // Three buttons on one line at 390 px take their widths from their words, none with its words
      // nearer than 12 px to its edge (the deleted case, by the same names), each with at least 12 px
      // inside its ends (Button.module.css's promise, as computed).
      const three = [];
      for (const n of ['Skip', 'Strip ends early', 'Can’t see it']) {
        const b = page.getByRole('button', { name: n, exact: true });
        if ((await b.count()) !== 1) { problems.push(`${await b.count()} buttons "${n}"`); continue; }
        three.push(await b.evaluate((e, n) => {
          const box = e.getBoundingClientRect();
          const words = [...e.querySelectorAll('span')].at(-1)?.getBoundingClientRect();
          const st = getComputedStyle(e);
          return { n, y: Math.round(box.y), w: Math.round(box.width), inset: words ? Math.min(words.left - box.left, box.right - words.right) : -1, pad: Math.min(parseFloat(st.paddingLeft), parseFloat(st.paddingRight)) };
        }, n));
      }
      if (three.length === 3) {
        if (new Set(three.map((b) => b.y)).size !== 1) problems.push(`the three buttons on ${new Set(three.map((b) => b.y)).size} lines`);
        if (new Set(three.map((b) => b.w)).size !== 3) problems.push(`the three buttons' widths ${three.map((b) => b.w).join(', ')}: not each from its words`);
        for (const b of three) if (b.inset < 12) problems.push(`"${b.n}": its words ${b.inset} px from its edge`);
        for (const b of three) if (b.pad < 12) problems.push(`"${b.n}": ${b.pad} px inside its ends, not 12`);
      }
      // A number editor's wiring at 390 px, the length's in each unit and the stepper's (the deleted M2, S1 and kinds-of-setting cases),
      // and each stepper limit's reason in words (the deleted kinds-of-setting and S1 cases).
      problems.push(...(await lengthEditor(page, '4.5')), ...(await lengthUnits(page)), ...(await stepperEditor(page)), ...(await limitWords(page)));
      // Both editors open when the link is lost (the deleted M5 case, at 390).
      problems.push(...(await lostEditors(page, link)));
      // A hold and a drag, each under way when the link is lost (the deleted M5 and M6 cases).
      problems.push(...(await cutHold(page, link, send)), ...(await cutDrag(page, link, 'Brightness of Plum dusk', send)), ...(await cutDrag(page, link, 'Speed', send)));
      // WP5's kinds of setting: what only a browser shows of them (settingKinds says what, and what holds each rule).
      problems.push(...(await settingKinds(page, link, send)));
      // FX4 review 2, R2-M4: the settings column hands on a stepped value's adjustment.
      problems.push(...(await settingAdjustment(page)));
      // A tap on a stepper's button reaches the consumer once, with the permit its press took (pressRepeat.ts
      // holds the rule; the sheet's stepper is tapped in reduced, above).
      problems.push(...(await tapOnce(page, page.getByRole('group', { name: 'Band width', exact: true }), 'at 390 px: the page')));
      // Every Tab stop on the page, here and at 1440 px (the deleted whole-page walk's two widths).
      const walks = [await everyStop(page)];
      // A chip row wider than its room shows its arrows at a desk's width: pressing one moves the row on (chipRow.ts says how far).
      await page.setViewportSize({ width: 1440, height: 900 });
      problems.push(...(await liveRanges(page)));
      // The length's editor at a desk's width too (the deleted M2 case ran at 390 and 1440), and every
      // disabled control's reason as the accessibility tree reports it (the deleted M3 case, at 1440).
      problems.push(...(await lengthEditor(page, '6')), ...(await lengthUnits(page)), ...(await lostEditors(page, link)), ...(await reasons(page)));
      // The hold and the drags cut by the link, by the mouse at a desk (the deleted M5 and M6 cases ran there).
      problems.push(...(await cutHold(page, link)), ...(await cutDrag(page, link, 'Brightness of Plum dusk')), ...(await cutDrag(page, link, 'Speed')));
      // Both kinds of range speak their value as words at each end, as the deleted S5 case pressed them
      // at a desk (the words are units.test.ts's; this is each component's wiring of them).
      const says = (name) => page.getByRole('slider', { name, exact: true }).first().getAttribute('aria-valuetext');
      const words = [];
      await page.getByRole('slider', { name: 'Brightness of Plum dusk', exact: true }).focus();
      await paused(page, async () => {
      await page.keyboard.press('Home');
      words.push(['Brightness of Plum dusk', 'Home', await says('Brightness of Plum dusk'), '0 percent']);
      await page.keyboard.press('End');
      words.push(['Brightness of Plum dusk', 'End', await says('Brightness of Plum dusk'), '100 percent, held back by the power supply']);
      await page.getByRole('slider', { name: 'Speed', exact: true }).first().focus();
      await page.keyboard.press('Home');
      words.push(['Speed', 'Home', await says('Speed'), '6.6 feet a second, toward the gate']);
      await page.keyboard.press('End');
      words.push(['Speed', 'End', await says('Speed'), '6.6 feet a second, toward the shed']);
      for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowLeft');
      words.push(['Speed', 'End, then 20 steps left', await says('Speed'), 'Stopped']);
      }, { live: true }); // each key a change of a control that changes the lights: on a page that can act
      for (const [name, keys, got, want] of words) if (got !== want) problems.push(`at 1440 px: the slider "${name}" after ${keys} says ${JSON.stringify(got)}, not "${want}"`);
      // The live switch with the keyboard's focus, as the deleted switch case focused it: its ring is
      // read with the demos' (review 4, finding 3: a rule for the live state alone was read by nothing).
      const sw = page.getByRole('switch', { name: 'Bounces at the ends' }).first();
      await sw.focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      problems.push(...(await computed(page, { liveSwitch: true })));
      // Then on, as the deleted case read it: Space, the switch on, its ring still 3 px outside the
      // drawn track (review 5, finding 3: a rule for the on state alone was read by nothing). Put back off.
      const swHandle = await sw.elementHandle();
      if ((await sw.getAttribute('aria-checked')) !== 'false') problems.push(`the live switch was ${await sw.getAttribute('aria-checked')} before Space, not off`);
      await paused(page, async () => {
        await page.keyboard.press('Space');
        await page.waitForFunction((e) => e.getAttribute('aria-checked') === 'true', swHandle);
      }, { live: true });
      const on = await sw.evaluate((e) => { const s = getComputedStyle(e); return { focused: e === document.activeElement && e.matches(':focus-visible'), style: s.outlineStyle, off: parseFloat(s.outlineOffset) + parseFloat(getComputedStyle(e, '::before').left) }; });
      if (!on.focused || on.style !== 'solid' || !(Math.abs(on.off - 3) < 0.01)) problems.push(`at 1440 px: the live switch "Bounces at the ends", on, with keyboard focus${on.focused ? '' : ' (lost)'}: ring ${on.style}, ${on.off} px outside the part drawn, not solid and 3`);
      await paused(page, async () => {
        await page.keyboard.press('Space');
        await page.waitForFunction((e) => e.getAttribute('aria-checked') === 'false', swHandle);
      }, { live: true });
      await swHandle.dispose();
      problems.push(...(await states(page, link)));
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
      // Tab out of a row scrolled part way, both its arrows shown (WP4 review 3, S1): React Aria's toolbar
      // focuses its last chip on the way out, which scrolls the row to its end, and Tab lands on More, which
      // that end removes. Focus stays on the page's controls, never on the body, once the row has settled.
      const part = page.getByRole('group', { name: 'Where, pointer over', exact: true });
      await part.scrollIntoViewIfNeeded();
      await part.evaluate((r) => { r.scrollLeft = 10; });
      const settled = (more) => page.waitForFunction((src) => {
        const moreOf = new Function(`return (${src})`)();
        const r = document.querySelector('[role="group"][aria-label="Where, pointer over"]');
        const want = moreOf({ at: r.scrollLeft, shown: r.clientWidth, whole: r.scrollWidth });
        const has = (w) => [...r.parentElement.querySelectorAll('[aria-label]')].some((b) => b.getAttribute('aria-label') === `${w} where, pointer over`);
        const a = document.activeElement;
        return has('Earlier') === want.left && has('More') === want.right ? { both: want.left && want.right, active: !a || a === document.body ? 'the body' : `${a.tagName.toLowerCase()} "${(a.getAttribute('aria-label') ?? a.textContent).trim().slice(0, 30)}"`, connected: !!a?.isConnected } : null;
      }, more, { polling: 'raf', timeout: 5000 }).then((h) => h.jsonValue());
      const before = await settled(moreOf.toString());
      if (!before.both) problems.push(`at 1440 px: the row "Where, pointer over" scrolled 10 px does not show both arrows (${JSON.stringify(before)})`);
      await part.locator('[role="radio"]').first().focus();
      await page.keyboard.press('Tab');
      const out = await settled(moreOf.toString());
      if (out.active === 'the body' || !out.connected) problems.push(`at 1440 px: Tab out of the row "Where, pointer over", scrolled part way, left focus on ${out.active}`);
      await part.evaluate((r) => { r.scrollLeft = 0; });
      walks.push(await everyStop(page));
      // 179 stops at 390 px and 185 at 1440 when this was written: a page that loses controls is short. A walk
      // that ends early fails in everyStop (its end is a sentinel); the floor is a second defense.
      for (const [w, at] of [[walks[0], 390], [walks[1], 1440]]) if (w.stops < 170) problems.push(`at ${at} px: the Tab walk visited ${w.stops} stops, not the 170 or more /kit has (it ${w.end})`);
      for (const w of walks) problems.push(...w.problems);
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
  //     limits and their words (units.test.ts, stepLimits; the words on the page and in the
  //     accessibility tree: limitWords and reasons above), a length typed in feet (units.test.ts, readLength;
  //     Length handing it the unit: lengthUnits above);
  //   - M1's other paths and ranges: touchTraces.test.ts replays Chrome's events for every path;
  //   - M2 and S1, a typed length or number: readLength, readWhole and typedDecimal (units.test.ts;
  //     the editors' wiring of them: lengthEditor, lengthUnits, stepperEditor and lostEditors above);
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
  // K2c, after K2b review 1, M1 (its aborted-render fixture, kept on /kit): under StrictMode and Suspense, a transition
  // renders the controls again and then suspends in a later part, so React abandons that render and keeps the old one
  // shown. A fresh press on what is shown runs what is shown: the real NumberEditor's Apply (whose report was made at
  // its submit, before K2c) and a Button. A render's record is seen only from its commit (kit/shown.ts).
  test('K2c, M1 and K2d: a render React abandons leaves what is shown pressable, permitted and stepping from what is shown', { skip }, async () => {
    const { ctx, page } = await open();
    try {
      const part = page.locator('[data-k2c-abandoned]');
      await part.scrollIntoViewIfNeeded();
      const ran = () => page.evaluate(() => window.__k2cRan ?? []);
      await part.getByRole('button', { name: 'Apply', exact: true }).click();
      await part.getByRole('button', { name: 'Press once', exact: true }).click();
      assert.deepEqual(await ran(), ['apply 10 0', 'button 0'], 'before the transition');
      // K2c review 1, M1 (repeat.tsx): a hold on the stepper's One more (10 shown), the transition that would show 100
      // rendered and set aside while it is held, then its repeats: each steps from the 10 committed, never 101.
      const more = part.getByRole('group', { name: 'Amount held', exact: true }).getByRole('button', { name: /^One more/ });
      await more.scrollIntoViewIfNeeded();
      const box = await more.boundingBox();
      const held = await paused(page, async () => {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.clock.runFor(450 + 10); // its step, and the hold begins
        await page.evaluate(() => window.__k2cSuspend());
        await within(page, 'the transition rendered (and React set it aside)', page.waitForFunction(() => (window.__k2cRendered ?? []).includes(1)));
        await page.clock.runFor(3 * 80 + 10); // three repeats
        await page.mouse.up();
        return (await ran()).filter((x) => x.startsWith('step '));
      }, { live: true });
      assert.ok(held.length >= 2, `the hold stepped: ${JSON.stringify(held)}`);
      assert.deepEqual([...new Set(held)], ['step 11'], `each repeat stepped from the 10 shown, never from the abandoned 100: ${JSON.stringify(held)}`);
      assert.ok(await part.getByRole('button', { name: 'Apply', exact: true }).isVisible(), 'the old render is still shown');
      const before = (await ran()).length;
      await part.getByRole('button', { name: 'Apply', exact: true }).click();
      await part.getByRole('button', { name: 'Press once', exact: true }).click();
      // K2c review 1, M1 (review.tsx): the transition would have disabled it; set aside, it is enabled as drawn.
      await part.getByRole('button', { name: 'Offered action', exact: true }).click();
      await within(page, 'the three presses on what is shown recorded', page.waitForFunction((n) => (window.__k2cRan ?? []).length >= n + 3, before));
      assert.deepEqual((await ran()).slice(before), ['apply 10 0', 'button 0', 'offered 0'], 'after the abandoned render: each press ran, with the render shown, the enabled button too');
    } finally {
      await ctx.close();
    }
  });

  // K2f: a kit Menu's action from the keys. React Aria's line clicks itself on Enter's or Space's down (a script's
  // click), which the guard refuses; the kit takes the key's own down, on the line it went down on (Overlays.tsx,
  // Menu). Positive and negative, as WP18c's review asked (M1, N2): once per key, never on the key and its click;
  // nothing on a repeat, under a held key on a new instance, on an unavailable menu, for an unrelated key or target,
  // or for a script's click after the key or with none.
  test('K2f: a menu line chosen by Enter or Space acts once; a repeat, an unrelated key, a later click, an inert or new menu, a bare script click do nothing', { skip }, async () => {
    const { ctx, page } = await open();
    try {
      const part = page.locator('[data-k2f-menu]');
      await part.scrollIntoViewIfNeeded();
      const opener = part.getByRole('button', { name: 'Keys for the lantern' });
      const menu = page.getByRole('menu', { name: 'Keys for the lantern' });
      const line = (name) => menu.getByRole('menuitem', { name });
      const ran = () => page.evaluate(() => [...(window.__k2fRan ?? [])]);
      const clear = () => page.evaluate(() => { window.__k2fRan = []; });
      const opened = async () => {
        await opener.focus();
        await page.keyboard.press('Enter');
        await within(page, 'the menu open, its first line focused', menu.waitFor());
        await within(page, 'its first line focused', page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'menuitem'));
      };
      const closed = () => within(page, 'the menu closed', menu.waitFor({ state: 'detached' }));
      // The menu's guard, as committed: inertness takes effect at the commit (decision 34), so a key is sent only once the
      // guard says what the case needs (K2f review 1, M1: an Enter before the disabled render commits rightly acts).
      const guard = part.locator(':scope > [data-guard]');
      const inertNow = (on) => within(page, on ? "the menu's guard committed inert" : "the menu's guard committed able", page.waitForFunction((on) => {
        const g = document.querySelector('[data-k2f-menu] > [data-guard]');
        return !!g && g.hasAttribute('data-inert') === on;
      }, on));
      // A task the page runs after the key's whole dispatch: what it did by then is all it did.
      const settled = () => page.evaluate(() => new Promise((ok) => setTimeout(ok, 50)));

      // Enter on the first line, Space on the second: each acts once, closes the menu and gives focus back.
      await opened();
      await page.keyboard.press('Enter');
      await closed();
      await settled();
      assert.deepEqual(await ran(), ['one'], 'Enter: its line, once');
      await within(page, 'focus back on its button', page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Keys for the lantern'));
      await opened();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press(' ');
      await closed();
      await settled();
      assert.deepEqual(await ran(), ['one', 'two'], 'Space: its line, once (not on its down and again on its up or click)');

      // A line that cannot be done is off the arrows' path, so no key lands on it; and a keydown a script dispatches
      // on a line is no one's.
      await clear();
      await opened();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      assert.notEqual(await page.evaluate(() => document.activeElement?.textContent ?? ''), 'Not nowIt cannot be done here', 'the arrows skip a disabled line');
      await page.evaluate(() => {
        for (const key of ['Enter', ' ']) document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      });
      await settled();
      assert.deepEqual(await ran(), [], "a script's keydown on a line");

      // An unrelated key's listener clicking a line, and Enter's own listener clicking another: a script's clicks.
      await line(/First action/).focus();
      await page.evaluate(() => {
        const two = [...document.querySelectorAll('[role="menuitem"]')].find((e) => /Second action/.test(e.textContent ?? ''));
        window.__k2fUnrelated = (e) => { if (e.key === 'x' || e.key === 'Enter') two?.click(); };
        document.addEventListener('keydown', window.__k2fUnrelated, true);
      });
      await page.keyboard.press('x');
      await settled();
      assert.deepEqual(await ran(), [], 'an unrelated key whose listener clicks a line grants nothing');
      await page.keyboard.press('Enter');
      await closed();
      await settled();
      assert.deepEqual(await ran(), ['one'], "Enter acts on the line it went down on, and its listener's click on another is refused");
      await page.evaluate(() => document.removeEventListener('keydown', window.__k2fUnrelated, true));

      // A key whose propagation a component stops, then a click after its dispatch; and a bare script click.
      await clear();
      await opened();
      await page.evaluate(() => {
        const one = document.activeElement;
        one.addEventListener('keydown', (e) => e.stopPropagation(), { once: true });
      });
      await page.keyboard.down('ArrowDown');
      await settled();
      await page.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')].find((e) => /First action/.test(e.textContent ?? ''))?.click());
      await page.keyboard.up('ArrowDown');
      await page.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')].find((e) => /Second action/.test(e.textContent ?? ''))?.click());
      await settled();
      assert.deepEqual(await ran(), [], 'a click after a stopped key, while it is held, and a script click with no key: refused');
      assert.equal(await menu.count(), 1, 'and the menu is still open');

      // Unavailable while open: its lines' keys do nothing, once the menu's guard has committed it inert.
      await page.evaluate(() => window.__k2fOff(true));
      await inertNow(true);
      await line(/First action/).focus();
      await page.keyboard.press('Enter');
      await settled();
      assert.deepEqual(await ran(), [], 'an unavailable menu');
      await page.evaluate(() => window.__k2fOff(false));
      await inertNow(false);
      await page.keyboard.press('Escape');
      await closed();

      // A held Enter: its down opens the menu on its button; its repeats land on a line, then on a new instance's.
      await clear();
      await opener.focus();
      await page.keyboard.down('Enter');
      await within(page, 'the menu open under the held key', menu.waitFor());
      await within(page, 'a line focused', page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'menuitem'));
      await page.keyboard.down('Enter'); // a repeat, on the line
      await page.keyboard.down('Enter');
      // Drawn again: the old instance's guard gone from the page, a new one there, before the next repeat.
      const old = await guard.elementHandle();
      await page.evaluate(() => window.__k2fRemount());
      await within(page, 'the old menu gone and a new one drawn', page.waitForFunction((was) => {
        const now = document.querySelector('[data-k2f-menu] > [data-guard]');
        return !was.isConnected && !!now && now !== was;
      }, old));
      await old.dispose();
      await page.keyboard.down('Enter'); // a repeat, after the menu is drawn again
      await page.keyboard.up('Enter');
      await settled();
      assert.deepEqual(await ran(), [], 'a repeat, and a repeat on the new instance, send nothing');

      // A pointer's click on a line acts once, as before.
      await opener.click();
      await within(page, 'the menu open by the pointer', menu.waitFor());
      await line(/Second action/).click();
      await closed();
      await settled();
      assert.deepEqual(await ran(), ['two'], "a pointer's click: once");
    } finally {
      await ctx.close();
    }
  });

  // K2e (decision 36): one adjustment is one visit to a stepped control. A stepper's taps, tapped or held, and its
  // typed number go with one adjustment's identity (the command's group); focus leaving it, or another command this
  // screen sends, makes the next a new one. KitSubjects' StepperVisits records each change with the group it came with.
  test('K2e: ten taps on a plus are one adjustment; a hold, a release and a hold are one; focus away, or another command, begins a new one', { skip }, async () => {
    const { ctx, page } = await open();
    try {
      const part = page.locator('[data-k2e-stepper]');
      await part.scrollIntoViewIfNeeded();
      const more = part.getByRole('button', { name: /^One more/ });
      const steps = () => page.evaluate(() => [...(window.__k2eSteps ?? [])]);
      const groups = async (from = 0) => [...new Set((await steps()).slice(from).map(([, g]) => g))];
      const count = async (n) => within(page, `${n} changes recorded`, page.waitForFunction((n) => (window.__k2eSteps ?? []).length >= n, n));

      // Ten taps on the plus: ten changes, one identity.
      for (let i = 0; i < 10; i++) await more.click();
      await count(10);
      const ten = await groups();
      assert.equal(ten.length, 1, `ten taps, one adjustment: ${JSON.stringify(await steps())}`);
      assert.ok(ten[0], 'and it is an identity, sent as the group');

      // A hold, a release, a hold again: the same adjustment (a release ends nothing), on the page's clock.
      const box = await more.boundingBox();
      const hold = async () => paused(page, async () => {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.clock.runFor(450 + 2 * 80 + 10); // its step, the hold, two repeats
        await page.mouse.up();
      }, { live: true });
      // Each hold, on the stopped clock: its step at the down, the hold's at HOLD_MS (450), then one every REPEAT_MS
      // (80): four steps over 620 ms, each one more than the last (K2e review 1, S2: the repeats, not two downs alone).
      const before = (await steps()).length;
      const held = async () => {
        const from = (await steps()).length;
        const last = (await steps()).at(-1)?.[0];
        await hold();
        await count(from + 4);
        const got = (await steps()).slice(from);
        assert.deepEqual(got.map(([v]) => v), [last + 1, last + 2, last + 3, last + 4], `a hold of 620 ms on the stopped clock: its step and three repeats, each one more: ${JSON.stringify(got)}`);
      };
      await held();
      await held();
      assert.deepEqual(await groups(before), ten, 'a hold, a release and another hold: the same adjustment');

      // Focus leaving the stepper, then a tap: a new adjustment.
      let at = (await steps()).length;
      await part.getByRole('button', { name: 'Somewhere else' }).focus();
      await more.focus();
      await page.keyboard.press('Enter');
      await count(at + 1);
      const afterFocus = await groups(at);
      assert.equal(afterFocus.length, 1);
      assert.notEqual(afterFocus[0], ten[0], 'focus left it: the next tap is a new adjustment');

      // Keys on it that are its own (Enter, Space on its plus, Tab between its parts) end nothing.
      at = (await steps()).length;
      await page.keyboard.press(' ');
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      await count(at + 2);
      assert.deepEqual(await groups(at), afterFocus, 'Space, Tab and Shift Tab between its parts, Enter: the same adjustment');

      // A typed number committed in the stepper joins its taps (its editor is inside its root; the keys typing it are its
      // own): the same adjustment.
      at = (await steps()).length;
      await part.getByRole('button', { name: /Type a number$/ }).click();
      const typed = part.getByRole('textbox', { name: 'Lanterns in the row, typed' });
      await within(page, 'its typed number', typed.waitFor());
      await typed.fill('20');
      await page.keyboard.press('Enter');
      await count(at + 1);
      assert.deepEqual((await steps()).slice(at), [[20, afterFocus[0]]], 'the typed 20, in the same adjustment');

      // Another command this screen sends (an undo, which carries no group): the next tap is a new adjustment.
      at = (await steps()).length;
      await page.evaluate(() => window.glowstack.send('undo', { step: 'none' }));
      await more.click();
      await count(at + 1);
      const afterCommand = await groups(at);
      assert.notEqual(afterCommand[0], afterFocus[0], 'another command ended it');
    } finally {
      await ctx.close();
    }
  });

  // WS35 (the Workshop's council; its remainder after 4e2f4fd1): a row's buttons keep their own heights, on one top,
  // whether or not a sibling carries a reason line. /kit's HeldThenAble row holds both shapes: held, "Count it" is
  // disabled with its reason under it, beside its toggle with none; able, neither has a line.
  // K-dense: the generated settings column drawn as always and drawn compact without titles (the studio's panel at a
  // desk, FX2d). The one as always is main's to the tenth of a pixel (the figures below, measured at a3a353b9 before
  // the option was built: slices/K-dense/default-main.json): each section's padding, gap and title, each row's kind and
  // height. The compact one at a desk: rows 12 px apart, no title (each section still named), a list row 40 px, a
  // length's units and "Type it in" on one line, every control 24 px or more, nothing cut; on a phone, the rows as
  // always. At 100% and 130% text.
  const K_DENSE_MAIN = {
    'desk 100%': ["Chase pad 16px 24px gap 20px title 16: length 156, length 184, speed 64, colors 52, length 184, slider 74, color 52, switch 44", "Every look pad 16px 24px gap 20px title 16: travel 52, switch 44, length 156, brightness 86, seeThrough 52, segments 92, switch 44, slider 46, slider 46"],
    'desk 130%': ["Chase pad 16px 24px gap 20px title 20.8: length 168.2, length 201.6, speed 74.8, colors 52, length 201.6, slider 84.8, color 52, switch 44", "Every look pad 16px 24px gap 20px title 20.8: travel 52, switch 44, length 168.2, brightness 96.2, seeThrough 52, segments 104.2, switch 44, slider 51.4, slider 51.4"],
    'phone 100%': ["Chase pad 16px 24px gap 20px title 16: length 200, length 228, speed 82, colors 52, length 228, slider 94, color 52, switch 44", "Every look pad 16px 24px gap 20px title 16: travel 52, switch 44, length 200, brightness 86, seeThrough 52, segments 158, switch 44, slider 66, slider 66"],
    'phone 130%': ["Chase pad 16px 24px gap 20px title 20.8: length 212, length 245.4, speed 93.4, colors 52, length 245.4, slider 129.4, color 52, switch 44", "Every look pad 16px 24px gap 20px title 20.8: travel 52, switch 44, length 212, brightness 96.2, seeThrough 52, segments 193.4, switch 44, slider 72.6, slider 72.6"],
  };
  // A compact length's height at /kit's width (480 px), each section's in order (K-dense review 1, S1: the saving FX2d
  // counts on). The units line wraps where a caller's column is narrower (review 1, N1), so these are /kit's.
  const K_DENSE_LENGTHS = {
    'desk 100%': { Chase: [112, 140, 140], 'Every look': [112] },
    'desk 130%': { Chase: [124.2, 157.6, 157.6], 'Every look': [124.2] },
  };
  test('K-dense: the settings column as always is main\'s to the tenth of a pixel; compact at a desk its rows sit closer, no control under 24 px, nothing cut; on a phone, as always', { skip }, async () => {
    const LIST_ROWS = new Set(['color', 'colors', 'bands', 'list', 'palette', 'travel', 'seeThrough', 'choices']);
    for (const [shell, opts] of [['desk', { viewport: { width: 1440, height: 900 } }], ['phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]]) {
      const { ctx, page } = await open(opts);
      try {
        await within(page, 'the generated columns', page.locator('[data-generated-compact] [data-setting]').first().waitFor({ timeout: 0 }));
        for (const scale of [1, 1.3]) {
          await page.evaluate((x) => { document.documentElement.style.fontSize = x === 1 ? '' : `${x * 100}%`; }, scale);
          await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
          const at = `${shell} ${scale * 100}%`;
          const read = await page.evaluate((sel) => {
            const t = (n) => Math.round(n * 10) / 10;
            const out = {};
            for (const [name, q] of Object.entries(sel)) {
              const cell = document.querySelector(q);
              const col = cell.querySelector('[class*="_column_"]');
              const cr = cell.getBoundingClientRect();
              out[name] = {
                sections: [...col.querySelectorAll(':scope > section')].map((sec) => {
                  const st = getComputedStyle(sec);
                  const h2 = sec.querySelector(':scope > h2');
                  const rows = [...sec.querySelectorAll(':scope > [data-setting]')];
                  return {
                    print: `${sec.getAttribute('aria-label')} pad ${st.paddingTop} ${st.paddingBottom} gap ${st.rowGap} title ${h2 ? t(h2.getBoundingClientRect().height) : null}: ${rows.map((r) => `${r.dataset.kind} ${t(r.getBoundingClientRect().height)}`).join(', ')}`,
                    name: sec.getAttribute('aria-label'),
                    gaps: rows.slice(1).map((r, i) => t(r.getBoundingClientRect().top - rows[i].getBoundingClientRect().bottom)),
                    rows: rows.map((r) => {
                      const kind = r.dataset.kind;
                      const one = r.querySelector('[role="radiogroup"]');
                      const typeIt = [...r.querySelectorAll('button')].find((b) => /^Type it in/.test(b.textContent));
                      return {
                        kind, h: t(r.getBoundingClientRect().height),
                        least: Math.min(...[...r.querySelectorAll('button, input, [role="switch"], [role="radio"], a')].filter((c) => c.getClientRects().length).map((c) => { const b = c.getBoundingClientRect(); return Math.min(b.width, b.height); })),
                        line: one && typeIt ? t(Math.abs(one.getBoundingClientRect().top - typeIt.getBoundingClientRect().top)) : null,
                      };
                    }),
                  };
                }),
                // Cut: a box that clips its own content, or words drawn past the cell's sides.
                cut: [...cell.querySelectorAll('*')].filter((e) => {
                  const st = getComputedStyle(e);
                  const clips = /hidden|clip/.test(st.overflowX + st.overflowY) && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1);
                  const words = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
                  const b = e.getBoundingClientRect();
                  return (clips && !e.matches('input[type="range"]')) || (words && b.width > 0 && (b.left < cr.left - 1 || b.right > cr.right + 1));
                }).map((e) => `${e.tagName.toLowerCase()} "${e.textContent.trim().slice(0, 30)}"`),
              };
            }
            return out;
          }, { regular: '[data-generated]', compact: '[data-generated-compact]' });
          // As always: main's figures, every section.
          assert.deepEqual(read.regular.sections.map((x) => x.print), K_DENSE_MAIN[at], `${at}: the column as always is main's`);
          const c = read.compact.sections;
          assert.deepEqual(c.map((x) => x.name), read.regular.sections.map((x) => x.name), `${at}: compact, each section still named`);
          assert.ok(c.every((x) => !/ title \d/.test(x.print)), `${at}: compact, no section drawn with its title`);
          assert.deepEqual(read.compact.cut, [], `${at}: compact, nothing cut`);
          if (shell === 'phone') {
            // On a phone, compact is as always: the same rows, the same gaps (only the titles, asked for, are not drawn).
            assert.deepEqual(c.map((x) => x.print.replace(/ title \S+:/, ':')), K_DENSE_MAIN[at].map((x) => x.replace(/ title \S+:/, ':')), `${at}: compact on a phone draws the rows as always`);
            continue;
          }
          for (const sec of c) {
            assert.ok(sec.gaps.every((g) => Math.abs(g - 12) <= 0.2), `${at}: compact, ${sec.name}'s rows 12 px apart: ${sec.gaps}`);
            const lengths = sec.rows.filter((r) => r.kind === 'length').map((r) => r.h);
            assert.deepEqual(lengths, K_DENSE_LENGTHS[at][sec.name], `${at}: compact, ${sec.name}'s lengths' heights at /kit's width`);
            for (const r of sec.rows) {
              assert.ok(r.least >= 24, `${at}: compact, ${sec.name}'s ${r.kind}: its least control ${r.least} px, under the desk's 24`);
              if (LIST_ROWS.has(r.kind)) assert.ok(scale === 1 ? r.h === 40 : r.h >= 40, `${at}: compact, ${sec.name}'s ${r.kind} row ${r.h} px, not 40`);
              if (r.kind === 'length') assert.ok(r.line !== null && r.line <= 4, `${at}: compact, ${sec.name}'s length: its units and "Type it in" on one line (${r.line} px apart)`);
            }
          }
        }
      } finally {
        await page.evaluate(() => { document.documentElement.style.fontSize = ''; }).catch(() => undefined);
        await ctx.close();
      }
    }
  });

  test('WS35: a row of buttons is one height on one line, whichever carries a reason line', { skip }, async () => {
    for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
      const { ctx, page } = await open({ viewport });
      try {
        const box = page.locator('[data-held-then-able]');
        await box.scrollIntoViewIfNeeded();
        const held = box.getByRole('button', { name: 'Count it', exact: true });
        const toggle = box.getByRole('button', { name: /^(Let it act|Hold it again)$/ });
        const pair = async (what) => {
          const [a, b] = [await held.boundingBox(), await toggle.boundingBox()];
          assert.ok(a && b, what);
          assert.ok(Math.abs(a.height - b.height) < 0.5, `${what} at ${viewport.width} px: "Count it" ${a.height} px tall, its neighbour ${b.height} px`);
          assert.ok(Math.abs(a.y - b.y) < 0.5, `${what} at ${viewport.width} px: tops at ${a.y} and ${b.y}`);
        };
        assert.equal(await held.isDisabled(), true);
        assert.ok(await held.locator('xpath=..').getByText('Something else comes first').isVisible(), 'its reason line is drawn, under it');
        await pair('held: one button with its reason line, one with none');
        await toggle.click();
        await within(page, 'it can act', page.waitForFunction(() => !document.querySelector('[data-held-then-able] button[disabled]')));
        await pair('able: neither with a line');
      } finally {
        await ctx.close();
      }
    }
  });

  // PT22 (the council's third scoring of the phone): a sheet's title mark sits on the title's first line, before its
  // words, at 100% and 130% text, with a title that wraps; on /kit's sheets and on the Dimmers sheet itself.
  test("PT22: a sheet's title mark sits on its title's first line, before its words", { skip }, async () => {
    const { ctx, page } = await open(PHONE);
    try {
      // The mark's box against the title's first line of words (a Range over its words: its first rect).
      const read = (sel) => page.evaluate((sel) => [...document.querySelectorAll(sel)].map((h) => {
        const icon = h.querySelector('svg');
        const words = [...h.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
        const r = document.createRange();
        r.selectNodeContents(words);
        const lines = [...r.getClientRects()].filter((x) => x.width > 0);
        const first = lines[0];
        const i = icon.getBoundingClientRect();
        return { title: words.textContent.trim(), lines: new Set(lines.map((x) => Math.round(x.top))).size, sharesLine: (i.top + i.bottom) / 2 >= first.top && (i.top + i.bottom) / 2 <= first.bottom, before: i.right <= first.left + 0.5 };
      }), sel);
      const check = async (what, sel, n) => {
        for (const size of [1, 1.3]) {
          await page.evaluate((t) => { document.documentElement.style.fontSize = t === 1 ? '' : `${t * 100}%`; }, size);
          const got = await read(sel);
          assert.equal(got.length, n, `${what}: ${n} titles with a mark`);
          for (const g of got) {
            assert.ok(g.sharesLine, `${what} at ${size * 100}%: "${g.title}"'s mark on its first line: ${JSON.stringify(g)}`);
            assert.ok(g.before, `${what} at ${size * 100}%: "${g.title}"'s mark before its words: ${JSON.stringify(g)}`);
          }
          if (size === 1.3 && what === '/kit') assert.ok(got.some((g) => g.lines > 1), `a title that wraps is among them: ${JSON.stringify(got)}`);
        }
        await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
      };
      await page.locator('[data-kit-long-sheet]').scrollIntoViewIfNeeded();
      await check('/kit', 'section[aria-labelledby="kit-sheets"] section h3', 2);
      // The Dimmers sheet itself, opened at its route.
      await goto(page, gs.url + '/v2/dimmers', { waitUntil: 'load' });
      await within(page, 'the Dimmers sheet', page.locator('dialog[open] h2 svg').waitFor());
      await check('the Dimmers sheet', 'dialog[open] h2', 1);
    } finally {
      await ctx.close();
    }
  });

  // PT17 (the council's third scoring of the phone), the kit's half: a menu opens against the control that opened it,
  // its box touching the opener's (its right end on the opener's, below it or above it), with a heading that carries a
  // mark of what it acts on and its title. On a phone and at a desk.
  test('PT17: a menu opens touching its opener, with a heading that marks what it acts on', { skip }, async () => {
    for (const options of [PHONE, { viewport: { width: 1440, height: 900 } }]) {
      const { ctx, page } = await open(options);
      try {
        const opener = page.getByRole('button', { name: 'More for Hearth glow' });
        await opener.scrollIntoViewIfNeeded();
        await within(page, 'the menu opened', opener.click());
        const menu = page.getByRole('menu', { name: 'More for Hearth glow' });
        await within(page, 'the menu drawn', menu.waitFor());
        await within(page, 'the menu placed', page.waitForFunction(() => {
          const m = document.querySelector('[role="menu"]');
          const p = m?.closest('[data-trigger]');
          return !!p && p.getBoundingClientRect().height > 0 && !p.hasAttribute('data-entering');
        }));
        const at = await within(page, 'the boxes read', page.evaluate(() => {
          const b = (e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; };
          const m = document.querySelector('[role="menu"]');
          const op = [...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === 'More for Hearth glow');
          const head = m.closest('[data-trigger]').querySelector('[data-menu-heading]');
          return { pop: b(m.closest('[data-trigger]')), op: b(op), heading: head?.textContent.trim() ?? null, mark: !!head?.querySelector('svg') };
        }));
        const w = options.viewport.width;
        const touches = Math.abs(at.pop.top - at.op.bottom) <= 1 || Math.abs(at.op.top - at.pop.bottom) <= 1;
        assert.ok(touches, `at ${w} px, the menu's box touches its opener's: ${JSON.stringify(at)}`);
        assert.ok(at.pop.left < at.op.right && at.pop.right > at.op.left, `at ${w} px, it overlaps its opener across (held inside the window where its end cannot be the opener's): ${JSON.stringify(at)}`);
        assert.equal(at.heading, 'Hearth glow, on Porch', 'its heading: its title');
        assert.ok(at.mark, 'and a mark of what it acts on');
        await within(page, 'Escape', page.keyboard.press('Escape'));
        await within(page, 'the menu closed', menu.waitFor({ state: 'detached' }));
      } finally {
        await ctx.close();
      }
    }
  });

  // K2c, after K2b review 1, M3 (reviewer-hands.ts, in the integration): the bands list's record of what it sent
  // (kit/members.ts) begins each interaction on its event (a press claimed inside it) and counts only what left. With
  // the harness's server holding its echoes (window.__k2Quiet), a tap on One more sends a list that never comes
  // back; then a hold on One less, live; then the tap's list arrives from elsewhere: another hand's, so the hold ends
  // with its editor (a new instance) and nothing more is sent. The record of K2b kept the tap's list owed across the
  // two interactions and took it for its own.
  test("K2c, M3: two interactions with no answer between; the first's list from elsewhere during the second ends it", { skip }, async () => {
    const { ctx, page } = await open();
    try {
      const bands = page.locator('[data-k2-bands]');
      await page.getByRole('button', { name: 'Start the bands again' }).click();
      await within(page, 'the bands as they start', bands.getByText('3 bands, left to right').waitFor());
      await page.evaluate(() => {
        window.__k2Bands = [];
        window.__k2Quiet = true;
      });
      const step = (which) => bands.getByRole('group', { name: 'Width of band 1', exact: true }).getByRole('button', { name: which });
      const sent = () => page.evaluate(() => (window.__k2Bands ?? []).map((list) => list.map((b) => `${b.color}:${b.width}`).join(' ')));
      // The first interaction: a tap, its list sent, no answer shown.
      await step(/^One more/).click();
      await within(page, "the tap's list left", page.waitForFunction(() => (window.__k2Bands ?? []).length === 1));
      const first = await page.evaluate(() => window.__k2Bands[0]);
      // The second: a hold on One less, live; the first's list from elsewhere while it is held.
      const less = step(/^One less/);
      await less.scrollIntoViewIfNeeded();
      const held = await less.elementHandle();
      const box = await less.boundingBox();
      const read = await paused(page, async () => {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.clock.runFor(450 + 80 + 10); // its step, the hold, one repeat
        const whileHeld = await sent();
        await page.evaluate((list) => window.__k2Other('set', list), first);
        await page.clock.runFor(3 * 80 + 10); // three repeats' time, the mouse still down
        const after = await sent();
        await page.mouse.up();
        return { whileHeld, after };
      }, { live: true });
      // The hold steps Red down from the server's width: this harness's sender presses no command, so no completed value
      // is held for it (kit/setting.ts, S50, holds a value until its own command settles; FX2 review 1, M1).
      assert.ok(read.whileHeld.length >= 2 && read.whileHeld.slice(1).every((l) => l.startsWith('#ff0000:9') || l.startsWith('#ff0000:8')), `the hold stepped Red down: ${JSON.stringify(read.whileHeld)}`);
      assert.deepEqual(read.after, read.whileHeld, `the first's list from elsewhere ended the hold: nothing more sent (${JSON.stringify(read.after)})`);
      assert.equal(await held.evaluate((e) => e.isConnected), false, 'the editor is a new instance: the held stepper is gone');
    } finally {
      await page.evaluate(() => (window.__k2Quiet = false)).catch(() => {});
      await ctx.close();
    }
  });

  // FX2 review 3, R3-B2: a pointer down on a disabled kit Button never reaches React Aria's press (the guard records and
  // refuses it), so the first fresh press once the button can act counts, once; a press held across the moment it can
  // act counts nothing. The disabled click is made as a person makes it: the pointer's events reach a disabled button.
  test('R3-B2: a press on a held button does nothing; once it can act its first fresh press counts once; a press held across that moment counts nothing', { skip }, async () => {
    const { ctx, page } = await open();
    try {
      const box = page.locator('[data-held-then-able]');
      await box.scrollIntoViewIfNeeded();
      const count = () => box.locator('[data-held-count]').getAttribute('data-held-count');
      const held = box.getByRole('button', { name: 'Count it' });
      const toggle = box.getByRole('button', { name: /^(Let it act|Hold it again)$/ });
      assert.equal(await held.isDisabled(), true, 'held');
      // A person's click on the held button, and the adapter's own fallback after it (React Aria's usePress clicks the
      // target 80 ms after a pointer up it saw no click for), run out on the page's clock while the button is still held:
      // that is the order in which a disabled press left the adapter marked pressed (R3-B2).
      // FX2 review 4, R4-N1: every other kind of kit control over React Aria's press, held with it (HeldKinds), each
      // alone: a pointer's up anywhere ends an adapter's stuck press through its document listener, so each kind's held
      // press is followed by nothing but the keys that let it act, then its own first fresh press.
      const kind = (k) => box.locator(`[data-held-kind="${k}"]`);
      const setAble = async (able) => {
        await toggle.focus();
        await page.keyboard.press('Enter');
        await within(page, able ? 'it can act' : 'held again', page.waitForFunction((able) => !document.querySelector('[data-held-then-able] button[disabled]') === able, able));
      };
      for (const k of ['icon', 'chip', 'switch']) {
        const b = kind(k).locator('button');
        assert.equal(await b.isDisabled(), true, `${k}: held`);
        await paused(page, async () => {
          await b.click({ force: true });
          await page.clock.runFor(200);
        }, { live: true });
        assert.equal(await kind(k).getAttribute('data-count'), '0', `${k}, held: the press counts nothing`);
        await setAble(true);
        await b.click(); // its first fresh press
        await within(page, `${k}: the first fresh press counted`, page.waitForFunction((k) => document.querySelector(`[data-held-kind="${k}"]`)?.getAttribute('data-count') === '1', k));
        await setAble(false);
      }
      await paused(page, async () => {
        await held.click({ force: true });
        await page.clock.runFor(200);
      }, { live: true });
      assert.equal(await count(), '0', 'held: the press counts nothing');
      // Let it act from the keyboard: a pointer pressed elsewhere would end the adapter's old press through its document
      // listener, and hide the defect (the question's End is a key too).
      await toggle.focus();
      await page.keyboard.press('Enter');
      await within(page, 'it can act', page.waitForFunction(() => !document.querySelector('[data-held-then-able] button[disabled]')));
      await held.click(); // one fresh press
      await within(page, 'the first fresh press counted', page.waitForFunction(() => document.querySelector('[data-held-then-able] [data-held-count]')?.getAttribute('data-held-count') === '1'));
      await held.click();
      await within(page, 'and the next', page.waitForFunction(() => document.querySelector('[data-held-then-able] [data-held-count]')?.getAttribute('data-held-count') === '2'));
      // Held again; a pointer goes down on it while held, it becomes able under the held pointer, and the pointer lifts.
      await toggle.click();
      await within(page, 'held again', page.waitForFunction(() => !!document.querySelector('[data-held-then-able] button[disabled]')));
      const b = await held.boundingBox();
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await page.mouse.down();
      await toggle.focus();
      await page.keyboard.press('Enter');
      await within(page, 'able under the held pointer', page.waitForFunction(() => !document.querySelector('[data-held-then-able] button[disabled]')));
      await paused(page, async () => {
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
        await page.mouse.up();
        await page.clock.runFor(200); // the adapter's fallback, run out
      }, { live: true });
      assert.equal(await count(), '2', 'a press held across the moment it can act counts nothing');
      await held.click();
      await within(page, 'a fresh press after it counts', page.waitForFunction(() => document.querySelector('[data-held-then-able] [data-held-count]')?.getAttribute('data-held-count') === '3'));
    } finally {
      await ctx.close();
    }
  });

  test("decision 31: another subject is another instance; a held stepper ends with its band, and the next band's stepper is a new one", { skip }, async () => {
    const { ctx, page, seen } = await open();
    try {
      // A boundary whose id changes: its child is a new instance, the old one's element gone.
      const shown = page.locator('[data-k2-instance]');
      await shown.scrollIntoViewIfNeeded();
      const before = await shown.elementHandle();
      const first = await shown.getAttribute('data-k2-instance');
      assert.equal(await shown.getAttribute('data-k2-path'), 'kit/a');
      await page.getByRole('button', { name: 'Change the subject' }).click();
      await page.locator('[data-k2-path="kit/b"]').waitFor();
      assert.notEqual(await page.locator('[data-k2-instance]').getAttribute('data-k2-instance'), first, 'a new instance under the new subject');
      assert.equal(await before.evaluate((e) => e.isConnected), false, "the old subject's element is gone");

      // Review 8's band harness (M2), on the page's clock: a mouse held on "One more" of the first band (Red),
      // Remove pressed by Enter while it is held, then three repeats' time: nothing more is sent, Green keeps its
      // width, and the first band's stepper is a new instance.
      const bands = page.locator('[data-k2-bands]');
      const more = bands.getByRole('group', { name: 'Width of band 1', exact: true }).getByRole('button', { name: /^One more/ });
      await more.scrollIntoViewIfNeeded();
      const held = await more.elementHandle();
      const box = await more.boundingBox();
      const sent = () => page.evaluate(() => (window.__k2Bands ?? []).map((list) => list.map((b) => `${b.color}:${b.width}`).join(' ')));
      const read = await paused(page, async () => {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.clock.runFor(450 + 80 + 10); // the press's step, the hold, one repeat
        const whileHeld = await sent();
        await bands.getByRole('button', { name: 'Remove' }).focus();
        await page.keyboard.press('Enter');
        const atRemove = await sent();
        await page.clock.runFor(3 * 80 + 10); // three repeats' time, the mouse still down
        const after = await sent();
        await page.mouse.up();
        return { whileHeld, atRemove, after };
      }, { live: true });
      assert.ok(read.whileHeld.length >= 2 && read.whileHeld.every((l) => l.startsWith('#ff0000:')), `the hold stepped Red: ${JSON.stringify(read.whileHeld)}`);
      assert.equal(read.atRemove.at(-1), '#00ff00:70 #0000ff:40', `Remove sent the list without Red: ${JSON.stringify(read.atRemove)}`);
      assert.deepEqual(read.after, read.atRemove, `nothing after Remove: the hold ended with its band (${JSON.stringify(read.after)})`);
      assert.equal(await held.evaluate((e) => e.isConnected), false, "the first band's stepper is a new instance: the held one is gone");
      await bands.getByText('2 bands, left to right').waitFor();

      // Decision 31's addendum, item 3: a list written whole ends its interactions when another hand changes it.
      // K2 review 1, Q1 (remote-reorder.json): a hold on "One more" of band 1, the list reversed from elsewhere (the same
      // length, so no key of the rows can see it): the hold ends, and nothing more is sent.
      const again = async () => {
        await page.getByRole('button', { name: 'Start the bands again' }).click();
        await bands.getByText('3 bands, left to right').waitFor();
        await page.evaluate(() => (window.__k2Bands = []));
      };
      await again();
      const more1 = bands.getByRole('group', { name: 'Width of band 1', exact: true }).getByRole('button', { name: /^One more/ });
      await more1.scrollIntoViewIfNeeded();
      const held1 = await more1.elementHandle();
      await more1.focus(); // the keyboard on the stepper held (K2b, item 6's read below)
      const box1 = await more1.boundingBox();
      const reorder = await paused(page, async () => {
        await page.mouse.move(box1.x + box1.width / 2, box1.y + box1.height / 2);
        await page.mouse.down();
        await page.clock.runFor(450 + 80 + 10);
        const before = (await sent()).length;
        await page.evaluate(() => window.__k2Other('reverse'));
        await page.clock.runFor(3 * 80 + 10);
        const after = await sent();
        await page.mouse.up();
        return { before, after };
      }, { live: true });
      assert.ok(reorder.before >= 2, `the hold stepped band 1 first: ${JSON.stringify(reorder.after)}`);
      assert.equal(reorder.after.length, reorder.before, `nothing after the other hand's reorder: ${JSON.stringify(reorder.after)}`);
      assert.equal(await held1.evaluate((e) => e.isConnected), false, "the held stepper is gone: the editor remounted on the other hand's list");
      // K2b, item 6: the keyboard was on the held stepper the remount took: it lands on the list's heading.
      assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute('data-list-heading') ?? false), true, "focus lands on the remounted list's heading");
      assert.match(await bands.getByRole('button', { expanded: true }).first().innerText().catch(() => ''), /Blue|^$/, "the other hand's list is shown");

      // K2 review 1, M3 (band-drag-removal.json): band 1's right edge held and dragged, the first band removed from
      // elsewhere, then the old pointer moved on and let go: nothing writes Red back.
      await again();
      const edge = bands.locator('[role="slider"][aria-label="Right edge of band 1"]');
      await edge.scrollIntoViewIfNeeded();
      const eb = await edge.boundingBox();
      const ey = eb.y + eb.height / 2;
      // On the page's clock, stopped: a step the pacer holds stays held until the removal retires it, so what was sent
      // before the removal is counted before it (K2d's landing run: counted with the clock running, the pacer's step
      // fired after the count and before the removal, and read as after it).
      const { dragged, all } = await paused(page, async () => {
        await page.mouse.move(eb.x + eb.width / 2, ey);
        await page.mouse.down();
        await page.mouse.move(eb.x + eb.width / 2 + 30, ey, { steps: 4 });
        const dragged = (await sent()).length;
        await page.evaluate(() => window.__k2Other('drop-first'));
        await within(page, 'the other hand\'s removal drawn', bands.getByText('2 bands, left to right').waitFor());
        await page.mouse.move(eb.x + eb.width / 2 + 60, ey, { steps: 4 });
        await page.mouse.up();
        await page.clock.runFor(100); // the pacer's gap, and more: anything still held would go now
        return { dragged, all: await sent() };
      }, { live: true });
      assert.ok(dragged >= 1, `the drag wrote the list first: ${JSON.stringify(all)}`);
      assert.deepEqual(all.slice(dragged), [], `nothing after the other hand's removal: Red is not written back (${JSON.stringify(all)})`);
      await bands.getByText('2 bands, left to right').waitFor();

      // Decision 34 (it settles K2b's item 1 the other way): Remove held under band 1 (Red), the list reversed by
      // another hand while it is held (its write listed as another hand's), then let go: the other hand's write ended
      // the interaction and remounted the editor, so the release sends nothing; a fresh press removes the row shown.
      // Once by Space, once by the pointer.
      const open = () => page.evaluate(() => document.querySelector('[data-k2-bands] [data-whole-list] button[aria-expanded="true"]')?.textContent ?? '');
      // What came before it has been handled: the harness's server is in the page, so two of the page's frames.
      const mark = () => page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
      for (const how of ['Space', 'pointer']) {
        await again();
        const remove = bands.getByRole('button', { name: 'Remove', exact: true });
        await remove.scrollIntoViewIfNeeded();
        const pressed = await remove.elementHandle();
        if (how === 'Space') {
          await remove.focus();
          await page.keyboard.down('Space');
        } else {
          const rb = await remove.boundingBox();
          await page.mouse.move(rb.x + rb.width / 2, rb.y + rb.height / 2);
          await page.mouse.down();
        }
        await page.evaluate(() => window.__k2Other('reverse'));
        await within(page, 'the reversed list drawn', page.waitForFunction(() => document.querySelector('[data-k2-bands] [data-whole-list] button[aria-expanded="true"]')?.textContent?.startsWith('Blue')));
        assert.equal(await pressed.evaluate((e) => e.isConnected), false, `${how}: the editor remounted: the Remove pressed is gone`);
        const before = (await sent()).length;
        if (how === 'Space') await page.keyboard.up('Space');
        else await page.mouse.up();
        await mark();
        assert.deepEqual((await sent()).slice(before), [], `${how}: the release sends nothing`);
        const shown = await open();
        await bands.getByRole('button', { name: 'Remove', exact: true }).click();
        await within(page, 'the fresh Remove sent', page.waitForFunction((n) => (window.__k2Bands ?? []).length > n, before));
        const fresh = (await sent()).slice(before);
        assert.equal(fresh.length, 1, `${how}: a fresh press sends one list: ${JSON.stringify(fresh)}`);
        assert.ok(shown.startsWith('Blue') && !fresh[0].includes('#0000ff') && fresh[0].includes('#ff0000'), `${how}: the fresh Remove removes the row shown (${shown}): ${JSON.stringify(fresh)}`);
      }

      // K2d review 1, M1 (reviewer-order.mjs): another hand's write that landed while the server built its message is
      // listed early, ahead of its value, and again in the message that holds its value (internal/uiapi/hub.go,
      // update). A press made between the two (Space down on Remove under Red) does not survive the value: the
      // editor remounts on it, the keyup sends nothing, a fresh press removes the row shown.
      await again();
      const notified = await bands.locator('[data-whole-list]').elementHandle();
      await page.evaluate(() => window.__k2Other('reverse', undefined, { only: 'notice' }));
      await within(page, 'the early notice ends the editor', page.waitForFunction((e) => !e.isConnected, notified));
      const between = bands.getByRole('button', { name: 'Remove', exact: true });
      await between.scrollIntoViewIfNeeded();
      const betweenHandle = await between.elementHandle();
      await between.focus();
      await page.keyboard.down('Space');
      await page.evaluate(() => window.__k2Other('reverse'));
      await within(page, 'the press made between the two messages ends with the value', page.waitForFunction((e) => !e.isConnected, betweenHandle));
      await page.keyboard.up('Space');
      await mark();
      assert.deepEqual(await sent(), [], 'the keyup of the press made between the two messages sends nothing');
      await within(page, 'the value drawn', page.waitForFunction(() => document.querySelector('[data-k2-bands] [data-whole-list] button[aria-expanded="true"]')?.textContent?.startsWith('Blue')));
      await bands.getByRole('button', { name: 'Remove', exact: true }).click();
      await within(page, 'the fresh Remove sent', page.waitForFunction(() => (window.__k2Bands ?? []).length === 1));
      const afterEarly = await sent();
      assert.ok(!afterEarly[0].includes('#0000ff') && afterEarly[0].includes('#ff0000'), `the fresh Remove removes the row shown (Blue): ${JSON.stringify(afterEarly)}`);

      // The schedule the council named to force first (decision 34): Space held on Remove under Red; this screen's own
      // earlier list (Red moved right: Green, Red, Blue) sent and its answer held; another hand writes that same list,
      // and it arrives in the same message as this screen's own echo. The editor has remounted, the keyup sends nothing,
      // and a fresh press removes the row shown.
      await again();
      await page.evaluate(() => (window.__k2Quiet = true)); // this screen's answers held: nothing echoed
      await bands.getByRole('button', { name: 'Move Red right', exact: true }).click();
      await within(page, "this screen's Move right left", page.waitForFunction(() => (window.__k2Bands ?? []).length === 1));
      const earlier = await page.evaluate(() => window.__k2Bands[0]);
      await page.evaluate(() => (window.__k2Quiet = false));
      await page.getByRole('button', { name: 'Start the bands again' }).click(); // the editor shows Red, Green, Blue again
      await bands.getByText('3 bands, left to right').waitFor();
      await page.evaluate(() => (window.__k2Bands = []));
      const remove = bands.getByRole('button', { name: 'Remove', exact: true });
      await remove.scrollIntoViewIfNeeded();
      const pressed = await remove.elementHandle();
      await remove.focus();
      await page.keyboard.down('Space');
      await page.evaluate((list) => window.__k2Other('set', list, { withOwn: true }), earlier);
      // The editor remounts (its pressed Remove gone), though the message also held its own echo and the list equals one
      // it sent; bounded, and named, so a remount that never comes fails here.
      await within(page, 'the editor remounted on the other hand\'s list', page.waitForFunction((e) => !e.isConnected, pressed));
      await within(page, "the other hand's list drawn", page.waitForFunction(() => document.querySelector('[data-k2-bands] [data-whole-list] button[aria-expanded="true"]')?.textContent?.startsWith('Green')));
      await page.keyboard.up('Space');
      await mark();
      assert.deepEqual(await sent(), [], 'the keyup sends nothing');
      await bands.getByRole('button', { name: 'Remove', exact: true }).click();
      await within(page, 'the fresh Remove sent', page.waitForFunction(() => (window.__k2Bands ?? []).length === 1));
      const forced = await sent();
      assert.ok(!forced[0].includes('#00ff00') && forced[0].includes('#ff0000') && forced[0].includes('#0000ff'), `the fresh Remove removes the row shown (Green): ${JSON.stringify(forced)}`);
      assert.deepEqual(seen.errors, [], 'no error on the page');
    } finally {
      await ctx.close();
    }
  });

  // Calibrate's parts on /kit say what the screens say (WP17 review 5, S5): the answer on a light recorded as out is
  // "That light works after all" for light 140, its sample corner's, and no sample names light 0 (a fixture with no
  // cursor named); the answers and tiles show their error; nothing there sends a command.
  test('Calibrate on /kit: the answers name the sample corner\'s light, the error states are drawn, nothing is sent', { skip }, async () => {
    const { ctx, page } = await open();
    try {
      const sentNow = [];
      page.on('request', (r) => r.url().includes('/api/ui/v1/do/') && sentNow.push(r.url()));
      const cal = page.locator('section[aria-labelledby="kit-calibrate"]');
      await within(page, 'Calibrate on /kit', cal.waitFor());
      await cal.scrollIntoViewIfNeeded();
      const words = await cal.innerText();
      assert.match(words, /That light works after all/, 'the answer on a light recorded as out');
      assert.match(words, /Takes back the record that light 140 is out/, 'it names the sample corner\'s light');
      assert.match(words, /Records light 140 as out/, 'the answer that records it names the same light');
      assert.doesNotMatch(words, /light 0\b/, 'no sample names light 0');
      assert.match(words, /Calibrate moved on before this press arrived; nothing was done\./, 'an answer\'s error');
      assert.match(words, /Lost touch with Glowstack, so the ruler didn.t move\./, 'a tile\'s error');
      assert.deepEqual(sentNow, [], 'Calibrate on /kit sends nothing');
    } finally {
      await ctx.close();
    }
  });

  // Apply or Enter while the link is lost, a refused Apply's delayed click) are the guard's rule too:
  // gestures.test.ts holds it for every order of events; that every control on /kit reports through
  // its guard is tools/style.ts's guardProblems (F6.11). M1's "a scroll reports nothing at all" is
  // the touch-action and passive-listener rules' (F6.11) and M1's case above.
});
