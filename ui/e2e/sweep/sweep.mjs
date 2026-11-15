// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The sweep (plan 3.5; section 1, rule 4): inspect.mjs's checks on every
// route at 390, 768, 1024 and 1440 px wide, each at 100% and 130% text,
// with and without reduced motion. Each route is loaded once per width,
// in a fresh context (touch on the two phone widths), and left to settle
// as measure.js does; then the four settings are applied in place (the
// root font size, and reduced motion through the browser's emulation) and
// measured. Then the same load is resized to the edges near that width
// (320, 899, 900, 1279, 1280, 1920) and measured at 100% and 130%. The
// focus walk runs once per load, at 100% with motion.
// Errors and the font files fetched are collected over the whole load.
//
// Used by sweep.test.mjs (every route, from scripts/check.sh) and by
// cli.mjs (a running instance, some routes, for the inner loop).

import { availableParallelism } from 'node:os';
import { launch } from '../launch.mjs';
import { atRest, checkBehind, focusState, hideTexts, inspect, markTexts, ready, showTexts, THRESHOLDS as T } from './inspect.mjs';
import { goto } from '../navigate.mjs';
import { loadCommands } from '../harness.mjs';
import { checkpoint } from '../progress.mjs';

/**
 * The widths, as plan 3.5 names them, each a fresh load. The phone widths
 * are touch and need 44 px controls. Each also carries the edges near it
 * that F4a's reviewers measured by hand: the narrowest phone, both sides
 * of the switch between the shells (900 px) and of the full studio
 * (1280 px), and a wide desk. An edge is the same load resized, so it
 * costs no settling time, and is measured at 100% and 130% text.
 */
export const WIDTHS = Object.freeze([
  { width: 390, height: 844, touch: true, minTarget: T.phoneTarget, edges: [{ width: 320, height: 568, minTarget: T.phoneTarget }] },
  { width: 768, height: 1024, touch: true, minTarget: T.phoneTarget, edges: [{ width: 899, height: 1000, minTarget: T.phoneTarget }] },
  { width: 1024, height: 768, touch: false, minTarget: T.deskTarget, edges: [{ width: 900, height: 700, minTarget: T.deskTarget }, { width: 1279, height: 800, minTarget: T.deskTarget }] },
  { width: 1440, height: 900, touch: false, minTarget: T.deskTarget, edges: [{ width: 1280, height: 800, minTarget: T.deskTarget }, { width: 1920, height: 1080, minTarget: T.deskTarget }] },
]);

/** The settings measured at each width: root font size and reduced motion. */
export const SETTINGS = Object.freeze([
  { text: 1, motion: 'no-preference' },
  { text: 1, motion: 'reduce' },
  { text: 1.3, motion: 'no-preference' },
  { text: 1.3, motion: 'reduce' },
]);

/** The settings measured at an edge width. */
export const EDGE_SETTINGS = Object.freeze([
  { text: 1, motion: 'no-preference' },
  { text: 1.3, motion: 'no-preference' },
]);

/**
 * The settings a route is also loaded under from the start, at measure.js's
 * two widths: a screen that reads reduced motion or the text size once,
 * as it starts, is seen this way and not by a setting changed in place.
 * The planted rows prove the sweep can (plants.mjs). Glowstack's own
 * screens cannot be such a screen: they ask for reduced motion only
 * through styles/motion.ts, whose answers follow it as it changes, and
 * read layout only where they follow it (a ResizeObserver, or a reason in
 * LAYOUT_READS); tools/style.ts holds both. So the sweep of Glowstack's
 * routes makes none of these loads (NO_BOOT), and a route loaded under
 * 130% and reduced motion is the same route with both set in place.
 */
export const BOOT = Object.freeze([
  { width: 390, setting: { text: 1.3, motion: 'reduce', fromLoad: true } },
  { width: 1440, setting: { text: 1.3, motion: 'reduce', fromLoad: true } },
]);

/** Glowstack's own routes need no loads under a setting from the start (BOOT, above). */
export const NO_BOOT = Object.freeze([]);

/** The checks that fail the sweep, in the order the report lists them. contrastUnknown is information. */
export const CHECKS = Object.freeze([
  ['failed', 'Did not load'],
  ['incomplete', 'Not measured: the screen had nothing on it, or had not settled'],
  ['errors', 'Errors'],
  ['sideways', 'Scrolls sideways'],
  ['clipped', 'Clipped text'],
  ['overlap', 'Overlapping siblings'],
  ['contrast', 'Low contrast (from the pixels under the words; from styles where those cannot be read)'],
  ['unreadColor', 'Text in a color the sweep cannot read'],
  ['faded', 'Faded text'],
  ['filtered', 'Text under a filter'],
  ['smallText', 'Text under 12 px'],
  ['scaled', 'Text drawn smaller than its size'],
  ['clipPath', 'Text under a clip-path'],
  ['occluded', 'Text something is drawn over'],
  ['targets', 'Small controls'],
  ['reach', 'Controls off an edge, under another, or cut (a prepared state: FX1b)'],
  ['unnamed', 'Controls with no accessible name'],
  ['noFocusRing', 'Tab stops with no visible focus'],
  ['undescribed', 'Disabled controls that do not say why'],
  ['title', "Titles that are not the route's name"],
  ['heading', "Headings that are not the route's name"],
  ['deadLinks', 'Links to a screen that is not built'],
  ['noWayOn', 'Screens without the way on they need'],
  ['outsideGate', 'Outside the gate'],
  ['toolsOff', 'Screens read as the owner-tools-off gate'],
  ['motion', 'Moving under reduced motion'],
  ['restFonts', 'Font files outside the Latin set'],
]);

/** A font file holding characters outside the Latin set (ui/third_party/fonts/README.md), as built (hashed) or as shipped. */
const REST_FONT = /-rest(-[\w-]+)?\.woff2$/;

/** label names a width and setting the way the report prints them: "390 · 130% · reduced motion". */
export function label(width, setting) {
  const parts = [String(width)];
  if (setting) {
    parts.push(Math.round(setting.text * 100) + '%');
    if (setting.motion === 'reduce') parts.push('reduced motion');
    if (setting.fromLoad) parts.push('from load');
  }
  return parts.join(' · ');
}

/**
 * settle waits for two frames, any font face the new setting asked for (a
 * larger text size can fetch one, and the words reflow when it arrives),
 * and any finite animation (a transition the new setting started), at most
 * a second.
 */
async function settle(page) {
  await page.evaluate(() => Promise.race([
    new Promise((ok) => setTimeout(ok, 1000)),
    (async () => {
      await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
      await document.fonts.ready;
      await new Promise((ok) => requestAnimationFrame(() => ok()));
      const finite = document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity);
      await Promise.all(finite.map((a) => a.finished.catch(() => {})));
    })(),
  ]));
}

/**
 * judgeContrast decides every text's contrast from what is painted under
 * its words. It changes nothing on the page but the words, and whatever
 * is drawn in their color, which it misreads (C3.2, and the limit above
 * hideTexts in inspect.mjs): all the
 * texts inspect() marked are hidden together and the visible window is
 * pictured, then shown and pictured, then hidden and pictured again. A
 * text is read from the last picture only where the three followed both
 * changes (checkBehind, a consistency check: it catches a picture that
 * lags behind the words, not a fault that keeps the same wrong tile under
 * them, C3.1); one where they did not is tried again, up to T.checkRounds
 * rounds, and then makes the screen incomplete and keeps its style
 * estimate. Words seen in none of the pictures are tried again too, and
 * reported low unless a later round reads them consistently. A text
 * whose words moved between being measured and the last picture (the page
 * reflowed) is measured again where it is and pictured again. Nothing is held still: a backdrop that is moving is read as it
 * was at that moment. Each consistent text's color is checked against
 * every pixel its words cover, unrounded. A text that is not read (under
 * an open modal sheet, covered, off the window, or on a page a touch
 * browser shrank to fit) keeps measure.js's style estimate, when it has
 * one. A screenshot of the wrong shape or a failed read is a finding, and
 * the style estimates stand for that screen. Where a transition on the
 * words' own color would be ended by hiding them, nothing is changed, the
 * screen is incomplete and keeps its style estimates (markTexts).
 * Resolves to { low, inconsistent, moving? }.
 */
export async function judgeContrast(page, texts) {
  const low = [];
  const inconsistent = [];
  const byStyle = (t, why) => {
    if (t.style && t.style.ratio < t.need) low.push({ el: t.el, text: t.text, box: t.box, need: t.need, px: t.px, from: why, ...t.style, ratio: Math.floor(t.style.ratio * 100) / 100 });
  };
  // A text whose backdrop its styles decide exactly (inspect.mjs, exactBackdrop) is judged from
  // them; SWEEP_VERIFY_STYLES=1 reads its pixels too, and any disagreement is a finding.
  const verify = !!process.env.SWEEP_VERIFY_STYLES;
  const pictured = (t) => t.read && (!t.exact || verify);
  if (!texts.some(pictured)) {
    await page.evaluate(showTexts);
    for (const t of texts) byStyle(t, 'styles');
    return { low, inconsistent };
  }
  try {
    const marked = await page.evaluate(markTexts, { T });
    if (marked.moving || marked.shrunk || !marked.any) {
      await page.evaluate(showTexts);
      for (const t of texts) byStyle(t, 'styles');
      return { low, inconsistent, ...(marked.moving ? { moving: marked.moving } : {}) };
    }
    const items = texts.map((t, id) => ({ t, id, rect: pictured(t) ? marked.rects[id] : null })).filter((x) => x.rect);
    let places = marked.places; // in the same look as the rects
    const placesNow = async () => (await page.evaluate(markTexts, { mode: 'places' })).places;
    const seen = new Map();
    const blank = new Set(); // cut texts none of whose ink showed in any picture: not judged (review 2, S1)
    // The window as the browser draws it, the caret as it is (hiding it costs a frame, and no
    // text is drawn here anyway), encoded for speed: a PNG either way, the same pixels.
    const cdp = await page.context().newCDPSession(page);
    try {
      const shot = async () => (await cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true })).data;
      await page.evaluate(hideTexts, true);
      let before = await shot();
      let pending = items;
      const unseen = new Map(); // a text read unseen and low, and not read consistently since
      for (let round = 0; round < T.checkRounds && pending.length; round++) {
        await page.evaluate(hideTexts, false);
        const shown = await shot();
        await page.evaluate(hideTexts, true);
        const after = await shot();
        const read = await page.evaluate(checkBehind, { before, shown, after, width: marked.width, height: marked.height, items: pending.map((x) => ({ rect: x.rect, fg: x.t.fg })) });
        if (read.wrong) throw new Error('the screenshot was ' + read.wrong);
        // A text whose words moved since they were measured was not read where it is: it is measured again and
        // pictured again in the next round (the pictures do not say when, between the three, it moved).
        const now = await placesNow();
        const moved = new Set(pending.filter((x) => now[x.id] !== places[x.id]).map((x) => x.id));
        const left = [];
        pending.forEach((x, i) => {
          if (moved.has(x.id)) {
            unseen.delete(x.t); // read where it no longer is: that reading is void
            left.push(x);
            return;
          }
          const r = read.seen[i];
          // Words that never showed are read only to be reported low: a
          // stuck picture can then only make a false alarm, never a pass.
          // They are pictured again like any others first: words drawn in
          // their backdrop's color stay unseen every round; a picture stuck
          // for a moment (a busy GPU) is not stuck in the next.
          // Words the window's edge or a scroller's cuts off may show in no
          // picture (only the space above their letters is left): no ink of
          // theirs is on screen, so they are not judged at all, by pixels or
          // by their styles, whatever those say (review 2, S1). Words that
          // show in a cut line are read as any others (review 1, M2).
          if (r && r.unseen && x.rect.every((f) => f.cut)) {
            unseen.delete(x.t);
            blank.add(x.t);
          }
          else if (r && r.unseen && r.ratio < x.t.need) {
            unseen.set(x.t, r);
            left.push(x);
          }
          else if (r && !r.consistent) left.push(x); // no evidence either way: an earlier unseen reading stands
          else {
            unseen.delete(x.t);
            seen.set(x.t, r);
          }
        });
        pending = left;
        before = after;
        if (moved.size) {
          const again = await page.evaluate(markTexts, { mode: 'again', T });
          if (!again.rects) break; // moving or shrunk now: those left are incomplete
          for (const x of pending) if (moved.has(x.id)) x.rect = again.rects[x.id];
          pending = pending.filter((x) => x.rect);
          places = again.places;
          before = await shot(); // the words still hidden, where they are now
        }
      }
      for (const x of pending) {
        if (unseen.has(x.t)) seen.set(x.t, unseen.get(x.t)); // unseen, and never read consistently since: reported low
        else inconsistent.push({ el: x.t.el, text: x.t.text });
      }
    } finally {
      await page.evaluate(showTexts);
      await cdp.detach().catch(() => {});
    }
    for (const t of texts) {
      if (blank.has(t)) continue;
      const r = seen.get(t);
      if (t.exact && !verify) { byStyle(t, 'styles'); continue; }
      // verifying: the pixels decide, and must agree with the styles to a rounding step
      if (t.exact && r && Math.abs(r.ratio - t.style.ratio) > 0.05) low.push({ el: t.el, text: t.text, box: t.box, need: null, px: t.px, ratio: null, unread: `styles say ${t.style.ratio.toFixed(2)} to 1 on ${t.style.on}, pixels ${r.ratio.toFixed(2)} on ${r.on}` });
      if (!r) { byStyle(t, 'styles'); continue; }
      if (r.ratio < t.need) low.push({ el: t.el, text: t.text, box: t.box, need: t.need, px: t.px, from: 'pixels', ratio: Math.floor(r.ratio * 100) / 100, on: r.on, color: r.color });
    }
  } catch (e) {
    await page.evaluate(showTexts).catch(() => {});
    low.push({ el: 'the page', text: '', need: null, px: null, ratio: null, unread: String(e.message).split('\n')[0].slice(0, 120) });
    for (const t of texts) byStyle(t, 'styles');
  }
  return { low, inconsistent };
}

/** Runs in the page: puts focus nowhere, before the start of the page or of an open modal sheet, so the next Tab is the first stop. */
function focusStart() {
  const modal = [...document.querySelectorAll('dialog')].reverse().find((d) => d.matches(':modal'));
  const a = document.createElement('span');
  a.tabIndex = -1;
  a.setAttribute('data-sweep-anchor', '');
  (modal ?? document.body).prepend(a);
  a.focus({ preventScroll: true });
}

/** Runs in the page: removes focusStart's anchor; with blur, focus goes back to the page itself. */
function focusDrop(blur) {
  if (blur && document.activeElement) document.activeElement.blur();
  for (const a of document.querySelectorAll('[data-sweep-anchor]')) a.remove();
}

/** Runs in the page: every scroll position, so the focus walk leaves the page as it found it. */
function scrolls() {
  const out = [];
  for (const e of [document.scrollingElement, ...document.querySelectorAll('body *')]) {
    if (e && (e.scrollTop || e.scrollLeft)) out.push([e, e.scrollTop, e.scrollLeft]);
  }
  return out;
}

/**
 * fixedNowOf splits a listed route into the path to load and the fixed "now" its page is given (WP18b): a route may
 * carry one (#now=, routes.ts), and the Schedule always has one (an hour after its noon unless the route names
 * another), so what is drawn does not depend on when the sweep or the shots run. The page's test seam
 * (window.__glowstackNow, schedule.ts's Pin) is set before it loads; the page never reads its address for it.
 */
export function fixedNowOf(listed) {
  const [route, named] = listed.split('#now=');
  return { route, now: named ?? (/\/workshop\/schedule(?:\?|$)/.test(route) ? 'from+60' : null) };
}

/**
 * loadRoute is the one way the sweep, its motion pass and the shots open a route: the fixed now its page is given
 * (fixedNowOf, WP18b), set before it loads; the load; then, once the page says it is at rest (rest: atRest, the
 * caller's wait), the route's own commands answered (T-seed: a link's try-on sends tryon.start as the screen opens,
 * and until it is answered the screen is in its lock's window, what waits for it drawn disabled; harness.mjs,
 * loadCommands), bounded and named, and at rest again. It returns { rested, commands }: whether the page came to
 * rest (and, when it did not, why: what the rest wait said), and the commands the load sent (the routes that send one: /try?look=…&on=…, ?pattern=, ?edit=, ?add=,
 * ?swap=; at a desk and on a phone). To read the lock's window on purpose (FX1b), a case holds the seed's answer
 * (commandAnswer, before loadRoute) and passes held: true: loadRoute then returns at rest without waiting for it.
 */
export async function loadRoute(page, base, listed, { rest = (p) => p.waitForFunction(atRest, null, { timeout: T.readyCapMs }), held = false, timeout = 20_000 } = {}) {
  const { route, now } = fixedNowOf(listed);
  if (now) await page.context().addInitScript((n) => { window.__glowstackNow = n; }, now);
  // What the rest wait said when it failed is kept (why), so a caller that cannot use an unready page (the shots)
  // fails with it (K2d review 3, S2). The listener for the route's own commands is let go on every way out: held, a
  // failed rest, a failed load (loadCommands' stop).
  let why = null;
  const atRestNow = () => Promise.resolve(rest(page)).then(() => true, (e) => ((why = String(e?.message ?? e).split('\n')[0]), false));
  const own = loadCommands(page);
  try {
    await goto(page, base + route, { waitUntil: 'load', timeout });
    const rested = await atRestNow();
    if (!rested || held) return { rested, commands: own.names(), ...(rested ? {} : { why }) };
    const commands = await own.answered();
    if (!commands.length) return { rested, commands };
    const again = await atRestNow();
    return { rested: again, commands, ...(again ? {} : { why }) };
  } finally {
    own.stop();
  }
}

/**
 * measureLoad loads one route at one width and measures it in every
 * setting, each with its own focus walk, once it says it is at rest
 * (atRest). With boot, the page is
 * loaded under that one setting from the start and measured in it alone.
 * It returns { route, width, boot?, screens: [{ width, setting, …inspect,
 * noFocusRing }], errors, restFonts, scripts, landmarks, tabStops, failed? };
 * scripts is every script the load requested (paths from base); landmarks
 * the counts expect's count asks for, as the page was first drawn; tabStops is the
 * first walk's, at 100% with motion, as measure.js counts them.
 */
export async function measureLoad(browser, base, listed, w, { settings = SETTINGS, edges = true, boot = null, expect, prepare = null }) {
  const { route } = fixedNowOf(listed); // the path its expectations are kept under (K2d review 3, M4)
  const ctx = await browser.newContext({
    viewport: { width: w.width, height: w.height }, hasTouch: w.touch, isMobile: w.touch,
    ...(boot ? { reducedMotion: boot.motion } : {}),
  });
  if (boot) {
    // The root size before the page's own scripts run; the root element may
    // not exist yet when this does.
    await ctx.addInitScript((s) => {
      const set = () => document.documentElement && (document.documentElement.style.fontSize = `${s * 100}%`);
      if (!set()) new MutationObserver((_, o) => { if (set()) o.disconnect(); }).observe(document, { childList: true });
    }, boot.text);
  }
  const page = await ctx.newPage();
  const errors = [];
  const fonts = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push({ kind: 'console', text: m.text().slice(0, 200) }); });
  page.on('pageerror', (e) => errors.push({ kind: 'uncaught', text: String(e.message).slice(0, 200) }));
  page.on('requestfailed', (r) => { if (!/ERR_ABORTED/.test(r.failure()?.errorText || '')) errors.push({ kind: 'request failed', text: r.url().replace(base, '') }); });
  page.on('response', (r) => { if (r.status() >= 400) errors.push({ kind: 'http ' + r.status(), text: r.url().replace(base, '') }); });
  page.on('request', (r) => { if (REST_FONT.test(r.url())) fonts.push({ text: r.url().replace(base, '') }); });
  // Every script this load requested, from before its navigation to its end (this load's own context
  // and page): what a route fetches, for the caller's checks (sweep.test.mjs: no three.js on the show editor's page).
  const scripts = [];
  page.on('request', (r) => { if (r.resourceType() === 'script') scripts.push(r.url().replace(base, '')); });
  const entry = { route: listed, width: w.width, screens: [], errors, restFonts: fonts, scripts, tabStops: 0, ...(boot ? { boot: true } : {}) };
  let walks = 0;
  const started = Date.now();
  // The focus walk, as measure.js does it, from the start of the page. Its
  // first run is measure.js's own; later ones start from focusStart() and
  // put every scroll back, so the next setting is measured unscrolled.
  const walk = async () => {
    const before = await page.evaluateHandle(scrolls);
    if (walks++ > 0) await page.evaluate(focusStart);
    const stops = [];
    for (let i = 0; i < T.tabStops; i++) {
      await page.keyboard.press('Tab');
      const f = await page.evaluate(focusState, T);
      if (!f) break;
      if (stops.length && f.el === stops[0].el && f.text === stops[0].text) break; // wrapped around
      stops.push(f);
    }
    await page.evaluate(focusDrop, true);
    await page.evaluate((list) => {
      for (const e of [document.scrollingElement, ...document.querySelectorAll('body *')]) if (e) { e.scrollTop = 0; e.scrollLeft = 0; }
      for (const [e, top, left] of list) { e.scrollTop = top; e.scrollLeft = left; }
    }, before);
    await before.dispose();
    return stops;
  };
  try {
    // Until the page says it is ready (atRest: its fonts, its first state and
    // a ping answered, its house drawn, no animation under way) and its own
    // commands are answered (loadRoute), then until its structure holds still,
    // within a bound: a screen measured before it has rendered is incomplete,
    // never clean.
    const loaded = await loadRoute(page, base, listed);
    let rested = loaded.rested;
    if (loaded.commands.length) entry.commands = loaded.commands;
    // A prepared state (FX1b): the caller puts the page in it through the server (a change made by the page's own
    // session) before it is measured, and waits for what it put there; then at rest again. reach is read on every screen.
    if (prepare) {
      await prepare(page, route);
      rested = await page.waitForFunction(atRest, null, { timeout: T.readyCapMs }).then(() => true, () => false);
    }
    // Not at rest: what the page itself says it still waits for (app/ready.ts), read now (WP21: a landing run's finding
    // said only "not at rest", and the cause, a house still being built on a starved machine, had to be forced to find).
    const waiting = rested ? null : await page.evaluate(() => window.glowstack?.notReady?.() ?? null).catch(() => null);
    const shown = rested ? await page.evaluate(ready, T) : { ready: false, why: `not at rest after ${T.readyCapMs} ms (${waiting ?? 'fonts, the first state, the house or an animation'})` };
    // The landmarks the caller's expect asks to be counted ({ role, name? }), as the page was first drawn at
    // this load's width (before any setting or edge changes it), each counted by Playwright's own role and
    // accessible-name locator, never by reading attributes (review 10, finding 5). Keyed "role" or "role:name".
    entry.landmarks = {};
    for (const l of expect(route, w.width).count ?? []) entry.landmarks[l.name === undefined ? l.role : `${l.role}:${l.name}`] = await page.getByRole(l.role, l.name === undefined ? {} : { name: l.name, exact: true }).count();
    const measure = async (width, minTarget, setting) => {
      await page.emulateMedia({ reducedMotion: setting.motion });
      await page.evaluate((s) => { document.documentElement.style.fontSize = s === 1 ? '' : `${s * 100}%`; }, setting.text);
      await settle(page);
      const screen = { width, setting, ...(await page.evaluate(inspect, { minTarget, viewport: width, T })) };
      Object.assign(screen, judgePage(screen.page, expect(route, width)));
      if (prepare) screen.reach = await page.evaluate(reach);
      delete screen.page;
      screen.incomplete = [];
      if (!entry.screens.length && !shown.ready) screen.incomplete.push({ why: shown.why });
      else if (screen.textChecked + screen.contrastUnknown === 0 && screen.controls === 0) screen.incomplete.push({ why: 'no text and no control to measure' });
      // measure.js's own contrast list stays as its facts; the verdict replaces it.
      screen.styleContrast = screen.contrast;
      screen.textsRead = screen.texts.filter((t) => t.read).length;
      const judged = await judgeContrast(page, screen.texts);
      screen.contrast = judged.low;
      // Pixels whose pictures did not follow the words are never read;
      // the screen says so, as one that never rendered does.
      if (judged.moving) {
        const n = judged.moving.length;
        screen.incomplete.push({ why: `${n} transition${n === 1 ? '' : 's'} of the words' own color (${judged.moving.slice(0, 3).join(', ')}${n > 3 ? ', …' : ''}) would end if the words were hidden, so the pixels under them were not read; contrast judged from styles` });
      }
      if (judged.inconsistent.length) {
        const names = judged.inconsistent.slice(0, 3).map((u) => `\`${u.el}\`${u.text ? ' "' + u.text + '"' : ''}`).join(', ');
        screen.incomplete.push({ why: `the pixels under ${judged.inconsistent.length} text${judged.inconsistent.length === 1 ? '' : 's'} were not read: the pictures did not follow the words shown and hidden, after ${T.checkRounds} tries (${names}${judged.inconsistent.length > 3 ? ', …' : ''})` });
      }
      delete screen.texts;
      const stops = await walk();
      if (walks === 1) entry.tabStops = stops.length;
      screen.noFocusRing = stops.filter((x) => !x.shown).map(({ el, text, box }) => ({ el, text, box }));
      entry.screens.push(screen);
      checkpoint(`sweep: ${route} at ${width} px, ${label(width, setting)}`); // one screen measured, each its own name (progress.mjs)
    };
    if (boot) await measure(w.width, w.minTarget, boot);
    else {
      for (const setting of settings) await measure(w.width, w.minTarget, setting);
      if (edges) {
        for (const edge of w.edges ?? []) {
          await page.setViewportSize({ width: edge.width, height: edge.height });
          for (const setting of EDGE_SETTINGS) await measure(edge.width, edge.minTarget, setting);
        }
      }
    }
  } catch (e) {
    entry.failed = String(e.message).split('\n')[0].slice(0, 200);
  }
  await ctx.close();
  entry.ms = Date.now() - started;
  return entry;
}

/**
 * judgePage holds what a page says it is (inspect's page: its title, the
 * heading shown, the links that leave it) against what its route should
 * show (want, from the caller's expect: { title, heading, link, needs }):
 * the title exactly; the heading exactly, unless want.heading is null;
 * every link's path, which link(path) must accept; and for each of
 * want.needs ({ path, words? }) a link shown on the page to that path,
 * saying those words.
 */
export function judgePage(page, want) {
  if (!want || typeof want.title !== 'string' || typeof want.link !== 'function' || !('heading' in want) || !Array.isArray(want.needs)) {
    throw new Error(`sweep: expect gave ${JSON.stringify(want)}; it must give { title, heading, link, needs } for every screen`);
  }
  return {
    // A screen whose name follows its state (the light path: FX1, D11) gives each form it may take as `also`.
    title: page.title === want.title || (want.also ?? []).some((a) => page.title === a.title) ? [] : [{ el: 'title', text: page.title, want: want.title }],
    heading: want.heading === null || page.heading === want.heading || (want.also ?? []).some((a) => page.heading === a.heading) ? [] : [{ el: 'heading', text: page.heading ?? '(none)', want: want.heading }],
    deadLinks: page.links.filter((l) => !want.link(l)).map((l) => ({ el: 'a', text: l })),
    noWayOn: want.needs.filter((n) => !page.ways.some((w) => w.path === n.path && (n.words === undefined || w.words === n.words))).map((n) => ({ el: 'a', text: n.words ? `${n.path} saying "${n.words}"` : n.path })),
    // The owner-tools-off gate shown where the route did not ask for it (?tools=off): the screen was not read at all
    // (FX3b: a setting kept on the device once showed the gate where Calibrate was asked for, and it was read as Calibrate).
    toolsOff: page.toolsOff && !want.toolsOff ? [{ el: 'main', text: 'the owner-tools-off gate, not the screen asked for' }] : [],
  };
}

/** pool runs jobs with at most n at once, keeping their order. */
async function pool(jobs, n) {
  const out = new Array(jobs.length);
  let next = 0;
  const worker = async (lane) => {
    while (next < jobs.length) {
      const i = next++;
      out[i] = await jobs[i](lane);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, (_, lane) => worker(lane)));
  return out;
}

/**
 * PAGES_PER_BROWSER is how many of the sweep's pages one browser holds at
 * once when its pages are rasterized and composited on the CPU (C2.6): its
 * compositor is one thread for all of them. Measured alone, eight pages on
 * the planted pages (wall, CPU): in one browser 129 s, 173 s; in two 101 s,
 * 180 s; in four 92 s, 189 s; in eight 91 s, 203 s. Two to a browser is as
 * fast as one, for less CPU and half the browsers' memory on the card.
 */
export const PAGES_PER_BROWSER = 2;

/**
 * lanes gives the sweep a browser for each of n lanes, each lane measuring
 * one page at a time, and close() closes the browsers it started.
 *
 * Where the pages are rasterized on the CPU (raster 'cpu', every mode the
 * launch helper starts now), the lanes share browsers, PAGES_PER_BROWSER to
 * each: the one it was given and more started through the launch helper in
 * the same mode, each checked to have the same WebGL renderer. In software
 * and with WebGL off, which are CPU-bound, all share the one, as before C3.
 *
 * A browser that rasterizes on the GPU (none the helper starts) gets a
 * browser for each lane: with several pages measured at once in one such
 * browser, a screenshot can show tiles a page drew several changes
 * earlier, the same in every picture, so no sequence of pictures can catch
 * it (docs/architecture.md, C3.1); one page per browser never showed it.
 */
async function lanes(browser, n) {
  if (n <= 1 || browser.gl?.mode === 'software' || browser.gl?.mode === 'off') return { all: Array(n).fill(browser), close: async () => {} };
  if (!browser.gl) throw new Error('sweep: the browser was not started by ui/e2e/launch.mjs, so no more like it can be started');
  const per = browser.gl.raster === 'cpu' ? PAGES_PER_BROWSER : 1;
  const count = Math.ceil(n / per);
  const pw = { chromium: browser.browserType() };
  const more = [];
  const close = () => Promise.all(more.map((b) => b.close().catch(() => {})));
  try {
    // started together: each takes a second to come up, and they wait on nothing of each other's
    const started = await Promise.allSettled(Array.from({ length: count - 1 }, () => launch(pw, { gl: browser.gl.mode, ...(browser.gl.backend ? { backend: browser.gl.backend } : {}), log: () => {} })));
    for (const r of started) if (r.status === 'fulfilled') more.push(r.value);
    for (const r of started) if (r.status === 'rejected') throw r.reason;
    for (const b of more) if (b.gl.line !== browser.gl.line) throw new Error(`sweep: a browser came up unlike the first (${b.gl.line}; the first: ${browser.gl.line})`);
  } catch (e) {
    await close();
    throw e;
  }
  const all = [browser, ...more];
  return { all: Array.from({ length: n }, (_, i) => all[Math.floor(i / per)]), close };
}

/**
 * The most pages the sweep, or a set of shots, holds open at once. A page
 * is a session to the server once the client holds a socket; F3b allows
 * sixteen, and eight leaves room for a developer's and a reviewer's own
 * browsers (docs/architecture.md, F4c.3). The sweep holds them
 * PAGES_PER_BROWSER to a browser (lanes; C2.6, C3.1).
 */
export const MAX_PAGES = 8;

/**
 * The pages measured at once: half the machine's threads, at least 2,
 * never more than MAX_PAGES on each server measured (servers, default 1),
 * or $SWEEP_JOBS within the same bounds.
 */
export function parallel(servers = 1) {
  const n = Number(process.env.SWEEP_JOBS) || Math.floor(availableParallelism() / 2);
  return Math.max(2, Math.min(MAX_PAGES * servers, n));
}

/**
 * sweep measures every route at every width. Routes are paths with the
 * mount ("/v2/looks"); base is the server, or a list of servers showing
 * the same site, among which the pages are spread, at most MAX_PAGES on
 * each (a page is one of a server's sixteen screens). browser is one the
 * launch helper started; the sweep starts more like it as its lanes need
 * (lanes) and closes them after. Resolves
 * to { loads, ms, browser }.
 */
export async function sweep(browser, base, routes, { widths = WIDTHS, settings = SETTINGS, jobs, edges = true, boots = BOOT, expect, prepare = null } = {}) {
  if (!routes.length) throw new Error('sweep: no routes to measure');
  // What each screen should say it is: never left out, so a sweep cannot skip these checks unasked.
  if (typeof expect !== 'function') throw new Error('sweep: expect(route, width) must say what each screen should show (title, heading, links)');
  const bases = [base].flat();
  jobs ??= parallel(bases.length);
  // lane i measures on server i mod n, so no server holds more than its share
  const at = (lane) => bases[lane % bases.length];
  const start = Date.now();
  const tasks = routes.flatMap((route) => [
    ...widths.map((w) => (lane) => measureLoad(open.all[lane], at(lane), route, w, { settings, edges, expect, prepare })),
    ...boots.map((b) => (lane) => measureLoad(open.all[lane], at(lane), route, WIDTHS.find((w) => w.width === b.width), { boot: b.setting, expect })),
  ]);
  const open = await lanes(browser, Math.min(jobs, tasks.length));
  let loads;
  try {
    loads = await pool(tasks, open.all.length);
  } finally {
    await open.close();
  }
  // gl is the launch helper's line: the mode and the WebGL renderer (ui/e2e/launch.mjs).
  return { loads, ms: Date.now() - start, browser: 'Chromium ' + browser.version(), gl: browser.gl ?? null, routes, widths: widths.map((w) => w.width), settings };
}

/**
 * filterRoutes keeps the routes $SWEEP_ROUTES names: a comma list of
 * paths, each exact or ending in * for a prefix, with or without the
 * mount. Every item must match a route, so a typo fails instead of
 * measuring nothing.
 */
export function filterRoutes(routes, spec, mount = '/v2/') {
  if (spec === undefined || spec === null) return routes;
  const want = spec.split(',').map((x) => x.trim()).filter(Boolean).map((x) => (x.startsWith(mount) ? x : mount + x.replace(/^\//, '')));
  if (!want.length) throw new Error(`sweep: the route list "${spec}" names no route`);
  const hits = (w, r) => (w.endsWith('*') ? r.startsWith(w.slice(0, -1)) : r === w);
  const unmatched = want.filter((w) => !routes.some((r) => hits(w, r)));
  if (unmatched.length) throw new Error(`sweep: no route matches ${unmatched.join(', ')} (scripts/routes.sh lists them)`);
  return routes.filter((r) => want.some((w) => hits(w, r)));
}

const who = (i) => `\`${i.el}\`${i.text ? ' "' + i.text + '"' : ''}`;
/** detail says what is wrong with one finding, as measure.js's report does, with the sweep's checks in the same voice. */
const DETAIL = {
  failed: (i) => i.text,
  incomplete: (i) => i.why,
  errors: (i) => `${i.kind}: ${i.text}`,
  sideways: (i) => `the page is ${i.pageWidth} px wide`,
  clipped: (i) => `${who(i)} needs ${i.needs} px, has ${i.has}${i.ellipsis ? ' (ends in an ellipsis)' : ''}`,
  overlap: (i) => `${who(i)} and ${i.with} overlap by ${i.by} px`,
  contrast: (i) => (i.ratio === null
    ? `the pixels could not be read (${i.unread}); contrast judged from styles only, so check it by eye`
    : `${who(i)} ${i.ratio} to 1${i.from === 'pixels' ? ' at its worst pixel' : ' by its styles'}, needs ${i.need} (${i.color} on ${i.on}, ${i.px} px)`),
  clipPath: (i) => `${who(i)} under clip-path: ${i.clip}`,
  occluded: (i) => `${who(i)} has ${i.by} drawn over it`,
  unreadColor: (i) => `${who(i)} in ${i.color}`,
  motion: (i) => `${who(i)} keeps moving (${i.name})`,
  faded: (i) => `${who(i)} at opacity ${i.opacity}` + (i.ratio === null ? ', contrast unknown' : `, ends at ${i.ratio} to 1 (${i.color} on ${i.on})${i.ratio < i.need ? ', needs ' + i.need : ''}`),
  filtered: (i) => `${who(i)} under filter: ${i.filter}`,
  smallText: (i) => `${who(i)} ${i.px} px`,
  scaled: (i) => `${who(i)} ${i.px} px drawn at ${i.drawn} px${i.axis}`,
  targets: (i) => `${who(i)} ${i.w} x ${i.h} px`,
  reach: (i) => `${who(i)} ${i.why}`,
  unnamed: (i) => who(i),
  noFocusRing: (i) => who(i),
  undescribed: (i) => `${who(i)} is disabled and says no reason (aria-describedby): ${i.html}`,
  title: (i) => `"${i.text}", not "${i.want}"`,
  heading: (i) => `"${i.text}", not "${i.want}"`,
  deadLinks: (i) => `to ${i.text}`,
  noWayOn: (i) => `no link to ${i.text}`,
  outsideGate: (i) => who(i),
  toolsOff: (i) => i.text,
  restFonts: (i) => i.text,
};
/** The key a finding is grouped by across widths and settings: what and where, without the numbers that move with the text size. */
const KEY = {
  failed: () => '',
  errors: (i) => i.kind + i.text,
  sideways: () => '',
  restFonts: (i) => i.text,
};

/**
 * findings flattens a sweep into one row per problem, each with the
 * widths and settings it was seen at: [{ check, route, detail, at }].
 */
export function findings(result) {
  const rows = new Map();
  const add = (check, route, item, at) => {
    const key = check + '\0' + route + '\0' + (KEY[check] ? KEY[check](item) : item.el + '\0' + item.text + '\0' + (item.with ?? ''));
    let row = rows.get(key);
    if (!row) rows.set(key, (row = { check, route, detail: DETAIL[check](item), at: [], seen: [] }));
    const l = label(at.width, at.setting) + (at.boot ? ' · from load' : '');
    if (!row.at.includes(l)) { row.at.push(l); row.seen.push(at); }
  };
  for (const load of result.loads) {
    const loadAt = { width: load.width, setting: null, boot: !!load.boot };
    if (load.failed) add('failed', load.route, { text: load.failed }, loadAt);
    for (const e of load.errors) add('errors', load.route, e, loadAt);
    for (const f of load.restFonts) add('restFonts', load.route, f, loadAt);
    for (const s of load.screens) {
      const at = { width: s.width, setting: s.setting };
      if (s.sideways) add('sideways', load.route, { pageWidth: s.pageWidth }, at);
      for (const [check] of CHECKS) {
        if (Array.isArray(s[check])) for (const item of s[check]) add(check, load.route, item, at);
      }
    }
  }
  const order = CHECKS.map(([c]) => c);
  return [...rows.values()]
    .sort((a, b) => order.indexOf(a.check) - order.indexOf(b.check) || a.route.localeCompare(b.route))
    .map((r) => ({ ...r, where: where(r, result) }));
}

/**
 * where says in a few words where a finding was seen, against everything
 * measured on its route: "everywhere", or each width, with the settings
 * when it was not seen in all of them ("390 and 768 at 130%").
 */
function where(row, result) {
  const loads = result.loads.filter((l) => l.route === row.route);
  const byLoad = row.seen.every((x) => x.setting === null);
  const widths = [...new Set(byLoad ? loads.map((l) => l.width) : loads.flatMap((l) => l.screens.map((x) => x.width)))];
  const measured = (w) => loads.flatMap((l) => l.screens).filter((x) => x.width === w).map((x) => label(w, x.setting));
  const settingsText = (w, seen) => {
    const all = measured(w);
    if (byLoad || seen.length === all.length) return '';
    const has = (pred) => all.filter((l) => pred(l)).length === seen.length && seen.every((l) => pred(l));
    if (has((l) => l.includes('130%'))) return 'at 130%';
    if (has((l) => l.includes('100%'))) return 'at 100%';
    if (has((l) => l.includes('reduced motion'))) return 'with reduced motion';
    if (has((l) => !l.includes('reduced motion'))) return 'with motion';
    return 'at ' + seen.map((l) => l.split(' · ').slice(1).join(' ')).join(', ');
  };
  const parts = [];
  for (const w of [...widths].sort((a, b) => a - b)) {
    const seen = row.at.filter((l) => l === String(w) || l.startsWith(w + ' · '));
    if (!seen.length) continue;
    parts.push({ w, text: settingsText(w, seen) });
  }
  if (parts.length === widths.length && parts.every((p) => !p.text)) return byLoad ? 'at every width' : 'everywhere';
  // Runs of widths with the same settings read as one: "390, 768 at 130%".
  const out = [];
  for (const p of parts) {
    const last = out.at(-1);
    if (last && last.text === p.text) last.ws.push(p.w);
    else out.push({ ws: [p.w], text: p.text });
  }
  return 'at ' + out.map((o) => o.ws.join(', ') + (o.text ? ' ' + o.text : '')).join('; ');
}

/** summary is the one line a passing run prints. */
export function summary(result) {
  const screens = result.loads.reduce((n, l) => n + l.screens.length, 0);
  const sec = Math.round(result.ms / 100) / 10;
  const edges = [...new Set(result.loads.filter((l) => !l.boot).flatMap((l) => l.screens.map((x) => x.width)))].filter((w) => !result.widths.includes(w)).sort((a, b) => a - b);
  const boots = [...new Set(result.loads.filter((l) => l.boot).map((l) => l.width))];
  return `sweep: ${result.routes.length} routes at ${result.widths.join(', ')} px (× ${result.settings.length} settings)` +
    (edges.length ? ` and ${edges.join(', ')} px (100% and 130%)` : '') +
    (boots.length ? `, loaded at ${boots.join(' and ')} px under 130% and reduced motion` : '') +
    `: ${screens} screens in ${sec} s, on ${result.browser}`;
}

/**
 * report is the sweep as text a reviewer reads in a minute: the summary
 * line and the GL line (mode and renderer), then each finding once, with where it was seen; or "no findings".
 */
export function report(result) {
  const rows = findings(result);
  const out = [summary(result), ...(result.gl ? [result.gl.line] : [])];
  if (!rows.length) {
    out.push('No findings.');
    return out.join('\n');
  }
  out.push(`${rows.length} finding${rows.length === 1 ? '' : 's'}:`);
  let last = '';
  for (const r of rows) {
    if (r.check !== last) {
      out.push('', CHECKS.find(([c]) => c === r.check)[1] + ':');
      last = r.check;
    }
    out.push(`  ${r.route}  ${r.detail}`, `      ${r.where}`);
  }
  return out.join('\n');
}

/**
 * counts gives one row per load in measure.js's columns, at 100% with
 * motion: what to compare with measure.js's table at 390 and 1440.
 */
export function counts(result) {
  const n = (a) => (a ? a.length : 0);
  return result.loads.filter((l) => !l.boot).map((l) => {
    const s = l.screens.find((x) => x.width === l.width && x.setting.text === 1 && x.setting.motion === 'no-preference');
    if (!s) return { route: l.route, width: l.width, failed: l.failed ?? 'not measured' };
    return {
      route: l.route, width: l.width, errors: n(l.errors), sideways: s.sideways, clipped: n(s.clipped),
      contrast: n(s.styleContrast), textChecked: s.textChecked, contrastUnknown: s.contrastUnknown, textsRead: s.textsRead, lowRead: n(s.contrast), smallText: n(s.smallText),
      targets: n(s.targets), controls: s.controls, unnamed: n(s.unnamed), tabStops: l.tabStops, noFocusRing: n(s.noFocusRing),
    };
  });
}

/** markdown is the report as a file: the findings, then measure.js's columns per route and width. */
export function markdown(result) {
  const md = ['# The sweep', '', '```', report(result), '```', '', '## Counts at 100% text, with motion (measure.js\'s columns)', ''];
  md.push('"Low contrast" and "Unknown" are measure.js\'s, from styles. "Read from pixels" is the sweep\'s verdict: texts under the threshold, of those whose pixels it read.', '');
  md.push('| Width | Route | Errors | Sideways | Clipped | Low contrast | Unknown | Read from pixels: low of read | Under 12 px | Small controls | Unnamed | Tab stops | No ring |');
  md.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const c of counts(result)) {
    md.push(c.failed
      ? `| ${c.width} | \`${c.route}\` | did not load: ${c.failed} | | | | | | | | | | |`
      : `| ${c.width} | \`${c.route}\` | ${c.errors} | ${c.sideways ? 'yes' : 'no'} | ${c.clipped} | ${c.contrast} of ${c.textChecked} | ${c.contrastUnknown} | ${c.lowRead} of ${c.textsRead} | ${c.smallText} | ${c.targets} of ${c.controls} | ${c.unnamed} | ${c.tabStops} | ${c.noFocusRing} |`);
  }
  return md.join('\n') + '\n';
}

/**
 * reach reads, in the page, what a prepared state can break and the
 * other checks do not see (FX1b, the Undo row): a control whose box
 * crosses the right or left edge of the screen, or of the card that holds
 * it ([data-card]); a control in view whose center is not itself (another
 * control or element is drawn there); and the Undo label's words cut
 * ([data-undo]: wider or taller than their box). Controls inside a row
 * that scrolls sideways are left to that row.
 */
export function reach() {
  const out = [];
  const W = document.documentElement.clientWidth;
  const H = innerHeight;
  const name = (e) => (e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  const el = (e) => e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : '');
  for (const e of document.querySelectorAll('button, a[href], input, select, textarea, [role="button"], [role="slider"]')) {
    if (e.closest('[hidden], [inert], [aria-hidden="true"]')) continue;
    const r = e.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    let p = e.parentElement;
    let scrolls = false;
    for (; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p !== document.scrollingElement && p !== document.body) { scrolls = true; break; }
    if (scrolls) continue;
    if (r.right > W + 0.5 || r.left < -0.5) { out.push({ el: el(e), text: name(e), why: `crosses the screen's edge (${Math.round(r.left)} to ${Math.round(r.right)} of ${W} px)` }); continue; }
    const card = e.closest('[data-card]');
    if (card) {
      const c = card.getBoundingClientRect();
      if (r.right > c.right + 0.5 || r.left < c.left - 0.5) { out.push({ el: el(e), text: name(e), why: `crosses its card's edge (${Math.round(r.right)} past ${Math.round(c.right)} px)` }); continue; }
    }
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    if (cy > 0 && cy < H && cx > 0 && cx < W) {
      const hit = document.elementFromPoint(cx, cy);
      const label = e.id ? document.querySelector(`label[for="${CSS.escape(e.id)}"]`) : null;
      // A bar fixed or sticky over the page (the tab bar) covers what scrolls under it: that is the page's scroll, not a control
      // drawn over another; Tonight's own read of what the tab bar may cover is P8's.
      let over = hit;
      while (over && !/fixed|sticky/.test(getComputedStyle(over).position)) over = over.parentElement;
      const fixedOver = over && !over.contains(e);
      if (hit && !fixedOver && !(e === hit || e.contains(hit) || hit.contains(e) || (label && (label === hit || label.contains(hit))))) out.push({ el: el(e), text: name(e), why: `is under ${el(hit)} at its center` });
    }
  }
  for (const u of document.querySelectorAll('[data-undo] button span')) {
    if (u.scrollWidth > u.clientWidth + 1 || u.scrollHeight > u.clientHeight + 1) out.push({ el: el(u), text: name(u), why: `is cut: its words need ${u.scrollWidth} x ${u.scrollHeight} px, have ${u.clientWidth} x ${u.clientHeight}` });
  }
  return out;
}
