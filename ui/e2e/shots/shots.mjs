// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Screenshots of every route, and which of them changed (plan section 1,
// rule 6: "Nothing else moved"). scripts/shots.sh drives this through
// cli.mjs; see it for use.
//
// A set is a folder: one full-page PNG per route and width, at the sweep's
// four widths, 100% text, reduced motion, CSS animations stopped, the
// page's clock fixed at SHOT_TIME and whatever is marked VOLATILE masked,
// after measure.js's settling time; and shots.json, which lists them. Comparing
// two sets decodes both PNGs in the browser and counts the pixels that
// differ, so a reviewer reads one table of what changed, with a picture of
// each change, instead of 248 screenshots.

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { atRest } from '../sweep/inspect.mjs';
import { WIDTHS, parallel } from '../sweep/sweep.mjs';
import { loadRoute } from '../sweep/sweep.mjs';

/**
 * The page's clock in every shot: Date and its kin always say this time,
 * while timers run as usual, so a sentence the page builds from "now"
 * ("Updated 9:38 pm", "2 minutes ago") is the same in every capture.
 */
export const SHOT_TIME = '2026-01-15T21:38:00';

/**
 * What the page marks as different on every run although nothing changed:
 * a time or a count the server sends (when a change happened, a frame
 * counter). Such an element carries data-volatile, and every shot paints a
 * gray box over it. Mark only what comes from the server's clock or
 * counters: a mask hides a real change too. A mask covers the element, not
 * the room it takes, so a value whose width changes still moves what is
 * after it: give such a value a fixed width (tabular numbers) or accept
 * the change and say why in the review.
 */
export const VOLATILE = '[data-volatile]';

/** A channel must differ by more than this (of 255) for a pixel to count as changed: antialiasing noise stays under it. */
export const CHANNEL = 8;

/** slug names a route's file: "/look/a/more" → "look_a_more"; the mount itself is "index". */
export function slug(route, mount = '/') {
  const rel = route.startsWith(mount) ? route.slice(mount.length) : route.replace(/^\//, '');
  return (rel || 'index').replace(/[^\w.-]+/g, '_');
}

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

/** restState runs in the page: each part atRest (inspect.mjs) waits for, as it stands, for a shot that never got there. */
function restState() {
  return {
    fonts: document.fonts.status,
    gates: [...document.querySelectorAll('[data-gate]')].map((g) => g.getAttribute('data-live')),
    house: document.querySelector('[data-house]')?.getAttribute('data-house') ?? null,
    stats: window.glowstack?.house?.()?.stats?.() ?? null,
    waits: window.glowstack?.notReady?.() ?? null, // what the app says it still waits for (app/ready.ts)
  };
}

/**
 * takeShots writes a set: every route at every width into out, and
 * out/shots.json. label says what was shot (a commit). Resolves to the
 * list of shots.
 */
export async function takeShots(browser, base, routes, out, { mount = '/', label = '', widths = WIDTHS } = {}) {
  const jobs = routes.flatMap((route) => widths.map((w) => async () => {
    const ctx = await browser.newContext({ viewport: { width: w.width, height: w.height }, hasTouch: w.touch, isMobile: w.touch, reducedMotion: 'reduce' });
    await ctx.clock.setFixedTime(new Date(SHOT_TIME));
    const page = await ctx.newPage();
    const file = join(String(w.width), slug(route, mount) + '.png');
    const shot = { route, width: w.width, file };
    try {
      // Loaded as the sweep loads it (loadRoute: the fixed now, the route's own commands answered, T-seed), once the
      // page says it is ready (inspect.mjs, atRest); its clock is fixed, so not on its frames. The wait is
      // Playwright's own, as every other wait in these tests: it only stops a page that never gets there. The
      // sweep's readyCapMs is a judgment (a screen not settled by then is a finding), not a shot's: alone / is at
      // rest 0.2 to 1.3 s after load, but beside the whole step, the GPU at its peak, a shot took over 8 s.
      const loaded = await loadRoute(page, base, route, { rest: (p) => p.waitForFunction(atRest, null, { polling: 50 }) });
      // A page that never came to rest is no shot of the screen: it fails with what the wait said (K2d review 3, S2).
      if (!loaded.rested) throw new Error(loaded.why ?? 'not at rest');
      mkdirSync(dirname(join(out, file)), { recursive: true });
      await page.screenshot({ path: join(out, file), fullPage: true, animations: 'disabled', caret: 'hide', mask: [page.locator(VOLATILE)], maskColor: '#808080' });
    } catch (e) {
      shot.failed = String(e.message).split('\n')[0].slice(0, 200);
      shot.state = await page.evaluate(restState).catch((x) => String(x).split('\n')[0]);
      delete shot.file;
    }
    await ctx.close();
    return shot;
  }));
  const shots = await pool(jobs, parallel());
  mkdirSync(out, { recursive: true });
  const gl = browser.gl ? { mode: browser.gl.mode, backend: browser.gl.backend, renderer: browser.gl.renderer, raster: browser.gl.raster, line: browser.gl.line } : null;
  writeFileSync(join(out, 'shots.json'), JSON.stringify({ label, browser: 'Chromium ' + browser.version(), gl, taken: new Date().toISOString(), shots }, null, 2));
  return shots;
}

/** Runs in the page: compares two PNGs (data URLs) and draws the difference. */
async function diffInPage({ a, b, channel }) {
  const load = (src) => new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = fail; i.src = src; });
  const [ia, ib] = await Promise.all([load(a), load(b)]);
  const w = Math.max(ia.width, ib.width), h = Math.max(ia.height, ib.height);
  const read = (img) => {
    const c = new OffscreenCanvas(w, h);
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    return g.getImageData(0, 0, w, h).data;
  };
  const da = read(ia), db = read(ib);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.globalAlpha = 0.25; // not text: the after picture, dimmed under the changed pixels
  g.drawImage(ib, 0, 0);
  g.globalAlpha = 1;
  const marks = g.getImageData(0, 0, w, h);
  let changed = 0;
  for (let i = 0; i < da.length; i += 4) {
    if (Math.abs(da[i] - db[i]) > channel || Math.abs(da[i + 1] - db[i + 1]) > channel || Math.abs(da[i + 2] - db[i + 2]) > channel || Math.abs(da[i + 3] - db[i + 3]) > channel) {
      changed++;
      marks.data[i] = 255; marks.data[i + 1] = 0; marks.data[i + 2] = 64; marks.data[i + 3] = 255;
    }
  }
  g.putImageData(marks, 0, 0);
  return { changed, total: w * h, before: `${ia.width} x ${ia.height}`, after: `${ib.width} x ${ib.height}`, diff: changed ? c.toDataURL('image/png') : null };
}

/**
 * compare reads two sets and writes a picture of each change into
 * diffDir. Resolves to one row per route and width:
 * { route, width, state: 'same' | 'changed' | 'new' | 'gone' | 'failed', changed, share, before, after, diff }.
 */
export async function compare(browser, beforeDir, afterDir, diffDir) {
  const read = (d) => JSON.parse(readFileSync(join(d, 'shots.json'), 'utf8'));
  const before = read(beforeDir), after = read(afterDir);
  const problem = modeProblem(before, after, beforeDir, afterDir);
  if (problem) throw new Error(problem);
  // Commits before the cutover have the page at /v2/.
  const key = (s) => s.width + ' ' + s.route.replace(/^\/v2(?=\/)/, '');
  const was = new Map(before.shots.map((s) => [key(s), s]));
  const is = new Map(after.shots.map((s) => [key(s), s]));
  const page = await browser.newPage();
  const rows = [];
  const url = (dir, f) => 'data:image/png;base64,' + readFileSync(join(dir, f)).toString('base64');
  for (const k of new Set([...is.keys(), ...was.keys()])) {
    const a = was.get(k), b = is.get(k);
    const row = { route: (b ?? a).route, width: (b ?? a).width };
    if (!a || (!a.file && b?.file)) row.state = a ? 'failed before' : 'new';
    else if (!b) row.state = 'gone';
    else if (!b.file) row.state = 'failed';
    else {
      const d = await page.evaluate(diffInPage, { a: url(beforeDir, a.file), b: url(afterDir, b.file), channel: CHANNEL });
      Object.assign(row, { state: d.changed ? 'changed' : 'same', changed: d.changed, share: d.changed / d.total, before: d.before, after: d.after });
      if (d.diff) {
        row.diff = b.file;
        mkdirSync(dirname(join(diffDir, b.file)), { recursive: true });
        writeFileSync(join(diffDir, b.file), Buffer.from(d.diff.split(',')[1], 'base64'));
      }
    }
    rows.push(row);
  }
  await page.close();
  const renderers = before.gl.renderer === after.gl.renderer ? null : [before.gl.renderer, after.gl.renderer];
  return { before: before.label, after: after.label, gl: after.gl.line, renderers, rows };
}

/**
 * modeProblem says why two sets cannot be compared, or returns null. Sets
 * taken in different GL modes (gpu, software) differ in antialiasing and
 * rounding all over, so comparing them would bury a real change; so do
 * sets that do not record their mode (taken before the launch helper).
 * Two renderers in one mode are compared, with a warning in changes.md.
 */
export function modeProblem(before, after, beforeDir = 'before', afterDir = 'after') {
  for (const [set, dir] of [[before, beforeDir], [after, afterDir]]) {
    if (!set.gl?.mode) return `shots: ${dir} does not record the GL mode it was taken in; take it again with this checkout's scripts/shots.sh`;
  }
  if (before.gl.mode !== after.gl.mode) {
    return `shots: will not compare sets taken in different GL modes: ${beforeDir} in ${before.gl.mode} (${before.gl.renderer}), ${afterDir} in ${after.gl.mode} (${after.gl.renderer}). Take both in one mode (GLOWSTACK_GL).`;
  }
  // A gpu set that does not say was rasterized on the GPU (taken before C2.6), which rounds otherwise.
  const raster = (set) => set.gl.raster ?? (set.gl.mode === 'gpu' ? 'gpu' : 'cpu');
  if (raster(before) !== raster(after)) {
    return `shots: will not compare sets whose pages were drawn differently: ${beforeDir} rasterized on the ${raster(before).toUpperCase()}, ${afterDir} on the ${raster(after).toUpperCase()}. Take both again with this checkout's scripts/shots.sh.`;
  }
  return null;
}

const pct = (x) => (x >= 0.001 ? (x * 100).toFixed(1) + '%' : '< 0.1%');

/** changesMarkdown is the comparison as a page a reviewer reads in a minute. Paths are relative to where it is written. */
export function changesMarkdown(result, { beforeRel = 'before', afterRel = 'after', diffRel = 'diff' } = {}) {
  const by = (state) => result.rows.filter((r) => r.state === state);
  const changed = by('changed'), added = by('new'), gone = by('gone');
  const failed = result.rows.filter((r) => r.state.startsWith('failed'));
  const md = ['# Screens before and after', ''];
  md.push(`Before: ${result.before || beforeRel}. After: ${result.after || afterRel}.`, '');
  if (result.gl) md.push(`Both taken in ${result.gl.replace(/^GL: /, 'GL mode ')}.`, '');
  if (result.renderers) md.push(`**Warning:** the two sets were taken in the same mode on different renderers (before: ${result.renderers[0]}; after: ${result.renderers[1]}), so antialiasing may differ across every screen.`, '');
  md.push(`${result.rows.length} screens: **${changed.length} changed**, ${added.length} new, ${gone.length} gone, ${failed.length} failed, ${by('same').length} the same.`, '');
  md.push(`A pixel counts as changed when a channel moved by more than ${CHANNEL} of 255. In each picture of a change the changed pixels are red over the after screen, dimmed.`, '');
  if (changed.length) {
    md.push('## Changed', '', '| Route | Width | Pixels changed | Size before → after | Change | Before | After |', '|---|---|---|---|---|---|---|');
    for (const r of changed.sort((a, b) => a.route.localeCompare(b.route) || a.width - b.width)) {
      md.push(`| \`${r.route}\` | ${r.width} | ${r.changed} (${pct(r.share)}) | ${r.before === r.after ? r.after : r.before + ' → ' + r.after} | [diff](${diffRel}/${r.diff}) | [before](${beforeRel}/${r.diff}) | [after](${afterRel}/${r.diff}) |`);
    }
    md.push('');
  }
  for (const [title, rows] of [['New', added], ['Gone', gone], ['Failed to load', failed]]) {
    if (!rows.length) continue;
    md.push(`## ${title}`, '', ...rows.map((r) => `- \`${r.route}\` at ${r.width}${r.state.startsWith('failed') ? ` (${r.state})` : ''}`), '');
  }
  const same = new Map();
  for (const r of by('same')) same.set(r.route, [...(same.get(r.route) ?? []), r.width]);
  if (same.size) {
    md.push('## The same', '', ...[...same].map(([route, ws]) => `- \`${route}\` at ${ws.join(', ')}`), '');
  }
  return md.join('\n');
}

/** readSet says whether a folder holds a set. */
export const isSet = (dir) => existsSync(join(dir, 'shots.json'));
