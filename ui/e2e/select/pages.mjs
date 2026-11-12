// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What each page of an end-to-end run used of the app, so that the run
// can tell later whether a change could reach it (ui/e2e/select/run.mjs).
// launch.mjs turns it on for every browser it starts when
// $GLOWSTACK_E2E_TRACE names a folder; nothing a test sees changes.
//
// For each page it writes one file into that folder:
//
//   scripts   for each of the app's scripts (…/assets/*.js), the stretches
//             of it that ran: V8's function coverage (binary, the cheap
//             kind), each function that ran less the functions inside it
//             that did not, plus the script's own top level
//   classes   every class name any element of the page carried at any
//             moment, from a MutationObserver installed before the page's
//             own scripts
//   requests  every path the page fetched, and urls, every address its
//             main frame was at
//
// A page whose coverage or classes could not be read says so (complete:
// false), and the run then counts the whole app as that page's input.
// Each page also leaves a start marker the moment it is made, so a page
// that never got to write its record is noticed, not missed.
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The app's built scripts, by their path: the only scripts whose coverage is kept. */
const APP_SCRIPT = /\/assets\/[^/?#]+\.js(?:[?#]|$)/;

/** Runs in the page before its own scripts: every class name any element carries, kept and reported once. */
function observeClasses() {
  if (window.__glowstackSeenSet) return;
  const seen = new Set();
  Object.defineProperty(window, '__glowstackSeenSet', { value: seen });
  let queue = [];
  const add = (v) => {
    if (!v) return;
    for (const t of String(v).split(/\s+/)) {
      if (t && !seen.has(t)) {
        seen.add(t);
        queue.push(t);
      }
    }
  };
  const scan = (n) => {
    if (n.nodeType !== 1) return;
    add(n.getAttribute('class'));
    for (const e of n.querySelectorAll('[class]')) add(e.getAttribute('class'));
  };
  const flush = () => {
    const q = queue;
    queue = [];
    if (q.length && typeof window.__glowstackSeen === 'function') window.__glowstackSeen(q).catch?.(() => {});
  };
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'attributes') {
        add(r.oldValue);
        if (r.target.nodeType === 1) add(r.target.getAttribute('class'));
      } else {
        for (const n of r.addedNodes) scan(n);
      }
    }
    flush();
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true });
  if (document.documentElement) scan(document.documentElement);
  flush();
}

/**
 * executed turns one coverage take of a script into the stretches that
 * ran, as [start, end) offsets: V8 reports every function it has made, the
 * script's top level first; an inner function's count overrides its
 * parent's (paint, as tools/coverage.mjs does), so a function that never
 * ran is out of its parent's stretch.
 */
export function executed(functions) {
  let len = 0;
  for (const f of functions) for (const r of f.ranges) len = Math.max(len, r.endOffset);
  const map = new Uint8Array(len);
  const ranges = functions.flatMap((f) => f.ranges.slice(0, 1)).sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
  for (const r of ranges) map.fill(r.count > 0 ? 1 : 0, r.startOffset, r.endOffset);
  const out = [];
  for (let i = 0; i < len; ) {
    if (!map[i]) { i++; continue; }
    let j = i;
    while (j < len && map[j]) j++;
    out.push([i, j]);
    i = j;
  }
  return out;
}

/** union merges two lists of [start, end) stretches. */
export function union(a, b) {
  const all = [...a, ...b].sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const [s, e] of all) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

/**
 * recordPages makes browser record every page it opens into dir, for the
 * test file named file (repo-relative). It wraps newContext, newPage and
 * close, as launch.mjs's coverage does.
 */
export function recordPages(browser, { dir, file }) {
  const live = new Map(); // page → its record
  const watchContext = async (ctx) => {
    await ctx.exposeBinding('__glowstackSeen', ({ page }, tokens) => {
      const rec = page && live.get(page);
      if (rec) for (const t of tokens) rec.classes.add(t);
    });
    await ctx.addInitScript(observeClasses);
  };
  const start = async (page) => {
    const id = randomUUID();
    writeFileSync(join(dir, `page-${process.pid}-${id}.start`), file);
    const rec = { id, file, urls: [], requests: new Set(), scripts: new Map(), classes: new Set(), complete: true, takes: [], cdp: null };
    live.set(page, rec);
    page.on('request', (r) => {
      try {
        const u = new URL(r.url());
        if (u.protocol === 'http:' || u.protocol === 'https:') rec.requests.add(u.pathname);
      } catch {}
    });
    page.on('framenavigated', (f) => {
      if (f !== page.mainFrame()) return;
      try {
        const u = new URL(f.url());
        rec.urls.push(u.pathname + u.search);
      } catch {}
      rec.takes.push(take(rec));
    });
    try {
      rec.cdp = await page.context().newCDPSession(page);
      await rec.cdp.send('Profiler.enable');
      await rec.cdp.send('Profiler.startPreciseCoverage', { callCount: false, detailed: false });
    } catch {
      rec.complete = false;
    }
  };
  const take = async (rec) => {
    if (!rec.cdp) return;
    try {
      const { result } = await rec.cdp.send('Profiler.takePreciseCoverage');
      for (const s of result) {
        if (!APP_SCRIPT.test(s.url)) continue;
        const path = new URL(s.url).pathname;
        rec.scripts.set(path, union(rec.scripts.get(path) ?? [], executed(s.functions)));
      }
    } catch {
      rec.complete = false;
    }
  };
  const stop = async (page) => {
    const rec = live.get(page);
    if (!rec) return;
    await Promise.all(rec.takes);
    await take(rec);
    try {
      for (const t of await page.evaluate(() => [...(window.__glowstackSeenSet ?? [])])) rec.classes.add(t);
    } catch {
      // The page is gone or never ran a document: what it carried can't be read.
      if (rec.urls.length) rec.complete = false;
    }
    live.delete(page);
    writeFileSync(join(dir, `page-${process.pid}-${rec.id}.json`), JSON.stringify({
      file: rec.file,
      complete: rec.complete,
      urls: rec.urls,
      requests: [...rec.requests],
      scripts: Object.fromEntries(rec.scripts),
      classes: [...rec.classes],
    }));
  };
  const wrapContext = (ctx) => {
    const ready = watchContext(ctx);
    const newPage = ctx.newPage.bind(ctx);
    let asked = 0; // pages asked for through newPage whose 'page' event has not come yet
    ctx.newPage = async (...a) => {
      await ready;
      asked++;
      const page = await newPage(...a);
      await start(page);
      const close = page.close.bind(page);
      page.close = async (...b) => { await stop(page); return close(...b); };
      return page;
    };
    // A page the context opens on its own (a popup): not recorded, so the whole app counts.
    ctx.on('page', () => {
      if (asked > 0) asked--;
      else recordUnwatched({ dir, file });
    });
    const close = ctx.close.bind(ctx);
    ctx.close = async (...a) => {
      await Promise.all(ctx.pages().map(stop));
      return close(...a);
    };
    return ctx;
  };
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...a) => wrapContext(await newContext(...a));
  browser.newPage = async (...a) => {
    const ctx = await browser.newContext(...a);
    const page = await ctx.newPage();
    const close = page.close.bind(page);
    page.close = async (...b) => { await close(...b); await ctx.close(); };
    return page;
  };
  const close = browser.close.bind(browser);
  browser.close = async (...a) => {
    await Promise.all([...live.keys()].map(stop));
    return close(...a);
  };
}

/** recordUnwatched notes that file used a browser whose pages are not recorded (WebKit): the whole app counts. */
export function recordUnwatched({ dir, file }) {
  writeFileSync(join(dir, `page-${process.pid}-${randomUUID()}.json`), JSON.stringify({ file, complete: false, urls: [], requests: [], scripts: {}, classes: [] }));
}

/** recordTool notes that file asked for a browser outside the repo by name (webkit): whether and which one is installed is an input. */
export function recordTool({ dir, file }, tool) {
  writeFileSync(join(dir, `page-${process.pid}-${randomUUID()}.json`), JSON.stringify({ file, complete: true, tools: [tool], urls: [], requests: [], scripts: {}, classes: [] }));
}
