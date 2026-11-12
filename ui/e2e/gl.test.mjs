// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The one forced-software test (docs/architecture.md, C2.3): it tests
// launch.mjs, the only place that names WebGL flags. Every other browser
// in the repo asks for the GPU; this is the only place that renders in
// software on purpose, so the software path cannot rot:
//
//   - under GLOWSTACK_GL=software a WebGL context is made on SwiftShader
//     and a canvas cleared to a known color shows that color in the
//     screen's pixels (a canvas left blank fails the same check);
//   - gpu mode on a machine with no GPU (hidden with flags, and with the
//     system's EGL pointed at Mesa's CPU renderer) falls back to software
//     and says so.
//
// The page is a static one written here, not the app, so this runs only
// when launch.mjs or this file changes. That the app draws the house is
// house.test.mjs's; that it lists its places when the browser makes no
// WebGL context is house.test.ts's (createHouse) and the house file's
// fallback case.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { playwright } from './harness.mjs';
import { launch, SOFTWARE_RENDERER } from './launch.mjs';

/** A page with two WebGL canvases: one cleared to orange, one left as it was made. */
const PAGE = `<!doctype html><body style="margin:0;background:#000">
<canvas id="lit" width="64" height="64"></canvas><canvas id="blank" width="64" height="64"></canvas>
<script>
  const g = document.getElementById('lit').getContext('webgl2', { preserveDrawingBuffer: true });
  g.clearColor(1, 0.5, 0, 1);
  g.clear(g.COLOR_BUFFER_BIT);
  document.getElementById('blank').getContext('webgl2', { preserveDrawingBuffer: true });
</script>`;

// Its tests each start their own browser and share nothing: they run side by side.
describe('the GL modes', { concurrency: 3 }, () => {
  const pw = playwright();
  const skip = pw ? false : 'PLAYWRIGHT is not set';
  const quiet = () => {};

  /**
   * drawn opens the page and reads each canvas back from a screenshot, as
   * a person would see it, counting the pixels of orange on it.
   */
  async function drawn(browser) {
    const page = await browser.newPage({ viewport: { width: 200, height: 100 } });
    try {
      await page.setContent(PAGE);
      const count = async (id) => {
        const png = (await page.locator('#' + id).screenshot()).toString('base64');
        return page.evaluate(async (src) => {
          const img = new Image();
          await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = 'data:image/png;base64,' + src; });
          const c = new OffscreenCanvas(img.width, img.height);
          const g = c.getContext('2d');
          g.drawImage(img, 0, 0);
          const d = g.getImageData(0, 0, img.width, img.height).data;
          let orange = 0;
          for (let k = 0; k < d.length; k += 4) if (d[k] > 180 && d[k + 1] > 70 && d[k + 1] < 170 && d[k + 2] < 90) orange++;
          return orange;
        }, png);
      };
      return { lit: await count('lit'), blank: await count('blank') };
    } finally {
      await page.close();
    }
  }
  /** shows says the lit canvas is on screen whole and the blank one shows none of it. */
  const shows = (d) => d.lit >= 64 * 64 * 0.9 && d.blank === 0;

  test('software mode makes a WebGL context on SwiftShader, and what it draws is on screen', { skip }, async () => {
    const software = await launch(pw, { gl: 'software', log: quiet });
    try {
      assert.equal(software.gl.mode, 'software');
      assert.match(software.gl.renderer ?? '', /SwiftShader/, software.gl.line);
      console.error(software.gl.line);
      const d = await drawn(software);
      assert.ok(shows(d), `the canvas did not show what was drawn, or the blank one passed: ${JSON.stringify(d)}`);
    } finally {
      await software.close();
    }
  });

  test('gpu mode on a machine with no GPU falls back to software and says so', { skip }, async () => {
    const lines = [];
    const b = await launch(pw, { gl: 'gpu', simulate: 'no-gpu', log: (l) => lines.push(l) });
    try {
      assert.equal(b.gl.asked, 'gpu');
      assert.equal(b.gl.mode, 'software');
      assert.ok(b.gl.fellBack, 'it says why');
      assert.deepEqual(lines, [b.gl.line]);
      assert.match(lines[0], /^GL: software; renderer .*SwiftShader.*gpu was asked for and is not available/);
      const d = await drawn(b);
      assert.ok(shows(d), `and it draws in the software it fell back to: ${JSON.stringify(d)}`);
    } finally {
      await b.close();
    }
  });

  const MESA = '/usr/share/glvnd/egl_vendor.d/50_mesa.json';
  test('gpu mode whose only GL is a CPU renderer (Mesa\'s llvmpipe) falls back too', { skip: skip || (!existsSync(MESA) && 'no Mesa EGL vendor file') }, async () => {
    // Mesa as the only EGL, told to render on the CPU even where it has a GPU.
    const env = { ...process.env, __EGL_VENDOR_LIBRARY_FILENAMES: MESA, LIBGL_ALWAYS_SOFTWARE: '1' };
    const b = await launch(pw, { gl: 'gpu', backend: 'gl-egl', env, log: quiet });
    try {
      assert.equal(b.gl.mode, 'software', b.gl.line);
      assert.match(b.gl.fellBack ?? '', SOFTWARE_RENDERER);
    } finally {
      await b.close();
    }
  });
});
