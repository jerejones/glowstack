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
import { focusState, hideText, inspect, showText, THRESHOLDS as T, worstBehind } from './inspect.mjs';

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

/** The checks that fail the sweep, in the order the report lists them. contrastUnknown is information. */
export const CHECKS = Object.freeze([
  ['failed', 'Did not load'],
  ['errors', 'Errors'],
  ['sideways', 'Scrolls sideways'],
  ['clipped', 'Clipped text'],
  ['overlap', 'Overlapping siblings'],
  ['contrast', 'Low contrast'],
  ['behind', 'Low contrast over a gradient, image or canvas (read from the pixels behind it)'],
  ['faded', 'Faded text'],
  ['filtered', 'Text under a filter'],
  ['smallText', 'Text under 12 px'],
  ['scaled', 'Text drawn smaller than its size'],
  ['targets', 'Small controls'],
  ['unnamed', 'Controls with no accessible name'],
  ['noFocusRing', 'Tab stops with no visible focus'],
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
  }
  return parts.join(' · ');
}

/** settle waits for two frames and any finite animation (a transition the new setting started), at most a second. */
async function settle(page) {
  await page.evaluate(() => Promise.race([
    new Promise((ok) => setTimeout(ok, 1000)),
    (async () => {
      await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
      const finite = document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity);
      await Promise.all(finite.map((a) => a.finished.catch(() => {})));
    })(),
  ]));
}

/**
 * readBehind judges the texts inspect() could not (measure.js's "contrast
 * unknown"): each is made transparent, the rectangle its words cover is
 * screenshotted, and the text's color is checked against every pixel
 * there. Returns the ones under the threshold.
 */
async function readBehind(page, marked) {
  const low = [];
  for (const [id, item] of marked.entries()) {
    const clip = await page.evaluate(hideText, id);
    if (!clip) continue;
    let png;
    try {
      png = await page.screenshot({ clip });
    } finally {
      await page.evaluate(showText, { id });
    }
    const seen = await page.evaluate(worstBehind, { png: png.toString('base64'), fg: item.fg });
    if (seen && seen.ratio < item.need) low.push({ el: item.el, text: item.text, need: item.need, px: item.px, ...seen });
  }
  await page.evaluate(showText, { id: -1, all: true });
  return low;
}

/**
 * measureLoad loads one route at one width and measures it in every
 * setting. settleMs is measure.js's wait unless a test of a static page
 * shortens it. It returns { route, width, screens: [{ setting, …inspect }],
 * errors, restFonts, tabStops, noFocusRing, failed? }.
 */
export async function measureLoad(browser, base, route, w, { settings = SETTINGS, settleMs = T.settleMs, edges = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w.width, height: w.height }, hasTouch: w.touch, isMobile: w.touch });
  const page = await ctx.newPage();
  const errors = [];
  const fonts = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push({ kind: 'console', text: m.text().slice(0, 200) }); });
  page.on('pageerror', (e) => errors.push({ kind: 'uncaught', text: String(e.message).slice(0, 200) }));
  page.on('requestfailed', (r) => { if (!/ERR_ABORTED/.test(r.failure()?.errorText || '')) errors.push({ kind: 'request failed', text: r.url().replace(base, '') }); });
  page.on('response', (r) => { if (r.status() >= 400) errors.push({ kind: 'http ' + r.status(), text: r.url().replace(base, '') }); });
  page.on('request', (r) => { if (REST_FONT.test(r.url())) fonts.push({ text: r.url().replace(base, '') }); });
  const entry = { route, width: w.width, screens: [], errors, restFonts: fonts, tabStops: 0, noFocusRing: [] };
  try {
    await page.goto(base + route, { waitUntil: 'load', timeout: 20_000 });
    await page.waitForTimeout(settleMs); // let the first state and frames arrive, as measure.js does
    const measure = async (width, minTarget, setting) => {
      await page.emulateMedia({ reducedMotion: setting.motion });
      await page.evaluate((s) => { document.documentElement.style.fontSize = s === 1 ? '' : `${s * 100}%`; }, setting.text);
      await settle(page);
      const screen = { width, setting, ...(await page.evaluate(inspect, { minTarget, T })) };
      screen.behindRead = screen.behind.length;
      screen.behind = await readBehind(page, screen.behind);
      entry.screens.push(screen);
    };
    for (const setting of settings) await measure(w.width, w.minTarget, setting);
    if (edges) {
      for (const edge of w.edges ?? []) {
        await page.setViewportSize({ width: edge.width, height: edge.height });
        for (const setting of EDGE_SETTINGS) await measure(edge.width, edge.minTarget, setting);
      }
      await page.setViewportSize({ width: w.width, height: w.height });
    }
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
    await settle(page);
    const stops = [];
    for (let i = 0; i < T.tabStops; i++) {
      await page.keyboard.press('Tab');
      const f = await page.evaluate(focusState);
      if (!f) break;
      if (stops.length && f.el === stops[0].el && f.text === stops[0].text) break; // wrapped around
      stops.push(f);
    }
    entry.tabStops = stops.length;
    entry.noFocusRing = stops.filter((s) => !s.shown).map(({ el, text }) => ({ el, text }));
  } catch (e) {
    entry.failed = String(e.message).split('\n')[0].slice(0, 200);
  }
  await ctx.close();
  return entry;
}

/** pool runs jobs with at most n at once, keeping their order. */
async function pool(jobs, n) {
  const out = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      out[i] = await jobs[i]();
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, worker));
  return out;
}

/** The pages measured at once: half the machine's threads, from 2 to 8, or $SWEEP_JOBS. */
export function parallel() {
  const n = Number(process.env.SWEEP_JOBS) || Math.floor(availableParallelism() / 2);
  return Math.max(2, Math.min(8, n));
}

/**
 * sweep measures every route at every width. Routes are paths with the
 * mount ("/v2/looks"); base is the server. Resolves to { loads, ms, browser }.
 */
export async function sweep(browser, base, routes, { widths = WIDTHS, settings = SETTINGS, jobs = parallel(), settleMs = T.settleMs, edges = true } = {}) {
  const start = Date.now();
  const tasks = routes.flatMap((route) => widths.map((w) => () => measureLoad(browser, base, route, w, { settings, settleMs, edges })));
  const loads = await pool(tasks, jobs);
  return { loads, ms: Date.now() - start, browser: 'Chromium ' + browser.version(), routes, widths: widths.map((w) => w.width), settings };
}

/** filterRoutes keeps the routes $SWEEP_ROUTES names: a comma list of paths, each exact or ending in * for a prefix, with or without the mount. */
export function filterRoutes(routes, spec, mount = '/v2/') {
  if (!spec) return routes;
  const want = spec.split(',').map((s) => s.trim()).filter(Boolean).map((s) => (s.startsWith(mount) ? s : mount + s.replace(/^\//, '')));
  const keep = routes.filter((r) => want.some((w) => (w.endsWith('*') ? r.startsWith(w.slice(0, -1)) : r === w)));
  const unknown = want.filter((w) => !w.endsWith('*') && !routes.includes(w));
  if (unknown.length) throw new Error(`sweep: no such route: ${unknown.join(', ')} (scripts/routes.sh lists them)`);
  return keep;
}

const who = (i) => `\`${i.el}\`${i.text ? ' "' + i.text + '"' : ''}`;
/** detail says what is wrong with one finding, as measure.js's report does, with the sweep's checks in the same voice. */
const DETAIL = {
  failed: (i) => i.text,
  errors: (i) => `${i.kind}: ${i.text}`,
  sideways: (i) => `the page is ${i.pageWidth} px wide`,
  clipped: (i) => `${who(i)} needs ${i.needs} px, has ${i.has}${i.ellipsis ? ' (ends in an ellipsis)' : ''}`,
  overlap: (i) => `${who(i)} and ${i.with} overlap by ${i.by} px`,
  contrast: (i) => `${who(i)} ${i.ratio} to 1, needs ${i.need} (${i.color} on ${i.on}, ${i.px} px)`,
  behind: (i) => `${who(i)} ${i.ratio} to 1 at its worst pixel, needs ${i.need} (${i.color} on ${i.on}, ${i.px} px)`,
  faded: (i) => `${who(i)} at opacity ${i.opacity}` + (i.ratio === null ? ', contrast unknown' : `, ends at ${i.ratio} to 1 (${i.color} on ${i.on})${i.ratio < i.need ? ', needs ' + i.need : ''}`),
  filtered: (i) => `${who(i)} under filter: ${i.filter}`,
  smallText: (i) => `${who(i)} ${i.px} px`,
  scaled: (i) => `${who(i)} ${i.px} px drawn at ${i.drawn} px`,
  targets: (i) => `${who(i)} ${i.w} x ${i.h} px`,
  unnamed: (i) => who(i),
  noFocusRing: (i) => who(i),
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
    const l = label(at.width, at.setting);
    if (!row.at.includes(l)) { row.at.push(l); row.seen.push(at); }
  };
  for (const load of result.loads) {
    const loadAt = { width: load.width, setting: null };
    if (load.failed) add('failed', load.route, { text: load.failed }, loadAt);
    for (const e of load.errors) add('errors', load.route, e, loadAt);
    for (const f of load.restFonts) add('restFonts', load.route, f, loadAt);
    for (const f of load.noFocusRing) add('noFocusRing', load.route, f, loadAt);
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
  const widths = byLoad ? loads.map((l) => l.width) : [...new Set(loads.flatMap((l) => l.screens.map((x) => x.width)))];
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
  const edges = [...new Set(result.loads.flatMap((l) => l.screens.map((x) => x.width)))].filter((w) => !result.widths.includes(w)).sort((a, b) => a - b);
  return `sweep: ${result.routes.length} routes at ${result.widths.join(', ')} px (× ${result.settings.length} settings)` +
    (edges.length ? ` and ${edges.join(', ')} px (100% and 130%)` : '') + `: ${screens} screens in ${sec} s, on ${result.browser}`;
}

/**
 * report is the sweep as text a reviewer reads in a minute: the summary
 * line, then each finding once, with where it was seen; or "no findings".
 */
export function report(result) {
  const rows = findings(result);
  const out = [summary(result)];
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
  return result.loads.map((l) => {
    const s = l.screens.find((x) => x.width === l.width && x.setting.text === 1 && x.setting.motion === 'no-preference');
    if (!s) return { route: l.route, width: l.width, failed: l.failed ?? 'not measured' };
    return {
      route: l.route, width: l.width, errors: n(l.errors), sideways: s.sideways, clipped: n(s.clipped),
      contrast: n(s.contrast), textChecked: s.textChecked, contrastUnknown: s.contrastUnknown, behindRead: s.behindRead, behind: n(s.behind), smallText: n(s.smallText),
      targets: n(s.targets), controls: s.controls, unnamed: n(s.unnamed), tabStops: l.tabStops, noFocusRing: n(l.noFocusRing),
    };
  });
}

/** markdown is the report as a file: the findings, then measure.js's columns per route and width. */
export function markdown(result) {
  const md = ['# The sweep', '', '```', report(result), '```', '', '## Counts at 100% text, with motion (measure.js\'s columns)', ''];
  md.push('"Unknown" is measure.js\'s "contrast unknown"; the sweep reads those from the pixels behind them, and "low" counts the ones under the threshold.', '');
  md.push('| Width | Route | Errors | Sideways | Clipped | Low contrast | Unknown (low) | Under 12 px | Small controls | Unnamed | Tab stops | No ring |');
  md.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const c of counts(result)) {
    md.push(c.failed
      ? `| ${c.width} | \`${c.route}\` | did not load: ${c.failed} | | | | | | | | | |`
      : `| ${c.width} | \`${c.route}\` | ${c.errors} | ${c.sideways ? 'yes' : 'no'} | ${c.clipped} | ${c.contrast} of ${c.textChecked} | ${c.contrastUnknown} (${c.behind} of ${c.behindRead} read) | ${c.smallText} | ${c.targets} of ${c.controls} | ${c.unnamed} | ${c.tabStops} | ${c.noFocusRing} |`);
  }
  return md.join('\n') + '\n';
}
