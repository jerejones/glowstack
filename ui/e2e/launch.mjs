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
import { existsSync } from 'node:fs';

/**
 * The ANGLE backend gpu mode asks for, chosen by measuring a full sweep
 * in each (docs/architecture.md, C2.2): the same findings, and gl-egl
 * used a fifth less CPU than Vulkan and the least memory.
 */
export const BACKEND = 'gl-egl';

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
 * line }. mode is what it runs in ('gpu', 'software' or 'off'), asked what
 * was asked for, fellBack why gpu was not kept (or null).
 *
 * gl is 'gpu', 'software' or 'off' (default $GLOWSTACK_GL, else 'gpu').
 * simulate: 'no-gpu' starts gpu mode as on a machine with no GPU (tests).
 * env is the browser's environment, args its other flags, log where the
 * line goes (default standard error).
 */
export async function launch(pw, { gl = process.env.GLOWSTACK_GL || 'gpu', backend = process.env.GLOWSTACK_GL_BACKEND || BACKEND, executablePath = executable(), args = [], env, simulate, log = (line) => console.error(line) } = {}) {
  if (!['gpu', 'software', 'off'].includes(gl)) throw new Error(`GLOWSTACK_GL must be gpu or software, not ${JSON.stringify(gl)}`);
  if (!FLAGS[backend] || backend === 'software' || backend === 'off' || backend === 'no-gpu') throw new Error(`GLOWSTACK_GL_BACKEND must be gl-egl or vulkan, not ${JSON.stringify(backend)}`);
  const start = (flags) => pw.chromium.launch({ headless: true, executablePath, args: [...flags, ...args], ...(env ? { env } : {}) });
  let browser, found, fellBack = null, mode = gl;
  if (gl === 'gpu') {
    browser = await start([...FLAGS[backend], ...(simulate === 'no-gpu' ? FLAGS['no-gpu'] : [])]);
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
  const what = mode === 'gpu' ? `gpu (${backend})` : mode === 'off' ? 'off (WebGL disabled)' : 'software';
  const line = `GL: ${what}; renderer ${found ?? 'none (no WebGL context)'}` +
    (fellBack ? `. gpu was asked for and is not available (${fellBack}), so this runs in software` : '');
  browser.gl = { mode, asked: gl, backend: mode === 'gpu' ? backend : null, renderer: found, fellBack, line };
  log(line);
  return browser;
}

/** webkit launches WebKit, or returns null when Playwright has none installed. It takes no GL flags; its line names the renderer it got. */
export async function webkit(pw, { log = (line) => console.error(line) } = {}) {
  if (!existsSync(pw.webkit.executablePath())) return null;
  const browser = await pw.webkit.launch({ headless: true });
  const found = await renderer(browser);
  const line = `GL: WebKit's own; renderer ${found ?? 'none (no WebGL context)'}`;
  browser.gl = { mode: 'webkit', asked: null, backend: null, renderer: found, fellBack: null, line };
  log(line);
  return browser;
}
