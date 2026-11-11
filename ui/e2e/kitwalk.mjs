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
// Every distinct kind of control (its role or tag and its first class,
// enabled or not) gets every gesture, and is touched at its middle and
// inside its edge; further instances of a kind get the basic gesture at
// their middle. The three test files that use this run side by side.

import { chrome, playwright, socketSwitch, startGlowstack, watch } from './harness.mjs';

export const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
export const DESK = { viewport: { width: 1440, height: 900 } };

// The sweep's selector for a control (ui/e2e/sweep/inspect.mjs), as kit.test.mjs uses it.
const PARTS = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=switch], [role=slider], [role=checkbox], [role=radio], [role=menuitem], [role=option], [role=link], [tabindex]:not([tabindex="-1"])';
const OPENERS = '[aria-haspopup]:not([aria-haspopup="false"]), [data-opens]';

/** kitServer starts Glowstack and a browser for one test file; stop() ends both. */
export async function kitServer() {
  const pw = playwright();
  if (!pw) return null;
  const gs = await startGlowstack();
  const browser = await chrome(pw);
  const links = new WeakMap();
  return {
    async open(options) {
      const ctx = await browser.newContext(options);
      const link = await socketSwitch(ctx);
      const page = await ctx.newPage();
      links.set(page, link);
      watch(page);
      await page.goto(gs.url + '/v2/kit', { waitUntil: 'load' });
      await page.locator('main h1').waitFor();
      await page.getByText('Loaded fonts, all from this server: Inter').waitFor();
      await page.waitForLoadState('networkidle');
      return { ctx, page };
    },
    /** lose cuts the page's link (the harness's socketSwitch) and waits for the gate to close. */
    async lose(page) {
      await links.get(page).down();
      await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'false');
    },
    /** back restores it and waits for the gate to open. */
    async back(page) {
      links.get(page).up();
      await page.evaluate(() => dispatchEvent(new Event('online')));
      await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true');
    },
    async stop() {
      await browser.close();
      await gs.stop();
    },
  };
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
 * whether it is disabled now, and its name.
 */
export async function parts(page, root, from = 0, freshOnly = false) {
  return page.evaluate(([root, sel, from, freshOnly]) => {
    const out = [];
    let i = from;
    for (const scope of document.querySelectorAll(root)) {
      for (const e of scope.querySelectorAll(sel)) {
        if (e.dataset.walk !== undefined || e.closest('dialog:not([open])') || (freshOnly && e.hasAttribute('data-seen'))) continue;
        const r = e.getBoundingClientRect();
        // under 2 px is hidden on purpose (React Aria's dismiss buttons for screen readers)
        if (r.width < 2 || r.height < 2 || !e.checkVisibility()) continue;
        e.dataset.walk = String(i);
        const classes = (typeof e.className === 'string' ? e.className : '').split(/\s+/).filter(Boolean)[0] ?? '';
        const off = e.disabled === true || e.getAttribute('aria-disabled') === 'true';
        out.push({
          i,
          kind: `${e.getAttribute('role') ?? e.tagName.toLowerCase()}.${classes}.${off ? 'off' : 'on'}`,
          gated: !!e.closest('[data-gated]') && !e.closest('[data-stays-live]'),
          off,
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
    await page.waitForTimeout(400); // a sheet slides up (--dur-sheet)
  };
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
  const close = async () => {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    if (await page.locator('dialog[open]').count()) await page.keyboard.press('Escape');
  };
  return { opened, again, close };
}

/** part finds a part by its walk number, reopening its state if a gesture closed it. */
export async function part(page, c, again) {
  const el = page.locator(`[data-walk="${c.i}"]`);
  if (!(await el.count()) && again) await again();
  return (await el.count()) ? el : null;
}

/** The points a part is touched at: its middle, and inside its edge (a button's padding, a slider's end). */
export async function pointsOf(el) {
  const b = await el.boundingBox();
  if (!b) return [];
  const y = b.y + b.height / 2;
  return [[b.x + b.width / 2, y], [b.x + Math.min(10, b.width / 4), y]];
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

/**
 * prepScrolls puts two helpers in the page: __prep(i, at) centers part i,
 * finds the element a touch on it scrolls (the nearest that can, or the
 * page) and gives the point to touch (its middle, or inside its edge) and
 * the state before; __after() gives the state after. One round trip each.
 */
async function prepScrolls(page) {
  await page.evaluate(() => {
    window.__prep = (i, at) => {
      const e = document.querySelector(`[data-walk="${i}"]`);
      if (!e) return null;
      e.scrollIntoView({ block: 'center', inline: 'nearest' });
      let sc = document.scrollingElement;
      for (let n = e.parentElement; n; n = n.parentElement) {
        const st = getComputedStyle(n);
        if (/(auto|scroll)/.test(st.overflowY) && n.scrollHeight > n.clientHeight + 1) {
          sc = n;
          break;
        }
      }
      window.__sc = sc;
      const r = e.getBoundingClientRect();
      return {
        x: at ? r.left + Math.min(10, r.width / 4) : r.left + r.width / 2,
        y: r.top + r.height / 2,
        top: sc.scrollTop,
        below: sc.scrollHeight - sc.clientHeight - sc.scrollTop,
        heard: window.__heard,
        values: window.__values(),
      };
    };
    window.__after = () => ({ top: window.__sc.scrollTop, heard: window.__heard, values: window.__values() });
  });
}

/**
 * walkScrolls touches every part in list with the SCROLLS (all of them on
 * the first part of each kind, at its middle and inside its edge; the
 * straight one, at its middle, on the rest) and pushes what went wrong onto
 * problems. A straight scroll must scroll and nothing else (in a state
 * that locks scrolling, mustScroll is false: it changes nothing); every
 * other touch is a scroll or an adjustment, never both.
 */
export async function walkScrolls(page, kit, finger, list, problems, full, again, mustScroll = true, within = '') {
  await prepScrolls(page);
  let walked = 0;
  for (const c of list) {
    const first = !full.has(c.kind);
    const gestures = first ? SCROLLS : SCROLLS.slice(0, 1);
    full.add(c.kind);
    for (const [name, steps] of gestures) {
      for (const at of name === SCROLLS[0][0] && first ? [0, 1] : [0]) {
        let before = await page.evaluate(([i, at]) => window.__prep(i, at), [c.i, at]);
        if (!before && again) {
          await again();
          await prepScrolls(page);
          before = await page.evaluate(([i, at]) => window.__prep(i, at), [c.i, at]);
        }
        if (!before) {
          problems.push(`${within}${c.what}: gone, and not found again`);
          break;
        }
        const { x, y } = before;
        const dir = before.below >= before.top ? -1 : 1;
        await finger.down(x, y);
        for (const [dx, dy, wait] of steps) {
          if (wait > 16) await page.waitForTimeout(wait);
          await finger.move(x + dx, y + dir * dy);
        }
        await finger.up();
        await page.waitForTimeout(40);
        const after = await page.evaluate(() => window.__after());
        const scrolled = after.top !== before.top;
        const heard = after.heard - before.heard;
        const changed = after.values !== before.values;
        const where = `${within}${c.what}, ${name}${at ? ', at its edge' : ''}`;
        if (name === SCROLLS[0][0]) {
          if (!scrolled && mustScroll) problems.push(`${where}: no scroll`);
          if (heard || changed) problems.push(`${where}: ${heard} handler calls, values ${changed ? 'changed' : 'kept'}`);
        } else if (scrolled && (heard || changed)) problems.push(`${where}: scrolled and also ${heard} handler calls, values ${changed ? 'changed' : 'kept'}`);
        walked++;
      }
    }
  }
  return walked;
}

/** What is done to a disabled control: [name, (x, y, recover, el) => …]. recover() restores the link at the point that matters. */
export function disabledGestures(page, finger) {
  const down = (x, y) => (finger ? finger.down(x, y) : page.mouse.move(x, y).then(() => page.mouse.down()));
  const move = (x, y) => (finger ? finger.move(x, y) : page.mouse.move(x, y));
  const up = () => (finger ? finger.up() : page.mouse.up());
  return [
    ['pressed, the link back while held, released in place', async (x, y, recover) => {
      await down(x, y);
      await recover();
      await up();
    }],
    ['tapped, then the link back at once', async (x, y, recover) => {
      await down(x, y);
      await up();
      await recover();
      await page.waitForTimeout(250); // past React Aria's delayed fallback click
    }],
    ['dragged, the link back while held, dragged on and released', async (x, y, recover) => {
      await down(x, y);
      await move(x + 30, y + 1);
      await move(x + 60, y + 1);
      await recover();
      await move(x - 40, y + 1);
      await up();
    }],
    ['keys and typing, then the link back', async (x, y, recover, el) => {
      // Only at the control itself: an arrow can move focus to an enabled neighbor in a group,
      // and a key there is that neighbor's. A control that cannot take focus gets no keys.
      const at = () => el.evaluate((e) => {
        e.focus();
        return document.activeElement === e;
      });
      for (const key of ['Enter', 'Space', 'ArrowRight', 'ArrowUp', 'Home', 'PageUp', '5']) if (await at()) await page.keyboard.press(key);
      await recover();
    }],
  ];
}

/**
 * walkDisabled cuts the link and, for every part in list: a gated part
 * that is not disabled is a problem; each disabled part gets the disabled
 * gestures (all on the first of its kind, the first two on the rest), each
 * with the link restored where it matters, and nothing may reach a handler
 * or change a value. Then a press begun on each kind of enabled gated part
 * is cut while held, and must report nothing after the cut.
 */
export async function walkDisabled(page, server, kit, finger, list, problems, full, again) {
  const gestures = disabledGestures(page, finger);
  let walked = 0;
  await server.lose(page);
  for (const c of list) {
    let el = await part(page, c, again);
    if (!el) continue;
    const off = await el.evaluate((e) => e.disabled === true || e.getAttribute('aria-disabled') === 'true');
    if (c.gated && !off) problems.push(`${c.what}: still enabled while the link is lost`);
    if (!off) continue;
    const mine = full.has(c.kind) ? gestures.slice(0, 2) : gestures;
    full.add(c.kind);
    for (const [name, act] of mine) {
      el = await part(page, c, again);
      if (!el) break;
      await el.evaluate((e) => e.scrollIntoView({ block: 'center', inline: 'nearest' }));
      const [[x, y]] = await pointsOf(el);
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      const before = { heard: await kit.heard(), values: await kit.values() };
      await act(x, y, () => server.back(page), el);
      await page.waitForTimeout(120);
      const heard = (await kit.heard()) - before.heard;
      const changed = (await kit.values()) !== before.values;
      if (heard || changed) problems.push(`${c.what}, ${name}: ${heard} handler calls, values ${changed ? 'changed' : 'kept'}`);
      walked++;
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      await server.lose(page);
    }
  }
  await server.back(page);
  // a press begun on an enabled gated part, cut while held: nothing after the cut
  for (const c of list.filter((p) => p.gated && !p.off)) {
    if (full.has(`interrupted ${c.kind}`)) continue;
    full.add(`interrupted ${c.kind}`);
    const el = await part(page, c, again);
    if (!el) continue;
    await el.evaluate((e) => e.scrollIntoView({ block: 'center', inline: 'nearest' }));
    const [[x, y]] = await pointsOf(el);
    if (finger) await finger.down(x, y);
    else {
      await page.mouse.move(x, y);
      await page.mouse.down();
    }
    await server.lose(page);
    const before = { heard: await kit.heard() };
    if (finger) await finger.move(x + 40, y + 1);
    else await page.mouse.move(x + 40, y + 1);
    await server.back(page);
    if (finger) await finger.up();
    else await page.mouse.up();
    await page.waitForTimeout(250);
    const heard = (await kit.heard()) - before.heard;
    if (heard) problems.push(`${c.what}, begun enabled and cut while held: ${heard} handler calls after the cut`);
    walked++;
  }
  return walked;
}
