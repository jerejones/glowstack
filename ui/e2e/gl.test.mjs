// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The one forced-software test (docs/architecture.md, C2.3). Every other
// browser in the repo asks for the GPU; this is the only place that
// renders in software on purpose, so the software path cannot rot:
//
//   - under GLOWSTACK_GL=software a WebGL context is made on SwiftShader
//     and the house draws its light, read back from the screen's pixels (a
//     house drawn with nothing lit fails the same check);
//   - with WebGL disabled outright, the house is the list of places and a
//     line saying the picture needs WebGL, not a blank frame;
//   - gpu mode on a machine with no GPU (hidden with flags, and with the
//     system's EGL pointed at Mesa's CPU renderer) falls back to software
//     and says so.
//
// The page is Tonight on the large fictional site (slice F4b).
import { after, before, describe, test } from 'node:test';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { SITE_FPS, glowctlBin, playwright, startGlowstack } from './harness.mjs';
import { launch, SOFTWARE_RENDERER } from './launch.mjs';

// Its tests share two servers that nothing changes, each starting its own browser: they run side by side.
describe('the GL modes', { concurrency: 4 }, () => {
  const pw = playwright();
  const skip = pw ? false : 'PLAYWRIGHT is not set';
  const quiet = () => {};

  // ---- The house (F4b): the page these checks open. ----
  // The large fictional site with the whole house lit orange, and a second
  // one with nothing on: a house drawn with no light is what the check must
  // tell apart from a house drawn.
  let lit, dark;
  before(async () => {
    if (skip) return;
    [lit, dark] = await Promise.all([startGlowstack(undefined, { fps: SITE_FPS }), startGlowstack(undefined, { fps: SITE_FPS })]);
    execFileSync(glowctlBin(), ['--server', lit.url, 'push', 'everything', 'solid', 'color="#ff8000"', 'fade_in=0']);
  });
  after(async () => {
    await lit?.stop();
    await dark?.stop();
  });

  /** open loads Tonight at 390 px and waits until the house is drawn, or its places are listed instead. */
  async function open(browser, server = lit) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(server.url + '/v2/');
    await page.waitForFunction(() => {
      const d = window.glowstack.house();
      return d && d.state !== 'loading' && (d.state !== 'drawn' || d.stats().renders > 0);
    }, null, { timeout: 60_000 });
    if (server === lit && (await page.evaluate(() => window.glowstack.house().state)) === 'drawn') {
      await page.waitForFunction(() => window.glowstack.house().key().includes('lit'), null, { timeout: 60_000 });
    }
    return page;
  }

  /**
   * drawn reads the canvas back from a screenshot, as a person would see
   * it, and counts the pixels of lit orange light on it.
   */
  async function drawn(page) {
    const png = (await page.locator('canvas[role="img"]').screenshot()).toString('base64');
    return page.evaluate(async (src) => {
      const img = new Image();
      await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = 'data:image/png;base64,' + src; });
      const c = new OffscreenCanvas(img.width, img.height);
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, img.width, img.height).data;
      let orange = 0;
      for (let k = 0; k < d.length; k += 4) if (d[k] > 180 && d[k + 1] > 70 && d[k + 1] < 170 && d[k + 2] < 90) orange++;
      return { square: orange >= 30, orange };
    }, png);
  }
  // ---- end of the house's part ----

  test('software mode makes a WebGL context on SwiftShader, and the house draws', { skip }, async () => {
    const software = await launch(pw, { gl: 'software', log: quiet });
    try {
      assert.equal(software.gl.mode, 'software');
      assert.match(software.gl.renderer ?? '', /SwiftShader/, software.gl.line);
      console.error(software.gl.line);
      const page = await open(software);
      assert.equal(await page.evaluate(() => window.glowstack.house().state), 'drawn');
      assert.match(await page.evaluate(() => window.glowstack.house().stats().renderer), /SwiftShader/);
      const d = await drawn(page);
      assert.ok(d.square, `the house did not draw its light: ${d.orange} orange pixels`);
      assert.equal(await page.locator('[data-house-fallback]').count(), 0, 'no fallback when WebGL works');
      // The check is not fooled by a house drawn with no light on it.
      const blank = await drawn(await open(software, dark));
      assert.ok(!blank.square, `a house with nothing on passed: ${JSON.stringify(blank)}`);
    } finally {
      await software.close();
    }
  });

  test('with WebGL disabled, the house is the list of places and a line saying the picture needs WebGL, never a blank frame', { skip }, async () => {
    const off = await launch(pw, { gl: 'off', log: quiet });
    try {
      assert.equal(off.gl.renderer, null, off.gl.line);
      const page = await open(off);
      assert.equal(await page.evaluate(() => window.glowstack.house().state), 'fallback');
      const fallback = page.locator('[data-house-fallback]');
      assert.equal(await fallback.isVisible(), true, 'the fallback is shown');
      assert.match(await fallback.innerText(), /needs WebGL/);
      const site = await (await fetch(lit.url + '/api/ui/v1/site')).json();
      const places = await fallback.locator('li').allInnerTexts();
      assert.equal(places.length, site.places.length, 'every place is listed');
      assert.match(places[0], /^Everything\s+27,711 lights$/);
      assert.equal(await page.locator('canvas:visible').count(), 0, 'no empty canvas');
    } finally {
      await off.close();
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
      const d = await drawn(await open(b));
      assert.ok(d.square, 'and the house draws in the software it fell back to');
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
