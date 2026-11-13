// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Every browser this repo starts is started here: the end-to-end tests'
// harness, the sweep, scripts/shots.sh, scripts/keyboard-check.js and
// ui/tools/icons.mjs (docs/architecture.md, C2.1). This is the only file
// that names WebGL flags; ui/tools/gl-flags.test.ts fails if another does.
//
//   GLOWSTACK_GL=gpu        (the default) hardware WebGL through ANGLE on
//                           BACKEND. If no WebGL context is made, or the
//                           one made renders in software, the browser is
//                           closed and started again in software mode, and
//                           the line below says so.
//   GLOWSTACK_GL=software   SwiftShader, on the CPU. Only the one
//                           forced-software test asks for it on its own.
//   GLOWSTACK_GL_BACKEND=gl-egl|vulkan
//                           the ANGLE backend in gpu mode, to measure one
//                           against the other; the default is BACKEND.
//
// Every launch prints one line on standard error naming the mode and the
// WebGL renderer it got ("GL: gpu (gl-egl); renderer ANGLE (…)"), and the
// browser carries it as browser.gl, which the sweep's report and each set
// of shots record. The browser is $CHROME, else /usr/bin/google-chrome if
// it exists, else Playwright's own.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { recordPages, recordTool, recordUnwatched } from './select/pages.mjs';

/**
 * Playwright, the package $PLAYWRIGHT names, bound here once: Chromium
 * starts from it, so the end-to-end selector can tell that the
 * environment handed to its launch goes to a browser (select/digest.mjs,
 * jsEnvNames, which knows a launch by its binding, not its name). A
 * caller hands in the same package (harness.mjs's playwright(), or its
 * chromium), and launch checks that it did.
 */
const PLAYWRIGHT = process.env.PLAYWRIGHT ? createRequire(import.meta.url)(process.env.PLAYWRIGHT) : null;

/** samePlaywright throws unless pw is the package $PLAYWRIGHT names. */
function samePlaywright(pw) {
  if (!PLAYWRIGHT) throw new Error('launch.mjs: PLAYWRIGHT is not set: it names the Playwright package browsers start from');
  if (pw?.chromium !== PLAYWRIGHT.chromium) throw new Error(`launch.mjs: the Playwright handed in is not the package PLAYWRIGHT names (${process.env.PLAYWRIGHT}); hand in that one, by an absolute path`);
}

/**
 * The ANGLE backend gpu mode asks for, chosen by measuring a full sweep
 * in each (docs/architecture.md, C2.2): the same findings, and gl-egl
 * used a fifth less CPU than Vulkan and the least memory.
 */
export const BACKEND = 'gl-egl';

/**
 * In gpu mode WebGL (the house) draws on the GPU, and the page itself is
 * rasterized and composited on the CPU (docs/architecture.md, C2.6). The
 * card held each page's tiles and each screenshot's buffers otherwise: one
 * /kit at desk size held 128 MiB and holds 11; eight pages in eight browsers
 * 1,159 and 88; a full end-to-end run, every file at once, rose 3.1 GB over
 * the desktop's own and rises about 1. Several work packages check at once
 * on one card, and three such runs once exhausted it. A full run's CPU is
 * about the same. With no GPU raster, C3.1's stale tiles have no ground,
 * and the sweep's pages share browsers again (sweep.mjs, lanes).
 */
const RASTER = ['--disable-gpu-rasterization', '--disable-gpu-compositing'];

const FLAGS = {
  'gl-egl': ['--use-angle=gl-egl', '--ignore-gpu-blocklist'],
  vulkan: ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist'],
  software: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
  // No WebGL at all: the GPU off and the 3-D APIs blocked, so a page that
  // needs WebGL must show its fallback. Only the forced-software test.
  off: ['--disable-gpu', '--disable-3d-apis'],
  // A machine with no GPU, simulated: the GPU process is off, so Chrome
  // falls back to SwiftShader on its own. Only the fallback test.
  'no-gpu': ['--disable-gpu'],
};

/** A renderer string that names a CPU rasterizer. */
export const SOFTWARE_RENDERER = /swiftshader|llvmpipe|lavapipe|softpipe|software|basic render/i;

/** Runs in the page: the unmasked WebGL renderer, or null when no context is made. */
function probe() {
  const c = document.createElement('canvas');
  const g = c.getContext('webgl2') || c.getContext('webgl');
  if (!g) return null;
  const info = g.getExtension('WEBGL_debug_renderer_info');
  return String(g.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : g.RENDERER));
}

/** renderer opens a blank page in its own context and returns its WebGL renderer, or null. */
export async function renderer(browser) {
  const page = await browser.newPage();
  try {
    return await page.evaluate(probe);
  } finally {
    await page.context().close();
  }
}

/** The browser to start: $CHROME, else the system's Chrome, else Playwright's. */
export function executable() {
  return process.env.CHROME || (existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined);
}

/**
 * launch starts Chromium in the GL mode asked for and resolves to the
 * browser, with browser.gl = { mode, asked, backend, renderer, fellBack,
 * raster, line }. mode is what it runs in ('gpu', 'software' or 'off'),
 * asked what was asked for, fellBack why gpu was not kept (or null), raster
 * where the page is rasterized and composited ('cpu' in every mode now;
 * screenshots differ by it as by mode, C2.4).
 *
 * gl is 'gpu', 'software' or 'off' (default $GLOWSTACK_GL, else 'gpu').
 * simulate: 'no-gpu' starts gpu mode as on a machine with no GPU (tests).
 * env holds variables added to the browser's environment (it has this
 * process's otherwise), args its other flags, log where the line goes
 * (default standard error).
 */
export async function launch(pw, { gl = process.env.GLOWSTACK_GL || 'gpu', backend = process.env.GLOWSTACK_GL_BACKEND || BACKEND, executablePath = executable(), args = [], env = {}, simulate, log = (line) => console.error(line) } = {}) {
  if (!['gpu', 'software', 'off'].includes(gl)) throw new Error(`GLOWSTACK_GL must be gpu or software, not ${JSON.stringify(gl)}`);
  if (!FLAGS[backend] || backend === 'software' || backend === 'off' || backend === 'no-gpu') throw new Error(`GLOWSTACK_GL_BACKEND must be gl-egl or vulkan, not ${JSON.stringify(backend)}`);
  samePlaywright(pw);
  const start = (flags) => PLAYWRIGHT.chromium.launch({ headless: true, executablePath, args: [...flags, ...args], env: { ...process.env, ...env } });
  let browser, found, fellBack = null, mode = gl;
  if (gl === 'gpu') {
    browser = await start([...FLAGS[backend], ...RASTER, ...(simulate === 'no-gpu' ? FLAGS['no-gpu'] : [])]);
    found = await renderer(browser);
    if (found === null || SOFTWARE_RENDERER.test(found)) {
      fellBack = found === null ? 'no WebGL context was made' : `the renderer was a software one, ${found}`;
      await browser.close();
      mode = 'software';
    }
  }
  if (mode !== 'gpu') {
    browser = await start(FLAGS[mode]);
    found = await renderer(browser);
  }
  const what = mode === 'gpu' ? `gpu (${backend}), pages drawn on the CPU` : mode === 'off' ? 'off (WebGL disabled)' : 'software';
  const line = `GL: ${what}; renderer ${found ?? 'none (no WebGL context)'}` +
    (fellBack ? `. gpu was asked for and is not available (${fellBack}), so this runs in software` : '');
  browser.gl = { mode, asked: gl, backend: mode === 'gpu' ? backend : null, renderer: found, fellBack, raster: 'cpu', line };
  log(line);
  if (process.env.GLOWSTACK_JS_COVERAGE) covered(browser, process.env.GLOWSTACK_JS_COVERAGE);
  else if (recording()) recordPages(browser, recording());
  return browser;
}

/**
 * recording is where this process records what its pages used, for
 * ui/e2e/select/run.mjs ($GLOWSTACK_E2E_TRACE, under a test file the run
 * started), or null.
 */
function recording() {
  const dir = process.env.GLOWSTACK_E2E_TRACE;
  const file = process.env.GLOWSTACK_E2E_FILE;
  return dir && file ? { dir, file } : null;
}

/**
 * covered records the JavaScript coverage of every page the browser opens
 * into dir, one file per page, when $GLOWSTACK_JS_COVERAGE names a folder
 * (ui/tools/coverage.mjs reads them). It measures; it changes nothing a
 * test sees.
 */
function covered(browser, dir) {
  mkdirSync(dir, { recursive: true });
  const live = new Set();
  const first = new WeakMap(); // each page's first address: the route it was opened at
  const start = async (page) => {
    page.on('framenavigated', (f) => { if (f === page.mainFrame() && !first.has(page)) first.set(page, f.url()); });
    try {
      await page.coverage.startJSCoverage({ resetOnNavigation: false, reportAnonymousScripts: false });
      live.add(page);
    } catch {}
  };
  const stop = async (page) => {
    if (!live.delete(page)) return;
    try {
      const at = first.get(page) ?? page.url();
      const entries = (await page.coverage.stopJSCoverage()).filter((e) => /\/assets\/.*\.js(\?|$)/.test(e.url));
      // Each script's source (with its inline source map) is written once, beside the counts.
      for (const e of entries) {
        const src = join(dir, `source-${createHash('sha1').update(e.url).digest('hex')}.js`);
        if (!existsSync(src)) writeFileSync(src, e.source);
        delete e.source;
        e.page = at; // where the page was opened, for a coverage of one route (ui/e2e/select/holes.mjs)
      }
      if (entries.length) writeFileSync(join(dir, `${process.pid}-${randomUUID()}.json`), JSON.stringify(entries));
    } catch {}
  };
  const wrapContext = (ctx) => {
    const newPage = ctx.newPage.bind(ctx);
    ctx.newPage = async (...a) => {
      const page = await newPage(...a);
      await start(page);
      const close = page.close.bind(page);
      page.close = async (...b) => { await stop(page); return close(...b); };
      return page;
    };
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
    await Promise.all([...live].map(stop));
    return close(...a);
  };
}

/** webkit launches WebKit, or returns null when Playwright has none installed. It takes no GL flags; its line names the renderer it got. */
export async function webkit(pw, { log = (line) => console.error(line) } = {}) {
  // Whether WebKit is installed decides what runs: a recorded run notes that this file asked.
  if (recording()) recordTool(recording(), 'webkit');
  if (!existsSync(pw.webkit.executablePath())) return null;
  const browser = await pw.webkit.launch({ headless: true });
  // Its pages are not recorded (pages.mjs reads Chrome's coverage), so a recorded run counts the whole app.
  if (recording()) recordUnwatched(recording());
  const found = await renderer(browser);
  const line = `GL: WebKit's own; renderer ${found ?? 'none (no WebGL context)'}`;
  browser.gl = { mode: 'webkit', asked: null, backend: null, renderer: found, fellBack: null, line };
  log(line);
  return browser;
}
