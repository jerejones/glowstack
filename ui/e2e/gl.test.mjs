// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The one forced-software test (docs/architecture.md, C2.3). Every other
// browser in the repo asks for the GPU; this is the only place that
// renders in software on purpose, so the software path cannot rot:
//
//   - under GLOWSTACK_GL=software a WebGL context is made on SwiftShader
//     and a WebGL canvas draws, read back from the screen's pixels (a
//     canvas that made a context and drew nothing fails);
//   - with WebGL disabled outright, a page that needs WebGL shows its
//     fallback, not a blank frame;
//   - gpu mode on a machine with no GPU (hidden with flags, and with the
//     system's EGL pointed at Mesa's CPU renderer) falls back to software
//     and says so.
//
// Until the house renderer exists (slice F4b) the page is a small fixture
// below. F4b points FIXTURE's two uses at the house: "the house draws"
// under software, and "the list of places appears with a line saying the
// picture needs WebGL" with WebGL off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { playwright } from './harness.mjs';
import { launch, SOFTWARE_RENDERER } from './launch.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';
const quiet = () => {};

// ---- F4b: replace FIXTURE and its two checks with the house. ----
// A page that draws an orange square on a dark blue clear in WebGL, or,
// when no WebGL context can be made, shows a fallback line and a list.
// ?nodraw makes the context and draws nothing: the case a check must catch.
const FIXTURE = `<!doctype html><meta charset="utf-8">
<style>body{margin:0;background:#fff;font:16px sans-serif;color:#111}canvas{display:block}[hidden]{display:none}</style>
<canvas id="c" width="200" height="200"></canvas>
<div id="fallback" hidden><p>The picture needs WebGL.</p><ul><li>porch</li><li>garden</li></ul></div>
<script>
  const c = document.getElementById('c');
  const g = c.getContext('webgl', { preserveDrawingBuffer: true });
  if (!g) { c.hidden = true; document.getElementById('fallback').hidden = false; }
  else if (!location.hash.includes('nodraw')) {
    g.clearColor(0.0, 0.1, 0.4, 1.0);
    g.clear(g.COLOR_BUFFER_BIT);
    const sh = (type, src) => { const s = g.createShader(type); g.shaderSource(s, src); g.compileShader(s); return s; };
    const p = g.createProgram();
    g.attachShader(p, sh(g.VERTEX_SHADER, 'attribute vec2 a; void main() { gl_Position = vec4(a, 0.0, 1.0); }'));
    g.attachShader(p, sh(g.FRAGMENT_SHADER, 'void main() { gl_FragColor = vec4(1.0, 0.5, 0.0, 1.0); }'));
    g.linkProgram(p);
    g.useProgram(p);
    g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
    g.bufferData(g.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]), g.STATIC_DRAW);
    g.enableVertexAttribArray(0);
    g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
    g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
  }
  document.title = 'ready';
</script>`;

async function open(browser, hash = '') {
  const page = await browser.newPage({ viewport: { width: 240, height: 240 } });
  await page.goto('about:blank' + hash);
  await page.setContent(FIXTURE);
  await page.waitForFunction(() => document.title === 'ready');
  return page;
}

/**
 * drawn reads the canvas back from a screenshot, as a person would see
 * it, and says whether the square and the clear color are both there.
 */
async function drawn(page) {
  const png = (await page.locator('#c').screenshot()).toString('base64');
  return page.evaluate(async (src) => {
    const img = new Image();
    await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = 'data:image/png;base64,' + src; });
    const c = new OffscreenCanvas(img.width, img.height);
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const at = (x, y) => Array.from(g.getImageData(Math.floor(x * img.width), Math.floor(y * img.height), 1, 1).data.slice(0, 3));
    const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 12);
    const center = at(0.5, 0.5), corner = at(0.05, 0.05);
    return { square: near(center, [255, 128, 0]), clear: near(corner, [0, 26, 102]), center, corner };
  }, png);
}
// ---- end of the part F4b replaces ----

test('software mode makes a WebGL context on SwiftShader, and a WebGL canvas draws', { skip }, async () => {
  const software = await launch(pw, { gl: 'software', log: quiet });
  try {
    assert.equal(software.gl.mode, 'software');
    assert.match(software.gl.renderer ?? '', /SwiftShader/, software.gl.line);
    console.error(software.gl.line);
    const page = await open(software);
    const d = await drawn(page);
    assert.ok(d.square && d.clear, `the canvas did not draw: center ${d.center}, corner ${d.corner}`);
    assert.equal(await page.locator('#fallback').isVisible(), false, 'no fallback when WebGL works');
    // The check is not fooled by a context that drew nothing.
    const blank = await drawn(await open(software, '#nodraw'));
    assert.ok(!blank.square && !blank.clear, `a canvas that drew nothing passed: ${JSON.stringify(blank)}`);
  } finally {
    await software.close();
  }
});

test('with WebGL disabled, a page that needs it shows its fallback instead of a blank frame', { skip }, async () => {
  const off = await launch(pw, { gl: 'off', log: quiet });
  try {
    assert.equal(off.gl.renderer, null, off.gl.line);
    const page = await open(off);
    assert.equal(await page.locator('#fallback').isVisible(), true, 'the fallback is shown');
    assert.match(await page.locator('#fallback').innerText(), /needs WebGL/);
    assert.equal(await page.locator('#c').isVisible(), false, 'no empty canvas');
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
    assert.ok(d.square && d.clear, 'and the software it fell back to draws');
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
