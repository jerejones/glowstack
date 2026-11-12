// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The walks of the controls kit (F6 reviews 4 and 5): the two properties of
// the whole kit, shown by walking every control on /kit.
//
//   A scroll never changes a value.
//   A disabled control reports nothing, ever.
//
// The walks find the controls from the page, with the sweep's own selector
// for a control (CONTROLS), on /kit as it loads and in every state an opener
// on it opens. An opener is an element with aria-haspopup or data-opens:
// the sheet, the question, the menu, a typed number's editor. So a control
// or a state added to /kit later is walked without anyone listing it.
//
// They observe outside the kit's guard. Every handler /kit gives a control
// dispatches 'kit-heard' (KitPage's heard()). Every committed value on the
// page is compared before and after each gesture: a field's value, a
// checked or pressed state, a slider's spoken value, a stepper's number, a
// live line, the address, what is open.
//
// Which controls must be inert is read before anything is cut: a control
// inside data-gated (the lights gate) or data-pends (a form that waits,
// /kit's 'kit-pending') must be inert while the link is lost, and every
// control that looks unavailable without being natively disabled
// (aria-disabled, data-pending, read-only) must sit in a guard that says
// data-inert: the kit's one predicate (control.tsx, inert). A control that
// looks disabled and still issues permits fails.
//
// Every distinct kind of control (its role or tag, its first class, whether
// it submits (and a form with a field), opens or waits, enabled or not) gets every gesture at each of
// its hit regions: its middle (the words), inside its edge (the padding),
// and its icon; further instances of a kind get the basic gestures at their
// middle. The five test files that use this run side by side.

import { chrome, playwright, startGlowstack, watch } from './harness.mjs';

export const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
export const DESK = { viewport: { width: 1440, height: 900 } };

// The sweep's selector for a control (ui/e2e/sweep/inspect.mjs), as kit.test.mjs uses it.
const PARTS = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=switch], [role=slider], [role=checkbox], [role=radio], [role=menuitem], [role=option], [role=link], [tabindex]:not([tabindex="-1"])';
const OPENERS = '[aria-haspopup]:not([aria-haspopup="false"]), [data-opens]';
// What an opener opens: a sheet, a question, a menu, a tip.
const OVERLAYS = 'dialog[open], [role=dialog], [role=menu], [role=tooltip]';

/**
 * probe marks where each walked case begins and ends, for an instrument
 * (the coverage each case reaches, the time it takes); by default it does
 * nothing. start(label) and end() are awaited around every case.
 */
export const probe = { start: async (label) => {}, end: async () => {} };

/**
 * kitServer starts Glowstack and a browser for one test file; stop() ends
 * both. Each page runs on Playwright's clock, so what a gesture leaves
 * behind on a timer (React Aria's delayed click, a held stepper's repeat)
 * is run by moving the clock (pause), not by waiting for it.
 */
export async function kitServer() {
  const pw = playwright();
  if (!pw) return null;
  const gs = await startGlowstack();
  const browser = await chrome(pw);
  return {
    async open(options) {
      const ctx = await browser.newContext(options);
      await ctx.clock.install();
      const page = await ctx.newPage();
      watch(page);
      await page.goto(gs.url + '/v2/kit', { waitUntil: 'load' });
      await page.locator('main h1').waitFor();
      await page.getByText('Loaded fonts, all from this server: Inter').waitFor();
      await page.waitForLoadState('networkidle');
      return { ctx, page };
    },
    /**
     * lose cuts the gate for /kit's controls ('kit-lost', KitPage's
     * LostHere) and makes its waiting form wait ('kit-pending'), so the
     * walks treat waiting as they treat the gate. Both are drawn before
     * the events return. A real lost link reaches the controls through
     * the same useLights(): kit.test.mjs proves it does.
     */
    async lose(page) {
      const drawn = await page.evaluate(() => {
        dispatchEvent(new CustomEvent('kit-lost', { detail: true }));
        dispatchEvent(new CustomEvent('kit-pending', { detail: true }));
        return [...document.querySelectorAll('[data-pends] button')].every((b) => b.hasAttribute('data-pending'));
      });
      if (!drawn) throw new Error('kit: the waiting form did not wait');
    },
    /** back restores the gate and ends the wait. */
    async back(page) {
      const drawn = await page.evaluate(() => {
        dispatchEvent(new CustomEvent('kit-pending', { detail: false }));
        dispatchEvent(new CustomEvent('kit-lost', { detail: false }));
        return ![...document.querySelectorAll('[data-pends] button')].some((b) => b.hasAttribute('data-pending'));
      });
      if (!drawn) throw new Error('kit: the waiting form still waits');
    },
    async stop() {
      await browser.close();
      await gs.stop();
    },
  };
}

/**
 * shard has a page walk one shard of /kit's parts: every n-th
 * representative, from the k-th (parts() marks the others skip). Call it
 * before the page's parts are read. A walk split across n pages at once
 * presses each part once, the first of each kind with every gesture, as
 * one page would.
 */
export function shard(page, k, n) {
  return page.evaluate(([k, n]) => { window.__shard = [k, n]; }, [k, n]);
}

/**
 * sharded opens n pages of /kit at once with options, has page k walk
 * shard k (shard()), runs walk({ page, k }) on each, and resolves to their
 * results in order. Each page has its own gate and clock, so they walk
 * side by side; the browser and the server are shared.
 */
export async function sharded(server, options, n, walk) {
  return Promise.all(Array.from({ length: n }, async (_, k) => {
    const { ctx, page } = await server.open(options);
    try {
      await shard(page, k, n);
      return await walk({ page, k });
    } finally {
      await ctx.close();
    }
  }));
}

/** shardOf is the page's shard, [k, n]; [0, 1] for a page that walks everything. */
export function shardOf(page) {
  return page.evaluate(() => window.__shard ?? [0, 1]);
}

/** pause runs what the page has on its timers for ms, on its clock: no time passes. */
export function pause(page, ms) {
  return page.clock.runFor(ms);
}

/**
 * still waits until no finite animation is running (a sheet sliding up),
 * however long it lasts: none in two reads in a row, a frame apart. It reads
 * from here, never on the page's frames, which stop with a stopped clock.
 */
export async function still(page) {
  const moving = () => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getComputedTiming().endTime !== Infinity).length);
  for (let quiet = 0; quiet < 2; ) {
    await page.waitForTimeout(16);
    quiet = (await moving()) ? 0 : quiet + 1;
  }
}

/**
 * watchKit counts what reached /kit's handlers and reads every committed
 * value; state(scroller) gives both and the scroller's position, in one
 * round trip to the page.
 */
export async function watchKit(page) {
  await page.evaluate(() => {
    window.__heard = 0;
    document.addEventListener('kit-heard', () => { window.__heard++; });
    window.__values = () => {
      const out = [location.href, document.querySelectorAll('dialog[open], [role=menu], form').length];
      for (const e of document.querySelectorAll('input, textarea, [role=switch], [role=radio], [aria-pressed], [aria-valuetext], [data-opens], [aria-live], [data-testid]')) {
        if (e.closest('[data-live-announcer]')) continue; // React Aria's announcer (a button that starts waiting says so), not a value
        out.push([e.value, e.getAttribute('aria-checked'), e.getAttribute('aria-pressed'), e.getAttribute('aria-valuetext'), e.hasAttribute('data-opens') ? e.getAttribute('aria-label') ?? e.textContent : '', e.hasAttribute('aria-live') || e.hasAttribute('data-testid') ? e.textContent : ''].join('~'));
      }
      return out.join('|');
    };
  });
  return {
    heard: () => page.evaluate(() => window.__heard),
    values: () => page.evaluate(() => window.__values()),
    state: (scroller) => scroller.evaluate((s) => ({ heard: window.__heard, values: window.__values(), top: s.scrollTop, below: s.scrollHeight - s.clientHeight - s.scrollTop })),
  };
}

/**
 * parts marks every control part drawn inside root that is not yet marked,
 * in page order, with data-walk (numbering on from `from`), and gives each
 * its kind, whether it is gated (inside data-gated and not data-stays-live),
 * whether it is disabled now, its name, and whether it is the first of its
 * signature on the page (rep), and the hit regions it is pressed at.
 *
 * A part's signature is everything that decides what a gesture on it
 * does: its kind (the code that handles it), whether it is gated or a
 * typed number's live field, how many guards it sits in, the layer it is
 * drawn in (a sheet, a menu, the page), whether it has an
 * icon away from its middle, and, for the browser's own choice between a
 * scroll and a press, the touch-action of it, its ancestors and its
 * descendants, and whether it sits in a scroller of its own or a row that
 * scrolls sideways. Two parts with one signature take the same paths
 * through the guard, React Aria and the browser; the walks press the first
 * of each (the coverage of every case, recorded per case, showed the
 * others reach nothing more), and check every part for what needs no
 * gesture: that it disables, and that a part that looks unavailable sits
 * in an inert guard.
 */
export async function parts(page, root, from = 0, freshOnly = false) {
  return page.evaluate(([root, sel, from, freshOnly]) => {
    const out = [];
    let i = from;
    const seen = (window.__signatures ??= new Set());
    const touch = (e) => {
      const out = [];
      for (let n = e; n; n = n.parentElement) {
        const t = getComputedStyle(n).touchAction;
        if (t !== 'auto') out.push(t);
      }
      return out.join('>');
    };
    const scroller = (e, axis) => {
      for (let n = e.parentElement; n; n = n.parentElement) {
        const st = getComputedStyle(n);
        if (axis === 'y' && /(auto|scroll)/.test(st.overflowY) && n.scrollHeight > n.clientHeight + 1) return 'own';
        if (axis === 'x' && /(auto|scroll)/.test(st.overflowX) && n.scrollWidth > n.clientWidth + 1) return 'row';
      }
      return '';
    };
    for (const scope of document.querySelectorAll(root)) {
      for (const e of scope.querySelectorAll(sel)) {
        if (e.dataset.walk !== undefined || e.closest('dialog:not([open])') || (freshOnly && e.hasAttribute('data-seen'))) continue;
        const r = e.getBoundingClientRect();
        // under 2 px is hidden on purpose (React Aria's dismiss buttons for screen readers)
        if (r.width < 2 || r.height < 2 || !e.checkVisibility()) continue;
        e.dataset.walk = String(i);
        const classes = (typeof e.className === 'string' ? e.className : '').split(/\s+/).filter(Boolean)[0] ?? '';
        const off = e.disabled === true || e.getAttribute('aria-disabled') === 'true';
        // shared button CSS does not make a submit, an opener or a waiting button an ordinary one
        const does = [e.type === 'submit' && 'submit', e.form?.querySelector('input:not([type=range]), textarea') && 'with a field', (e.hasAttribute('data-opens') || e.hasAttribute('aria-haspopup')) && 'opens', e.hasAttribute('data-pending') && 'waits'].filter(Boolean).join('+');
        const stays = !!e.closest('[data-stays-live]');
        const kind = `${e.getAttribute('role') ?? e.tagName.toLowerCase()}.${classes}.${does}.${off ? 'off' : 'on'}`;
        const gated = (!!e.closest('[data-gated]') || !!e.closest('[data-pends]')) && !stays;
        const field = stays && e.matches('input:not([type=range]), textarea') && !!e.closest('[data-gated]');
        let guards = 0;
        for (let n = e.closest('[data-guard]'); n; n = n.parentElement?.closest('[data-guard]')) guards++;
        const icon = e.querySelector('svg');
        const ir = icon?.getBoundingClientRect();
        const layer = e.closest('dialog, [role=dialog], [role=menu], [role=listbox]');
        const signature = [kind, gated, field, guards, layer ? layer.getAttribute('role') ?? layer.tagName : '', !!ir && ir.width >= 2 && Math.abs(ir.left + ir.width / 2 - (r.left + r.width / 2)) > 8,
          touch(e), [...e.querySelectorAll('*')].map(touch).filter(Boolean).join(','), scroller(e, 'y'), scroller(e, 'x')].join('|');
        // Its hit regions differ only where the part under the finger does: a native range (its thumb
        // or its track), a part with another inside it, or a descendant with a touch-action of its own.
        // Elsewhere the middle, the edge and the icon are the one part to the guard, React Aria and the
        // browser alike (the guard judges e.target.closest(PART)).
        const regions = e.matches('input[type=range], [role=slider]') || e.querySelector(sel) || [...e.querySelectorAll('*')].some((d) => getComputedStyle(d).touchAction !== 'auto') ? [0, 1, 2] : [0];
        const rep = !seen.has(signature);
        seen.add(signature);
        // a page that walks one shard of the parts (shard()) presses every n-th representative
        const [k, n] = window.__shard ?? [0, 1];
        const skip = rep && (window.__reps = (window.__reps ?? -1) + 1) % n !== k;
        out.push({
          i,
          kind,
          range: e.matches('input[type=range]'),
          gated,
          // a typed number's field: it stays live while its Apply waits for the link
          field,
          off,
          rep,
          regions,
          skip,
          what: `${e.getAttribute('role') ?? e.tagName.toLowerCase()} "${(e.getAttribute('aria-label') || e.textContent || e.id).trim().replace(/\s+/g, ' ').slice(0, 40)}"`,
        });
        i++;
      }
    }
    return out;
  }, [root, PARTS, from, freshOnly]);
}

/** openersOf lists the walk numbers of the enabled openers on the page. */
export function openersOf(page) {
  return page.evaluate((sel) => [...document.querySelectorAll(`main :is(${sel})`)].filter((e) => !e.disabled).map((e) => e.dataset.walk).filter((w) => w !== undefined), OPENERS);
}

/**
 * openState opens what an opener opens, with a click, and marks the parts
 * that appeared: only those, not the page behind a sheet. A walk calls
 * `again` when a gesture closed the state (a scroll closes a menu): it
 * opens it once more, keeping its parts' numbers.
 */
export async function openState(page, opener, from) {
  const open = async () => {
    await page.keyboard.press('Escape').catch(() => {});
    await opener.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await opener.click();
    await still(page); // a sheet slides up (--dur-sheet)
  };
  const resting = await page.evaluate((sel) => document.querySelectorAll(sel).length, OVERLAYS);
  // what the state adds is what was not on the page before it opened
  await page.evaluate((sel) => { for (const e of document.querySelectorAll(sel)) e.setAttribute('data-seen', ''); }, PARTS);
  await open();
  const opened = await parts(page, 'body', from, true);
  // The same parts, found again by name and kind after the state is reopened.
  // It gives up when the opener is gone or disabled: a state that closed by itself (an editor
  // that applied) is already a finding, and its controls are no longer there to walk.
  const again = async () => {
    await page.evaluate(() => { for (const e of document.querySelectorAll('[data-walk]')) if (!e.isConnected) delete e.dataset.walk; });
    if (!(await opener.count()) || (await opener.isDisabled())) return;
    await open();
    await parts(page, 'body', from, true);
  };
  // closed: no more sheets, questions, menus or tips than before it opened, and none on its way out
  const close = async () => {
    const closed = () => page.evaluate(([sel, n]) => document.querySelectorAll(sel).length <= n && !document.querySelector('[data-exiting]'), [OVERLAYS, resting]);
    for (let i = 0; i < 3 && !(await closed()); i++) {
      await page.keyboard.press('Escape');
      await still(page);
    }
    await page.waitForFunction(([sel, n]) => document.querySelectorAll(sel).length <= n && !document.querySelector('[data-exiting]'), [OVERLAYS, resting]);
  };
  return { opened, again, close };
}

/** part finds a part by its walk number, reopening its state if a gesture closed it. */
export async function part(page, c, again) {
  const el = page.locator(`[data-walk="${c.i}"]`);
  if (!(await el.count()) && again) await again();
  return (await el.count()) ? el : null;
}

/**
 * The hit regions a part is touched at: its middle (a button's words), inside
 * its edge (its padding, a slider's end), and its icon if it has one away
 * from the middle; null where it has none.
 */
export async function pointsOf(el) {
  return el.evaluate((e) => {
    const b = e.getBoundingClientRect();
    const y = b.top + b.height / 2;
    const out = [[b.left + b.width / 2, y], [b.left + Math.min(10, b.width / 4), y], null];
    const icon = e.querySelector('svg');
    if (icon) {
      const r = icon.getBoundingClientRect();
      const at = [r.left + r.width / 2, r.top + r.height / 2];
      if (r.width >= 2 && Math.abs(at[0] - out[0][0]) > 8) out[2] = at;
    }
    return out;
  });
}

/**
 * What the walks press, now that gestures.test.ts holds the guard's rule
 * for every order of events (a press begun inert, a press cut while held,
 * the link back in between, a Shift or another button between, a script's
 * click, a key held across the cut): the wiring. Each kind of control is
 * shown to reach the guard by a pointer (a tap, with React Aria's delayed
 * click) and by its keys; its other parts by the tap; each kind of enabled
 * gated control to be cut while held by a pointer and by a key; a typed
 * number's live field by typing and Enter; each editor's refused Apply by
 * a newer press with a script's click. A scroll is the browser's choice,
 * made from the touch's path and the touch-action around the part (in its
 * signature), never from which control is under it: one straight scroll a
 * signature (and the swipe along a row that scrolls sideways) shows the
 * browser takes it and the control changes nothing. The slow, held and
 * diagonal paths are kit.test.mjs's, on the two kinds that can claim a
 * touch: the slider (M1) and the stepper's hold (M7).
 */
export const WIRED = ['tapped, then the link back at once', 'keys and typing, then the link back'];
export const WIRED_REST = ['tapped, then the link back at once'];
export const INTERRUPTED = ['begun enabled, cut while held, the link back, released in place', 'Space held, cut, the link back, Space let go'];
export const FIELD = ['typed in and Enter, then the link back'];
export const FALLBACK = ['the left button held on it, and a script\'s click'];

/** REGIONS names pointsOf's hit regions. */
export const REGIONS = ['', ', at its edge', ', on its icon'];

/**
 * unagreed lists the parts that look unavailable (natively disabled,
 * aria-disabled, data-pending, read-only) but sit in a guard that still
 * issues permits (no data-inert): a stepper's minus at its least must have
 * an inert guard of its own. A disabled menu item is the menu's own state,
 * which the guard reads when a press begins on it (control.tsx,
 * looksUnavailable); the walk presses it all the same.
 */
export function unagreed(page) {
  return page.evaluate(() => {
    const out = [];
    for (const e of document.querySelectorAll('[data-walk]')) {
      if (!e.isConnected || e.getAttribute('role') === 'menuitem') continue;
      const looks = e.disabled === true || e.getAttribute('aria-disabled') === 'true' || e.hasAttribute('data-pending') || e.getAttribute('aria-readonly') === 'true' || e.readOnly === true;
      const guard = e.closest('[data-guard]');
      if (looks && !guard?.hasAttribute('data-inert')) out.push(`${e.getAttribute('role') ?? e.tagName.toLowerCase()} "${(e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40)}": looks unavailable, and its guard is not inert`);
    }
    return out;
  });
}

/** fingerOf drives real touch input through CDP. */
export async function fingerOf(page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  return {
    down: (x, y) => send('touchStart', x, y),
    move: (x, y) => send('touchMove', x, y),
    up: () => send('touchEnd'),
  };
}

/** scrollerOf is the element a touch on el would scroll up and down: the nearest that can, or the page. */
export function scrollerOf(el) {
  return el.evaluateHandle((e) => {
    for (let n = e.parentElement; n; n = n.parentElement) {
      const st = getComputedStyle(n);
      if (/(auto|scroll)/.test(st.overflowY) && n.scrollHeight > n.clientHeight + 1) return n;
    }
    return document.scrollingElement;
  });
}

// The touches that begin a scroll, or might: [name, steps of [dx, dy, ms before the step]].
// dy is away from the nearer end of the scroller, so the scroll has room.
export const SCROLLS = [
  ['straight up or down', [[0, 20, 16], [0, 60, 16], [0, 100, 16], [0, 140, 16]]],
  ['a slow start', [[1, 0, 40], [2, 1, 40], [3, 1, 40], [4, 2, 40], [5, 40, 40], [6, 90, 40], [6, 140, 40]]],
  ['held, then a pan', [[0, 0, 600], [0, 20, 40], [0, 60, 40], [0, 100, 40], [0, 140, 40]]],
  ['sideways first', [[10, -2, 16], [12, 20, 16], [14, 60, 16], [16, 140, 16]]],
  ['diagonal', [[9, 8, 16], [18, 20, 16], [40, 70, 16], [60, 140, 16]]],
];

// A swipe along a row that scrolls sideways (a chip row): [dx, dy, ms]; dx is away from its nearer end.
export const SIDEWAYS = ['a sideways swipe along its row', [[20, 0, 16], [60, 1, 16], [100, 1, 16], [140, 2, 16]]];

/**
 * prepScrolls puts two helpers in the page: __prep(i, at) centers part i,
 * finds the element a touch on it scrolls up and down (the nearest that
 * can, or the page) and the row it scrolls sideways (if any), and gives the
 * point to touch (pointsOf's region `at`, or null where it has none) and the
 * state before; __after() gives the state after. One round trip each.
 */
async function prepScrolls(page) {
  await page.evaluate(() => {
    const scroller = (e, axis) => {
      for (let n = e.parentElement; n; n = n.parentElement) {
        const st = getComputedStyle(n);
        if (axis === 'y' && /(auto|scroll)/.test(st.overflowY) && n.scrollHeight > n.clientHeight + 1) return n;
        if (axis === 'x' && /(auto|scroll)/.test(st.overflowX) && n.scrollWidth > n.clientWidth + 1) return n;
      }
      return axis === 'y' ? document.scrollingElement : null;
    };
    window.__prep = (i, at, sideways) => {
      const e = document.querySelector(`[data-walk="${i}"]`);
      if (!e) return null;
      // a sideways swipe needs room on both sides of the part in its row; the others keep the row as it is
      e.scrollIntoView({ block: 'center', inline: sideways ? 'center' : 'nearest' });
      const sc = scroller(e, 'y');
      const row = scroller(e, 'x');
      window.__sc = sc;
      window.__row = row;
      const r = e.getBoundingClientRect();
      let point = [[r.left + r.width / 2, r.top + r.height / 2], [r.left + Math.min(10, r.width / 4), r.top + r.height / 2], null][at];
      const icon = e.querySelector('svg');
      if (at === 2 && icon) {
        const b = icon.getBoundingClientRect();
        if (b.width >= 2 && Math.abs(b.left + b.width / 2 - (r.left + r.width / 2)) > 8) point = [b.left + b.width / 2, b.top + b.height / 2];
      }
      return {
        point,
        top: sc.scrollTop,
        below: sc.scrollHeight - sc.clientHeight - sc.scrollTop,
        row: row ? { left: row.scrollLeft, right: row.scrollWidth - row.clientWidth - row.scrollLeft } : null,
        width: innerWidth,
        heard: window.__heard,
        values: window.__values(),
      };
    };
    window.__after = () => ({ top: window.__sc.scrollTop, left: window.__row?.scrollLeft ?? 0, heard: window.__heard, values: window.__values() });
    // a fling goes on after the finger lifts: the next touch waits until nothing has moved for five frames (at most 2 s)
    window.__settle = () => new Promise((done) => {
      const at = () => [window.__sc.scrollTop, window.__row?.scrollLeft ?? 0, document.scrollingElement.scrollTop].join();
      let last = at();
      let still = 0;
      const t0 = performance.now();
      const frame = () => {
        const now = at();
        still = now === last ? still + 1 : 0;
        last = now;
        if (still >= 5 || performance.now() - t0 > 2000) done();
        else requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
  });
}

/**
 * walkScrolls touches every part in list with the SCROLLS (all of them, at
 * each of its hit regions, on the first part of each kind; the straight
 * one, at its middle, on the rest), and a part in a row that scrolls
 * sideways also with a sideways swipe; it pushes what went wrong onto
 * problems. A straight scroll, or the sideways swipe, must scroll and
 * nothing else (in a state that locks scrolling, mustScroll is false: it
 * changes nothing); every other touch is a scroll or an adjustment, never
 * both.
 */
export async function walkScrolls(page, kit, finger, list, problems, full, again, mustScroll = true, within = '') {
  await prepScrolls(page);
  let walked = 0;
  for (const c of list) {
    if (!c.rep) continue;
    const first = !full.has(c.kind);
    full.add(c.kind);
    if (c.skip) continue;
    for (const [name, steps] of [SCROLLS[0], SIDEWAYS]) {
      const sideways = name === SIDEWAYS[0];
      const plain = name === SCROLLS[0][0] || sideways;
      for (const at of first ? c.regions : [0]) {
        let before = await page.evaluate(([i, at, sw]) => window.__prep(i, at, sw), [c.i, at, sideways]);
        if (!before && again) {
          await again();
          await prepScrolls(page);
          before = await page.evaluate(([i, at, sw]) => window.__prep(i, at, sw), [c.i, at, sideways]);
        }
        if (!before) {
          problems.push(`${within}${c.what}: gone, and not found again`);
          break;
        }
        if (!before.point || (sideways && !before.row)) continue;
        const [x, y] = before.point;
        const dir = before.below >= before.top ? -1 : 1;
        const across = before.row && before.row.right >= before.row.left ? -1 : 1;
        // a swipe stays on the screen: from a chip near its edge it is shorter
        const reach = sideways ? Math.min(1, (across < 0 ? x - 4 : before.width - 4 - x) / 140) : 1;
        await probe.start(`scroll ${c.kind} ${c.what} ${name}${REGIONS[at]}`);
        await finger.down(x, y);
        for (const [dx, dy, wait] of steps) {
          if (wait > 16) await page.waitForTimeout(wait);
          await finger.move(sideways ? x + across * dx * reach : x + dx, sideways ? y + dy : y + dir * dy);
        }
        // the finger rests before it lifts, so the scroll does not fling on into the next touch
        await page.waitForTimeout(100);
        await finger.up();
        await pause(page, 120); // past React Aria's delayed click, had the touch been a press
        const after = await page.evaluate(() => window.__after());
        await page.evaluate(() => window.__settle());
        const scrolled = sideways ? after.left !== before.row.left : after.top !== before.top;
        const heard = after.heard - before.heard;
        const changed = after.values !== before.values;
        const where = `${within}${c.what}, ${name}${REGIONS[at]}`;
        if (plain) {
          if (!scrolled && mustScroll) problems.push(`${where}: no scroll`);
          if (heard || changed) problems.push(`${where}: ${heard} handler calls, values ${changed ? 'changed' : 'kept'}`);
        } else if (scrolled && (heard || changed)) problems.push(`${where}: scrolled and also ${heard} handler calls, values ${changed ? 'changed' : 'kept'}`);
        await probe.end();
        walked++;
      }
    }
  }
  return walked;
}

/**
 * walkWheel turns a mouse wheel over every part in list (1440 px) and
 * pushes what went wrong onto problems: the wheel never changes a value or
 * reaches a handler. On the page it must scroll; in an opened state, it
 * must when the part's own scroller (a sheet's body) can. A state the
 * wheel closes (a menu) is opened again for the next part.
 */
export async function walkWheel(page, kit, list, problems, again, within = '') {
  const kept = (v) => v.split('|').slice(2).join('|'); // not what is open: a wheel may close a menu
  let walked = 0;
  for (const c of list) {
    // Nothing of Glowstack's listens to a wheel, and no control is one a wheel steps (tools/style.ts
    // holds both): what is left is the browser's native range, which must ignore it.
    if (!c.rep || c.skip || !c.range) continue;
    const el = await part(page, c, again);
    if (!el) continue;
    const before = await el.evaluate((e) => {
      e.scrollIntoView({ block: 'center' });
      let sc = null;
      for (let n = e.parentElement; n; n = n.parentElement) {
        const st = getComputedStyle(n);
        if (/(auto|scroll)/.test(st.overflowY) && n.scrollHeight > n.clientHeight + 1) {
          sc = n;
          break;
        }
      }
      window.__wsc = sc ?? document.scrollingElement;
      const r = e.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, own: !!sc, top: window.__wsc.scrollTop, room: window.__wsc.scrollHeight - window.__wsc.clientHeight };
    });
    await probe.start(`wheel ${c.kind} ${c.what}`);
    await page.mouse.move(before.x, before.y);
    const was = { heard: await kit.heard(), values: kept(await kit.values()) };
    await page.mouse.wheel(0, before.top > before.room / 2 ? -240 : 240);
    // the wheel scrolls smoothly: wait for it to start, at most a second
    const moved = await page.waitForFunction((top) => window.__wsc.scrollTop !== top, before.top, { timeout: 1000 }).then(() => true, () => false);
    if (!moved && (!within || before.own)) problems.push(`${within}${c.what}: the wheel did not scroll`);
    if ((await kit.heard()) !== was.heard || kept(await kit.values()) !== was.values) problems.push(`${within}${c.what}: the wheel changed a value`);
    await probe.end();
    walked++;
  }
  return walked;
}

/**
 * What is done to a disabled control: [name, (x, y, recover, el) => …, at
 * every hit region]. recover() restores the link (and ends the wait) at the
 * point that matters.
 */
export function disabledGestures(page, finger) {
  const down = (x, y) => (finger ? finger.down(x, y) : page.mouse.move(x, y).then(() => page.mouse.down()));
  const move = (x, y) => (finger ? finger.move(x, y) : page.mouse.move(x, y));
  const up = () => (finger ? finger.up() : page.mouse.up());
  return [
    ['pressed, the link back while held, released in place', async (x, y, recover) => {
      await down(x, y);
      await recover();
      await up();
    }, true],
    ['tapped, then the link back at once', async (x, y, recover) => {
      await down(x, y);
      await up();
      await recover();
      await pause(page, 250); // past React Aria's delayed fallback click
    }, true],
    // Another gesture comes between: the keys reach the control, now enabled, and press Shift on it.
    // It is a gesture of its own, and lends nothing to the press still held.
    ['pressed, the link back while held, Shift on it, released in place', async (x, y, recover, el) => {
      await down(x, y);
      await recover();
      await el.focus().catch(() => {});
      await page.keyboard.press('Shift');
      await up();
    }, true],
    // A newer pointer lends a refused press nothing: a press held with the other button, then the
    // click React Aria's fallback would make for the refused one (a script's click, to be sure it comes).
    ['tapped, the link back, another button held on it, a script\'s click', async (x, y, recover, el) => {
      await down(x, y);
      await up();
      await recover();
      await page.mouse.move(x, y);
      await page.mouse.down({ button: 'right' });
      await el.evaluate((e) => e.click());
      await pause(page, 100);
      await page.mouse.up({ button: 'right' });
    }, false],
    ['dragged, the link back while held, dragged on and released', async (x, y, recover) => {
      await down(x, y);
      await move(x + 30, y + 1);
      await move(x + 60, y + 1);
      await recover();
      await move(x - 40, y + 1);
      await up();
    }, false],
    ['keys and typing, then the link back', async (x, y, recover, el) => {
      // Only at the control itself: an arrow can move focus to an enabled neighbor in a group,
      // and a key there is that neighbor's. A natively disabled control takes no focus, so no
      // keys: its keys are walked by a key held across the loss, below.
      const at = () => el.evaluate((e) => {
        e.focus();
        return document.activeElement === e;
      });
      for (const key of ['Enter', 'Space', 'ArrowRight', 'ArrowUp', 'Home', 'PageUp', '5']) if (await at()) await page.keyboard.press(key);
      await recover();
    }, false],
  ];
}

/** What is done, while its action waits for the link, to a typed number's field that stays live. */
function fieldGestures(page) {
  return [
    ['typed in and Enter, then the link back', async (el, recover) => {
      await el.focus();
      await page.keyboard.press('End');
      await page.keyboard.type('0');
      await page.keyboard.press('Backspace');
      await page.keyboard.press('Enter');
      await recover();
      await pause(page, 250);
    }],
    ['Enter held, the link back, Enter let go', async (el, recover) => {
      await el.focus();
      await page.keyboard.down('Enter');
      await recover();
      await page.keyboard.up('Enter');
    }],
    ['Enter, the link back, Shift', async (el, recover) => {
      await el.focus();
      await page.keyboard.press('Enter');
      await recover();
      await page.keyboard.press('Shift');
    }],
  ];
}

/** What is done to an enabled control that becomes inert while it is held: [name, (x, y, lose, back, el) => …]. */
function interruptions(page, finger) {
  const down = (x, y) => (finger ? finger.down(x, y) : page.mouse.move(x, y).then(() => page.mouse.down()));
  const move = (x, y) => (finger ? finger.move(x, y) : page.mouse.move(x, y));
  const up = () => (finger ? finger.up() : page.mouse.up());
  return [
    ['begun enabled, cut while held, moved, the link back, released', async (x, y, lose, back) => {
      await down(x, y);
      await lose();
      await move(x + 40, y + 1);
      await back();
      await up();
    }, true],
    ['begun enabled, cut while held, the link back, released in place', async (x, y, lose, back) => {
      await down(x, y);
      await lose();
      await back();
      await up();
    }, true],
    ['begun enabled, cut while held, the link back, Shift on it, released in place', async (x, y, lose, back, el) => {
      await down(x, y);
      await lose();
      await back();
      await el.focus().catch(() => {});
      await page.keyboard.press('Shift');
      await up();
    }, true],
    // A key's lifetime: it went down while the control was enabled, and comes up after the link is back.
    ['Space held, cut, the link back, Space let go', async (x, y, lose, back, el) => {
      if (!(await el.evaluate((e) => { e.focus(); return document.activeElement === e; }))) return 'no focus';
      await page.keyboard.down(' ');
      await lose();
      await back();
      await page.keyboard.up(' ');
    }, false],
    ['Enter held, cut, the link back, Enter let go', async (x, y, lose, back, el) => {
      if (!(await el.evaluate((e) => { e.focus(); return document.activeElement === e; }))) return 'no focus';
      await page.keyboard.down('Enter');
      await lose();
      await back();
      await page.keyboard.up('Enter');
    }, false],
  ];
}

/**
 * walkDisabled reads which parts look unavailable without being inert,
 * cuts the link (and makes the waiting form wait), and, for every part in
 * list: a gated part that is not disabled is a problem; each disabled part
 * gets the disabled gestures (all, at each hit region, on the first of its
 * kind; the first two at its middle on the rest), each with the link
 * restored where it matters, and nothing may reach a handler or change a
 * value. A typed number's live field is typed in and its Enter pressed
 * while its Apply waits. Then each kind of enabled gated part is pressed,
 * or keyed, and cut while held, and must report nothing after the cut.
 */
export async function walkDisabled(page, server, kit, finger, list, problems, full, again) {
  const gestures = disabledGestures(page, finger);
  const blur = () => page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  let walked = 0;
  problems.push(...(await unagreed(page)));
  await server.lose(page);
  problems.push(...(await unagreed(page)).map((p) => `${p}, the link lost`));
  for (const c of list) {
    let el = await part(page, c, again);
    if (!el) continue;
    // found and read in one look: a part the page draws only for a while (a row's "More" arrow, there while
    // the row can scroll on) may be gone a moment after it was found, and then it is gone, as part() says
    const off = await page.evaluate((i) => {
      const e = document.querySelector(`[data-walk="${i}"]`);
      return e ? e.disabled === true || e.getAttribute('aria-disabled') === 'true' : null;
    }, c.i);
    if (off === null) continue;
    if (c.gated && !off) problems.push(`${c.what}: still enabled while the link is lost`);
    if (!c.rep) continue;
    if (c.field) {
      if (c.skip) continue;
      for (const [name, act] of fieldGestures(page).filter(([n]) => FIELD.includes(n))) {
        el = await part(page, c, again);
        if (!el) break;
        const before = { heard: await kit.heard() };
        await probe.start(`field ${c.kind} ${c.what} ${name}`);
        await act(el, () => server.back(page));
        await pause(page, 120);
        const heard = (await kit.heard()) - before.heard;
        if (heard) problems.push(`${c.what}, ${name}: ${heard} handler calls`);
        if (!(await el.count())) problems.push(`${c.what}, ${name}: its editor closed (it applied)`);
        await probe.end();
        walked++;
        await blur();
        await server.lose(page);
      }
      continue;
    }
    if (!off) continue;
    const first = !full.has(c.kind);
    full.add(c.kind);
    if (c.skip) continue;
    for (const [name, act, everywhere] of gestures.filter(([n]) => (first ? WIRED : WIRED_REST).includes(n))) {
      for (const at of first && everywhere ? c.regions : [0]) {
        el = await part(page, c, again);
        if (!el) break;
        await el.evaluate((e) => e.scrollIntoView({ block: 'center', inline: 'nearest' }));
        const point = (await pointsOf(el))[at];
        if (!point) continue;
        await blur();
        const before = { heard: await kit.heard(), values: await kit.values() };
        await probe.start(`disabled ${c.kind} ${c.what} ${name}${REGIONS[at]}`);
        await act(point[0], point[1], () => server.back(page), el);
        await pause(page, 120);
        const heard = (await kit.heard()) - before.heard;
        const changed = (await kit.values()) !== before.values;
        if (heard || changed) problems.push(`${c.what}, ${name}${REGIONS[at]}: ${heard} handler calls, values ${changed ? 'changed' : 'kept'}`);
        await probe.end();
        walked++;
        await blur();
        await server.lose(page);
      }
    }
  }
  await server.back(page);
  // a press or a key begun on an enabled gated part, cut while held: nothing after the cut
  const [k, n] = await shardOf(page);
  let kinds = 0;
  for (const c of list.filter((p) => p.gated && !p.off)) {
    if (full.has(`interrupted ${c.kind}`)) continue;
    full.add(`interrupted ${c.kind}`);
    if (kinds++ % n !== k) continue;
    for (const [name, act, everywhere] of interruptions(page, finger).filter(([n]) => INTERRUPTED.includes(n))) {
      for (const at of everywhere ? c.regions : [0]) {
        const el = await part(page, c, again);
        if (!el) break;
        await el.evaluate((e) => e.scrollIntoView({ block: 'center', inline: 'nearest' }));
        const point = (await pointsOf(el))[at];
        if (!point) continue;
        await blur();
        let before = null;
        // what the gesture did before the cut is its own: counted from the cut
        const lose = async () => {
          await server.lose(page);
          before = { heard: await kit.heard() };
        };
        await probe.start(`interrupted ${c.kind} ${c.what} ${name}${REGIONS[at]}`);
        const skipped = await act(point[0], point[1], lose, () => server.back(page), el);
        if (skipped) {
          await probe.end();
          continue;
        }
        await pause(page, 250);
        const heard = (await kit.heard()) - before.heard;
        if (heard) problems.push(`${c.what}, ${name}${REGIONS[at]}: ${heard} handler calls after the cut`);
        await probe.end();
        walked++;
        await blur();
        await page.keyboard.press('Escape'); // a press let through may have opened something
      }
    }
  }
  return walked;
}

/**
 * walkLimits holds that a press begun on a part disabled for its own reason
 * (a stepper's minus at its least) never acts, even when a sibling clears
 * the limit before the press ends (F6 review 7, M13). For every such part
 * in list with an enabled sibling in its group: press it and hold; step
 * with the sibling by keyboard (its own report is its own); move the held
 * pointer off the part and back on; release. Nothing may report after the
 * sibling's step. Then the part is put back by keyboard.
 */
export async function walkLimits(page, kit, finger, list, problems) {
  const down = (x, y) => (finger ? finger.down(x, y) : page.mouse.move(x, y).then(() => page.mouse.down()));
  const move = (x, y) => (finger ? finger.move(x, y) : page.mouse.move(x, y));
  const up = () => (finger ? finger.up() : page.mouse.up());
  let walked = 0;
  for (const c of list.filter((p) => p.off)) {
    const el = page.locator(`[data-walk="${c.i}"]`);
    if (!(await el.count())) continue;
    const sibling = await el.evaluate((e) => {
      const group = e.closest('[role=group], [role=radiogroup], [role=toolbar]');
      if (!group) return null;
      const s = [...group.querySelectorAll('button, [role=button], [role=radio]')].find((o) => o !== e && !o.disabled && o.getAttribute('aria-disabled') !== 'true' && !o.hasAttribute('data-opens'));
      return s?.dataset.walk ?? null;
    });
    if (sibling === null || !(await el.evaluate((e) => e.disabled === true || e.getAttribute('aria-disabled') === 'true'))) continue;
    const other = page.locator(`[data-walk="${sibling}"]`);
    for (const at of c.regions) {
      await el.evaluate((e) => e.scrollIntoView({ block: 'center', inline: 'nearest' }));
      const point = (await pointsOf(el))[at];
      if (!point) continue;
      const [x, y] = point;
      await probe.start(`limit ${c.kind} ${c.what}${REGIONS[at]}`);
      await down(x, y);
      await other.focus();
      await page.keyboard.press('Space');
      await pause(page, 100);
      const before = await kit.heard();
      await move(x, y + 80);
      await move(x, y);
      await up();
      await pause(page, 250);
      const heard = (await kit.heard()) - before;
      if (heard) problems.push(`${c.what}, pressed while disabled, a sibling cleared it, moved off and back, released${REGIONS[at]}: ${heard} handler calls`);
      await probe.end();
      walked++;
      // put it back: the part, now enabled, by keyboard
      if (await el.evaluate((e) => !e.disabled && e.getAttribute('aria-disabled') !== 'true')) {
        await el.focus();
        await page.keyboard.press('Space');
        await page.waitForFunction((i) => { const e = document.querySelector(`[data-walk="${i}"]`); return e.disabled || e.getAttribute('aria-disabled') === 'true'; }, c.i, { timeout: 2000 }).catch(() => {});
      }
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
    }
  }
  return walked;
}

/**
 * walkFallback holds that React Aria's delayed click for a refused press
 * borrows nothing from a newer pointer (F6 review 7, M11). In an opened
 * typed-number editor: an invalid number disables Apply; Apply is tapped;
 * the number is made valid; at once another press goes down on Apply and
 * is held past the fallback (the right button, and the left), and a
 * script's click comes while it is held. The editor must stay open and
 * nothing reach a handler. Then a fresh Enter applies nothing new here
 * (the walk leaves the editor as it found it).
 */
export async function walkFallback(page, kit, finger, list, problems, within = '') {
  const field = list.find((c) => c.field);
  if (!field) return 0;
  const input = page.locator(`[data-walk="${field.i}"]`);
  if (!(await input.count())) return 0;
  const apply = input.locator('xpath=ancestor::form').locator('button[type=submit]');
  const cdp = await page.context().newCDPSession(page);
  const valid = await input.inputValue();
  const mouse = (type, x, y, button) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button, clickCount: 1 });
  const tap = async (x, y) => {
    if (finger) {
      await finger.down(x, y);
      await finger.up();
    } else {
      await mouse('mousePressed', x, y, 'left');
      await mouse('mouseReleased', x, y, 'left');
    }
  };
  let walked = 0;
  for (const [name, then] of [
    ['the right button held on it', async (x, y) => { await mouse('mousePressed', x, y, 'right'); await pause(page, 300); return () => mouse('mouseReleased', x, y, 'right'); }],
    ['the left button held on it', async (x, y) => { await mouse('mousePressed', x, y, 'left'); await pause(page, 300); return async () => { await mouse('mouseMoved', x, y + 200, 'left'); await mouse('mouseReleased', x, y + 200, 'left'); }; }],
    ['the left button held on it, and a script\'s click', async (x, y) => { await mouse('mousePressed', x, y, 'left'); await apply.evaluate((e) => e.click()); await pause(page, 100); return async () => { await mouse('mouseMoved', x, y + 200, 'left'); await mouse('mouseReleased', x, y + 200, 'left'); }; }],
  ].filter(([n]) => FALLBACK.includes(n))) {
    if (!(await input.count())) break;
    await input.fill('x');
    await apply.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    const b = await apply.boundingBox();
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    const before = await kit.heard();
    await probe.start(`fallback ${within}${name}`);
    await tap(x, y);
    await input.fill(valid);
    const release = await then(x, y);
    const heard = (await kit.heard()) - before;
    const open = await input.count();
    await release();
    if (heard || !open) problems.push(`${within}Apply tapped while the number was wrong, the number made right, ${name}: ${heard} handler calls${open ? '' : ', and the editor closed'}`);
    await probe.end();
    walked++;
  }
  return walked;
}

/** SHARDS is how many pages a walk is split across: each page is a renderer the GPU composites while it lives. */
export const SHARDS = 2;

/**
 * walkKitDisabled walks the second property over /kit and every state an
 * opener opens (touch: a finger, else a mouse), split across SHARDS pages.
 * The limits (walkLimits) and the delayed clicks (walkFallback) are walked
 * on the first page alone. Resolves to the problems and the counts.
 */
export async function walkKitDisabled(server, options, touch) {
  const shards = await sharded(server, options, SHARDS, async ({ page, k }) => {
    const kit = await watchKit(page);
    const finger = touch ? await fingerOf(page) : null;
    const problems = [];
    const full = new Set();
    const onPage = await parts(page, 'main');
    // a press begun on a part at its own limit, which a sibling then clears (M13)
    const limits = k === 0 ? await walkLimits(page, kit, finger, onPage, problems) : 0;
    let walked = limits + (await walkDisabled(page, server, kit, finger, onPage, problems, full, null));
    let fallbacks = 0;
    let next = onPage.length;
    let states = 0;
    for (const w of await openersOf(page)) {
      const { opened, again, close } = await openState(page, page.locator(`[data-walk="${w}"]`), next);
      next += opened.length;
      if (!opened.length) continue;
      states++;
      // an editor's number, valid, so Apply would apply it if it were let through
      const field = page.locator(`[data-walk="${opened[0].i}"]`);
      if (await field.evaluate((e) => e.tagName === 'INPUT' && e.inputMode !== '')) await field.fill(await field.evaluate((e) => (e.inputMode === 'decimal' ? '4.5' : '6')));
      // React Aria's delayed click for a refused Apply, with a newer press held (M11)
      const n = k === 0 ? await walkFallback(page, kit, finger, opened, problems, 'in an editor: ') : 0;
      fallbacks += n;
      walked += n + (await walkDisabled(page, server, kit, finger, opened, problems, full, again));
      await close();
    }
    return { problems, walked, states, fallbacks, limits };
  });
  return {
    problems: shards.flatMap((s) => s.problems),
    walked: shards.reduce((n, s) => n + s.walked, 0),
    states: shards[0].states,
    fallbacks: shards[0].fallbacks,
    limits: shards[0].limits,
  };
}

/** walkKitScrolls walks touch scrolls over every control part on /kit at 390 px, split across SHARDS pages. */
export async function walkKitScrolls(server) {
  const shards = await sharded(server, PHONE, SHARDS, async ({ page }) => {
    const kit = await watchKit(page);
    const finger = await fingerOf(page);
    const problems = [];
    const onPage = await parts(page, 'main');
    const walked = await walkScrolls(page, kit, finger, onPage, problems, new Set(), null);
    return { problems, walked, parts: onPage.length, reps: onPage.filter((c) => c.rep && !c.skip).length };
  });
  return {
    problems: shards.flatMap((s) => s.problems),
    walked: shards.reduce((n, s) => n + s.walked, 0),
    parts: shards[0].parts,
    reps: shards.reduce((n, s) => n + s.reps, 0),
  };
}

/**
 * walkKitStates walks the controls in every state an opener on /kit opens,
 * split across SHARDS pages: touch scrolls at 390 px (wheel false), or a
 * mouse wheel over the page and the states at 1440 px (wheel true).
 */
export async function walkKitStates(server, wheel) {
  const shards = await sharded(server, wheel ? DESK : PHONE, SHARDS, async ({ page }) => {
    const kit = await watchKit(page);
    const finger = wheel ? null : await fingerOf(page);
    const problems = [];
    const full = new Set();
    const onPage = await parts(page, 'main');
    let walked = wheel ? await walkWheel(page, kit, onPage, problems, null) : 0;
    let next = onPage.length;
    let states = 0;
    for (const w of await openersOf(page)) {
      const label = await page.locator(`[data-walk="${w}"]`).evaluate((e) => (e.getAttribute('aria-label') || e.textContent).trim().slice(0, 30));
      const { opened, again, close } = await openState(page, page.locator(`[data-walk="${w}"]`), next);
      next += opened.length;
      if (!opened.length) continue;
      states++;
      if (wheel) walked += await walkWheel(page, kit, opened, problems, again, `in what "${label}" opens: `);
      else {
        const locked = await page.evaluate(() => !!document.querySelector('[role=menu], [data-rac][role=dialog]') && !document.querySelector('dialog[open]'));
        walked += await walkScrolls(page, kit, finger, opened, problems, full, again, !locked, `in what "${label}" opens: `);
      }
      await close();
    }
    return { problems, walked, states };
  });
  return { problems: shards.flatMap((s) => s.problems), walked: shards.reduce((n, s) => n + s.walked, 0), states: shards[0].states };
}
