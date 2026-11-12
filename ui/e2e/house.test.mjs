// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The house renderer (slice F4b) on the large fictional site, in the
// default GL mode (the GPU; launch.mjs): it draws, and a page that made no
// WebGL context fails here, so the fallback can never pass for the house;
// every strip in its state, dead lights as gaps and the controllers that
// do not answer outlined (fake controllers, three never started); a push
// from glowctl within two frames; nothing drawn and no animation frame
// asked for while nothing changes, and the cost of a frame counted; ten
// strips picked by tapping where house.project() puts them at 390 px, and
// a hold; the canvas's name and keys, and Reset view only after the view
// moved; the server stopped grays the house and freezes it, and started
// again it recovers without a reload; the flat plan of examples/fictional;
// reduced motion draws slowly. The one forced-software test is gl.test.mjs.
//
// Reading the picture goes through window.glowstack.house() (read only:
// app/houseDiag.ts) and screenshots, never by changing the house.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { ROOT, SITE_FPS, chrome, glowctlBin, playwright, startGlowstack, stopClock } from './harness.mjs';

// Its tests share the browser and two servers that nothing changes (one
// lit, one quiet); a test that changes a house starts its own. They run
// one at a time: several read the canvas's pixels, and pages pictured at
// once in one browser showed stale tiles when pages were rasterized on
// the GPU (docs/architecture.md, C3.1; they no longer are, C2.6, and
// whether they may now run side by side is untested).
describe('the house', { concurrency: 1 }, () => {
  const pw = playwright();
  const skip = pw ? false : 'PLAYWRIGHT is not set';

  const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
  const DESK = { viewport: { width: 1440, height: 900 } };

  let browser, lit, quiet, site;
  /** glowctl runs the command line against a server (it changes the house as anything outside the page would). */
  const glowctl = (url, ...args) => execFileSync(glowctlBin(), ['--server', url, ...args], { encoding: 'utf8' });

  before(async () => {
    if (skip) return;
    // lit: fake controllers (three never answer) and a moving look on the shed.
    // quiet: nothing on, no output: nothing ever changes.
    [lit, quiet] = await Promise.all([startGlowstack(undefined, { fps: SITE_FPS, fakes: true }), startGlowstack(undefined, { fps: SITE_FPS })]);
    glowctl(lit.url, 'push', 'shed', 'northern-veil');
    browser = await chrome(pw);
    console.error(`house: ${browser.gl.line}`);
    site = await (await fetch(lit.url + '/api/ui/v1/site')).json();
  });
  after(async () => {
    await browser?.close();
    await lit?.stop();
    await quiet?.stop();
  });

  /** open loads a page and waits until the house has drawn (or says what it shows instead). */
  async function open(server, opts, path = '', { clock = false } = {}) {
    const ctx = await browser.newContext(opts);
    if (clock) await ctx.clock.install();
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${server.url}/v2/${path}`);
    await page.waitForFunction(() => {
      const d = window.glowstack.house();
      return d && d.state !== 'loading';
    }, null, { timeout: 30_000 });
    return { ctx, page, errors };
  }

  const diag = (page, fn, arg) => page.evaluate(([src, a]) => new Function('d', 'a', `return (${src})(d, a)`)(window.glowstack.house(), a), [fn.toString(), arg]);
  const stats = (page) => diag(page, (d) => d.stats());
  const mid = (s) => Math.floor((s.first + s.last) / 2);

  test('the house draws in the default GL mode, and says which renderer: a page with no WebGL context fails here', { skip }, async () => {
    const { ctx, page, errors } = await open(lit, PHONE);
    try {
      const d = await diag(page, (d) => ({ state: d.state, why: d.why, scene: d.scene() }));
      assert.equal(d.state, 'drawn', `the house is not drawn: ${d.why}`);
      assert.equal(d.scene, 'model');
      const s = await stats(page);
      assert.ok(s.renderer, 'a WebGL renderer');
      assert.equal(s.renderer, browser.gl.renderer, 'the page got the renderer the browser was started with');
      console.error(`house: the page's WebGL renderer is ${s.renderer} (${browser.gl.mode})`);
      assert.equal(await page.locator('[data-house-fallback]').count(), 0);
      const canvas = page.locator('canvas[role="img"]');
      assert.equal(await canvas.isVisible(), true);
      assert.deepEqual(errors, []);
    } finally {
      await ctx.close();
    }
  });

  test('every strip is drawn in its state: lit, off, not wired, repair, replace, and the outline where its controller does not answer', { skip }, async () => {
    const { ctx, page } = await open(lit, DESK);
    try {
      // The fakes answer their first check within a few seconds.
      await page.waitForFunction(() => window.glowstack.house().key().includes('unanswered'), null, { timeout: 30_000 });
      await page.waitForFunction(() => window.glowstack.house().key().includes('lit'), null, { timeout: 15_000 });
      const looks = await diag(page, (d) => d.looks());
      const unstarted = new Set(['shed-side', 'tower-top', 'hoops']); // examples/fictional-large/fake/fakewled.flags
      const silent = new Set(site.controllers.flatMap((c) => (unstarted.has(c.id) ? c.strips : [])));
      const states = new Map();
      for (const [i, s] of site.strips.entries()) {
        const lightOn = await diag(page, (d, s) => {
          for (let p = s.first; p <= s.last; p++) {
            const c = d.colorAt(p);
            if (c && Math.max(...c) >= 8) return true;
          }
          return false;
        }, s);
        const want = s.condition === 'working' ? (lightOn ? 'lit' : 'off') : s.condition;
        assert.equal(looks[i].state, want, `${s.id}: drawn ${looks[i].state}, is ${want}`);
        assert.equal(looks[i].unanswered, silent.has(i), `${s.id}: the outline`);
        if (!states.has(want)) states.set(want, i);
      }
      assert.deepEqual([...states.keys()].sort(), ['lit', 'not_wired', 'off', 'repair', 'replace']);
      assert.deepEqual(await diag(page, (d) => d.key()), ['lit', 'off', 'not_wired', 'repair', 'replace', 'unanswered']);
      // The key under the house says the same in words.
      const words = await page.locator('ul[aria-label="Key"] li').allInnerTexts();
      assert.deepEqual(words, ['Lit', 'Off', 'Not wired yet', 'Needs repair', 'To be replaced', 'Not answering']);
    } finally {
      await ctx.close();
    }
  });

  test('the states are told apart in a grayscale screenshot', { skip }, async () => {
    const { ctx, page } = await open(lit, DESK);
    try {
      await page.waitForFunction(() => window.glowstack.house().key().includes('unanswered'), null, { timeout: 30_000 });
      const looks = await diag(page, (d) => d.looks());
      const { clearance } = await onScreen(page);
      const room = site.strips.map((_, i) => clearance(i));
      // Of the strips in a state, the one standing most clear of the others on screen.
      const pick = (fn) => site.strips.reduce((best, s, i) => (fn(looks[i], s) && (best < 0 || room[i] > room[best]) ? i : best), -1);
      const chosen = {
        lit: pick((l) => l.state === 'lit' && !l.unanswered),
        off: pick((l) => l.state === 'off' && !l.unanswered),
        not_wired: pick((l) => l.state === 'not_wired' && !l.unanswered),
        repair: pick((l) => l.state === 'repair'),
        replace: pick((l) => l.state === 'replace'),
        unanswered: pick((l) => l.unanswered),
      };
      const canvas = page.locator('canvas[role="img"]');
      const box = await canvas.boundingBox();
      // Zoom in on the middle of each with the wheel, as a person would,
      // read it in grayscale, and put the view back.
      const features = {};
      for (const [name, i] of Object.entries(chosen)) {
        assert.ok(i >= 0, `a strip ${name}`);
        const at = await lightAt(page, mid(site.strips[i]));
        let [p] = await diag(page, (d, a) => d.project([a]), at);
        await page.mouse.move(box.x + p.x, box.y + p.y);
        for (let k = 0; k < 4; k++) await page.mouse.wheel(0, -300);
        await page.waitForFunction(() => !window.glowstack.house().stats().pending);
        [p] = await diag(page, (d, a) => d.project([a]), at);
        const r = 12;
        const png = await page.screenshot({ clip: { x: box.x + p.x - r, y: box.y + p.y - r, width: 2 * r, height: 2 * r } });
        features[name] = await grayShapes(page, png);
        await canvas.focus();
        await page.keyboard.press('0');
      }
      const f = features;
      const say = (k) => `${k}: ${JSON.stringify(f[k])}`;
      // Lit and off are dots (round, more than a pixel thick), lit far the
      // brighter; a strip not wired is a one-pixel dashed stroke with nothing
      // solid in it; repair and replace add a solid bar, the tick, told apart
      // by its gray; the outline spreads ink to either side of the strip.
      assert.ok(f.lit.peaks >= 2 && f.lit.thin >= 1.5, say('lit'));
      assert.ok(f.off.marks >= 2 && f.off.thin >= 1.5, say('off'));
      assert.ok(f.lit.top >= f.off.top + 40, `lit ${f.lit.top} against off ${f.off.top}`);
      assert.ok(f.not_wired.marks >= 2 && f.not_wired.thin < 1.5 && f.not_wired.bars.length === 0, say('not_wired'));
      assert.ok(f.off.top < f.not_wired.top || f.off.thin > f.not_wired.thin, 'off and not wired differ');
      assert.equal(f.repair.bars.length, 1, say('repair'));
      assert.equal(f.replace.bars.length, 1, say('replace'));
      assert.ok(Math.abs(f.repair.bars[0] - f.replace.bars[0]) >= 20, `the two ticks in gray: ${f.repair.bars[0]} and ${f.replace.bars[0]}`);
      assert.ok(f.unanswered.spread >= f.not_wired.spread + 1.5, `the outline: spread ${f.unanswered.spread} against ${f.not_wired.spread}`);
      console.error(`house: in grayscale, ${Object.entries(f).map(([k, v]) => `${k}: ${v.marks} marks, top ${v.top}, ${v.thin} px thick, ${v.bars.length} ticks, spread ${v.spread}`).join('; ')}`);
    } finally {
      await ctx.close();
    }
  });

  /** onScreen is every light's position, strip and place on the canvas (CSS px). */
  async function onScreen(page) {
    const geo = await page.evaluate(async () => {
      const r = await fetch(new URL('geometry', new URL(document.querySelector('meta[name="glowstack-api"]').content, document.baseURI)));
      const v = new DataView(await r.arrayBuffer());
      const n = v.getUint32(8, true);
      const out = [];
      for (let i = 0; i < n; i++) out.push([v.getFloat32(16 + i * 16, true), v.getFloat32(20 + i * 16, true), v.getFloat32(24 + i * 16, true), v.getUint16(28 + i * 16, true)]);
      return out;
    });
    const screen = await diag(page, (d, pts) => d.project(pts.map((p) => [p[0], p[1], p[2]])), geo);
    /** clearance is how far a strip's middle is on screen from the nearest light of another strip (0 when not on screen). */
    const clearance = (i) => {
      const s = site.strips[i];
      const p = screen[mid(s)];
      if (!p?.visible) return 0;
      let best = Infinity;
      for (let k = 0; k < geo.length; k++) {
        if (geo[k][3] === i || !screen[k]?.visible) continue;
        best = Math.min(best, Math.hypot(screen[k].x - p.x, screen[k].y - p.y));
      }
      return best;
    };
    return { geo, screen, clearance };
  }

  /** lightAt is a light's position from the light table. */
  async function lightAt(page, i) {
    return page.evaluate(async (i) => {
      const r = await fetch(new URL('geometry', new URL(document.querySelector('meta[name="glowstack-api"]').content, document.baseURI)));
      const v = new DataView(await r.arrayBuffer());
      const o = 16 + i * 16;
      return [v.getFloat32(o, true), v.getFloat32(o + 4, true), v.getFloat32(o + 8, true)];
    }, i);
  }

  /**
   * grayShapes reads a PNG as grayscale, as a person who cannot see color
   * would, and measures the marks in it: each connected patch of ink (its
   * size, brightness, how many bright peaks it has and how thick it is, from
   * its second moments); the solid strokes that stay after the ink is worn
   * one pixel thinner (a tick is one; a one-pixel dash is not); and how far
   * the ink spreads to either side of the strip (an outline's rings).
   */
  async function grayShapes(page, png) {
    return page.evaluate(async (src) => {
      const img = new Image();
      await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = 'data:image/png;base64,' + src; });
      const W = img.width, H = img.height;
      const c = new OffscreenCanvas(W, H);
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, W, H).data;
      const lum = new Float32Array(W * H);
      for (let i = 0; i < W * H; i++) lum[i] = 0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2];
      const INK = 75; // above the house's faces and edges
      const ink = (k) => lum[k] >= INK;
      const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? -1 : y * W + x);
      // Worn one pixel thinner: ink whose four neighbors are ink too.
      const thick = new Uint8Array(W * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const k = at(x, y);
        thick[k] = ink(k) && [at(x + 1, y), at(x - 1, y), at(x, y + 1), at(x, y - 1)].every((n) => n >= 0 && ink(n)) ? 1 : 0;
      }
      const patches = (inside) => {
        const seen = new Uint8Array(W * H);
        const out = [];
        for (let i = 0; i < W * H; i++) {
          if (seen[i] || !inside(i)) continue;
          const stack = [i];
          seen[i] = 1;
          const px = [];
          while (stack.length) {
            const k = stack.pop();
            px.push(k);
            const x = k % W, y = (k - x) / W;
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
              const n = at(x + dx, y + dy);
              if (n >= 0 && !seen[n] && inside(n)) { seen[n] = 1; stack.push(n); }
            }
          }
          let mx = 0, my = 0, top = 0, sum = 0, low = Infinity;
          for (const k of px) { mx += k % W; my += (k - (k % W)) / W; top = Math.max(top, lum[k]); low = Math.min(low, lum[k]); sum += lum[k]; }
          mx /= px.length; my /= px.length;
          let sxx = 0, syy = 0, sxy = 0;
          for (const k of px) { const x = k % W - mx, y = (k - (k % W)) / W - my; sxx += x * x; syy += y * y; sxy += x * y; }
          const n = px.length;
          const tr = (sxx + syy) / n, det = (sxx * syy - sxy * sxy) / (n * n);
          const root = Math.sqrt(Math.max(0, tr * tr / 4 - det));
          const long = Math.sqrt((tr / 2 + root) * 12), thin = Math.sqrt(Math.max(tr / 2 - root, 1 / 12) * 12);
          let peaks = 0;
          for (const k of px) {
            if (lum[k] < low + 40) continue;
            const x = k % W, y = (k - x) / W;
            let isTop = true;
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const m = at(x + dx, y + dy); if (m >= 0 && m !== k && lum[m] > lum[k]) isTop = false; }
            if (isTop) peaks++;
          }
          out.push({ n, top: Math.round(top), mean: Math.round(sum / n), peaks, long: +long.toFixed(1), thin: +thin.toFixed(1) });
        }
        return out;
      };
      const marks = patches(ink).filter((m) => m.n >= 2);
      const bars = patches((k) => thick[k] === 1).filter((m) => m.long >= 8 && m.long / m.thin >= 3);
      // Spread: the ink's distance to either side of its own main line.
      let n = 0, mx = 0, my = 0;
      for (let k = 0; k < W * H; k++) if (ink(k)) { n++; mx += k % W; my += (k - (k % W)) / W; }
      mx /= n || 1; my /= n || 1;
      let sxx = 0, syy = 0, sxy = 0;
      for (let k = 0; k < W * H; k++) if (ink(k)) { const x = k % W - mx, y = (k - (k % W)) / W - my; sxx += x * x; syy += y * y; sxy += x * y; }
      const tr = (sxx + syy) / (n || 1), det = (sxx * syy - sxy * sxy) / ((n || 1) * (n || 1));
      const spread = +Math.sqrt(Math.max(0, tr / 2 - Math.sqrt(Math.max(0, tr * tr / 4 - det)))).toFixed(2);
      const thins = marks.map((m) => m.thin).sort((a, b) => a - b);
      return {
        marks: marks.length, top: Math.max(0, ...marks.map((m) => m.top)), peaks: marks.reduce((t, m) => t + m.peaks, 0),
        thin: thins.length ? thins[Math.floor(thins.length / 2)] : 0, bars: bars.map((b) => b.mean), spread,
      };
    }, png.toString('base64'));
  }

  test('a glowctl push shows within two frames', { skip }, async () => {
    // its own lit house: the push changes what the tests beside it would see on the shared one
    const lit = await startGlowstack(undefined, { fps: SITE_FPS, fakes: true });
    glowctl(lit.url, 'push', 'shed', 'northern-veil');
    const { ctx, page } = await open(lit, PHONE);
    let layer = null;
    try {
      // A working strip that is dark now: the tower's first leg.
      const strip = site.strips.find((s) => s.zone === 'tower' && s.condition === 'working');
      assert.ok(strip, 'a working strip on the tower');
      const probe = mid(strip);
      assert.deepEqual(await diag(page, (d, p) => d.colorAt(p), probe), [0, 0, 0]);
      await diag(page, (d, p) => d.probe(p), probe);
      // Everything up to here came before the push.
      const baseline = (await diag(page, (d) => d.frames())).at(-1)?.seq ?? -1;
      const out = glowctl(lit.url, 'push', strip.place, 'solid', 'color="#ff8000"', 'fade_in=0');
      layer = /pushed layer (\S+):/.exec(out)?.[1] ?? null;
      assert.ok(layer, `glowctl said which layer: ${out}`);
      // When the server put it on, by its own clock, which also stamps every frame.
      const { layers } = JSON.parse(glowctl(lit.url, '--json', 'layers'));
      const created = Date.parse(layers.find((l) => l.id === layer).created) / 1000;
      await page.waitForFunction((p) => Math.max(...window.glowstack.house().colorAt(p)) > 100, probe, { timeout: 10_000 });
      const shows = (f) => f.probe && Math.max(...f.probe) > 100;
      const frames = await diag(page, (d) => d.frames());
      assert.equal(frames.filter((f) => f.seq <= baseline && shows(f)).length, 0, 'not lit before the push');
      // The frames made once the look was on (it may show before glowctl returned): lit in the first or second.
      const since = frames.filter((f) => f.seq > baseline && f.time >= created);
      const first = since.findIndex(shows);
      assert.ok(first >= 0 && first <= 1, `lit in frame ${first + 1} after the look went on: ${JSON.stringify(since.slice(0, 4))}`);
    } finally {
      if (layer) glowctl(lit.url, 'rm', layer);
      await ctx.close();
      await lit.stop();
    }
  });

  test('nothing changes, nothing is drawn: no draws and no animation frame asked for; a frame\'s cost, counted', { skip }, async () => {
    const still = await open(quiet, PHONE);
    const moving = await open(lit, PHONE);
    try {
      await still.page.waitForTimeout(500);
      const a = await stats(still.page);
      await still.page.waitForTimeout(1500);
      const b = await stats(still.page);
      assert.equal(b.renders, a.renders, `drawn ${b.renders - a.renders} times with nothing changing`);
      assert.equal(b.framesApplied, a.framesApplied);
      assert.equal(b.pending, false, 'no animation frame waiting');
      // The cost of a frame on 27,711 lights: colors uploaded once, a few draw calls.
      const m0 = await stats(moving.page);
      await moving.page.waitForTimeout(2000);
      const m1 = await stats(moving.page);
      const frames = m1.framesApplied - m0.framesApplied;
      const renders = m1.renders - m0.renders;
      assert.ok(frames > 0, 'a moving look draws');
      const bytes = (m1.bytesUploaded - m0.bytesUploaded) / frames;
      const points = (m1.pointsUploaded - m0.pointsUploaded) / frames;
      const calls = (m1.drawCallsTotal - m0.drawCallsTotal) / renders;
      assert.equal(points, m1.lights, 'each frame uploads each light once');
      assert.equal(bytes, m1.lights * 3, 'three bytes a light');
      assert.ok(renders <= frames + 2, `at most one draw a frame (${renders} draws for ${frames} frames)`);
      // A draw call per pass and per layer of the model, never per light or per strip.
      assert.ok(calls <= 24, `${calls} draw calls a draw`);
      console.error(`house: a frame on ${m1.lights} lights uploads ${points} points (${bytes} bytes) and draws in ${calls.toFixed(1)} calls; ${frames} frames, ${renders} draws, ${m1.framesSame - m0.framesSame} identical frames not drawn, in 2 s; dots kept one in ${m1.stride}`);
    } finally {
      await still.ctx.close();
      await moving.ctx.close();
    }
  });

  test('tapping where house.project() puts two strips picks each, at 390 px; a hold picks too', { skip }, async () => {
    const { ctx, page } = await open(quiet, PHONE);
    try {
      const canvas = page.locator('canvas[role="img"]');
      const box = await canvas.boundingBox();
      // Strips whose middle is on screen and nearer the tap than any other
      // strip's light, so a tap there can mean only that strip. The whole
      // large site is fitted into 390 px, so strips sit close together.
      const CLEAR = 8;
      const { screen, clearance } = await onScreen(page);
      const candidates = [];
      for (const [i, s] of site.strips.entries()) {
        if (clearance(i) < CLEAR) continue;
        const p = screen[mid(s)];
        candidates.push({ i, x: p.x, y: p.y });
      }
      // Which light is nearest, the front one winning, and a tap against a hold are pick.test.ts's;
      // a tap reaching that pick where project() puts a strip is one path for every strip. Two,
      // far apart, so the pick cannot be a constant.
      assert.ok(candidates.length >= 2, `only ${candidates.length} strips stand clear at 390 px`);
      const ten = [candidates[0], candidates.at(-1)];
      for (const c of ten) {
        await page.touchscreen.tap(box.x + c.x, box.y + c.y);
        const last = await page.waitForFunction((n) => {
          const p = window.glowstack.house().picks();
          return p.length === n ? p.at(-1) : null;
        }, ten.indexOf(c) + 1);
        const got = await last.jsonValue();
        assert.equal(got.strip, c.i, `tapped ${site.strips[c.i].id}, picked ${site.strips[got.strip]?.id}`);
        assert.equal(got.hold, false);
      }
      // Press and hold: the same, on that exact light.
      const c = ten[0];
      await page.mouse.move(box.x + c.x, box.y + c.y);
      await page.mouse.down();
      await page.waitForFunction(() => window.glowstack.house().picks().at(-1)?.hold === true, null, { timeout: 5000 });
      await page.mouse.up();
      const held = await diag(page, (d) => d.picks().at(-1));
      assert.equal(held.strip, c.i);
    } finally {
      await ctx.close();
    }
  });

  test('the canvas has a name, takes its keys, lets Tab go on, and Reset view shows only after the view moved', { skip }, async () => {
    const { ctx, page } = await open(quiet, DESK);
    try {
      const canvas = page.locator('canvas[role="img"]');
      assert.match(await canvas.getAttribute('aria-label'), /^The house, drawn from its lights\. .*Arrow keys turn it/);
      const reset = page.getByRole('button', { name: 'Reset view' });
      assert.equal(await reset.count(), 0, 'no Reset view before the view moved');
      await canvas.focus();
      const before = await stats(page);
      await page.keyboard.press('ArrowRight');
      await reset.waitFor();
      // Drawn at the next animation frame.
      await page.waitForFunction((n) => window.glowstack.house().stats().renders > n, before.renders, { timeout: 5000 });
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'BUTTON', 'Tab goes on from the canvas');
      await reset.click();
      await page.waitForFunction(() => ![...document.querySelectorAll('button')].some((b) => b.textContent === 'Reset view'));
      // A drag moves it too.
      const box = await canvas.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2, { steps: 5 });
      await page.mouse.up();
      await reset.waitFor();
    } finally {
      await ctx.close();
    }
  });

  test('the server stopped: the house freezes and grays and the bar says so; started again, it recovers without a reload', { skip }, async () => {
    let gs = await startGlowstack(undefined, { fps: SITE_FPS });
    const addr = new URL(gs.url).host;
    glowctl(gs.url, 'push', 'everything', 'solid', 'color="#ff8000"', 'fade_in=0');
    const ctx = await browser.newContext(PHONE);
    const page = await ctx.newPage();
    try {
      await page.goto(`${gs.url}/v2/`);
      await page.waitForFunction(() => window.glowstack.house()?.state === 'drawn' && window.glowstack.house().key().includes('lit'), null, { timeout: 30_000 });
      await page.evaluate(() => { window.__sameDocument = true; });
      const { clearance } = await onScreen(page);
      const strip = site.strips.reduce((best, s, i) => (s.condition === 'working' && (!best || clearance(i) > clearance(site.strips.indexOf(best))) ? s : best), null);
      const [p] = await diag(page, (d, a) => d.project([a]), await lightAt(page, mid(strip)));
      const box = await page.locator('canvas[role="img"]').boundingBox();
      const sample = async () => {
        const png = await page.screenshot({ clip: { x: box.x + p.x - 4, y: box.y + p.y - 4, width: 8, height: 8 } });
        return page.evaluate(async (src) => {
          const img = new Image();
          await new Promise((ok) => { img.onload = ok; img.src = 'data:image/png;base64,' + src; });
          const c = new OffscreenCanvas(img.width, img.height);
          const g = c.getContext('2d');
          g.drawImage(img, 0, 0);
          const d = g.getImageData(0, 0, img.width, img.height).data;
          let best = [0, 0, 0];
          for (let k = 0; k < d.length; k += 4) if (d[k] + d[k + 1] + d[k + 2] > best[0] + best[1] + best[2]) best = [d[k], d[k + 1], d[k + 2]];
          return best;
        }, png.toString('base64'));
      };
      const warm = await sample();
      assert.ok(warm[0] - warm[2] > 60, `lit in its color: ${warm}`);
      await gs.stop();
      await page.locator('section[data-link="lost"]').waitFor({ timeout: 15_000 });
      await page.getByText('Reconnecting to Glowstack…').waitFor();
      const s0 = await stats(page);
      const gray = await sample();
      assert.ok(Math.max(...gray) - Math.min(...gray) <= 12, `gray while lost: ${gray}`);
      assert.match(await page.locator('canvas[role="img"]').getAttribute('aria-label'), /As it looked at \d{1,2}:\d\d [ap]m\./);
      gs = await startGlowstack(undefined, { fps: SITE_FPS, addr });
      glowctl(gs.url, 'push', 'everything', 'solid', 'color="#ff8000"', 'fade_in=0');
      await page.locator('section[data-link="live"]').waitFor({ timeout: 30_000 });
      await page.waitForFunction(() => window.glowstack.house().stats().framesApplied > 0 && window.glowstack.house().key().includes('lit'), null, { timeout: 15_000 });
      assert.equal(await page.evaluate(() => window.__sameDocument), true, 'no reload');
      assert.ok((await stats(page)).renders > s0.renders, 'drawn again');
      const back = await sample();
      assert.ok(back[0] - back[2] > 60, `in color again: ${back}`);
      assert.equal(await page.getByText('Reconnecting to Glowstack…').count(), 0);
    } finally {
      await ctx.close();
      await gs.stop();
    }
  });

  test('examples/fictional, with a plan and no model, draws flat with the same renderer', { skip }, async () => {
    const gs = await startGlowstack(join(ROOT, 'examples/fictional'), { fps: SITE_FPS });
    try {
      glowctl(gs.url, 'push', 'everything', 'solid', 'color="#ff8000"', 'fade_in=0');
      for (const opts of [PHONE, DESK]) {
        const { ctx, page } = await open(gs, opts);
        try {
          assert.equal(await diag(page, (d) => d.state), 'drawn');
          assert.equal(await diag(page, (d) => d.scene()), 'plan');
          await page.waitForFunction(() => window.glowstack.house().key().includes('lit'), null, { timeout: 10_000 });
          assert.equal(await page.locator('canvas[role="img"]').isVisible(), true);
        } finally {
          await ctx.close();
        }
      }
    } finally {
      await gs.stop();
    }
  });

  test('under reduced motion the house redraws slowly', { skip }, async () => {
    // The page's time is the test's (Playwright's clock); the server's frames come as they come.
    const { ctx, page } = await open(lit, { ...PHONE, reducedMotion: 'reduce' }, '', { clock: true });
    try {
      await stopClock(page);
      // frames arrive while the page's time stands still: none is drawn but the one on its timer
      const a = await stats(page);
      await page.waitForFunction((n) => window.glowstack.house().stats().framesIn >= n, a.framesIn + 10);
      const b = await stats(page);
      assert.ok(b.framesApplied - a.framesApplied <= 1, `held while no time passed (${b.framesApplied - a.framesApplied} of ${b.framesIn - a.framesIn} drawn)`);
      // then half a second of the page's time at a time: one frame drawn each, the newest
      for (let i = 0; i < 4; i++) {
        const before = await stats(page);
        await page.waitForFunction((n) => window.glowstack.house().stats().framesIn >= n, before.framesIn + 2);
        await page.clock.runFor(500);
        const after = await stats(page);
        assert.ok(after.framesApplied - before.framesApplied <= 1, `at most one drawn in 500 ms (${after.framesApplied - before.framesApplied} of ${after.framesIn - before.framesIn})`);
        assert.ok(after.framesApplied - before.framesApplied >= 1, 'and the newest held is drawn: the slow frames keep coming');
      }
    } finally {
      await ctx.close();
    }
  });

  /**
   * surfaces counts the canvas's pixels in exactly the roof and wall tokens
   * (read from the page's computed style): the building's filled surfaces,
   * which nothing else on the canvas is drawn in.
   */
  async function surfaces(page) {
    const png = (await page.locator('canvas[role="img"]').screenshot()).toString('base64');
    return page.evaluate(async (src) => {
      const hex = (name) => getComputedStyle(document.querySelector('canvas[role="img"]')).getPropertyValue(name).trim();
      const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
      const [top, side] = [rgb(hex('--house-top')), rgb(hex('--house-side'))];
      const img = new Image();
      await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = 'data:image/png;base64,' + src; });
      const c = new OffscreenCanvas(img.width, img.height);
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, img.width, img.height).data;
      const is = (k, t) => d[k] === t[0] && d[k + 1] === t[1] && d[k + 2] === t[2];
      let roofs = 0, walls = 0;
      for (let k = 0; k < d.length; k += 4) { if (is(k, top)) roofs++; else if (is(k, side)) walls++; }
      return { roofs, walls };
    }, png);
  }

  /** settled waits until the picture has drawn and asks for nothing more. */
  const settled = (page) => page.waitForFunction(() => {
    const s = window.glowstack.house()?.stats();
    return s && s.renders > 0 && !s.pending;
  });

  test('a dark first load draws the building\'s surfaces, with no frame and no touch (review 1, M4)', { skip }, async () => {
    for (const opts of [PHONE, DESK]) {
      const { ctx, page } = await open(quiet, opts);
      try {
        await settled(page);
        const s = await surfaces(page);
        assert.ok(s.roofs > 500 && s.walls > 50, `${opts.viewport.width} px: roofs ${s.roofs}, walls ${s.walls} pixels`);
        // The canvas's drawing buffer is the size it is shown at.
        const size = await page.evaluate(() => { const c = document.querySelector('canvas[role="img"]'); return [c.width, c.height, Math.round(c.clientWidth * devicePixelRatio), Math.round(c.clientHeight * devicePixelRatio)]; });
        assert.deepEqual(size.slice(0, 2), size.slice(2), 'drawing buffer and display size');
      } finally {
        await ctx.close();
      }
    }
  });

  test('a picture that is not changing is drawn again when its WebGL context is lost and restored (review 1, M1)', { skip }, async () => {
    const { ctx, page } = await open(quiet, PHONE);
    try {
      await settled(page);
      const before = await surfaces(page);
      assert.ok(before.roofs > 500, `drawn before: ${JSON.stringify(before)}`);
      const r0 = (await stats(page)).renders;
      await page.evaluate(async () => {
        const c = document.querySelector('canvas[role="img"]');
        const ext = (c.getContext('webgl2') ?? c.getContext('webgl')).getExtension('WEBGL_lose_context');
        const lost = new Promise((ok) => c.addEventListener('webglcontextlost', ok, { once: true }));
        ext.loseContext();
        await lost;
        // Restoring is allowed only once the loss has been dispatched and taken.
        await new Promise((ok) => setTimeout(ok, 50));
        const back = new Promise((ok) => c.addEventListener('webglcontextrestored', ok, { once: true }));
        ext.restoreContext();
        await back;
      });
      await page.waitForFunction((n) => {
        const s = window.glowstack.house().stats();
        return s.restores === 1 && s.renders > n && !s.pending;
      }, r0, { timeout: 10_000 });
      const after = await surfaces(page);
      assert.ok(after.roofs >= before.roofs * 0.9 && after.walls >= before.walls * 0.9, `after the restore: ${JSON.stringify(after)}, before ${JSON.stringify(before)}`);
    } finally {
      await ctx.close();
    }
  });

  test('reloaded, then restarted at generation 0: the new server\'s frames are drawn, without reloading the page (review 1, M2)', { skip }, async () => {
    let gs = await startGlowstack(undefined, { fps: SITE_FPS });
    const addr = new URL(gs.url).host;
    const ctx = await browser.newContext(PHONE);
    const page = await ctx.newPage();
    try {
      await page.goto(`${gs.url}/v2/`);
      await page.waitForFunction(() => window.glowstack.house()?.state === 'drawn', null, { timeout: 30_000 });
      await page.evaluate(() => { window.__sameDocument = true; });
      const isSite = (r) => /\/api\/ui\/v1\/site(\?|$)/.test(r.url());
      // The reload: generation 1, and the site document fetched again.
      const reloaded = page.waitForRequest(isSite, { timeout: 15_000 });
      glowctl(gs.url, 'reload');
      await reloaded;
      await gs.stop();
      await page.locator('section[data-link="lost"]').waitFor({ timeout: 15_000 });
      // The restart: generation 0 again, a new boot.
      const refetched = page.waitForRequest(isSite, { timeout: 30_000 });
      gs = await startGlowstack(undefined, { fps: SITE_FPS, addr });
      const strip = site.strips.find((s) => s.zone === 'shed' && s.condition === 'working');
      glowctl(gs.url, 'push', 'shed', 'solid', 'color="#ff8000"', 'fade_in=0');
      await page.locator('section[data-link="live"]').waitFor({ timeout: 30_000 });
      await page.waitForFunction((p) => Math.max(...(window.glowstack.house().colorAt(p) ?? [0])) > 100, mid(strip), { timeout: 15_000 });
      assert.ok((await stats(page)).framesApplied > 0, 'the new server\'s frames are drawn');
      await refetched; // the site document, from the restarted server
      assert.equal(await page.evaluate(() => window.__sameDocument), true, 'no reload');
    } finally {
      await ctx.close();
      await gs.stop();
    }
  });

  test('the list of places shown when the picture failed to load gives way to the picture after a reload (review 1, M3)', { skip }, async () => {
    const gs = await startGlowstack(undefined, { fps: SITE_FPS });
    const ctx = await browser.newContext(PHONE);
    const page = await ctx.newPage();
    try {
      let failed = 0;
      await page.route(/\/api\/ui\/v1\/geometry/, (route) => { failed++; return route.fulfill({ status: 503, body: 'down for the test' }); });
      await page.goto(`${gs.url}/v2/`);
      await page.waitForFunction(() => window.glowstack.house()?.state === 'fallback', null, { timeout: 30_000 });
      assert.ok(failed >= 1);
      assert.equal(await page.locator('[data-house-fallback]').isVisible(), true);
      await page.unroute(/\/api\/ui\/v1\/geometry/);
      glowctl(gs.url, 'reload');
      await page.waitForFunction(() => window.glowstack.house()?.state === 'drawn', null, { timeout: 30_000 });
      await settled(page);
      const size = await page.evaluate(() => { const c = document.querySelector('canvas[role="img"]'); return [c.width, c.height, Math.round(c.clientWidth * devicePixelRatio), Math.round(c.clientHeight * devicePixelRatio)]; });
      assert.deepEqual(size.slice(0, 2), size.slice(2), 'the canvas on screen is the one drawn into');
      const s = await surfaces(page);
      assert.ok(s.roofs > 500, `the picture is on screen: ${JSON.stringify(s)}`);
      assert.equal(await page.locator('[data-house-fallback]').count(), 0);
    } finally {
      await ctx.close();
      await gs.stop();
    }
  });

  // Review 2, R2-M1: every result the picture waits for while it loads was
  // asked for at one generation of one running server, and is dropped if
  // either has moved when it arrives. The walk holds each request of the
  // loading path in turn (the site document, the light table, the scene;
  // on a plan site the drawing), lands a reload (a new generation) or a
  // restart (a new boot, the generation back at 0) while it is held, then
  // lets the old answer through: the picture must load the current site and
  // draw the live frames, without the page being reloaded.
  const WALK = [
    ['site', 'reload'], ['site', 'restart'],
    // The site document asked for by a reload (generation 1), with a second
    // reload, or a restart back to generation 0, landing while it is held.
    ['site', 'reload', undefined, 'reloaded'], ['site', 'restart', undefined, 'reloaded'],
    ['geometry', 'reload'], ['geometry', 'restart'],
    // The scene (a model, or a plan's drawing) is fetched as the light table is, through the
    // same keep() and fetchBytes() of api/site.ts, which turn a 409 into GenChanged alike; what
    // comes late is the same load's, dropped by loads.ts's decide (loads.test.ts). The light
    // table's two walk that path.
  ];
  for (const [step, change, siteDir, first] of WALK) {
    const what = step === 'scene' && siteDir ? 'plan drawing' : first ? 'site a reload asked for' : step;
    test(`a ${change} while the ${what} is on its way: the late answer is dropped and the live frames are drawn (review 2, R2-M1)`, { skip }, async () => {
      const where = siteDir ? join(ROOT, siteDir) : undefined;
      let gs = await startGlowstack(where, { fps: SITE_FPS });
      const addr = new URL(gs.url).host;
      const ctx = await browser.newContext(PHONE);
      const page = await ctx.newPage();
      try {
        const pattern = new RegExp(`/api/ui/v1/${step}(\\?|$)`);
        let held = null;
        let holding = !first;
        let caught;
        const isCaught = new Promise((ok) => { caught = ok; });
        await page.route(pattern, async (route) => {
          if (held || !holding) return route.continue();
          // The first is answered now by the server, and handed to the page only later.
          held = { route, response: await route.fetch() };
          caught();
        });
        await page.goto(`${gs.url}/v2/`);
        if (first) {
          await page.waitForFunction(() => window.glowstack.house()?.state === 'drawn', null, { timeout: 30_000 });
          holding = true;
          glowctl(gs.url, 'reload');
        }
        await isCaught;
        await page.locator('section[data-link="live"]').waitFor({ timeout: 30_000 });
        await page.evaluate(() => { window.__sameDocument = true; });
        if (change === 'reload') {
          const next = page.waitForRequest((r) => /\/api\/ui\/v1\/site(\?|$)/.test(r.url()), { timeout: 15_000 });
          glowctl(gs.url, 'reload');
          await next; // the page has the new generation and asks for its site
        } else {
          await gs.stop();
          await page.locator('section[data-link="lost"]').waitFor({ timeout: 15_000 });
          gs = await startGlowstack(where, { fps: SITE_FPS, addr });
          await page.locator('section[data-link="live"]').waitFor({ timeout: 30_000 });
        }
        await held.route.fulfill({ response: held.response });
        const target = siteDir ? 'everything' : 'shed';
        glowctl(gs.url, 'push', target, 'solid', 'color="#ff8000"', 'fade_in=0');
        const s = await (await fetch(gs.url + '/api/ui/v1/site')).json();
        const strip = s.strips.find((x) => x.condition === 'working' && (siteDir || x.zone === 'shed'));
        await page.waitForFunction((p) => {
          const d = window.glowstack.house();
          return d?.state === 'drawn' && Math.max(...(d.colorAt(p) ?? [0])) > 100;
        }, mid(strip), { timeout: 20_000 });
        assert.ok((await stats(page)).framesApplied > 0, 'live frames drawn');
        assert.equal(await page.evaluate(() => window.__sameDocument), true, 'no reload');
      } finally {
        await ctx.close();
        await gs.stop();
      }
    });
  }

  // Review 2, R2-S1: setSite builds its model on the side and only the
  // newest call puts it in the scene; one overtaken, or one finishing after
  // dispose, leaves nothing behind. Driven through the built renderer module
  // on canvases of its own, with the large site's own files.
  test('two setSite calls at once leave one model in the scene; a setSite finishing after dispose leaves nothing (review 2, R2-S1)', { skip }, async () => {
    const { ctx, page } = await open(quiet, DESK);
    try {
      await settled(page);
      const r = await page.evaluate(async () => {
        const chunk = (name) => performance.getEntriesByType('resource').map((e) => e.name).find((n) => new RegExp(`/assets/${name}-[\\w-]+\\.js$`).test(n));
        const house = await import(chunk('house'));
        const { parseGeometry } = await import(chunk('geometry'));
        const api = new URL(document.querySelector('meta[name="glowstack-api"]').content, document.baseURI);
        const site = await (await fetch(new URL('site', api))).json();
        const bytes = await (await fetch(new URL('geometry', api))).arrayBuffer();
        const glb = await (await fetch(new URL('scene', api))).arrayBuffer();
        const info = { strips: site.strips, places: site.places, cameras: site.cameras, layers: site.scene.layers };
        const canvas = () => {
          const c = document.createElement('canvas');
          c.style.cssText = 'position:fixed;left:0;top:0;width:400px;height:300px';
          document.body.append(c);
          return c;
        };
        const drawn = (h) => new Promise((ok) => {
          const check = () => (h.stats().renders > 0 && !h.stats().pending ? ok(h.stats()) : requestAnimationFrame(check));
          requestAnimationFrame(check);
        });
        const one = house.createHouse(canvas(), { tolerance: 8 });
        await one.setSite(parseGeometry(bytes), { kind: 'model', glb }, info);
        const single = (await drawn(one)).drawCalls;
        const two = house.createHouse(canvas(), { tolerance: 8 });
        await Promise.all([
          two.setSite(parseGeometry(bytes), { kind: 'model', glb: glb.slice(0) }, info),
          two.setSite(parseGeometry(bytes), { kind: 'model', glb: glb.slice(0) }, info),
        ]);
        const overlapped = (await drawn(two)).drawCalls;
        const three = house.createHouse(canvas(), { tolerance: 8 });
        const late = three.setSite(parseGeometry(bytes), { kind: 'model', glb: glb.slice(0) }, info);
        three.dispose();
        let error = null;
        await late.catch((e) => { error = String(e); });
        await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
        const after = three.stats();
        one.dispose();
        two.dispose();
        return { single, overlapped, error, renders: after.renders, lights: after.lights };
      });
      assert.ok(r.single > 0);
      assert.equal(r.overlapped, r.single, `draw calls with two overlapping calls ${r.overlapped}, with one ${r.single}`);
      assert.equal(r.error, null, 'a setSite finishing after dispose throws nothing');
      assert.deepEqual([r.renders, r.lights], [0, 0], 'and draws nothing, set nothing up');
    } finally {
      await ctx.close();
    }
  });

  // Review 3, R3-M1: a load that failed fetches the places for its list;
  // a reload (or a restart) lands while that is on its way, the newer load
  // draws the picture and its frames; the old list must not replace it when
  // it finally arrives. (The rule itself is app/loads.ts, checked over every
  // order of outcomes in loads.test.ts.)
  // A failed load's late list is an old token's outcome, dropped by decide whatever moved
  // (loads.test.ts); a reload shows it. A restart's own path is the walk's (above).
  for (const change of ['reload']) {
    test(`a failed load's late list does not replace the newer picture, across a ${change} (review 3, R3-M1)`, { skip }, async () => {
      let gs = await startGlowstack(undefined, { fps: SITE_FPS });
      const addr = new URL(gs.url).host;
      const ctx = await browser.newContext(PHONE);
      const page = await ctx.newPage();
      try {
        let seen = 0;
        let held = null;
        let caught;
        const isCaught = new Promise((ok) => { caught = ok; });
        await page.route(/\/api\/ui\/v1\/site(\?|$)/, async (route) => {
          seen++;
          if (seen === 1) return route.fulfill({ status: 503, body: 'down for the test' }); // the load fails
          if (seen === 2) { // the failed load's own fetch of the places: answered now, handed over later
            held = { route, response: await route.fetch() };
            caught();
            return;
          }
          return route.continue();
        });
        await page.goto(`${gs.url}/v2/`);
        await isCaught;
        await page.evaluate(() => { window.__sameDocument = true; });
        if (change === 'reload') glowctl(gs.url, 'reload');
        else {
          await gs.stop();
          await page.locator('section[data-link="lost"]').waitFor({ timeout: 15_000 });
          gs = await startGlowstack(undefined, { fps: SITE_FPS, addr });
        }
        await page.waitForFunction(() => window.glowstack.house()?.state === 'drawn', null, { timeout: 30_000 });
        glowctl(gs.url, 'push', 'shed', 'solid', 'color="#ff8000"', 'fade_in=0');
        const strip = site.strips.find((s) => s.zone === 'shed' && s.condition === 'working');
        const lit = (p) => Math.max(...(window.glowstack.house().colorAt(p) ?? [0])) > 100;
        await page.waitForFunction(lit, mid(strip), { timeout: 20_000 });
        await held.route.fulfill({ response: held.response });
        // The old answer lands; give it time to do whatever it would.
        await page.waitForTimeout(500);
        await settled(page);
        assert.equal(await diag(page, (d) => d.state), 'drawn', 'still the picture');
        assert.equal(await page.locator('canvas[role="img"]').isVisible(), true);
        assert.equal(await page.locator('[data-house-fallback]').count(), 0, 'no list');
        const before = (await stats(page)).framesApplied;
        glowctl(gs.url, 'push', 'tower', 'solid', 'color="#ff8000"', 'fade_in=0');
        await page.waitForFunction((n) => window.glowstack.house().stats().framesApplied > n, before, { timeout: 15_000 });
        assert.equal(await page.evaluate(() => window.__sameDocument), true, 'no reload');
      } finally {
        await ctx.close();
        await gs.stop();
      }
    });
  }

  // Review 4, R4-M1: a model parse that finishes after a newer load has
  // started must not change the picture. The served renderer is given a
  // gate right after GLTFLoader's parse (its result unchanged), so the
  // parse of one load can be held while a newer one starts.
  async function gateParses(page) {
    await page.route(/\/assets\/house-[\w-]+\.js$/, async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace(/await new ([\w$]+)\(\)\.parseAsync\(([^)]*)\)/, (_, cls, args) =>
        `await (async () => { const r = await new ${cls}().parseAsync(${args}); await (window.__parseGate ? window.__parseGate() : 0); return r; })()`);
      assert.match(body, /__parseGate/, 'the parse is gated');
      await route.fulfill({ response: res, body });
    });
  }

  // A parse finishing late is an old token's prepared outcome, released by decide whatever moved,
  // whatever the newer load comes to (loads.test.ts, every end of each load): one shows it.
  for (const [change, newer] of [['reload', 'succeeds']]) {
    test(`a parse finishing after a newer load started (a ${change}) changes nothing on screen; the newer load ${newer} (review 4, R4-M1)`, { skip }, async () => {
      let gs = await startGlowstack(undefined, { fps: SITE_FPS });
      const addr = new URL(gs.url).host;
      const ctx = await browser.newContext(PHONE);
      const page = await ctx.newPage();
      try {
        await gateParses(page);
        await page.goto(`${gs.url}/v2/`);
        await page.waitForFunction(() => window.glowstack.house()?.state === 'drawn', null, { timeout: 30_000 });
        glowctl(gs.url, 'push', 'shed', 'solid', 'color="#ff8000"', 'fade_in=0');
        const strip = site.strips.find((s) => s.zone === 'shed' && s.condition === 'working');
        const p = mid(strip);
        await page.waitForFunction((p) => Math.max(...window.glowstack.house().colorAt(p)) > 100, p, { timeout: 15_000 });
        await settled(page);
        // The next parse waits at the gate until released.
        await page.evaluate(() => {
          window.__parsed = new Promise((ok) => { window.__parsedOk = ok; });
          window.__parseGate = () => { window.__parseGate = null; window.__parsedOk(); return new Promise((ok) => { window.__releaseParse = ok; }); };
        });
        glowctl(gs.url, 'reload'); // load A: generation 1, its model now parsing
        await page.evaluate(() => window.__parsed);
        // Load B: its site held (or refused), so it is still on its way when A's parse finishes.
        let heldB = null;
        let caughtB;
        const isCaughtB = new Promise((ok) => { caughtB = ok; });
        await page.route(/\/api\/ui\/v1\/site\?gen=/, async (route) => {
          if (heldB) return route.continue();
          heldB = { route, response: newer === 'fails' ? null : await route.fetch() };
          caughtB();
        });
        if (change === 'reload') glowctl(gs.url, 'reload');
        else {
          await gs.stop();
          await page.locator('section[data-link="lost"]').waitFor({ timeout: 15_000 });
          gs = await startGlowstack(undefined, { fps: SITE_FPS, addr });
          await page.locator('section[data-link="live"]').waitFor({ timeout: 30_000 });
        }
        await isCaughtB;
        await settled(page);
        const before = await diag(page, (d, p) => ({ color: d.colorAt(p), key: d.key(), renders: d.stats().renders, state: d.state }), p);
        const shotBefore = await surfaces(page);
        // A's parse finishes now: it must change nothing on screen.
        await page.evaluate(() => window.__releaseParse());
        await page.waitForTimeout(300);
        await settled(page);
        const after = await diag(page, (d, p) => ({ color: d.colorAt(p), key: d.key(), renders: d.stats().renders, state: d.state }), p);
        assert.deepEqual(after, before, 'the older load\'s parse changed what is drawn');
        assert.deepEqual(await surfaces(page), shotBefore, 'the pixels changed');
        // Then B: drawn, and its frames taken; or, refused, the list.
        if (newer === 'fails') {
          await heldB.route.fulfill({ status: 503, body: 'down for the test' });
          await page.waitForFunction(() => window.glowstack.house()?.state === 'fallback', null, { timeout: 15_000 });
        } else {
          await heldB.route.fulfill({ response: heldB.response });
          await page.waitForFunction(() => window.glowstack.house()?.state === 'drawn' && window.glowstack.house().stats().renders > 0, null, { timeout: 15_000 });
          glowctl(gs.url, 'push', 'tower', 'solid', 'color="#ff8000"', 'fade_in=0');
          const tower = site.strips.find((s) => s.zone === 'tower' && s.condition === 'working');
          await page.waitForFunction((t) => Math.max(...(window.glowstack.house().colorAt(t) ?? [0])) > 100, mid(tower), { timeout: 20_000 });
        }
      } finally {
        await ctx.close();
        await gs.stop();
      }
    });
  }

  // Review 5, R5-M1: under reduced motion a frame can be held back and
  // drawn later. Whether it may still be drawn is asked when it is drawn:
  // once a newer load has started, or another site is in, it is dropped.
  test('a frame held back under reduced motion is not drawn once a newer load has started (review 5, R5-M1)', { skip }, async () => {
    const gs = await startGlowstack(undefined, { fps: SITE_FPS });
    const ctx = await browser.newContext({ ...PHONE, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    try {
      await page.goto(`${gs.url}/v2/`);
      await page.waitForFunction(() => window.glowstack.house()?.state === 'drawn', null, { timeout: 30_000 });
      glowctl(gs.url, 'push', 'shed', 'northern-veil');
      // Frames now arrive faster than they are drawn: some are held back.
      await page.waitForFunction(() => window.glowstack.house().stats().framesHeld > 0, null, { timeout: 15_000 });
      let held = null;
      let caught;
      const isCaught = new Promise((ok) => { caught = ok; });
      await page.route(/\/api\/ui\/v1\/site\?gen=/, async (route) => {
        if (held) return route.continue();
        held = { route, response: await route.fetch() };
        caught();
      });
      glowctl(gs.url, 'reload');
      await isCaught; // the newer load has started: the picture takes no frames
      const read = () => page.evaluate(() => {
        const d = window.glowstack.house();
        const s = d.stats();
        const colors = [];
        for (let i = 0; i < 6354; i += 97) colors.push(d.colorAt(i));
        return { applied: s.framesApplied, bytes: s.bytesUploaded, colors };
      });
      const before = await read();
      // Longer than the reduced-motion wait (500 ms): a held frame's timer has run.
      await page.waitForTimeout(700);
      const after = await read();
      assert.deepEqual(after, before, 'a frame queued before the newer load started was drawn');
      await held.route.fulfill({ response: held.response });
      await page.waitForFunction(() => window.glowstack.house().stats().framesApplied > 0, null, { timeout: 20_000 });
    } finally {
      await ctx.close();
      await gs.stop();
    }
  });

  test('the renderer drops a held frame when another site is committed, or when its check says no (review 5, R5-M1)', { skip }, async () => {
    const { ctx, page } = await open(quiet, DESK);
    try {
      await settled(page);
      const r = await page.evaluate(async () => {
        const chunk = (name) => performance.getEntriesByType('resource').map((e) => e.name).find((n) => new RegExp(`/assets/${name}-[\\w-]+\\.js$`).test(n));
        const house = await import(chunk('house'));
        const { parseGeometry } = await import(chunk('geometry'));
        const api = new URL(document.querySelector('meta[name="glowstack-api"]').content, document.baseURI);
        const site = await (await fetch(new URL('site', api))).json();
        const bytes = await (await fetch(new URL('geometry', api))).arrayBuffer();
        const glb = await (await fetch(new URL('scene', api))).arrayBuffer();
        const info = { strips: site.strips, places: site.places, cameras: site.cameras, layers: site.scene.layers };
        const n = site.lights;
        const frame = (v) => new Uint8Array(n * 3).fill(v);
        const ranges = [[0, n - 1]];
        const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
        const make = async () => {
          const c = document.createElement('canvas');
          c.style.cssText = 'position:fixed;left:0;top:0;width:400px;height:300px';
          document.body.append(c);
          const h = house.createHouse(c, { tolerance: 8, reducedMotion: true });
          await h.setSite(parseGeometry(bytes), { kind: 'model', glb: glb.slice(0) }, info);
          return h;
        };
        // A newer site committed while a frame is held: the frame is not drawn into it.
        const a = await make();
        a.setFrame(frame(200), ranges); // drawn now
        a.setFrame(frame(90), ranges); // held back for 500 ms
        const held1 = a.stats().framesApplied;
        a.commit(await a.prepare(parseGeometry(bytes), { kind: 'model', glb: glb.slice(0) }, info));
        await wait(700);
        const commitCase = { applied: a.stats().framesApplied - held1, color: a.colorAt(0) };
        // A held frame whose check says no when its time comes is dropped.
        const b = await make();
        let ok = true;
        b.setFrame(frame(200), ranges, () => ok);
        b.setFrame(frame(90), ranges, () => ok);
        const held2 = b.stats().framesApplied;
        ok = false;
        await wait(700);
        const checkCase = { applied: b.stats().framesApplied - held2, color: b.colorAt(0) };
        // And when it says yes, it is drawn, at the slow rate.
        const c = await make();
        c.setFrame(frame(200), ranges, () => true);
        c.setFrame(frame(90), ranges, () => true);
        await wait(700);
        const drawnCase = { color: c.colorAt(0) };
        a.dispose(); b.dispose(); c.dispose();
        return { commitCase, checkCase, drawnCase };
      });
      assert.deepEqual(r.commitCase, { applied: 0, color: [0, 0, 0] }, 'held frame drawn into the newer site');
      assert.deepEqual(r.checkCase, { applied: 0, color: [200, 200, 200] }, 'held frame drawn though its check said no');
      assert.deepEqual(r.drawnCase, { color: [90, 90, 90] }, 'a held frame whose check says yes is drawn');
    } finally {
      await ctx.close();
    }
  });
});
