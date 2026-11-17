// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The house renderer (slice F4b), in the default GL mode (the GPU;
// launch.mjs): what only a real WebGL context, real layout and a real
// screenshot show. Two sessions, each one page: the lit house at a desk
// (it draws and names its renderer, the canvas's name and a key reaching
// it, Reset view once the view moved, the states told apart in grayscale)
// and the quiet house on a phone, a dark first load (the building's
// surfaces with no frame, its drawing buffer its size, Tonight's links),
// taps where house.project() puts strips, reduced motion handed to the
// renderer as it changes, the picture drawn again after a lost context,
// the buffer still its size at a desk's width, and back on the phone,
// Tonight with twelve looks put on from elsewhere, then five, two and
// none (the deleted Tonight cases; folds). Fresh loads where the
// load is the point: no WebGL (the list instead), the flat plan of
// examples/fictional, and the list given way to the picture after a
// reload (review 1, M3). What the renderer does with its frames, its
// draw calls, its lifecycle and its keys is drawing.test.ts's, in Node;
// which load is drawn is loads.test.ts's and site.test.ts's; a push in two
// frames is internal/uiapi's (TestAPushShowsInTheNextFrameOrTheOneAfter).
//
// Reading the picture goes through window.glowstack.house() (read only:
// app/houseDiag.ts) and screenshots, never by changing the house.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, SITE_FPS, busy, chrome, glowctlBin, playwright, routed, startGlowstack, goto, leave, within } from './harness.mjs';
import { BUILT } from './sweep/app.mjs';

// A device that will not make the lights' layers at the drawing buffer's size (checkFramebufferStatus incomplete, as
// house.ts's draw finds it, for a framebuffer as wide as the buffer: three.js sets the viewport to the target's size
// as it binds it), and makes them at half: the one way of drawing the lights that is left besides the layer at full size.
function halfLayer() {
  const was = WebGL2RenderingContext.prototype.checkFramebufferStatus;
  WebGL2RenderingContext.prototype.checkFramebufferStatus = function (t) {
    return this.getParameter(this.VIEWPORT)[2] >= this.drawingBufferWidth ? 0 : was.call(this, t);
  };
}

/**
 * readDense reads one view of a dense strip in every frame (FX12, in the page: it decodes the shots). Its argument: the
 * shots by frame (solid, dark, half, quarter, rgb, two, rainbow), each { png, css, pts, colors }, the strip's lights
 * projected and their colors as drawn; and C, the one color. About each light, within a CSS px, each pixel:
 * - all lit: how far it is off the strip's color laid over the sky, and at what share (no hole);
 * - half and a quarter lit: the strip's color or an off light's, each at some strength over the sky, or neither (a
 *   blend of the two); and of the strip's core pixels (all lit, its color at nine tenths or more, clear of its ends,
 *   about lights a device pixel apart or closer), each the all-lit picture's pixel or the all-dark one's (never a
 *   dimmer color in between), and how many lit;
 * - red, green and blue, red and green, a rainbow: where all lit it is the strip's color at half or more, the color laid
 *   over the sky there, worked back from that share, against the colors of the lights within a mark's reach.
 */
function readDense({ shots, C }) {
  return (async () => {
    const decode = async ({ png }) => {
      const img = new Image();
      await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = 'data:image/png;base64,' + png; });
      const oc = new OffscreenCanvas(img.width, img.height);
      const g = oc.getContext('2d');
      g.drawImage(img, 0, 0);
      return { w: img.width, h: img.height, px: g.getImageData(0, 0, img.width, img.height).data };
    };
    const names = Object.keys(shots);
    const im = Object.fromEntries(await Promise.all(names.map(async (f) => [f, await decode(shots[f])])));
    const S = im.solid, W = S.w, H = S.h;
    const pts = shots.solid.pts;
    const k = W / shots.solid.css;
    const px = (f, q) => [im[f].px[q], im[f].px[q + 1], im[f].px[q + 2]];
    const B = px('solid', 0);
    const D = C.map((c, j) => c - B[j]), DD = D.reduce((a, v) => a + v * v, 0);
    const shareOf = (c) => Math.min(1, Math.max(0, c.reduce((s, v, j) => s + (v - B[j]) * D[j], 0) / DD));
    const offOf = (c, a) => Math.max(...c.map((v, j) => Math.abs(v - (B[j] + a * D[j]))));
    // How far a pixel is from the line from the sky to a color (that color at some strength over the sky).
    const lineOff = (c, to) => {
      const E = to.map((v, j) => v - B[j]), EE = E.reduce((a, v) => a + v * v, 0) || 1;
      const a = Math.min(1, Math.max(0, c.reduce((s, v, j) => s + (v - B[j]) * E[j], 0) / EE));
      return Math.max(...c.map((v, j) => Math.abs(v - (B[j] + a * E[j]))));
    };
    // An off light's color: the all-dark picture's strongest color at the lights' own pixels (farthest from the sky,
    // the most of an off light's mark there is: a layer at half size draws an off line's pixels at more strengths).
    const counts = new Map();
    for (const p of shots.dark.pts) {
      if (!p.visible) continue;
      const x = Math.floor(p.x * (W / shots.dark.css)), y = Math.floor(p.y * (W / shots.dark.css));
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const c = px('dark', (y * W + x) * 4);
      if (Math.max(...c.map((v, j) => Math.abs(v - B[j]))) < 30) continue;
      counts.set(c.join(','), (counts.get(c.join(',')) ?? 0) + 1);
    }
    const fromSky = (c) => Math.max(...c.map((v, j) => Math.abs(v - B[j])));
    const OFF = [...counts.keys()].map((c) => c.split(',').map(Number)).sort((a, b) => fromSky(b) - fromSky(a))[0] ?? B;
    const same = (a, b) => a.every((v, j) => Math.abs(v - b[j]) <= 4);
    // Clear of the strip's ends (each end light a round dot, drawn whole however close its lights stand): more than its
    // mark's reach (a dot and a half, 4.5 CSS px) and two device px from either.
    const [p0, p1] = [pts[0], pts[pts.length - 1]].map((p) => [p.x * k, p.y * k]);
    const stepAt = (i) => Math.max(...[pts[i - 1], pts[i + 1]].filter((q) => q?.visible).map((q) => Math.hypot(q.x - pts[i].x, q.y - pts[i].y) * k), 0);
    const clearOfEnds = (p) => [p0, p1].every((q) => Math.hypot(p.x * k - q[0], p.y * k - q[1]) > 4.5 * k + 2);
    // The lights about a pixel: within a mark's reach (4.5 CSS px) and two device px.
    const CELL = 8;
    const grid = new Map();
    pts.forEach((p, i) => {
      if (!p.visible) return;
      const key = `${Math.floor((p.x * k) / CELL)},${Math.floor((p.y * k) / CELL)}`;
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(i);
    });
    const reach = 4.5 * k + 2;
    const about = (x, y) => {
      const out = [];
      const [gx, gy] = [Math.floor(x / CELL), Math.floor(y / CELL)];
      const n = Math.ceil(reach / CELL);
      for (let j = gx - n; j <= gx + n; j++) for (let i = gy - n; i <= gy + n; i++) for (const id of grid.get(`${j},${i}`) ?? []) if (Math.hypot(pts[id].x * k - x - 0.5, pts[id].y * k - y - 0.5) <= reach) out.push(id);
      return out;
    };
    const R = Math.round(k);
    let worst = 0, worstAt = null, least = 1, leastAt = null, own = 1, ownAt = null, n = 0;
    const close = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) * k < 0.05;
    const turns = { half: { read: 0, between: 0, betweenAt: null, neither: 0, neitherAt: null, core: 0, lit: 0 }, quarter: { read: 0, between: 0, betweenAt: null, neither: 0, neitherAt: null, core: 0, lit: 0 } };
    const colored = { rgb: { read: 0, foreign: 0, foreignAt: null, worstOff: 0, core: 0, seen: new Set() }, two: { read: 0, foreign: 0, foreignAt: null, worstOff: 0 }, rainbow: { read: 0, foreign: 0, foreignAt: null, worstOff: 0 } };
    const done = new Set();
    for (const [i, p] of pts.entries()) {
      const cx = Math.floor(p.x * k), cy = Math.floor(p.y * k);
      if (!p.visible || cx < R + 1 || cy < R + 1 || cx >= W - R - 1 || cy >= H - R - 1) continue;
      n++;
      // The core pixels counted are those about lights crowded a device pixel apart or closer: where lights stand
      // apart, each is its dot as before FX12, and a lit dot is bigger than an off one.
      const isClear = clearOfEnds(p) && stepAt(i) <= 1;
      let most = 0, mostAt = null;
      for (let y = cy - R; y <= cy + R; y++) for (let x = cx - R; x <= cx + R; x++) {
        const q = (y * W + x) * 4;
        const s = px('solid', q);
        const a = shareOf(s);
        const off = offOf(s, a);
        if (off > worst) { worst = off; worstAt = { i, x, y, c: s }; }
        if (a >= most) { most = a; mostAt = s; }
        if (close && x === cx && y === cy && a < own) { own = a; ownAt = { i, c: s }; }
        if (done.has(q)) continue;
        done.add(q);
        const dk = px('dark', q);
        for (const f of ['half', 'quarter']) {
          const t = turns[f];
          const c = px(f, q);
          t.read++;
          if (lineOff(c, C) > 4 && lineOff(c, OFF) > 4) { t.between++; t.betweenAt ??= { i, x, y, c, off: OFF }; }
          // Where the all-dark picture is an off light whole too (an off light's line is narrower than a lit core: about
          // its edge the closest light's mark may not reach, and the next one's shows).
          if (!(isClear && a >= 0.9 && offOf(s, a) <= 3 && same(dk, OFF))) continue;
          const isLit = same(c, s), isDark = same(c, dk);
          if (!isLit && !isDark) { t.neither++; t.neitherAt ??= { i, x, y, c, lit: s, dark: dk }; continue; }
          t.core++;
          if (isLit) t.lit++;
        }
        if (a < 0.5) continue;
        for (const f of ['rgb', 'two', 'rainbow']) {
          const t = colored[f];
          const c = px(f, q);
          const est = c.map((v, j) => B[j] + (v - B[j]) / a);
          const cands = about(x, y).map((id) => shots[f].colors[id]).filter(Boolean);
          let best = Infinity;
          for (const l of cands) best = Math.min(best, Math.max(...l.map((v, j) => Math.abs(v - est[j]))));
          t.read++;
          if (best > t.worstOff && best !== Infinity) t.worstOff = Math.round(best);
          if (best > 6 / a + 4) { t.foreign++; t.foreignAt ??= { i, x, y, c, share: +a.toFixed(2), est: est.map(Math.round), lights: [...new Set(cands.map((l) => l.join(',')))].slice(0, 6) }; }
          if (f === 'rgb' && a >= 0.9) { t.core++; const m = est.indexOf(Math.max(...est)); if (est[m] >= 200 && est.filter((v) => v <= 40).length === 2) t.seen.add(m); }
        }
      }
      if (most < least) { least = most; leastAt = { i, c: mostAt }; }
    }
    const share = (t) => ({ ...t, share: t.core > 0 ? t.lit / t.core : null });
    return {
      n, worst, worstAt, least, leastAt, own, ownAt, close, apart: Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y),
      half: share(turns.half), quarter: share(turns.quarter), off: OFF,
      rgb: { ...colored.rgb, seen: colored.rgb.seen.size }, two: colored.two, rainbow: colored.rainbow,
    };
  })();
}

// Its tests share the browser and two servers (one lit, one quiet). Only
// the quiet phone's folds changes the quiet house, and puts it back as it
// was (nothing on); the last test reloads the quiet one. They run one at a time: several read the canvas's pixels, and pages pictured at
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
    // quiet: nothing on, no output: nothing changes but in the quiet phone's last block (folds), which
    // puts busy.sh's twelve looks on, takes them off and waits until nothing is on again.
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
    // Every script file the page fetched, by name (a chunk is its name, a dash and a hash).
    const scripts = [];
    page.on('request', (r) => { if (r.url().endsWith('.js')) scripts.push(r.url().split('/').pop()); });
    await goto(page, `${server.url}/v2/${path}`);
    await page.waitForFunction(() => {
      const d = window.glowstack.house();
      return d && d.state !== 'loading';
    }, null, { timeout: 30_000 });
    return { ctx, page, errors, scripts };
  }

  /** loaded says whether a chunk of this name was fetched (the deleted shells case's has). */
  const loaded = (scripts, name) => scripts.some((f) => f.startsWith(name + '-'));

  const diag = (page, fn, arg) => page.evaluate(([src, a]) => new Function('d', 'a', `return (${src})(d, a)`)(window.glowstack.house(), a), [fn.toString(), arg]);
  const stats = (page) => diag(page, (d) => d.stats());
  const mid = (s) => Math.floor((s.first + s.last) / 2);

  // The lit house at a desk, one page: it draws in the default GL mode and names its renderer (a page
  // that made no WebGL context fails here, so the list can never pass for the house); the canvas has
  // its name, a key reaches it, and Reset view shows once the view moved (which keys move it, and
  // that Tab is the page's, are drawing.test.ts's); every strip's state told apart in grayscale.
  // Every strip's state and the key's words are states.test.ts's and the server's health
  // (internal/uiapi's TestHealthWhenAControllerStopsAnswering); the states as drawn are this case's.
  test('the lit house at a desk: drawn in the default GL mode, its renderer named; the canvas\'s name, a key, Reset view; the states told apart in grayscale', { skip }, async () => {
    const { ctx, page, errors, scripts } = await open(lit, DESK);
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
      // Its name, and a key reaching it: Reset view shows only once the view has moved, and the move is drawn.
      // At a desk the plain arrows walk the strips (WP10, D5; studio/walk.ts), so Shift and an arrow, the picture's own, move it.
      assert.match(await canvas.getAttribute('aria-label'), /^The house, drawn from its lights\. Arrow keys walk the strips.*Ctrl and an arrow turn and tilt the picture, Shift and an arrow move it/);
      const reset = page.getByRole('button', { name: 'Reset view' });
      assert.equal(await reset.count(), 0, 'no Reset view before the view moved');
      await canvas.focus();
      const before = await stats(page);
      await page.keyboard.press('Shift+ArrowRight');
      await reset.waitFor();
      await page.waitForFunction((n) => window.glowstack.house().stats().renders > n, before.renders, { timeout: 5000 });
      await reset.click();
      await reset.waitFor({ state: 'detached' });
      // Review 1, S2: at a desk Ctrl and an arrow turn and tilt the picture (the plain arrows walk the strips). Turning
      // changes the direction a line of the house is drawn in; moving would only shift it. Read from the renderer's
      // own projection of two lines through the house: across the ground (turn), and up (tilt).
      const lines = () => page.evaluate(() => {
        const [o, x, z] = window.glowstack.house().project([[0, 0, 0], [20, 0, 0], [0, 0, 50]]);
        return { across: Math.atan2(x.y - o.y, x.x - o.x), up: Math.hypot(z.x - o.x, z.y - o.y) };
      });
      await canvas.focus(); // Reset view, clicked, has the keyboard: the turn is the picture's key
      const flat = await lines();
      let n = (await stats(page)).renders;
      await page.keyboard.press('Control+ArrowRight');
      await page.waitForFunction((k) => window.glowstack.house().stats().renders > k, n, { timeout: 5000 });
      const turned = await lines();
      assert.ok(Math.abs(turned.across - flat.across) > (2 * Math.PI) / 180, `Ctrl and Right turned the picture: ${flat.across} to ${turned.across}`);
      n = (await stats(page)).renders;
      await page.keyboard.press('Control+ArrowUp');
      await page.waitForFunction((k) => window.glowstack.house().stats().renders > k, n, { timeout: 5000 });
      const tilted = await lines();
      assert.ok(Math.abs(tilted.up - turned.up) > 3, `Ctrl and Up tilted it: the upright line ${turned.up} px, now ${tilted.up} px`);
      await reset.click();
      await reset.waitFor({ state: 'detached' });
      await page.waitForFunction(() => window.glowstack.house().key().includes('unanswered'), null, { timeout: 30_000 });
      // The key under the house names each state shown, in its words (HouseStage, WORDS.keys; the order is states.test.ts's).
      assert.deepEqual(await diag(page, (d) => d.key()), ['lit', 'off', 'not_wired', 'repair', 'replace', 'unanswered']);
      assert.deepEqual((await page.locator('ul[aria-label="Key"] li').allInnerTexts()).filter(Boolean), ['Lit', 'Off', 'Not wired yet', 'Needs repair', 'To be replaced', 'Not answering']);
      // Its marks large enough to read outdoors, and its six in rows of two, none alone (FX1, D37; keyRows.test.ts), as laid out.
      const key = await page.locator('ul[aria-label="Key"]').evaluate((ul) => {
        const marks = [...ul.querySelectorAll('svg')].map((m) => Math.round(m.getBoundingClientRect().width));
        const rows = new Map();
        for (const li of ul.querySelectorAll('li')) if (li.textContent) rows.set(Math.round(li.getBoundingClientRect().top), (rows.get(Math.round(li.getBoundingClientRect().top)) ?? 0) + 1);
        return { marks: Math.min(...marks), rows: [...rows.values()] };
      });
      assert.ok(key.marks >= 32, `the key's marks are ${key.marks} px wide`);
      assert.ok(key.rows.every((n) => n > 1), `no item alone on a line: ${JSON.stringify(key.rows)}`);
      // A drawn frame is read only while it holds still: the shed's moving look (northern veil, at the server's 40 fps)
      // draws a lit dot 2 px thick at one moment and 1.4 px at another, as its colors pass under the ink's threshold.
      // So for the grayscale reads a still look goes on top of it (the site's Signal amber, no fade), until every light
      // of the shed is drawn the one color, and comes off after them.
      glowctl(lit.url, 'push', '--id', 'still-shed', 'shed', 'signal-amber', 'fade_in=0s', 'fade_out=0s');
      const shedLit = site.strips.filter((s) => s.zone === site.zones.find((z) => z.name === 'Shed')?.id && s.condition === 'working').map((s) => mid(s));
      await page.waitForFunction((ps) => {
        const cs = ps.map((p) => window.glowstack.house().colorAt(p)?.join(','));
        return cs.length > 0 && cs.every((c) => c && c === cs[0]);
      }, shedLit, { timeout: 15_000 });
      // The still look covers Northern veil on the shed: the server's answer takes Northern veil's row's line away (a
      // covered look's row has none; WP21, F2), so the stack is 46 px shorter once it has come. Waited for, so the reads
      // below do not depend on whether it came with the still look's row or after it.
      await within(page, "Northern veil's row covered: its line gone", page.waitForFunction(() => !!document.querySelector('[data-stack] [data-row-line]') && !document.querySelector('a[aria-label="Why is Northern veil dark?"]'), null, { timeout: 0 }));
      // The states are read at the picture's size here, and again with the window 84 px shorter: the picture as tall as
      // the stack left it when the still look's row came (the picture keeps its size while the same looks are on: 414 px
      // here, whether or not Northern veil's line had gone by then), and smaller there (a new window size: the stack
      // takes in what it gave up; with the line gone after the fit, 38 px shorter gave the picture 8 px more, WP21, so
      // the window outruns the line: 38 px and its 46). At one picture size repair's tick was cut by the roof its strip
      // lies on, and its gray ran into the roof's (FX2d): the read holds at both.
      try {
        for (const shorter of [0, 84]) {
          if (shorter) {
            const was = (await canvas.boundingBox()).height;
            const drawn = (await stats(page)).renders;
            await page.setViewportSize({ width: DESK.viewport.width, height: DESK.viewport.height - shorter });
            await within(page, 'the picture shorter, and drawn at its size', page.waitForFunction(([h, k]) => {
              const s = window.glowstack.house().stats();
              return document.querySelector('canvas[role="img"]').getBoundingClientRect().height <= h - 19 && s.renders > k && !s.pending;
            }, [was, drawn], { timeout: 0 }));
          }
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
          const box = await canvas.boundingBox();
          const tall = `the picture ${Math.round(box.height)} px tall`;
          // Zoom in on the middle of each with the wheel, as a person would,
          // read it in grayscale, and put the view back.
          const features = {};
          for (const [name, i] of Object.entries(chosen)) {
            assert.ok(i >= 0, `a strip ${name}`);
            const at = await lightAt(page, mid(site.strips[i]));
            let [p] = await diag(page, (d, a) => d.project([a]), at);
            await page.mouse.move(box.x + p.x, box.y + p.y);
            for (let k = 0; k < 4; k++) await page.mouse.wheel(0, -300);
            // The pointer off the picture: the strip under it has its halo (FX9 review 1, M4: seen now over the sky), and
            // the clip is of the strip as it is drawn with no pointer over it.
            await page.mouse.move(box.x + box.width / 2, box.y + box.height + 40);
            await page.waitForFunction(() => window.glowstack.house().marked().highlight === 0 && !window.glowstack.house().stats().pending);
            const r = 12;
            const { png } = await steadyShot(page, () => diag(page, (d, a) => d.project([a]), at), async ([q]) => (await page.screenshot({ clip: { x: box.x + q.x - r, y: box.y + q.y - r, width: 2 * r, height: 2 * r } })).toString('base64'));
            features[name] = await grayShapes(page, png);
            await canvas.focus();
            await page.keyboard.press('0');
          }
          const f = features;
          const say = (k) => `${tall}, ${k}: ${JSON.stringify(f[k])}`;
          console.error(`house: in grayscale, ${tall}, ${Object.entries(f).map(([k, v]) => `${k}: ${v.marks} marks, top ${v.top}, ${v.thin} px thick, stroke ${v.stroke}, elongation ${v.elong}, ${v.bars.length} ticks, spread ${v.spread}`).join('; ')}`);

          // Lit is bright dots, or a bright line where its lights crowd; off is dim round dots, or where its lights crowd
          // an unbroken dim line (FX9: every light is drawn at every zoom; at this zoom the off lights are a pixel or two
          // apart, and with them thinned to 6 px apart they read here as dots). A strip not
          // wired is a dashed stroke with nothing solid in it; repair and replace add a solid bar, the tick, told apart
          // by its gray; the outline spreads ink to either side of the strip. (Off's line is 2 CSS px with soft edges: its ink, read
          // above the faces' gray, is a pixel or two across.)
          assert.ok(f.lit.peaks >= 2 && f.lit.thin >= 1.5, say('lit'));
          assert.ok(f.off.marks >= 1 && f.off.stroke >= 1, say('off'));
          assert.ok(f.lit.top >= f.off.top + 40, `lit ${f.lit.top} against off ${f.off.top}`);
          // S23 (FX2): a lit light reads at a glance: at least a pixel wider than an off one (as a pen's stroke, FX9).
          assert.ok(f.lit.stroke >= f.off.stroke + 1, `lit ${f.lit.stroke} px against off ${f.off.stroke} px`);
          // Not wired is told from off by its form, in grayscale (HS4: no longer by being thinner; a line has a least width
          // now): marks longer than they are wide, in a row, and no tick; off is round dots, or one unbroken line.
          assert.ok(f.not_wired.marks >= 2 && f.not_wired.elong >= 2.5 && f.not_wired.bars.length === 0, say('not_wired'));
          const offDots = f.off.marks >= 2 && f.off.elong < 2.2;
          const offLine = f.off.marks === 1;
          assert.ok(offDots || offLine, `off is round dots or one unbroken line: ${say('off')}`);
          if (offDots) assert.ok(f.not_wired.elong >= f.off.elong + 0.8, `off and not wired differ by their form: elongation ${f.off.elong} against ${f.not_wired.elong}`);
          assert.equal(f.repair.bars.length, 1, say('repair'));
          assert.equal(f.replace.bars.length, 1, say('replace'));
          assert.ok(Math.abs(f.repair.bars[0] - f.replace.bars[0]) >= 20, `${tall}, the two ticks in gray: ${f.repair.bars[0]} and ${f.replace.bars[0]}`);
          assert.ok(f.unanswered.spread >= f.not_wired.spread + 1.5, `the outline: spread ${f.unanswered.spread} against ${f.not_wired.spread}`);
        }
      } finally {
        glowctl(lit.url, 'rm', 'still-shed');
      }
      assert.deepEqual(errors, []);
      // The studio loads the desktop and not the show editor, which loads only when used (the deleted
      // shells case; tools/chunks.ts holds that each is a chunk outside the first load, not when it is fetched).
      assert.equal(loaded(scripts, 'DesktopShell'), true, 'the studio loads the desktop');
      assert.equal(loaded(scripts, 'ShowEditor'), false, `the studio does not load the show editor: ${scripts.join(', ')}`);
    } finally {
      await ctx.close();
    }
  });

  // What the renderer does with no context, and which line that is, are house.test.ts's (createHouse,
  // whyNoHouse, WHY_WORDS). This holds HouseStage passing that on: the call site, planted to say
  // "failed", was red only here. The browser is the session's; WebGL is taken from this page alone, as
  // a browser with WebGL turned off answers (getContext gives null).
  // FX4 (the landing run at 4c99d43f): Reset view on a picture's own corner is the show editor's, which asks for it;
  // a picture with no key line elsewhere is as it was, with none (Places on the Workshop here, as Calibrate's corner,
  // the Workshop's views, Travel paths and the phone's Why). Moved by its key, each: the editor's gains one, Places' not.
  test('Reset view on the picture: the show editor\'s, once moved; none on another picture with no key line', { skip }, async () => {
    // The picture's own key zooms it (+, which no screen's walk takes); that it moved is read from the house's own
    // projection of two points, which changes when the view does.
    const at = (page) => page.evaluate(() => JSON.stringify(window.glowstack.house().project([[0, 0, 0], [20, 0, 0]])));
    const move = async (page, canvas) => {
      const was = await at(page);
      await canvas.focus();
      await page.keyboard.press('+');
      await within(page, 'the move drawn', page.waitForFunction((w) => JSON.stringify(window.glowstack.house().project([[0, 0, 0], [20, 0, 0]])) !== w, was, { timeout: 0 }));
    };
    // The phone's Why, a picture with no key line: moved, no Reset view, as before FX4.
    {
      const { ctx, page } = await open(lit, PHONE, 'why/place/shed');
      try {
        const canvas = page.locator('canvas[role="img"]').first();
        await within(page, "Why's picture", canvas.waitFor({ timeout: 0 }));
        await move(page, canvas);
        assert.equal(await page.getByRole('button', { name: 'Reset view' }).count(), 0, 'a picture with no key line, moved: no Reset view, as before');
      } finally {
        await ctx.close();
      }
    }
    // The show editor's street picture, which asks for one: moved, its Reset view on its corner.
    {
      const { ctx, page } = await open(lit, DESK, 'shows/almanac');
      try {
        const street = page.locator('[data-rehearsal] canvas[role="img"]').first();
        await within(page, "the editor's street picture", street.waitFor({ timeout: 0 }));
        await within(page, 'drawn', page.waitForFunction(() => [...document.querySelectorAll('[data-rehearsal] [data-house]')].every((e) => e.getAttribute('data-house') === 'drawn'), null, { timeout: 0 }));
        assert.equal(await page.getByRole('button', { name: 'Reset view' }).count(), 0, 'none before the view moved');
        // Two pictures here: read by the Reset view the move brings, not by one picture's projection.
        await street.focus();
        await page.keyboard.press('+');
        await within(page, "the editor's picture, moved: its Reset view", page.locator('[data-rehearsal]').getByRole('button', { name: 'Reset view' }).first().waitFor({ timeout: 0 }));
      } finally {
        await ctx.close();
      }
    }
  });

  test('with no WebGL context, the house is the list of places and a line saying the picture needs WebGL, never a blank frame', { skip }, async () => {
    const ctx = await browser.newContext(PHONE);
    await ctx.addInitScript(() => {
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
        return /webgl/i.test(kind) ? null : get.call(this, kind, ...rest);
      };
    });
    const page = await ctx.newPage();
    try {
      await goto(page, `${quiet.url}/v2/`);
      await page.waitForFunction(() => window.glowstack.house()?.state === 'fallback', null, { timeout: 30_000 });
      const fallback = page.locator('[data-house-fallback]');
      assert.equal(await fallback.isVisible(), true, 'the fallback is shown');
      assert.match(await fallback.innerText(), /needs WebGL/);
      const places = await fallback.locator('li').allInnerTexts();
      assert.equal(places.length, site.places.length, 'every place is listed');
      assert.match(places[0], /^Everything\s+27,711 lights$/);
      assert.equal(await page.locator('[data-house] canvas:visible').count(), 0, 'no empty canvas where the picture would be');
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
          let mx = 0, my = 0, top = 0, sum = 0, low = Infinity, edge = false;
          for (const k of px) {
            const x = k % W, y = (k - x) / W;
            mx += x; my += y; top = Math.max(top, lum[k]); low = Math.min(low, lum[k]); sum += lum[k];
            if (x === 0 || y === 0 || x === W - 1 || y === H - 1) edge = true;
          }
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
          out.push({ n, top: Math.round(top), mean: Math.round(sum / n), peaks, long: +long.toFixed(1), thin: +thin.toFixed(1), edge });
        }
        return out;
      };
      const marks = patches(ink).filter((m) => m.n >= 2);
      // Stroke: how wide the ink is, as a stroke of a pen: at each inked pixel the shorter of its runs of ink across
      // and down, the middle one (FX9: a mark's moments call an L-shaped line, a strip turning a corner, thick).
      const runs = [];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (!ink(at(x, y))) continue;
        let h = 1, v = 1;
        for (let k = x - 1; k >= 0 && ink(at(k, y)); k--) h++;
        for (let k = x + 1; k < W && ink(at(k, y)); k++) h++;
        for (let k = y - 1; k >= 0 && ink(at(x, k)); k--) v++;
        for (let k = y + 1; k < H && ink(at(x, k)); k++) v++;
        runs.push(Math.min(h, v));
      }
      runs.sort((a, b) => a - b);
      const stroke = runs.length ? runs[Math.floor(runs.length / 2)] : 0;
      const bars = patches((k) => thick[k] === 1).filter((m) => m.long >= 8 && m.long / m.thin >= 3);
      // Spread: the ink's distance to either side of its own main line.
      let n = 0, mx = 0, my = 0;
      for (let k = 0; k < W * H; k++) if (ink(k)) { n++; mx += k % W; my += (k - (k % W)) / W; }
      mx /= n || 1; my /= n || 1;
      let sxx = 0, syy = 0, sxy = 0;
      for (let k = 0; k < W * H; k++) if (ink(k)) { const x = k % W - mx, y = (k - (k % W)) / W - my; sxx += x * x; syy += y * y; sxy += x * y; }
      const tr = (sxx + syy) / (n || 1), det = (sxx * syy - sxy * sxy) / ((n || 1) * (n || 1));
      const spread = +Math.sqrt(Math.max(0, tr / 2 - Math.sqrt(Math.max(0, tr * tr / 4 - det)))).toFixed(2);
      // A mark's form is read from the marks the clip does not cut: a dash cut by the clip's edge is a short piece of one,
      // and read as rounder than it is (FX2d: at a picture size where the dashes fell across both edges, not wired's
      // middle mark was a piece). Where every mark touches the edge (one dot filling the clip), all of them.
      const whole = marks.filter((m) => !m.edge);
      const formed = whole.length ? whole : marks;
      const thins = formed.map((m) => m.thin).sort((a, b) => a - b);
      // Elongation: each mark's length over its width, the middle one (HS4: a dash is longer than it is wide; a dot is round).
      const elongs = formed.map((m) => m.long / m.thin).sort((a, b) => a - b);
      return {
        marks: marks.length, top: Math.max(0, ...marks.map((m) => m.top)), peaks: marks.reduce((t, m) => t + m.peaks, 0),
        thin: thins.length ? thins[Math.floor(thins.length / 2)] : 0, bars: bars.map((b) => b.mean), spread,
        elong: elongs.length ? +elongs[Math.floor(elongs.length / 2)].toFixed(2) : 0, stroke,
      };
    }, png.toString('base64'));
  }

  // The server stopped: the house frozen and painted gray, saying when it was as shown, and in color
  // again without a reload once it is back: restart.test.mjs (R1) reads the whole picture. The gray not
  // set was red there and green here (this case sampled one strip).

  test('examples/fictional, with a plan and no model, draws flat with the same renderer', { skip }, async () => {
    const gs = await startGlowstack(join(ROOT, 'examples/fictional'), { fps: SITE_FPS });
    try {
      glowctl(gs.url, 'push', 'everything', 'solid', 'color="#ff8000"', 'fade_in=0');
      // One viewport: the plan scene at a desk differs only in the canvas's size, which the quiet session reads.
      for (const opts of [PHONE]) {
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

  // Under reduced motion the house redraws slowly: at most one frame every 500 ms, the newest, is
  // pacer.ts's rule (pacer.test.ts: SLOW_MS made 100 was red there and here). That the stage hands
  // the house reduced motion is the held-frame case's below (its frames are held only under it:
  // HouseStage's onReducedMotion removed was red there).

  /**
   * surfaces counts the canvas's pixels in exactly the roof and wall tokens
   * (read from the page's computed style): the building's filled surfaces,
   * which nothing else on the canvas is drawn in.
   */
  async function surfaces(page) {
    const { png } = await steadyShot(page);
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
      // A surface is an area: a pixel of its color counts where the one right of it or below it is too (FX9: a light's
      // mark partly over the sky can come out at a face's exact color in one pixel).
      const W = img.width * 4;
      const area = (k, t) => is(k, t) && ((k % W < W - 4 && is(k + 4, t)) || (k + W < d.length && is(k + W, t)));
      let roofs = 0, walls = 0;
      for (let k = 0; k < d.length; k += 4) { if (area(k, top)) roofs++; else if (area(k, side)) walls++; }
      return { roofs, walls };
    }, png);
  }

  /** settled waits until the picture has drawn and asks for nothing more. */
  /**
   * steadyShot is the picture as composited into the page (its PNG, and its CSS width), with what `project` returned,
   * taken of one state (FX9 review 3, R3-M5): the link live, the view fitted and drawn, every frame given drawn, and the
   * link, the view, what is drawn of it and which strips are drawn unanswered (amber rings: a test controller can miss
   * a check under load) unchanged while the shot was taken (the link's changes are counted, so live,
   * lost and live again is a change). A frame that comes meanwhile is not a change: a read waits for the colors it
   * reads first, and a site's dithering changes a frame by a step. A shot of a state that changed is taken again;
   * nothing is read from it. `shoot` takes the shot (base64 PNG) where it is not the whole canvas (a clip about what
   * `project` returned, DevTools' capture): every read in this file of the picture's colors takes its shot here (FX9
   * review 4, R4-M1).
   */
  const steadyShot = async (page, project = null, shoot = null) => {
    const state = () => page.evaluate(() => {
      const h = window.glowstack.house();
      const s = h?.stats();
      const v = h?.fitted();
      return s && v ? JSON.stringify([s.link, s.linkChanges, s.restores, v.home, v.covered, v.rev, v.drawn, v.size, h.looks().flatMap((l, i) => (l.unanswered ? [i] : [])).join(',')]) : null;
    });
    for (;;) {
      await within(page, 'the picture live and drawn', page.waitForFunction(() => {
        const h = window.glowstack.house();
        const s = h?.stats();
        const v = h?.fitted();
        return !!s && !!v && s.link === 'live' && v.drawn === v.rev && !s.pending && s.framesDrawn === s.framesApplied;
      }, null, { timeout: 0 }));
      const before = await state();
      const pts = project ? await project() : null;
      const canvas = page.locator('canvas[role="img"]').last();
      const png = shoot ? await shoot(pts) : (await canvas.screenshot()).toString('base64');
      const css = (await canvas.boundingBox()).width;
      if (before !== null && (await state()) === before) return { png, css, pts };
    }
  };
  const settled = (page) => page.waitForFunction(() => {
    const s = window.glowstack.house()?.stats();
    return s && s.renders > 0 && !s.pending;
  });

  // The quiet house on a phone, one page from a fresh load of a server with nothing on: a dark first
  // load draws the building's surfaces with no frame and no touch, its drawing buffer the size it is
  // shown at (review 1, M4), and Tonight's links (nothing on: a state the sweep's busy site never
  // shows); taps where house.project() puts strips pick them, and a hold; reduced motion asked for and
  // given up is handed to the renderer as it changes (what it does then is pacer.test.ts's and
  // drawing.test.ts's); a picture that is not changing is drawn again after its WebGL context is lost
  // and restored (review 1, M1); and widened to a desk, the buffer is still its size.
  test('the quiet house on a phone: a dark first load, taps and a hold, reduced motion handed on, a lost context drawn again, and a desk\'s width', { skip }, async () => {
    // A touch device with a tablet's screen: at 390 px wide it is the phone shell, and widened to a desk's it
    // is the desk, since its shorter side is 600 px or more (decision 6, app/shell.ts; a phone's screen keeps
    // the phone shell at any width, which tryon.test.mjs's C1 reads).
    const opts = { ...PHONE, screen: { width: 1440, height: 900 } };
    const { ctx, page, scripts } = await open(quiet, opts);
    try {
      await settled(page);
      const s = await surfaces(page);
      assert.ok(s.roofs > 500 && s.walls > 50, `390 px: roofs ${s.roofs}, walls ${s.walls} pixels`);
      // The canvas's drawing buffer is the size it is shown at.
      const size = await page.evaluate(() => { const c = document.querySelector('canvas[role="img"]'); return [c.width, c.height, Math.round(c.clientWidth * devicePixelRatio), Math.round(c.clientHeight * devicePixelRatio)]; });
      assert.deepEqual(size.slice(0, 2), size.slice(2), 'drawing buffer and display size');
      // Tonight with nothing on, a state the sweep's busy site never shows: its links lead only to
      // built screens (the sweep's rule, app.mjs). The favorites' "See all" planted to lead to the
      // Workshop was red here and in no sweep.
      const links = await page.$$eval('a[href]', (as) => [...new Set(as.filter((a) => !a.hash).map((a) => new URL(a.href).pathname))]);
      assert.ok(links.length > 0);
      for (const href of links) assert.ok(href.startsWith('/v2/') && BUILT.test(href.slice(4)), `a link to ${href}`);
      // Strips whose middle is on screen and nearer the tap than any other
      // strip's light, so a tap there can mean only that strip. The whole
      // large site is fitted into 390 px, so strips sit close together.
      const CLEAR = 8;
      const clear = async () => {
        const { screen, clearance } = await onScreen(page);
        const out = [];
        for (const [i, s] of site.strips.entries()) {
          if (clearance(i) < CLEAR) continue;
          const p = screen[mid(s)];
          out.push({ i, x: p.x, y: p.y });
        }
        return { box: await page.locator('canvas[role="img"]').boundingBox(), candidates: out };
      };
      // Which light is nearest, the front one winning, and a tap against a hold are pick.test.ts's;
      // a tap reaching that pick where project() puts a strip is one path for every strip. Two,
      // far apart, so the pick cannot be a constant. On Tonight a tap opens the tapped strip's place
      // (WP4's P5; place.ts's tapped is the rule): the first tap is read by where it leads.
      const tonight = await clear();
      assert.ok(tonight.candidates.length >= 2, `only ${tonight.candidates.length} strips stand clear at 390 px`);
      const a = tonight.candidates[0];
      await page.touchscreen.tap(tonight.box.x + a.x, tonight.box.y + a.y);
      await page.waitForURL((u) => u.pathname.startsWith('/v2/place/') && u.searchParams.get('strip') === site.strips[a.i].id);
      // On the place's screen a tap chooses another place on the same screen, so its house (and the picks it
      // counts) stays: the other strip by a tap there, then the first by a hold.
      await page.waitForFunction(() => window.glowstack?.house()?.state === 'drawn');
      const there = await clear();
      const b = there.candidates.find((c) => c.i === tonight.candidates.at(-1).i) ?? there.candidates.at(-1);
      await page.touchscreen.tap(there.box.x + b.x, there.box.y + b.y);
      const last = await page.waitForFunction(() => {
        const p = window.glowstack.house()?.picks() ?? [];
        return p.length === 1 ? p.at(-1) : null;
      });
      const got = await last.jsonValue();
      assert.equal(got.strip, b.i, `tapped ${site.strips[b.i].id}, picked ${site.strips[got.strip]?.id}`);
      assert.equal(got.hold, false);
      // Press and hold: the same, on that exact light.
      const c = there.candidates.find((x) => x.i === a.i) ?? there.candidates[0];
      const box = there.box;
      await page.mouse.move(box.x + c.x, box.y + c.y);
      await page.mouse.down();
      await page.waitForFunction(() => window.glowstack.house().picks().at(-1)?.hold === true, null, { timeout: 5000 });
      await page.mouse.up();
      const held = await diag(page, (d) => d.picks().at(-1));
      assert.equal(held.strip, c.i);
      // Reduced motion asked for while the page is open, and given up: the renderer is told each time.
      for (const reducedMotion of ['reduce', 'no-preference']) {
        await page.emulateMedia({ reducedMotion });
        await page.waitForFunction((on) => window.glowstack.house().stats().reducedMotion === on, reducedMotion === 'reduce', { timeout: 5000 });
      }
      await settled(page);
      const before = await surfaces(page);
      assert.ok(before.roofs > 500, `drawn before: ${JSON.stringify(before)}`);
      const r0 = (await stats(page)).renders;
      // Bounded (WP20 review 2, M3): a loss or a restoration never dispatched fails, named, rather than waiting on.
      await within(page, 'the house\'s WebGL context lost and then restored', page.evaluate(async () => {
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
      }));
      await page.waitForFunction((n) => {
        const s = window.glowstack.house().stats();
        return s.restores === 1 && s.renders > n && !s.pending;
      }, r0, { timeout: 10_000 });
      const after = await surfaces(page);
      assert.ok(after.roofs >= before.roofs * 0.9 && after.walls >= before.walls * 0.9, `after the restore: ${JSON.stringify(after)}, before ${JSON.stringify(before)}`);
      // The phone never loads the desktop (the deleted shells case), read before the page is widened to a desk's.
      assert.equal(loaded(scripts, 'DesktopShell'), false, `the phone loads the desktop: ${scripts.join(', ')}`);
      // At a desk's width (the desktop's own stage: a new canvas, a new renderer) the drawing buffer is
      // the size it is shown at.
      await page.setViewportSize(DESK.viewport);
      await page.locator('[data-shell="desktop"]').first().waitFor();
      // The light held above is, at a desk, the studio with that light's card (WP9 review 1, S1); its Close goes to
      // the studio's own stage.
      assert.match(new URL(page.url()).pathname, /\/v2\/light\//);
      await page.locator('[data-panel="light"]').waitFor();
      await page.locator('[data-panel="light"]').getByRole('button', { name: 'Close' }).click();
      await page.waitForFunction(() => location.pathname === '/v2/');
      await page.waitForFunction(() => { const c = document.querySelector('canvas[role="img"]'); return c && window.glowstack.house()?.state === 'drawn' && c.clientWidth > 600 && c.width === Math.round(c.clientWidth * devicePixelRatio); }, null, { timeout: 10_000 });
      await settled(page);
      const wide = await surfaces(page);
      assert.ok(wide.roofs > 500 && wide.walls > 50, `at a desk's width: ${JSON.stringify(wide)}`);
      // Back on the phone: Tonight with twelve looks on, then five, two and none (the deleted Tonight cases).
      await page.setViewportSize(opts.viewport);
      await page.locator('[data-shell="phone"]').first().waitFor();
      // The hold above opened that light's screen (WP4's P5.5): back to Tonight, in the same document.
      await page.evaluate(() => { history.pushState(null, '', new URL('.', document.baseURI).pathname); dispatchEvent(new PopStateEvent('popstate')); });
      await page.locator('main h1').filter({ hasText: 'Tonight' }).waitFor();
      await folds(page);
    } finally {
      await ctx.close();
    }
  });

  /**
   * folds is the deleted Tonight cases (524a3515:ui/e2e/tonight.test.mjs:52-96; review 6, finding 3),
   * on the quiet phone's page at 390 x 844 as they were: busy.sh's twelve looks put on from elsewhere,
   * then taken off to five, two and none. At each, the cards Tonight draws, its heading, the "on top of"
   * lines and the gap of at least 16 px between the last card and the favorites (standing difference
   * 2), with nothing wider than the screen; a 40-character name and a long place wrap, not cut; a look
   * put on for ten minutes says so, and a change made from elsewhere shows. Each read is of a layout
   * that held still for a frame. It ends as it started: nothing on (the server's own stack, read).
   */
  async function folds(page) {
    const layers = async () => (await (await fetch(quiet.url + '/api/v1/layers')).json()).layers;
    // Nothing lit in the picture: every strip drawn off (stripLook, from the frames shown).
    const dark = () => page.waitForFunction(() => window.glowstack.house().looks().every((l) => l.state !== 'lit'), null, { timeout: 15_000, polling: 'raf' });
    assert.deepEqual(await layers(), [], 'the quiet house has nothing on before');
    await dark();
    // The screen with n cards, read once it has held still for a frame: each poll is a frame
    // (polling raf), and the read is taken when it equals the one before.
    const layout = async (n) => {
      await page.evaluate(() => { window.__foldsWas = null; });
      const h = await page.waitForFunction((k) => {
        // At the page's end, where the favorites (pinned above the tab bar, FX1c, PT8) meet the last card.
        window.scrollTo(0, document.scrollingElement.scrollHeight);
        const looks = [...document.querySelectorAll('main [data-look]')];
        const favs = document.querySelector('main section[aria-label="Favorites"] [role="group"], main section[aria-label="Looks"] [role="group"]');
        const last = looks.at(-1)?.getBoundingClientRect();
        const now = {
          cards: looks.length,
          gap: last && favs ? favs.getBoundingClientRect().top - last.bottom : null,
          wide: document.documentElement.scrollWidth > innerWidth,
          over: [...document.querySelectorAll('main ol p')].map((p) => p.textContent).filter((t) => t?.startsWith('on top of')),
          // Its spoken name: the words shown shorten to "12 looks" where they do not fit beside Dimmers (FX1c, M4).
          heading: document.querySelector('#tonight-on')?.getAttribute('aria-label') ?? document.querySelector('#tonight-on')?.textContent ?? null,
          dark: document.querySelector('main h2')?.textContent === 'The house is dark',
          text: document.querySelector('main')?.textContent ?? '',
        };
        const key = JSON.stringify(now);
        const held = window.__foldsWas === key;
        window.__foldsWas = key;
        return now.cards === k && held ? now : null;
      }, n, { timeout: 15_000, polling: 'raf' });
      return h.jsonValue();
    };
    const gapOk = (l, at) => assert.ok(l.gap !== null && l.gap >= 16, `${at}: the last card ends ${l.gap} px above the favorites, not 16 or more`);
    try {
      busy(quiet.url);
      let l = await layout(12);
      assert.equal(l.heading, 'On the house · 12 looks');
      // The newest two are on places apart (the awning, the north fence): nothing joins them (FX1, D17).
      assert.deepEqual(l.over, ['on top of 10 more'], 'twelve: the newest two whole, ten folded');
      gapOk(l, 'twelve looks');
      assert.equal(l.wide, false, 'twelve looks: no sideways scroll');
      assert.match(l.text, /Lanterns drifting past the far cart gate on Everything/, 'the 40-character name, whole');
      assert.match(l.text, /Hearth glow on Shed and Porch steps/, 'a place of two, whole');
      glowctl(quiet.url, 'rm', 'busy-01', 'busy-02', 'busy-03', 'busy-04', 'busy-05', 'busy-06', 'busy-07');
      l = await layout(5);
      assert.deepEqual(l.over, ['on top of 3 more'], 'five: three folded (the two whole ones apart, D17)');
      gapOk(l, 'five looks');
      glowctl(quiet.url, 'rm', 'busy-08', 'busy-09', 'busy-10');
      l = await layout(2);
      assert.deepEqual(l.over, [], 'two: none folded, and on places apart, so not one on top of the other (D17)');
      assert.equal(l.heading, 'On the house');
      gapOk(l, 'two looks');
      glowctl(quiet.url, 'rm', 'busy-11', 'busy-12');
      l = await layout(0);
      assert.equal(l.dark, true, 'none: "The house is dark"');
      assert.equal(l.wide, false, 'none: no sideways scroll');
      // With nothing on, Tonight fits one screen: the favorites' row and See all looks end above the tab bar, and See
      // all looks is the one link to the looks (FX1b, P9, P22), as laid out at this width.
      const empty = await page.evaluate(() => {
        const bar = document.querySelector('nav[data-tabs]')?.getBoundingClientRect().top ?? innerHeight;
        const all = [...document.querySelectorAll('main a')].filter((a) => /See all looks/.test(a.textContent ?? ''));
        const tiles = document.querySelector('[data-tiles]')?.getBoundingClientRect();
        return { bar, all: all.length, allBottom: all[0]?.getBoundingClientRect().bottom ?? null, tiles: tiles ? tiles.bottom : null, width: innerWidth };
      });
      if (empty.width <= 430) {
        assert.equal(empty.all, 1, 'one See all looks');
        assert.ok(empty.allBottom !== null && empty.allBottom <= empty.bar, `See all looks ends above the tab bar (${empty.allBottom} of ${empty.bar})`);
      }
      glowctl(quiet.url, 'push', '--id', 'e2e-one', 'porch', 'hearth-glow', 'for=10m');
      l = await layout(1);
      assert.match(l.text, /Hearth glow on Porch\s*(9|10|11) min left/, 'a look on for ten minutes says so');
      glowctl(quiet.url, 'edit', 'e2e-one', 'brightness=0.4');
      await page.waitForFunction(() => document.querySelector('main [data-look="e2e-one"]')?.textContent?.includes('40%'), null, { timeout: 15_000 });
    } finally {
      glowctl(quiet.url, 'rm', '--all');
    }
    // As it was: nothing on the server (a layer taken off leaves its list at once, internal/stack's
    // Remove), no card on the page, and nothing lit in the picture once the fades are over.
    assert.deepEqual(await layers(), [], 'the quiet house has nothing on after');
    await layout(0);
    await dark();
  }

  test('the list of places shown when the picture failed to load gives way to the picture after a reload (review 1, M3)', { skip }, async () => {
    // The quiet server, last: the reload changes its generation.
    const gs = quiet;
    const ctx = await browser.newContext(PHONE);
    const page = await ctx.newPage();
    try {
      let failed = 0;
      await page.route(/\/api\/ui\/v1\/geometry/, (route) => { failed++; return route.fulfill({ status: 503, body: 'down for the test' }); });
      await goto(page, `${gs.url}/v2/`);
      await page.waitForFunction(() => window.glowstack.house()?.state === 'fallback', null, { timeout: 30_000 });
      assert.ok(failed >= 1);
      assert.equal(await page.locator('[data-house-fallback]').isVisible(), true);
      await page.unroute(/\/api\/ui\/v1\/geometry/);
      // What the page asked for and was answered after the reload, and its link, named if the picture never comes
      // (FX2b, review 1, M7: a run at 18487c0b timed out here with nothing said of why).
      const asked = [];
      page.on('response', (r) => { if (/\/api\/ui\/v1\/(site|geometry)/.test(r.url())) asked.push(`${r.status()} ${r.url().replace(gs.url, '')}`); });
      const live = await page.evaluate(() => document.querySelector('[data-gate]')?.getAttribute('data-live') ?? null);
      glowctl(gs.url, 'reload');
      await page.waitForFunction(() => window.glowstack.house()?.state === 'drawn', null, { timeout: 30_000 }).catch(async (e) => {
        const at = await page.evaluate(() => ({ state: window.glowstack.house()?.state ?? null, why: window.glowstack.house()?.why ?? null, live: document.querySelector('[data-gate]')?.getAttribute('data-live') ?? null })).catch(() => null);
        assert.fail(`${e.message}; the link at the reload: ${live}; now: ${JSON.stringify(at)}; asked after the reload: ${JSON.stringify(asked)}`);
      });
      await settled(page);
      const size = await page.evaluate(() => { const c = document.querySelector('canvas[role="img"]'); return [c.width, c.height, Math.round(c.clientWidth * devicePixelRatio), Math.round(c.clientHeight * devicePixelRatio)]; });
      assert.deepEqual(size.slice(0, 2), size.slice(2), 'the canvas on screen is the one drawn into');
      const s = await surfaces(page);
      assert.ok(s.roofs > 500, `the picture is on screen: ${JSON.stringify(s)}`);
      assert.equal(await page.locator('[data-house-fallback]').count(), 0);
    } finally {
      await ctx.close();
    }
  });

  /**
   * takes counts the requests a route's handler takes, and gives a promise for the nth: resolved by the handler as it
   * takes it, never by polling (HS review 1, M5), so nothing is left running when a bound around it is reached.
   */
  function takes() {
    let n = 0;
    const waits = [];
    return {
      took() {
        n += 1;
        const due = waits.filter((w) => n >= w.k);
        for (const w of due) {
          waits.splice(waits.indexOf(w), 1);
          w.ok();
        }
      },
      get count() {
        return n;
      },
      reach(k) {
        return n >= k ? Promise.resolve() : new Promise((ok) => waits.push({ k, ok }));
      },
    };
  }

  /** said is what the house's own polite status says now (HS review 1, M2). */
  const said = (page) => page.evaluate(() => document.querySelector('[data-house] > [role="status"]')?.textContent ?? null);

  // HS, 1: a house that cannot load says so in its own place, with a way to ask again that works; a load not answered
  // in time says so too (LOAD_MS, on the page's own clock). Try again asks afresh, replacing what is on the way, and
  // while its load is on the way it is busy and says "Trying again…": a second press, by the pointer or the keyboard,
  // asks nothing (review 1, M2), until that load reaches its own bound. Each state is said politely, and that the
  // picture has loaded; the late answer to an old request, when it comes, changes nothing. On the lit house's phone
  // Tonight.
  test('HS: a house that fails to load, or is not answered in time, says so with Try again, which is busy until its load is shown, and draws it', { skip }, async () => {
    const ctx = await browser.newContext(PHONE);
    await ctx.clock.install();
    const page = await ctx.newPage();
    try {
      // A light table that fails: the list of places, said, with Try again; pressed, the picture.
      let fail = true;
      const broken = await routed(page, /\/api\/ui\/v1\/geometry/, (route) => (fail ? route.fulfill({ status: 503, body: 'down for the test' }) : route.fallback()));
      await goto(page, `${lit.url}/v2/`);
      await within(page, 'the picture failed', page.waitForFunction(() => window.glowstack.house()?.state === 'fallback'));
      const fallback = page.locator('[data-house-fallback]');
      assert.match(await within(page, 'its words', fallback.innerText()), /The picture of the house couldn’t be loaded/);
      assert.match(await said(page), /couldn’t be loaded/, 'the failure is said');
      fail = false;
      await within(page, 'Try again', fallback.getByRole('button', { name: 'Try again' }).click());
      await within(page, 'drawn after Try again', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
      assert.equal(await said(page), 'The picture of the house has loaded.', 'its coming back is said');
      await within(page, 'the route let go', broken.stop());

      // Every light table held, until let go: the page's own first load, then each Try again's.
      const asked = takes();
      const held = [];
      let holding = true;
      const stuck = await routed(page, /\/api\/ui\/v1\/geometry/, (route) => {
        asked.took();
        if (!holding) return route.fallback();
        held.push(route); // taken and not answered until let go (routed keeps it held)
        return undefined;
      });
      await goto(page, `${lit.url}/v2/`);
      await within(page, 'its light table asked for and held', asked.reach(1));
      await within(page, 'the clock past the bound', page.clock.runFor(20_000 + 100));
      await within(page, 'not answered in time: said', page.waitForFunction(() => document.querySelector('[data-house-fallback]')?.getAttribute('data-why') === 'slow'));
      assert.match(await within(page, 'its words', fallback.innerText()), /taking too long to load/);
      assert.match(await said(page), /taking too long to load/, 'the bound is said');
      const again = fallback.getByRole('button', { name: 'Try again' });
      await within(page, 'Try again', again.click());
      await within(page, "Try again's request", asked.reach(2));
      await within(page, 'Trying again: shown', page.waitForFunction(() => document.querySelector('[data-house-fallback]')?.hasAttribute('data-retrying')));
      assert.match(await within(page, 'its words, trying', fallback.innerText()), /Trying again…/);
      assert.equal(await said(page), 'Trying again…', 'trying again is said');
      // Pressed again while its load is on the way, by the pointer and by the keyboard: nothing more is asked.
      await within(page, 'a second press', again.click({ force: true }));
      await within(page, 'the keyboard on it', again.focus());
      await within(page, 'Space', page.keyboard.press('Space'));
      await within(page, 'a moment on', page.clock.runFor(1000));
      assert.equal(asked.count, 2, `one request for one Try again, its second press and Space asking nothing (${asked.count} asked)`);
      // Its own load reaches its bound: said again, and Try again can be pressed.
      await within(page, "the retry's bound", page.clock.runFor(20_000));
      await within(page, 'slow again, Try again pressable', page.waitForFunction(() => { const f = document.querySelector('[data-house-fallback]'); return f?.getAttribute('data-why') === 'slow' && !f.hasAttribute('data-retrying'); }));
      holding = false;
      await within(page, 'Try again, let through', again.click());
      await within(page, 'drawn after Try again', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
      assert.equal(await said(page), 'The picture of the house has loaded.');
      // The held requests answered late: nothing changes.
      for (const r of held) await within(page, 'an old request answered late', r.fulfill({ status: 503, body: 'late' }));
      await within(page, 'the stuck route let go', stuck.stop());
      await within(page, 'a moment after', page.clock.runFor(500));
      assert.equal(await within(page, 'still drawn', page.evaluate(() => window.glowstack.house()?.state)), 'drawn', "the old requests' late answers change nothing");
    } finally {
      await ctx.close();
    }
  });

  // HS review 1, M1: the site document, which every screen waits for, failed or not answered in time. A screen gated on
  // it (the desk's studio, a place on the phone) says so above its gray shape with Try again, which reaches it; Tonight,
  // whose picture is mounted, says so in the picture's place, and its Try again reaches the rest of Tonight. A late
  // answer from a request a newer one replaced is never taken.
  test('HS review 1, M1: a site document failed or not answered in time: the studio, a place and Tonight say so, and Try again reaches each', { skip }, async () => {
    const run = async (opts, path, check) => {
      const ctx = await browser.newContext(opts);
      await ctx.clock.install();
      const page = await ctx.newPage();
      try {
        await check(page, path);
      } finally {
        await ctx.close();
      }
    };
    // The studio, the site answered 500: said with Try again; let through, the studio draws, and that is said.
    await run(DESK, '', async (page, path) => {
      let fail = true;
      const r = await routed(page, /\/api\/ui\/v1\/site\b/, (route) => (fail ? route.fulfill({ status: 500, body: 'down for the test' }) : route.fallback()));
      await goto(page, `${lit.url}/v2/${path}`);
      await within(page, 'the studio says it failed', page.waitForFunction(() => document.querySelector('[data-site-wait="failed"]') && document.querySelector('[data-studio][data-loading]')));
      const wait = page.locator('[data-site-wait]');
      assert.match(await within(page, 'its words', wait.innerText()), /This screen couldn’t be loaded/);
      assert.equal(await page.locator('[data-house]').count(), 0, 'the studio waits for the site before its picture');
      fail = false;
      await within(page, 'Try again', wait.getByRole('button', { name: 'Try again' }).click());
      await within(page, 'the studio drawn', page.waitForFunction(() => document.querySelector('[data-studio]:not([data-loading])') && window.glowstack.house()?.state === 'drawn'));
      await within(page, 'its coming back said', page.waitForFunction(() => [...document.querySelectorAll('[role="status"]')].some((e) => e.textContent === 'This screen has loaded.')));
      await within(page, 'the route let go', r.stop());
    });
    // A place on the phone, the site held: after the bound, said; Try again is busy while its request is held, a
    // second press asks nothing; let through, the place is shown; the first request answered late changes nothing.
    const place = site.places.find((p) => !p.everything && p.lights > 0);
    await run(PHONE, `place/${encodeURIComponent(place.id)}`, async (page, path) => {
      const asked = takes();
      const held = [];
      let holding = true;
      const r = await routed(page, /\/api\/ui\/v1\/site\b/, (route) => {
        asked.took();
        if (!holding) return route.fallback();
        held.push(route);
        return undefined;
      });
      await goto(page, `${lit.url}/v2/${path}`);
      await within(page, 'its site document asked for and held', asked.reach(1));
      await within(page, 'the clock past the bound', page.clock.runFor(20_000 + 100));
      await within(page, 'the place says it is slow', page.waitForFunction(() => !!document.querySelector('[data-site-wait="slow"]')));
      const wait = page.locator('[data-site-wait]');
      assert.match(await within(page, 'its words', wait.innerText()), /This screen is taking too long to load/);
      const n = asked.count;
      await within(page, 'Try again', wait.getByRole('button', { name: 'Try again' }).click());
      await within(page, "Try again's request", asked.reach(n + 1));
      await within(page, 'trying again', page.waitForFunction(() => !!document.querySelector('[data-site-wait="retrying"]')));
      assert.match(await within(page, 'its words, trying', wait.innerText()), /Trying again…/);
      await within(page, 'a second press', wait.getByRole('button', { name: 'Try again' }).click({ force: true }));
      await within(page, 'a moment on', page.clock.runFor(1000));
      assert.equal(asked.count, n + 1, 'a second press while trying again asks nothing');
      // The retry's request let through: the place.
      holding = false;
      await within(page, "the retry's request let through", held.pop().fallback());
      await within(page, 'the place shown', page.waitForFunction(() => !document.querySelector('[data-site-wait]') && window.glowstack.house()?.state === 'drawn'));
      // The first request answered late, with another document: not taken.
      for (const h of held) await within(page, 'the first request answered late', h.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...site, places: [] }) }));
      await within(page, 'a moment after', page.clock.runFor(500));
      assert.ok(await page.getByText(place.name).first().isVisible(), "the place is still shown: the replaced request's answer was not taken");
      await within(page, 'the route let go', r.stop());
    });
    // Tonight, the site answered 500: its picture's place says so (no list: no document), with Try again; let through,
    // the house draws.
    await run(PHONE, '', async (page, path) => {
      let fail = true;
      const r = await routed(page, /\/api\/ui\/v1\/site\b/, (route) => (fail ? route.fulfill({ status: 500, body: 'down for the test' }) : route.fallback()));
      await goto(page, `${lit.url}/v2/${path}`);
      await within(page, "Tonight's picture says it failed", page.waitForFunction(() => document.querySelector('[data-house-fallback]')?.getAttribute('data-why') === 'failed'));
      const fallback = page.locator('[data-house-fallback]');
      assert.match(await within(page, 'its words', fallback.innerText()), /The picture of the house couldn’t be loaded\./);
      fail = false;
      await within(page, 'Try again', fallback.getByRole('button', { name: 'Try again' }).click());
      await within(page, 'drawn', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
      await within(page, 'the route let go', r.stop());
    });
  });

  // HS review 1, M3 and S1: the list in the picture's stead is in the picture's own room: in the studio the stage keeps
  // the size it is drawn at, the list scrolls inside it, and nothing else on the screen moves; in the show editor its
  // transport stays where it is and can be pressed. On the phone's Tonight a row opens its place, as a tap on it would.
  test('HS review 1, M3 and S1: the list in the picture\'s place keeps to its room, and on Tonight a row opens its place', { skip }, async () => {
    const boxes = (page) => page.evaluate(() => {
      const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; };
      const f = document.querySelector('[data-house-fallback]');
      const list = f?.querySelector('ul');
      return { stage: r(document.querySelector('[data-house] [class*="_stage_"]')), fallback: r(f), list: list ? [list.scrollHeight, list.clientHeight] : null, scroll: [document.scrollingElement.scrollHeight, innerHeight] };
    });
    // The studio: the stage drawn, then the light table failing (a reload of the config starts a load): the same box.
    {
      const ctx = await browser.newContext(DESK);
      const page = await ctx.newPage();
      try {
        await goto(page, `${lit.url}/v2/`);
        await within(page, 'the studio drawn', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
        const drawn = await boxes(page);
        const r2 = await routed(page, /\/api\/ui\/v1\/geometry/, (route) => route.fulfill({ status: 500, body: 'down for the test' }));
        await goto(page, `${lit.url}/v2/`);
        await within(page, 'the studio failed', page.waitForFunction(() => window.glowstack.house()?.state === 'fallback'));
        const failed = await boxes(page);
        assert.deepEqual(failed.stage, drawn.stage, `the stage keeps its box: ${JSON.stringify({ drawn, failed })}`);
        assert.deepEqual(failed.fallback, failed.stage, 'the list is in the picture\'s room exactly');
        assert.deepEqual(failed.scroll, drawn.scroll, 'the page is no longer for it');
        const rows = await page.locator('[data-house-fallback] li').count();
        assert.equal(await page.locator('[data-house-fallback] li button').count(), rows, "each of the studio's rows chooses its place (S1)");
        await within(page, 'the route let go', r2.stop());
      } finally {
        await ctx.close();
      }
    }
    // The show editor, both pictures failed: the transport is where it is drawn with them, and Play can be pressed.
    {
      const ctx = await browser.newContext(DESK);
      const page = await ctx.newPage();
      try {
        await goto(page, `${lit.url}/v2/shows/%3Anew`);
        await within(page, 'the editor drawn', page.waitForFunction(() => document.querySelectorAll('[data-house="drawn"]').length === 2));
        const play = page.getByRole('button', { name: 'Play', exact: true });
        const at = await within(page, 'Play, drawn', play.boundingBox());
        const able = await within(page, 'Play, drawn: enabled or not', play.isEnabled());
        const r = await routed(page, /\/api\/ui\/v1\/geometry/, (route) => route.fulfill({ status: 500, body: 'down for the test' }));
        await goto(page, `${lit.url}/v2/shows/%3Anew`);
        await within(page, 'the editor failed', page.waitForFunction(() => document.querySelectorAll('[data-house="fallback"]').length === 2));
        // With FX4's layout the shared key under the pictures follows its entries (two rows drawn, one with both pictures
        // failed), and the transport, centered beside it, moves with it (16 px at 1440): Play stays in view, enabled.
        const now = await within(page, 'Play, failed', play.boundingBox());
        assert.ok(now.y >= 0 && now.y + now.height <= 900 && Math.abs(now.y - at.y) <= 48, `the transport in view, near where it was: ${JSON.stringify({ at, now })}`);
        assert.equal(await within(page, 'Play enabled or not', play.isEnabled()), able, 'Play as it was drawn (FX4: a new show with no cues has its transport disabled, with its reason)');
        const top = await within(page, 'what is at Play', play.evaluate((b) => { const r = b.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return b === e || b.contains(e); }));
        assert.ok(top, 'Play is not covered');
        assert.equal(await page.locator('[data-house-fallback] li :is(a, button)').count(), 0, "the editor's rows lead nowhere: leaving would lose the rehearsal");
        await within(page, 'the route let go', r.stop());
      } finally {
        await ctx.close();
      }
    }
    // The show editor at 1024 by 768 (HS review 2, R2-S1: with FX4's layout its pictures are 114 px tall), both pictures
    // failed: in each, Try again is whole inside its stage; a list only with room for two rows, and without one the
    // words do not say the places are listed.
    {
      const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
      const page = await ctx.newPage();
      try {
        const r = await routed(page, /\/api\/ui\/v1\/geometry/, (route) => route.fulfill({ status: 500, body: 'down for the test' }));
        await goto(page, `${lit.url}/v2/shows/%3Anew`);
        await within(page, 'the narrow editor failed', page.waitForFunction(() => document.querySelectorAll('[data-house="fallback"]').length === 2));
        const read = await within(page, "the narrow editor's pictures", page.evaluate(() => [...document.querySelectorAll('[data-house="fallback"]')].map((h) => {
          const st = h.querySelector('[class*="_stage_"]').getBoundingClientRect();
          const f = h.querySelector('[data-house-fallback]');
          const b = f.querySelector('button')?.getBoundingClientRect();
          const list = f.querySelector('ul');
          return { stage: [Math.round(st.top), Math.round(st.bottom), Math.round(st.width), Math.round(st.height)], button: b ? [Math.round(b.top), Math.round(b.bottom)] : null, list: list ? list.clientHeight : null, words: f.querySelector('p').textContent };
        })));
        console.error(`the narrow editor's pictures: ${JSON.stringify(read)}`);
        for (const x of read) {
          assert.ok(x.button && x.button[0] >= x.stage[0] && x.button[1] <= x.stage[1], `Try again whole inside its stage: ${JSON.stringify(read)}`);
          if (x.list !== null) assert.ok(x.list >= 88, `a list has room for two rows: ${JSON.stringify(read)}`);
          else assert.doesNotMatch(x.words, /listed here instead/, `with no list, no word of one: ${JSON.stringify(read)}`);
        }
        await within(page, 'the route let go', r.stop());
      } finally {
        await ctx.close();
      }
    }
    // Tonight on a phone, the light table failing: a row opens its place.
    {
      const ctx = await browser.newContext(PHONE);
      const page = await ctx.newPage();
      try {
        const r = await routed(page, /\/api\/ui\/v1\/geometry/, (route) => route.fulfill({ status: 500, body: 'down for the test' }));
        await goto(page, `${lit.url}/v2/`);
        await within(page, 'the picture failed', page.waitForFunction(() => window.glowstack.house()?.state === 'fallback'));
        const b = await boxes(page);
        assert.deepEqual(b.fallback, b.stage, "the list is in the picture's room");
        assert.equal(b.stage[3], 260, "Tonight's picture's height");
        const row = page.locator('[data-house-fallback] li a').first();
        const name = (await within(page, 'a row', row.innerText())).split('\n')[0];
        const id = site.places.find((p) => p.name === name)?.id;
        assert.ok(id, `the row "${name}" is a place`);
        await within(page, 'a row pressed', row.click());
        await within(page, 'its place open', page.waitForFunction((id) => decodeURIComponent(location.pathname).endsWith(`/place/${id}`), id));
        await within(page, 'the route let go', r.stop());
      } finally {
        await ctx.close();
      }
    }
  });

  // HS review 2, R2-M1: a Try again answered 409 (the server reloaded past what was asked for) while the page's socket,
  // which brings the newer generation, is delayed. The reviewer's schedule, on the quiet server: the site held until
  // slow; the page's socket messages held; a place renamed from another screen (a new generation); Try again, let
  // through, answered 409 by the server. Then, at its bound, slow again and Try again pressable, never "Trying again…"
  // for ever; the socket let go, the screen draws. For a place's wait for the site, then for Tonight's picture.
  test('HS review 2, R2-M1: a Try again answered 409 while the newer generation is delayed is slow again at its bound, and draws once it comes', { skip }, async () => {
    const gs = quiet;
    const other = await browser.newContext(DESK);
    const sender = await other.newPage();
    const send = (what, name, args) => within(sender, what, sender.evaluate(([n, a]) => window.glowstack.send(n, a), [name, args]));
    try {
      await goto(sender, `${gs.url}/v2/`);
      await within(sender, 'the other screen live', sender.waitForFunction(() => document.querySelector('[data-gate][data-live="true"]')));
      const doc = await (await fetch(gs.url + '/api/ui/v1/site')).json();
      const place = doc.places.find((x) => !x.everything);
      for (const [where, path] of [['a place', `place/${encodeURIComponent(place.id)}`], ["Tonight's picture", '']]) {
        const ctx = await browser.newContext(PHONE);
        await ctx.clock.install();
        // The page's socket, through a proxy that holds what the server sends while frozen.
        let freeze = false;
        const kept = [];
        let toPage = null;
        await ctx.routeWebSocket(/\/api\/ui\/v1\//, (ws) => {
          toPage = ws;
          const server = ws.connectToServer();
          server.onMessage((m) => (freeze ? kept.push(m) : ws.send(m)));
        });
        const page = await ctx.newPage();
        let hold = true;
        const stale = takes();
        const r = await routed(page, /\/api\/ui\/v1\/site\b/, async (route) => {
          if (hold) return undefined; // held while the case runs (routed lets it go at stop)
          const res = await route.fetch();
          if (res.status() === 409) stale.took();
          return route.fulfill({ response: res });
        });
        const renamed = `${place.name} for R2-M1`;
        const from = (await (await fetch(gs.url + '/api/ui/v1/site')).json()).places.find((x) => x.id === place.id).name;
        try {
          await goto(page, `${gs.url}/v2/${path}`);
          await within(page, `${where}: live`, page.waitForFunction(() => document.querySelector('[data-gate][data-live="true"]')));
          await within(page, `${where}: the clock past the bound`, page.clock.runFor(20_000 + 100));
          const again = page.getByRole('button', { name: 'Try again', exact: true });
          await within(page, `${where}: slow, Try again`, again.waitFor({ timeout: 0 }));
          freeze = true;
          await send('a place renamed from another screen', 'place.rename', { place: place.id, expect: from, name: renamed });
          hold = false;
          await within(page, `${where}: Try again`, again.click());
          await within(page, `${where}: its request answered 409`, stale.reach(1));
          await within(page, `${where}: trying again`, page.waitForFunction(() => document.querySelector('[data-site-wait="retrying"], [data-house-fallback][data-retrying]')));
          await within(page, `${where}: the bound`, page.clock.runFor(20_000 + 100));
          await within(page, `${where}: slow again, not trying`, page.waitForFunction(() => !document.querySelector('[data-site-wait="retrying"], [data-house-fallback][data-retrying]') && !!document.querySelector('[data-site-wait="slow"], [data-house-fallback][data-why="slow"]')));
          assert.equal(await within(page, `${where}: Try again pressable`, again.getAttribute('aria-disabled')), null, `${where}: Try again can be pressed again`);
          // The socket let go: the newer generation comes, and the screen draws.
          freeze = false;
          for (const m of kept.splice(0)) toPage.send(m);
          await within(page, `${where}: drawn once the generation comes`, page.waitForFunction(() => !document.querySelector('[data-site-wait]') && window.glowstack.house()?.state === 'drawn'));
        } finally {
          await within(sender, 'the name put back', sender.evaluate(([n, a]) => window.glowstack.send(n, a), ['place.rename', { place: place.id, expect: renamed, name: from }])).catch(() => undefined);
          await r.stop();
          await ctx.close();
        }
      }
    } finally {
      await other.close();
    }
  });

  // HS2: a screen's own view of the house, a box of the site or the lights' own extent, through HouseStage's `home`
  // (given here through the diagnostics' home, which stands in for the prop through the same effect: no screen gives
  // one yet). The picture goes there, fitted (the points' extent at FILL of the canvas on one axis, none past it) and
  // centered, and is not moved (no Reset view); a person's move is, and Reset view returns to it, to the pixel; a resize
  // while unmoved keeps it; and with nothing given again, the site's own view, to the pixel of where it began.
  test("HS2: a screen's own view, a box or the lights' extent, is where the picture starts, is not moved, and Reset view and a resize return to it; none given, the site's view to the pixel", { skip }, async () => {
    const ctx = await browser.newContext(DESK);
    const page = await ctx.newPage();
    try {
      await goto(page, `${lit.url}/v2/`);
      await within(page, 'the studio drawn', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
      // Its start view, the site's own, fitted and drawn.
      await within(page, "the site's view drawn", page.waitForFunction(() => { const v = window.glowstack.house().fitted(); return !!v && v.home === '' && v.rev > 0 && v.drawn === v.rev; }));
      const reset = page.getByRole('button', { name: 'Reset view', exact: true });
      const lights = await diag(page, (d) => d.lights(400));
      assert.ok(lights.length > 50, `lights to frame: ${lights.length}`);
      const proj = (pts) => diag(page, (d, a) => d.project(a), pts);
      const canvas = () => page.evaluate(() => { const c = document.querySelector('canvas[role="img"]'); return [c.clientWidth, c.clientHeight]; });
      // How a set of points sits on the canvas: their extent as a share of the half-width and half-height from the
      // middle (1 is the edge), and that extent's middle.
      const fit = async (pts) => {
        const [w, h] = await canvas();
        const ps = await proj(pts);
        const xs = ps.map((p) => (p.x - w / 2) / (w / 2)), ys = ps.map((p) => (p.y - h / 2) / (h / 2));
        const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
        return { most: Math.max(-x0, x1, -y0, y1), fills: Math.max((x1 - x0) / 2, (y1 - y0) / 2), mid: [(x0 + x1) / 2, (y0 + y1) / 2], at: ps.map((p) => [p.x, p.y]) };
      };
      const framed = (f, what) => {
        assert.ok(f.most <= 0.92 + 0.02, `${what}: every point on the picture (${f.most.toFixed(3)} of the half-size)`);
        assert.ok(f.fills >= 0.92 - 0.05, `${what}: fitted to it, not just inside (${f.fills.toFixed(3)})`);
        assert.ok(Math.abs(f.mid[0]) < 0.03 && Math.abs(f.mid[1]) < 0.03, `${what}: centered (${f.mid.map((v) => v.toFixed(3))})`);
      };
      const same = (a, b, what, px = 1) => {
        const off = Math.max(...a.at.map((p, i) => Math.hypot(p[0] - b.at[i][0], p[1] - b.at[i][1])));
        assert.ok(off <= px, `${what}: ${off.toFixed(2)} px from where it was`);
      };
      // The view asked for, fitted and drawn (HS2 review, M2): the renderer's start view fitted for that home (by value),
      // a revision newer than the one before the asking, and that revision drawn; then not moved, and no Reset view.
      const fitted = () => diag(page, (d) => d.fitted());
      const unmoved = async (what, home, before, size) => {
        // Fitted at the canvas's size, both dimensions (and, for a resize, at the width asked for).
        await within(page, `${what}: fitted and drawn`, page.waitForFunction(([h, r, w]) => {
          const v = window.glowstack.house().fitted();
          const c = document.querySelector('canvas[role="img"]');
          return !!v && v.home === h && v.rev > r && v.drawn === v.rev && v.size[0] === c.clientWidth && v.size[1] === c.clientHeight && (w === null || v.size[0] === w);
        }, [home === undefined ? '' : JSON.stringify(home), before.rev, size ?? null]));
        assert.equal(await diag(page, (d) => d.moved()), false, `${what}: not moved`);
        assert.equal(await reset.count(), 0, `${what}: no Reset view`);
      };
      const moveAndReset = async (pts, before, what, home) => {
        const box = await page.locator('canvas[role="img"]').boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 30, { steps: 8 });
        await page.mouse.up();
        await within(page, `${what}: moved, Reset view`, reset.waitFor({ timeout: 0 }));
        assert.equal(await diag(page, (d) => d.moved()), true, `${what}: a person's move is moved`);
        const rev = await fitted();
        await within(page, `${what}: Reset view`, reset.click());
        await unmoved(`${what}, Reset view`, home, rev);
        same(await fit(pts), before, `${what}: Reset view returns to it`);
      };
      const site0 = await fit(lights);

      // A box of the site: the lights of the left half of the house.
      const xs = lights.map((p) => p[0]).sort((a, b) => a - b);
      const half = lights.filter((p) => p[0] <= xs[Math.floor(xs.length / 2)]);
      const b = [0, 1, 2].map((k) => Math.min(...half.map((p) => p[k]))).concat([0, 1, 2].map((k) => Math.max(...half.map((p) => p[k]))));
      const corners = Array.from({ length: 8 }, (_, i) => [b[i & 1 ? 3 : 0], b[i & 2 ? 4 : 1], b[i & 4 ? 5 : 2]]);
      let rev = await fitted();
      await diag(page, (d, a) => d.home(a), b);
      await unmoved('a box', b, rev);
      const boxed = await fit(corners);
      framed(boxed, 'a box');
      await moveAndReset(corners, boxed, 'a box', b);

      // A long thin box (HS2 review, M1): the house's whole width, a meter deep and a meter tall, at its front.
      const ys = lights.map((p) => p[1]);
      const thin = [xs[0], Math.min(...ys), 0, xs.at(-1), Math.min(...ys) + 1, 1];
      const thinCorners = Array.from({ length: 8 }, (_, i) => [thin[i & 1 ? 3 : 0], thin[i & 2 ? 4 : 1], thin[i & 4 ? 5 : 2]]);
      rev = await fitted();
      await diag(page, (d, a) => d.home(a), thin);
      await unmoved('a long thin box', thin, rev);
      framed(await fit(thinCorners), 'a long thin box');

      // The lights' own extent; then a resize while unmoved keeps it.
      rev = await fitted();
      await diag(page, (d) => d.home('lights'));
      await unmoved("the lights' extent", 'lights', rev);
      const lit0 = await fit(lights);
      framed(lit0, "the lights' extent");
      await moveAndReset(lights, lit0, "the lights' extent", 'lights');
      // Resized while unmoved: fitted again at the new size (the renderer's, not only the canvas's CSS width).
      const [w0] = await canvas();
      rev = await fitted();
      await page.setViewportSize({ width: 1200, height: 860 });
      await within(page, 'resized', page.waitForFunction((w) => document.querySelector('canvas[role="img"]').clientWidth !== w, w0));
      await unmoved("the lights' extent, resized", 'lights', rev, (await canvas())[0]);
      framed(await fit(lights), "the lights' extent, resized while unmoved");
      rev = await fitted();
      await page.setViewportSize(DESK.viewport);
      await within(page, 'resized back', page.waitForFunction((w) => document.querySelector('canvas[role="img"]').clientWidth === w, w0));
      await unmoved("the lights' extent, resized back", 'lights', rev, w0);

      // None given again: the site's own view, to the pixel of where the picture began.
      rev = await fitted();
      await diag(page, (d) => d.home(undefined));
      await unmoved('the prop again (none)', undefined, rev);
      same(await fit(lights), site0, "none given: the site's own view", 0.5);
    } finally {
      await ctx.close();
    }
  });

  // HS2 review, M1, as drawn: under a low site camera (the site's document served with its camera's direction replaced:
  // the review's [3, -1, 0.2], then [3, -1, 0.01], below the controls' least polar angle), the review's long thin box
  // [1000, -500, 0, 1100, -499, 1] is framed on the picture as the renderer keeps its camera: every corner inside FILL
  // of the canvas, FILL of it on one axis, the extent centered. The iterated fit drew it off center and at 44% of the
  // height; a fit for the unclamped direction drew corners off the picture.
  test("HS2 review, M1: under a low site camera, the review's long thin box is drawn framed and centered, a camera below the controls' limit included", { skip }, async () => {
    for (const direction of [[3, -1, 0.2], [3, -1, 0.01]]) {
      const ctx = await browser.newContext(DESK);
      const page = await ctx.newPage();
      try {
        const r = await routed(page, /\/api\/ui\/v1\/site\b/, async (route) => {
          const res = await route.fetch();
          const doc = await res.json();
          doc.cameras = [{ ...(doc.cameras?.[0] ?? { id: 'home', name: 'Home' }), direction, from: undefined, to: undefined, fov: 35 }];
          return route.fulfill({ response: res, json: doc });
        });
        await goto(page, `${lit.url}/v2/`);
        await within(page, `${direction}: drawn`, page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
      for (const b of [[1000, -500, 0, 1100, -499, 1], [-1000, -1, 0, 1000, 1, 1]]) {
        const before = await diag(page, (d) => d.fitted());
        await diag(page, (d, a) => d.home(a), b);
        await within(page, `${direction}: the box fitted and drawn`, page.waitForFunction(([h, rev]) => {
          const v = window.glowstack.house().fitted();
          return !!v && v.home === h && v.rev > rev && v.drawn === v.rev;
        }, [JSON.stringify(b), before?.rev ?? -1]));
        const read = await page.evaluate((bx) => {
          const c = document.querySelector('canvas[role="img"]');
          const [w, h] = [c.clientWidth, c.clientHeight];
          const pts = Array.from({ length: 8 }, (_, i) => [bx[i & 1 ? 3 : 0], bx[i & 2 ? 4 : 1], bx[i & 4 ? 5 : 2]]);
          const ps = window.glowstack.house().project(pts);
          const xs = ps.map((p) => (p.x - w / 2) / (w / 2)), ys = ps.map((p) => (p.y - h / 2) / (h / 2));
          const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
          // visible: inside the canvas and inside the camera's clipping planes (house.ts's project).
          return { size: [w, h], most: Math.max(-x0, x1, -y0, y1), fills: Math.max((x1 - x0) / 2, (y1 - y0) / 2), mid: [(x0 + x1) / 2, (y0 + y1) / 2], visible: ps.every((p) => p.visible), moved: window.glowstack.house().moved() };
        }, b);
        const what = `${direction}, the box ${JSON.stringify(b)}, at ${read.size.join(' by ')}`;
        console.error(`HS2, M1 as drawn, ${what}: ${JSON.stringify(read)}`);
        assert.ok(read.visible && read.most <= 0.92 + 0.005, `${what}: every corner on the picture (${read.most.toFixed(4)})`);
        assert.ok(read.fills >= 0.92 - 0.005, `${what}: FILL of the picture on one axis (${read.fills.toFixed(4)})`);
        assert.ok(Math.abs(read.mid[0]) < 0.005 && Math.abs(read.mid[1]) < 0.005, `${what}: centered (${read.mid.map((v) => v.toFixed(4))})`);
        assert.equal(read.moved, false, `${what}: not moved`);
      }
        await within(page, 'the route let go', r.stop());
      } finally {
        await ctx.close();
      }
    }
  });

  // HS2 review 2, M2: a home given between a size change and the ResizeObserver's call is fitted for the size the
  // canvas has, and the camera has that size too: the observer's calls held (the review's schedule), the window resized
  // and 'lights' given; once fitted and drawn at the canvas's size (both dimensions), the lights are framed and centered
  // as drawn, before the held calls run; let go, they change nothing.
  test('HS2 review 2, M2: a home given before the ResizeObserver has run is fitted and drawn at the size the canvas has', { skip }, async () => {
    const ctx = await browser.newContext(DESK);
    await ctx.addInitScript(() => {
      window.__holdRO = false;
      window.__heldRO = [];
      const Original = window.ResizeObserver;
      // The picture's own observers (those that watch its canvas): FX10's studio lays the stack out beside the left
      // column, so a window resized changes what the stack needs, and the stack's observer, let go, resizes the picture;
      // that is a new size, fitted again, not the schedule this read is about.
      window.ResizeObserver = class extends Original {
        constructor(fn) {
          super((...args) => (window.__holdRO && this.__canvas ? window.__heldRO.push(() => fn(...args)) : fn(...args)));
        }
        observe(target, options) {
          if (target instanceof HTMLCanvasElement) this.__canvas = true;
          return super.observe(target, options);
        }
      };
    });
    const page = await ctx.newPage();
    try {
      await goto(page, `${lit.url}/v2/`);
      await within(page, 'the studio drawn', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
      await within(page, "the site's view drawn", page.waitForFunction(() => { const v = window.glowstack.house().fitted(); return !!v && v.rev > 0 && v.drawn === v.rev; }));
      const lights = await diag(page, (d) => d.lights(400));
      const read = () => page.evaluate((pts) => {
        const c = document.querySelector('canvas[role="img"]');
        const [w, h] = [c.clientWidth, c.clientHeight];
        const ps = window.glowstack.house().project(pts);
        const xs = ps.map((p) => (p.x - w / 2) / (w / 2)), ys = ps.map((p) => (p.y - h / 2) / (h / 2));
        const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
        return { css: [w, h], buffer: [c.width, c.height], fitted: window.glowstack.house().fitted(), held: window.__heldRO.length, most: Math.max(-x0, x1, -y0, y1), fills: Math.max((x1 - x0) / 2, (y1 - y0) / 2), mid: [(x0 + x1) / 2, (y0 + y1) / 2], at: ps.map((p) => [p.x, p.y]) };
      }, lights);
      const framed = (v, what) => {
        assert.ok(v.most <= 0.92 + 0.02 && v.fills >= 0.92 - 0.05 && Math.abs(v.mid[0]) < 0.03 && Math.abs(v.mid[1]) < 0.03, `${what}: framed and centered as drawn: ${JSON.stringify({ css: v.css, buffer: v.buffer, size: v.fitted.size, most: v.most, fills: v.fills, mid: v.mid })}`);
      };
      const before = await diag(page, (d) => d.fitted());
      const w0 = (await read()).css[0];
      await page.evaluate(() => { window.__holdRO = true; });
      await page.setViewportSize({ width: 1200, height: 860 });
      await within(page, 'the canvas resized', page.waitForFunction((w) => document.querySelector('canvas[role="img"]').clientWidth !== w, w0));
      await diag(page, (d) => d.home('lights'));
      await within(page, "the lights' home fitted and drawn at the canvas's size", page.waitForFunction((r) => {
        const v = window.glowstack.house().fitted();
        const c = document.querySelector('canvas[role="img"]');
        return !!v && v.home === '"lights"' && v.rev > r && v.drawn === v.rev && v.size[0] === c.clientWidth && v.size[1] === c.clientHeight;
      }, before.rev));
      const held = await read();
      assert.ok(held.held > 0, `the observer's calls held: ${held.held}`);
      framed(held, 'fitted before the observer has run');
      await page.evaluate(() => { window.__holdRO = false; for (const f of window.__heldRO.splice(0)) f(); });
      await within(page, 'the held calls run and drawn', page.waitForFunction(() => { const v = window.glowstack.house().fitted(); return v.drawn === v.rev; }));
      const after = await read();
      framed(after, 'after the observer has run');
      const off = Math.max(...after.at.map((p, i) => Math.hypot(p[0] - held.at[i][0], p[1] - held.at[i][1])));
      assert.ok(off <= 1, `the observer's calls change nothing once run: ${off.toFixed(2)} px`);
    } finally {
      await ctx.close();
    }
  });

  // FX10, point 3b: the picture follows the studio's left column as it slides, drawn at each width. Setting the drawing
  // buffer's size clears it, and a resize is noticed after layout (a ResizeObserver's), so a draw left for the next frame
  // showed an empty picture at each step. The page's animation frames held (none runs), the window narrowed: once the
  // canvas has its new size, the house has been drawn at it already, with no frame run. Plant: house.ts's resize()
  // asking for the next frame's draw (invalidate) again fails at "drawn with no frame run".
  test('FX10: a picture resized is drawn at its new size before the next frame, so a slide never shows it empty', { skip }, async () => {
    const ctx = await browser.newContext(DESK);
    const page = await ctx.newPage();
    try {
      await goto(page, `${lit.url}/v2/`);
      await within(page, 'the studio drawn', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
      await within(page, "the site's view drawn", page.waitForFunction(() => { const v = window.glowstack.house().fitted(); return !!v && v.rev > 0 && v.drawn === v.rev; }));
      const before = await page.evaluate(() => {
        // Every animation frame from here on is held, never run.
        window.__frames = [];
        window.requestAnimationFrame = (cb) => window.__frames.push(cb);
        const c = document.querySelector('canvas[role="img"]');
        return { renders: window.glowstack.house().stats().renders, width: c.clientWidth };
      });
      await page.setViewportSize({ width: 1200, height: 860 });
      // Polled on an interval: the page's animation frames are held.
      await within(page, 'the canvas resized, its buffer too', page.waitForFunction((w) => { const c = document.querySelector('canvas[role="img"]'); return c.clientWidth !== w && c.width === Math.round(c.clientWidth * devicePixelRatio); }, before.width, { polling: 50 }));
      const after = await page.evaluate(() => ({ renders: window.glowstack.house().stats().renders, held: window.__frames.length }));
      assert.ok(after.renders > before.renders, `drawn with no frame run: ${JSON.stringify({ before, after })}`);
    } finally {
      await ctx.close();
    }
  });

  // HS3: a screen says how much of the picture it draws over (`covered`, given here through the diagnostics' stand-in,
  // through the prop's own effect), and the fit keeps the subject in what is left. Without it, the studio's pose is
  // main's (455d33fd's own build, on this file's lit server, measured before HS3: slices/HS3/default-main-lit.json). With it, at two canvas sizes and two margins,
  // once the fit for that margin is acknowledged by value, at the canvas's size, and drawn: every placed light's center
  // is inside the clear box, the lights centered there. Unmoved, a new margin refits; moved, it does not, and Reset view
  // fits the current margin.
  /** hs3Key is a cover as the stage keeps it (camera.ts's coveredKey): its four edges in one order, '' for none. */
  const hs3Key = (c) => {
    if (!c) return '';
    const e = [c.top, c.right, c.bottom, c.left].map((v) => (typeof v === 'number' && v > 0 ? v : 0));
    return e.every((v) => v === 0) ? '' : JSON.stringify(e);
  };
  const HS3_MAIN = { canvas: [1032, 529], at: [[399.8, 342.84], [503.15, 317.54], [373.14, 283.08], [394.37, 289.01], [303.16, 422.31]] };
  test('HS3: a picture partly covered by its screen keeps its subject in what is left, refits for a new margin unless moved, and without the option is main\'s', { skip }, async () => {
    const ctx = await browser.newContext(DESK);
    const page = await ctx.newPage();
    try {
      await goto(page, `${lit.url}/v2/`);
      await within(page, 'the studio drawn', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
      await within(page, "the site's view drawn", page.waitForFunction(() => { const v = window.glowstack.house().fitted(); return !!v && v.rev > 0 && v.drawn === v.rev; }));
      const grid = [[0, 0, 0], [10, 0, 0], [0, 10, 0], [0, 0, 6], [-10, -10, 3]];
      const pose = () => page.evaluate((g) => {
        const c = document.querySelector('canvas[role="img"]');
        return { canvas: [c.clientWidth, c.clientHeight], at: window.glowstack.house().project(g).map((p) => [p.x, p.y]) };
      }, grid);
      const asMain = (now, what) => {
        assert.deepEqual(now.canvas, HS3_MAIN.canvas, `${what}: the canvas main draws`);
        const off = Math.max(...now.at.map((p, i) => Math.hypot(p[0] - HS3_MAIN.at[i][0], p[1] - HS3_MAIN.at[i][1])));
        assert.ok(off <= 0.05, `${what}: main's pose (${off.toFixed(3)} px from it)`);
      };
      asMain(await pose(), 'without the option');
      const lights = await diag(page, (d) => d.lights(100000));
      const reset = page.getByRole('button', { name: 'Reset view', exact: true });
      // The fit for a margin, by value (its four edges in one order: camera.ts's coveredKey), at the canvas's size, drawn:
      // a revision newer than r.
      const fittedFor = (covered, r) => within(page, `fitted for ${JSON.stringify(covered)}`, page.waitForFunction(([c, r]) => {
        const v = window.glowstack.house().fitted();
        const cv = document.querySelector('canvas[role="img"]');
        return !!v && v.covered === c && v.rev > r && v.drawn === v.rev && v.size[0] === cv.clientWidth && v.size[1] === cv.clientHeight;
      }, [hs3Key(covered), r]));
      const inside = async (covered, what) => {
        const read = await page.evaluate(([pts, cov]) => {
          const c = document.querySelector('canvas[role="img"]');
          const [w, h] = [c.clientWidth, c.clientHeight];
          const box = [cov.left ?? 0, cov.top ?? 0, w - (cov.right ?? 0), h - (cov.bottom ?? 0)];
          const ps = window.glowstack.house().project(pts);
          // Inside the clear box and visible (inside the camera's clipping planes too: HS3 review 1, S1).
          const out = ps.filter((p) => !(p.visible && p.x >= box[0] && p.x <= box[2] && p.y >= box[1] && p.y <= box[3]));
          const xs = ps.map((p) => p.x), ys = ps.map((p) => p.y);
          const mid = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
          return { size: [w, h], box, outside: out.length, of: ps.length, mid, boxMid: [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], halves: [(box[2] - box[0]) / 2, (box[3] - box[1]) / 2] };
        }, [lights, covered]);
        assert.equal(read.outside, 0, `${what}: every placed light inside the clear box ${JSON.stringify(read.box)} of ${read.size.join(' by ')} (${read.outside} of ${read.of} outside)`);
        // The subject (the site's box) is centered in the clear box; the lights within it, near its middle.
        assert.ok(Math.abs(read.mid[0] - read.boxMid[0]) <= read.halves[0] * 0.35 && Math.abs(read.mid[1] - read.boxMid[1]) <= read.halves[1] * 0.35, `${what}: the lights about the clear box's middle (${read.mid.map((v) => v.toFixed(1))} against ${read.boxMid.map((v) => v.toFixed(1))})`);
        return read;
      };
      const margins = [{ bottom: 120 }, { top: 40, right: 300 }];
      for (const size of [DESK.viewport, { width: 1200, height: 860 }]) {
        await page.setViewportSize(size);
        for (const covered of margins) {
          const r = (await diag(page, (d) => d.fitted())).rev;
          await diag(page, (d, c) => d.covered(c), covered);
          await fittedFor(covered, r);
          await inside(covered, `${size.width} by ${size.height}, ${JSON.stringify(covered)}`);
        }
      }
      // Unmoved, a new margin refits (above); moved, a new one does not; Reset view fits the current one.
      const box = await page.locator('canvas[role="img"]').boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 30, { steps: 8 });
      await page.mouse.up();
      await within(page, 'moved, Reset view', reset.waitFor({ timeout: 0 }));
      const movedAt = await pose();
      const rMoved = (await diag(page, (d) => d.fitted())).rev;
      await diag(page, (d, c) => d.covered(c), margins[0]);
      await within(page, 'the new margin taken', page.waitForFunction((c) => window.glowstack.house().fitted().covered === c, hs3Key(margins[0])));
      await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
      assert.equal((await diag(page, (d) => d.fitted())).rev, rMoved, 'moved: a new margin does not refit');
      const still = await pose();
      assert.ok(Math.max(...still.at.map((p, i) => Math.hypot(p[0] - movedAt.at[i][0], p[1] - movedAt.at[i][1]))) <= 0.01, 'moved: the picture stays where the person put it');
      await within(page, 'Reset view', reset.click());
      await fittedFor(margins[0], rMoved);
      await inside(margins[0], 'Reset view after a new margin, moved');
      // HS3 review 1, S1: the lights as the home under a cover: their extent centered on the clear box, filling FILL of it
      // on one axis, every one visible.
      await page.setViewportSize(DESK.viewport);
      {
        const covered = { bottom: 140, left: 90 };
        const r0 = (await diag(page, (d) => d.fitted())).rev;
        await diag(page, (d) => d.home('lights'));
        await diag(page, (d, c) => d.covered(c), covered);
        await within(page, "the lights' home fitted for the cover", page.waitForFunction(([c, r]) => {
          const v = window.glowstack.house().fitted();
          return !!v && v.home === '"lights"' && v.covered === c && v.rev > r && v.drawn === v.rev;
        }, [hs3Key(covered), r0]));
        const read = await inside(covered, "the lights' home under a cover");
        const ext = await page.evaluate((pts) => {
          const ps = window.glowstack.house().project(pts);
          return [Math.min(...ps.map((p) => p.x)), Math.max(...ps.map((p) => p.x)), Math.min(...ps.map((p) => p.y)), Math.max(...ps.map((p) => p.y))];
        }, lights);
        const fills = Math.max((ext[1] - ext[0]) / 2 / read.halves[0], (ext[3] - ext[2]) / 2 / read.halves[1]);
        assert.ok(Math.abs(read.mid[0] - read.boxMid[0]) <= 0.5 && Math.abs(read.mid[1] - read.boxMid[1]) <= 0.5, `the lights' home: centered on the clear box (${read.mid.map((v) => v.toFixed(2))} against ${read.boxMid.map((v) => v.toFixed(2))})`);
        assert.ok(Math.abs(fills - 0.92) <= 0.005, `the lights' home: FILL of the clear box on one axis (${fills.toFixed(4)})`);
        await diag(page, (d) => d.home(undefined));
      }
      // None again: main's pose.
      const r = (await diag(page, (d) => d.fitted())).rev;
      await diag(page, (d) => d.covered(undefined));
      await fittedFor(null, r);
      asMain(await pose(), 'the option taken away');
    } finally {
      await ctx.close();
    }
  });

  // HS3 review 1, M1, M2 and M3, on the studio.
  // M1: a cover that leaves less than a tenth of a side keeps the subject in what is left; one pixel more on either side
  // of that tenth, on both axes, with no home and with the lights' home, every light inside the clear part and visible.
  // M2: under a held press, a new cover or home moves nothing (its fit revision unchanged, the picture where it was);
  // released unmoved, it fits; after a drag, it does not, and Reset view does. M3 (on the quiet house, where nothing but
  // a fit draws): a cover written in another order, or with its zeros, is the same value: no fit, no render.
  test('HS3 review 1: a cover past a tenth keeps the subject in the clear part; nothing refits under a held press; a cover is one value whatever its order', { skip }, async () => {
    const fitted = (page) => diag(page, (d) => d.fitted());
    const fittedFor = (page, covered, home, r) => within(page, `fitted for ${JSON.stringify(covered)}`, page.waitForFunction(([c, h, r]) => {
      const v = window.glowstack.house().fitted();
      const cv = document.querySelector('canvas[role="img"]');
      return !!v && v.covered === c && v.home === h && v.rev > r && v.drawn === v.rev && v.size[0] === cv.clientWidth && v.size[1] === cv.clientHeight;
    }, [hs3Key(covered), home === undefined ? '' : JSON.stringify(home), r]));
    const outside = (page, pts, cov) => page.evaluate(([pts, cov]) => {
      const c = document.querySelector('canvas[role="img"]');
      const [w, h] = [c.clientWidth, c.clientHeight];
      const box = [cov.left ?? 0, cov.top ?? 0, w - (cov.right ?? 0), h - (cov.bottom ?? 0)];
      return window.glowstack.house().project(pts).filter((p) => !(p.visible && p.x >= box[0] - 0.01 && p.x <= box[2] + 0.01 && p.y >= box[1] - 0.01 && p.y <= box[3] + 0.01)).length;
    }, [pts, cov]);
    const probes = [[0, 0, 0], [10, 0, 0], [0, 10, 0], [0, 0, 6], [-10, -10, 3]];
    const at = (page) => diag(page, (d, g) => d.project(g).map((p) => [p.x, p.y]), probes);
    const off = (a, b) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])));
    {
      const ctx = await browser.newContext(DESK);
      const page = await ctx.newPage();
      try {
        await goto(page, `${lit.url}/v2/`);
        await within(page, 'the studio drawn', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
        await within(page, "the site's view drawn", page.waitForFunction(() => { const v = window.glowstack.house().fitted(); return !!v && v.rev > 0 && v.drawn === v.rev; }));
        const lights = await diag(page, (d) => d.lights(100000));
        const [w, h] = await page.evaluate(() => { const c = document.querySelector('canvas[role="img"]'); return [c.clientWidth, c.clientHeight]; });
        // M1: each side of a tenth of each side.
        const tenthH = Math.floor(h / 10), tenthW = Math.floor(w / 10);
        for (const home of [undefined, 'lights']) {
          for (const covered of [{ bottom: h - tenthH - 1 }, { bottom: h - tenthH + 1 }, { right: w - tenthW - 1 }, { right: w - tenthW + 1 }]) {
            const r = (await fitted(page)).rev;
            await diag(page, (d, a) => d.home(a), home);
            await diag(page, (d, c) => d.covered(c), covered);
            await fittedFor(page, covered, home, r);
            assert.equal(await outside(page, lights, covered), 0, `M1: ${home ?? 'no home'}, ${JSON.stringify(covered)} of ${w} by ${h}: every light inside the clear part, visible`);
          }
        }
        await diag(page, (d) => d.home(undefined));
        // M2: a press held, not moved: a new cover moves nothing until it is released, then fits.
        const box = await page.locator('canvas[role="img"]').boundingBox();
        const mid = [box.x + box.width / 2, box.y + box.height / 2];
        let r = (await fitted(page)).rev;
        await diag(page, (d, c) => d.covered(c), { bottom: 80 });
        await fittedFor(page, { bottom: 80 }, undefined, r);
        for (const [what, change, want] of [
          ['a new cover', (d) => d.covered({ bottom: 160 }), { covered: { bottom: 160 }, home: undefined }],
          ["the lights' home", (d) => d.home('lights'), { covered: { bottom: 160 }, home: 'lights' }],
        ]) {
          const before = await at(page);
          r = (await fitted(page)).rev;
          await page.mouse.move(...mid);
          await page.mouse.down();
          await diag(page, change);
          await within(page, `M2, ${what}: taken`, page.waitForFunction(([c, h]) => { const v = window.glowstack.house().fitted(); return v.covered === c && v.home === h; }, [hs3Key(want.covered), want.home === undefined ? '' : JSON.stringify(want.home)]));
          await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
          assert.equal((await fitted(page)).rev, r, `M2, ${what} under a held press: no fit`);
          assert.ok(off(await at(page), before) <= 0.01, `M2, ${what} under a held press: the picture where it was`);
          await page.mouse.up();
          await fittedFor(page, want.covered, want.home, r);
          assert.equal(await diag(page, (d) => d.moved()), false, `M2, ${what}: released unmoved, not moved`);
          assert.equal(await outside(page, lights, want.covered), 0, `M2, ${what}: released, fitted for it`);
        }
        await diag(page, (d) => d.home(undefined));
        // M2: a drag: a new cover during it and after it moves nothing; Reset view fits it.
        r = (await fitted(page)).rev;
        await page.mouse.move(...mid);
        await page.mouse.down();
        await page.mouse.move(mid[0] + 120, mid[1] + 30, { steps: 8 });
        const dragged = await at(page);
        await diag(page, (d) => d.covered({ bottom: 60 }));
        await within(page, 'M2, the drag: the cover taken', page.waitForFunction((c) => window.glowstack.house().fitted().covered === c, hs3Key({ bottom: 60 })));
        assert.ok(off(await at(page), dragged) <= 0.01, 'M2, during a drag: the picture where the drag put it');
        await page.mouse.up();
        await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
        assert.equal(await diag(page, (d) => d.moved()), true, 'M2, the drag moved it');
        assert.ok(off(await at(page), dragged) <= 0.01, 'M2, after the drag: no fit');
        const reset = page.getByRole('button', { name: 'Reset view', exact: true });
        r = (await fitted(page)).rev;
        await within(page, 'Reset view', reset.click());
        await fittedFor(page, { bottom: 60 }, undefined, r);
        assert.equal(await outside(page, lights, { bottom: 60 }), 0, 'M2, Reset view: fitted for the cover');
      } finally {
        await ctx.close();
      }
    }
    // M3, on the quiet house.
    {
      const ctx = await browser.newContext(DESK);
      const page = await ctx.newPage();
      try {
        await goto(page, `${quiet.url}/v2/`);
        await within(page, 'the quiet studio drawn', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
        let r = (await fitted(page)).rev;
        await diag(page, (d) => d.covered({ bottom: 90, top: 30 }));
        await fittedFor(page, { top: 30, bottom: 90 }, undefined, r);
        await settled(page);
        for (const same of [{ top: 30, bottom: 90 }, { top: 30, bottom: 90, left: 0, right: 0 }, { left: 0, bottom: 90, right: 0, top: 30 }]) {
          const before = { rev: (await fitted(page)).rev, renders: (await stats(page)).renders };
          await diag(page, (d, c) => d.covered(c), same);
          await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(ok)))));
          const now = { rev: (await fitted(page)).rev, renders: (await stats(page)).renders };
          assert.deepEqual(now, before, `M3: ${JSON.stringify(same)} is the same cover: no fit, no render`);
        }
        // A different value refits and draws.
        r = (await fitted(page)).rev;
        const renders = (await stats(page)).renders;
        await diag(page, (d) => d.covered({ top: 30, bottom: 91 }));
        await fittedFor(page, { top: 30, bottom: 91 }, undefined, r);
        assert.ok((await stats(page)).renders > renders, 'M3: a different cover refits and draws');
      } finally {
        await ctx.close();
      }
    }
  });

  // HS4: a strip drawn as a line is at least 1.5 CSS px across whatever the pixel ratio (a GL line is one device pixel:
  // the line is drawn in copies), as rendered: where the browser resamples the buffer (a ratio past its cap of 2, as a
  // phone's 3) too. It stays dashed: on the shallowest and the steepest clean not-wired run on the screen, each gap
  // between dashes is at least as long as the line is wide, and near an axis as long as the pattern's gap less a
  // pixel and a half (the copies' lengthening taken off the dash, not the gap). Under a view the house's faces are
  // quieter, and only there; a lit light's dot is not dimmed. At a desk at pixel ratios 1, 2 and 3, on the phone at 2
  // and 3, and with the ratio changed under a still page, both ways (HS4 review 1).
  //
  // readLines reads a page's not-wired runs, in its newest picture (the house's diagnostics' own): windows of lo to hi CSS px of each strip's lights, straight, up to five
  // a strip; the clean ones (one line, no ink beside it); of those the shallowest and the steepest, each asserted.
  async function readLines(page, what, lo, hi, leastGaps, shoot = null) {
    const looks = await diag(page, (d) => d.looks());
    const nw = site.strips.map((s, i) => ({ s, i })).filter(({ i }) => looks[i]?.state === 'not_wired');
    assert.ok(nw.length > 0, `${what}: strips not wired to read`);
    // The runs projected and the picture shot of one state (steadyShot).
    const { png, pts: runs } = await steadyShot(page, () => page.evaluate(async ([strips, lo, hi]) => {
      const r = await fetch(new URL('geometry', new URL(document.querySelector('meta[name="glowstack-api"]').content, document.baseURI)));
      const v = new DataView(await r.arrayBuffer());
      const pos = (i) => [v.getFloat32(16 + i * 16, true), v.getFloat32(20 + i * 16, true), v.getFloat32(24 + i * 16, true)];
      const c = [...document.querySelectorAll('canvas[role="img"]')].at(-1);
      const out = [];
      for (const s of strips) {
        const ids = [];
        for (let i = s.first; i <= s.last; i++) ids.push(i);
        const ps = window.glowstack.house().project(ids.map(pos));
        for (let a = 0; a < ps.length; a++) {
          if (!ps[a].visible) continue;
          for (let b = a + 1; b < ps.length; b++) {
            if (!ps[b].visible) break;
            const len = Math.hypot(ps[b].x - ps[a].x, ps[b].y - ps[a].y);
            if (len < lo) continue;
            if (len > hi) break;
            // Straight: every light between within 1 px of the chord.
            const dx = (ps[b].x - ps[a].x) / len, dy = (ps[b].y - ps[a].y) / len;
            let straight = true;
            for (let k = a + 1; k < b; k++) if (Math.abs((ps[k].x - ps[a].x) * dy - (ps[k].y - ps[a].y) * dx) > 1) straight = false;
            const inside = [ps[a], ps[b]].every((p) => p.x > 12 && p.y > 12 && p.x < c.clientWidth - 12 && p.y < c.clientHeight - 12);
            if (straight && inside) out.push({ strip: s.first, from: [ps[a].x, ps[a].y], to: [ps[b].x, ps[b].y], angle: Math.abs(Math.atan2(dy, dx) * 180 / Math.PI) % 180 });
            break;
          }
        }
      }
      return out;
    }, [nw.map(({ s }) => s), lo, hi]), shoot);
    assert.ok(runs.length >= 2, `${what}: not-wired runs on the screen to read: ${runs.length}`);
    const tilt = (a) => Math.min(a, 180 - a); // from level, 0 to 90
    const readRun = (run) => page.evaluate(async ([png, run]) => {
      const img = new Image();
      await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = 'data:image/png;base64,' + png; });
      const c = [...document.querySelectorAll('canvas[role="img"]')].at(-1);
      const dpr = img.width / c.clientWidth;
      const oc = new OffscreenCanvas(img.width, img.height);
      const g = oc.getContext('2d');
      g.drawImage(img, 0, 0);
      const px = g.getImageData(0, 0, img.width, img.height).data;
      const at = (x, y) => { const X = Math.round(x * dpr - 0.5), Y = Math.round(y * dpr - 0.5); const k = (Y * img.width + X) * 4; return [px[k], px[k + 1], px[k + 2]]; };
      const diff = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
      const len = Math.hypot(run.to[0] - run.from[0], run.to[1] - run.from[1]);
      const dx = (run.to[0] - run.from[0]) / len, dy = (run.to[1] - run.from[1]) / len;
      const nx = -dy, ny = dx;
      const bgAt = (x, y) => at(x + nx * 8, y + ny * 8);
      // Across: at each device pixel along the run's middle 80%, the pixels across it at least half as far from the
      // background as the line's own color is (its antialiased fringe left out); the line's width is the middle of
      // those counts where it is drawn.
      const profiles = [];
      let peak = 0;
      for (let t = 0.1 * len; t <= 0.9 * len; t += 1 / dpr) {
        const x = run.from[0] + dx * t, y = run.from[1] + dy * t;
        const bg = bgAt(x, y);
        const p = [];
        for (let k = -6 * dpr; k <= 6 * dpr; k++) p.push(diff(at(x + (nx * k) / dpr, y + (ny * k) / dpr), bg));
        peak = Math.max(peak, ...p);
        profiles.push(p);
      }
      const counts = profiles.map((p) => p.filter((d) => d >= peak / 2).length);
      const along = counts.map((c) => c > 0);
      const drawn = counts.filter((c) => c > 0).sort((a, b) => a - b);
      const width = drawn.length ? drawn[Math.floor(drawn.length / 2)] : 0;
      // Beside it: the share of the run with ink 3.5 to 6 CSS px off the line (another strip, a ring, the house).
      const sideAt = (p) => p.some((d, j) => Math.abs(j - 6 * dpr) / dpr >= 3.5 && d >= peak / 2);
      const side = profiles.length ? profiles.filter(sideAt).length / profiles.length : 1;
      // Along: the gaps between dashes (runs of no ink between ink), the shortest, in device pixels.
      const gaps = [];
      let k = along.indexOf(true);
      while (k >= 0 && k < along.length) {
        let z = k;
        while (z < along.length && along[z]) z++;
        let e = z;
        while (e < along.length && !along[e]) e++;
        if (e < along.length && e > z) gaps.push(e - z);
        k = e;
      }
      return { dpr, width: width / dpr, widthDevice: width, side, gaps, shortest: gaps.length ? Math.min(...gaps) : 0 };
    }, [png, run]);
    // The runs read clean: one line, no other mark beside it, 3.5 to 6 CSS px off it, along 95% of it or more (a run
    // crossed by a tower's rings, or beside the house or another strip, reads their ink too). Of those, the
    // shallowest and the steepest. A clean run is not chosen by its gaps: those are what is read.
    const clean = [];
    const byStrip = new Map();
    for (const r of runs) byStrip.set(r.strip, [...(byStrip.get(r.strip) ?? []), r]);
    const sample = [...byStrip.values()].flatMap((rs) => [0, 1, 2, 3, 4].map((k) => rs[Math.floor((k * rs.length) / 5)]).filter((x, i, a) => x && a.indexOf(x) === i));
    for (const run of sample) {
      const r = await readRun(run);
      if (r.width > 0 && r.width <= 5 && r.side <= 0.05) clean.push({ run, read: r });
    }
    console.error(`HS4, ${what}: ${clean.length} clean of ${sample.length} sampled runs (${runs.length} in all), at ${[...new Set(clean.map((x) => Math.round(tilt(x.run.angle))))].sort((p, q) => p - q).join(', ')}° from level`);
    assert.ok(clean.length >= 2, `${what}: clean not-wired runs to read: ${clean.length} of ${runs.length}`);
    const shallow = clean.reduce((m, x) => (tilt(x.run.angle) < tilt(m.run.angle) ? x : m));
    const steep = clean.reduce((m, x) => (tilt(x.run.angle) > tilt(m.run.angle) ? x : m));
    const out = [];
    for (const [which, { run, read }] of [['shallowest', shallow], ['steepest', steep]]) {
      const t = tilt(run.angle);
      const w = `${what}, the ${which} not-wired run (${t.toFixed(0)}° from level)`;
      console.error(`HS4, ${w}: ${read.width} CSS px across; gaps ${JSON.stringify(read.gaps)} device px (read at ${read.dpr} px a CSS px)`);
      assert.ok(read.width >= 1.5, `${w}: ${read.width} CSS px across, under 1.5`);
      assert.ok(read.gaps.length >= leastGaps, `${w}: dashed (${read.gaps.length} gaps)`);
      assert.ok(read.shortest >= read.widthDevice, `${w}: each gap at least as long as the line is wide (${read.shortest} device px against ${read.widthDevice})`);
      // Near an axis (within 20°) the copies lengthen a dash by n - 1 buffer pixels, which the dash drawn gives back: the gap is the
      // pattern's (4.05 CSS px), less a pixel and a half of the buffer's for the edges. Without the giving back it is
      // n - 1 buffer pixels shorter (at ratio 2, 5 or 6 device px, not 7 or 8).
      if (Math.min(t, 90 - t) <= 20) {
        const buf = Math.min(2, read.dpr);
        const least = (4.05 - 1.5 / buf) * read.dpr;
        assert.ok(read.shortest >= least, `${w}: a gap near an axis is the pattern's (${read.shortest} device px, under ${least.toFixed(1)})`);
      }
      out.push({ which, tilt: t, ...read });
    }
    return out;
  }

  test('HS4: a line is 1.5 CSS px or more across as rendered at pixel ratios 1, 2 and 3, and stays dashed; a view quiets the faces; a lit dot is not dimmed', { skip }, async () => {
    for (const [where, opts, ratios, lo, hi, leastGaps] of [['a desk', DESK, [1, 2, 3], 40, 90, 2], ['the phone', PHONE, [2, 3], 20, 35, 1]]) {
      for (const dpr of ratios) {
        const ctx = await browser.newContext({ ...opts, deviceScaleFactor: dpr });
        const page = await ctx.newPage();
        try {
          await goto(page, `${lit.url}/v2/`);
          await within(page, `${where}, ratio ${dpr}: drawn`, page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
          await within(page, `${where}, ratio ${dpr}: its view drawn`, page.waitForFunction(() => { const v = window.glowstack.house().fitted(); return !!v && v.rev > 0 && v.drawn === v.rev; }));
          await settled(page);
          await readLines(page, `${where}, ratio ${dpr}`, lo, hi, leastGaps);
          if (where === 'a desk' && dpr === 1) {
            // A lit light: a still look's dots, not dimmed, at their middles.
            // The look under it, Northern veil on the shed, has its row's line before (part of it on strips not wired):
            // the line it loses once the server says it is covered (WP21, F2: a covered look's row has no line of its
            // own, the stack draws it cell by cell).
            const underRow = await page.evaluate(() => [...document.querySelectorAll('[data-stack] [data-row]')].find((x) => (x.getAttribute('aria-label') ?? '').startsWith('Northern veil'))?.getAttribute('data-row') ?? null);
            assert.ok(underRow !== null, 'Northern veil has its row');
            assert.ok(await page.evaluate((k) => !!document.querySelector(`[data-row-why="${k}"]`), underRow), "Northern veil's row has its line before it is covered");
            glowctl(lit.url, 'push', '--id', 'hs4-still', 'shed', 'solid', 'color="#ffb040"', 'fade_in=0s', 'fade_out=0s');
            try {
              // Every light is drawn at every zoom (FX9): the light at each strip's middle.
              const shed = site.strips.filter((s) => s.zone === site.zones.find((z) => z.name === 'Shed')?.id && s.condition === 'working' && s.last - s.first >= 2)
                .map(mid);
              // The look's colors in, and the studio's page settled round it, by name. A look put on adds a row to the
              // studio's stack under the picture, and the picture, which takes the height the stack leaves, gives way and
              // refits. The server then says the look now under it, Northern veil on the shed, is covered, and that
              // row's line ("part of it stays dark", from its strips not wired) goes: the row changes height inside the
              // stack and the picture keeps its size (the picture keeps its size while the same looks are on: T-house's
              // rule, the studio's half in FX2d). Its answer is a state to wait for, not a frame or a time (T-house:
              // under load it came after ten still frames). Before F2 (WP21) the server called it not showing because
              // the shed's side does not answer; a covered look is said covered now, wherever its strips can light.
              await within(page, 'the still look drawn, the look under it said covered (its row\'s line gone), the picture fitted', page.waitForFunction(([ps, k]) => {
                const h = window.glowstack.house();
                const f = h.fitted();
                const covered = !!document.querySelector(`[data-stack] [data-row="${k}"]`) && !document.querySelector(`[data-row-why="${k}"]`);
                return ps.length > 0 && ps.every((p) => h.colorAt(p)?.join(',') === '255,176,64') && covered && !!f && f.drawn === f.rev && !h.stats().pending;
              }, [shed, underRow]));
              const where = () => page.evaluate(() => { const c = document.querySelector('canvas[role="img"]'); const f = window.glowstack.house().fitted(); return `${c.clientWidth}x${c.clientHeight}, fit ${f.rev}, moved ${window.glowstack.house().moved}`; });
              // The dots projected and the picture shot of one live, drawn state (steadyShot: FX9 review 4, R4-M1), and
              // where the picture is as of that shot: a shot taken again (the link lost and back redraws it) is the one
              // read, and the picture must not move from it.
              let before = null;
              const { png: shot, pts: cores } = await steadyShot(page, async () => (before = await where(), page.evaluate(async ([ps, png]) => {
                const r = await fetch(new URL('geometry', new URL(document.querySelector('meta[name="glowstack-api"]').content, document.baseURI)));
                const v = new DataView(await r.arrayBuffer());
                const pos = (i) => [v.getFloat32(16 + i * 16, true), v.getFloat32(20 + i * 16, true), v.getFloat32(24 + i * 16, true)];
                return window.glowstack.house().project(ps.map(pos)).filter((p) => p.visible).map((p) => [p.x, p.y]);
              }, [shed, ''])));
              const colors = await page.evaluate(async ([png, pts]) => {
                const img = new Image();
                await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = 'data:image/png;base64,' + png; });
                const oc = new OffscreenCanvas(img.width, img.height);
                const g = oc.getContext('2d');
                g.drawImage(img, 0, 0);
                const px = g.getImageData(0, 0, img.width, img.height).data;
                return pts.map(([x, y]) => { const k = (Math.floor(y) * img.width + Math.floor(x)) * 4; return [px[k], px[k + 1], px[k + 2]]; });
              }, [shot, cores]);
              assert.equal(await where(), before, 'the picture did not move while its dots were read');
              // A dot is added onto what is under it (the face, its neighbours' glow), so at its middle it is the engine's
              // color or brighter in every channel, never dimmed: HS4 quiets the faces, not the lights.
              const full = colors.filter((c) => c[0] >= 255 - 4 && c[1] >= 176 - 4 && c[2] >= 64 - 4);
              assert.ok(full.length >= Math.ceil(colors.length / 2), `a lit dot at its middle is the engine's color or brighter: ${full.length} of ${colors.length} (${JSON.stringify(colors)})`);
            } finally {
              glowctl(lit.url, 'rm', 'hs4-still');
            }
          }
        } finally {
          await ctx.close();
        }
      }
    }
    const tops = async (page) => {
      const { png } = await steadyShot(page);
      return page.evaluate(async (png) => {
        const img = new Image();
        await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = 'data:image/png;base64,' + png; });
        const oc = new OffscreenCanvas(img.width, img.height);
        const g = oc.getContext('2d');
        g.drawImage(img, 0, 0);
        const px = g.getImageData(0, 0, img.width, img.height).data;
        // The house's top (--house-top #252731) as it is, and at 0.6 of it (22, 23, 29).
        let full = 0, quiet = 0;
        for (let k = 0; k < px.length; k += 4) {
          const near = (r, gg, b) => Math.abs(px[k] - r) <= 2 && Math.abs(px[k + 1] - gg) <= 2 && Math.abs(px[k + 2] - b) <= 2;
          if (near(37, 39, 49)) full++;
          else if (near(22, 23, 29)) quiet++;
        }
        return { full, quiet };
      }, png);
    };
    const faces = async (page, what, want) => {
      await settled(page);
      assert.equal((await stats(page)).face, want, `${what}: the faces at ${want}`);
      const t = await tops(page);
      if (want === 1) assert.ok(t.full > t.quiet, `${what}: the house's top as it is (${JSON.stringify(t)})`);
      else assert.ok(t.quiet > t.full, `${what}: the house's top quieter (${JSON.stringify(t)})`);
    };
    const drawn = (page, what) => within(page, `${what}: drawn`, page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
    // Tonight, then a view, then Back to Tonight in the same page (the app's router: the view pushed as a link would,
    // Back by the browser's history); then a try-on, entered from Looks. Each the faces as they are, but the view.
    {
      const ctx = await browser.newContext(PHONE);
      const page = await ctx.newPage();
      try {
        await goto(page, `${lit.url}/v2/`);
        await drawn(page, 'Tonight');
        await faces(page, 'Tonight', 1);
        await page.evaluate(() => {
          history.pushState({ glowstack: { idx: (history.state?.glowstack?.idx ?? 0) + 1, scroll: 0 } }, '', 'workshop/views/power');
          dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
        });
        await within(page, 'Power: its view', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn' && window.glowstack.house().stats().face !== 1));
        await faces(page, 'Power', 0.6);
        await leave(page, () => page.goBack());
        await within(page, 'Back to Tonight', page.waitForFunction(() => !location.pathname.includes('workshop') && window.glowstack.house()?.state === 'drawn' && window.glowstack.house().stats().face === 1));
        await faces(page, 'Tonight, back from Power', 1);
        await page.getByRole('navigation', { name: 'Tabs' }).getByRole('link', { name: 'Looks', exact: true }).click();
        await page.getByRole('option', { name: 'Try on Signal amber' }).click();
        await within(page, 'the try-on', page.waitForURL(/\/try$/));
        await drawn(page, 'the try-on');
        await faces(page, 'the try-on', 1);
      } finally {
        await ctx.close();
      }
    }
  });

  // FX9: every light is drawn at every zoom (the owner: "I'm not a fan of how the LED density drops as you zoom out").
  // On the longest working strip whose controller answers, at a desk, ratio 1, read from the canvas as drawn: with one light lit in every
  // eighty, at a near zoom, a middle one and the whole house, the lit light is seen at its place and the middle of the
  // dark stretch is dark; with the strip all one color, no zoom draws it brighter than the near one or fainter than
  // the color; and zooming through a range in small steps, the lit share of the strip's line changes with no jump (the
  // thinning halved it at each step of its stride). The marks at the far zoom, in gray, are the desk case's above (the
  // site's own view is the whole house).
  test('FX9: every light is drawn at every zoom: a lone lit light is seen while lights stand apart and is whole or unseen far off, a dark stretch dark far off, nothing piles up, no step as the zoom changes', { skip }, async () => {
    const ctx = await browser.newContext({ ...DESK, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    try {
      await goto(page, `${lit.url}/v2/`);
      await within(page, 'drawn', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
      // Framed as if nothing were drawn over it: the key over its corner changes with the looks on (HS3 would refit).
      await diag(page, (d) => d.covered(null));
      // The longest working strip whose controller answers (a strip whose controller does not is ringed, and far off
      // its rings cover it), its place the strip's own.
      await settled(page);
      const looks = await diag(page, (d) => d.looks());
      const strip = site.strips.filter((s, i) => s.condition === 'working' && looks[i] && !looks[i].unanswered).sort((a, b) => (b.last - b.first) - (a.last - a.first))[0];
      assert.ok(strip && strip.last - strip.first > 200, 'a long working strip whose controller answers');
      /** read projects lights and reads the canvas as drawn round each: the brightest channel within r CSS px. */
      const read = async (ids, r = 1) => {
        const geo = await page.evaluate(async () => {
          const res = await fetch(new URL('geometry', new URL(document.querySelector('meta[name="glowstack-api"]').content, document.baseURI)));
          return [...new Uint8Array(await res.arrayBuffer())];
        });
        const v = new DataView(Uint8Array.from(geo).buffer);
        const where = ids.map((i) => [v.getFloat32(16 + i * 16, true), v.getFloat32(20 + i * 16, true), v.getFloat32(24 + i * 16, true)]);
        const { png, pts } = await steadyShot(page, () => page.evaluate((ps) => window.glowstack.house().project(ps), where));
        return page.evaluate(async ([png, pts, r]) => {
          const img = new Image();
          await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = 'data:image/png;base64,' + png; });
          const oc = new OffscreenCanvas(img.width, img.height);
          const g = oc.getContext('2d');
          g.drawImage(img, 0, 0);
          const px = g.getImageData(0, 0, img.width, img.height).data;
          return pts.map((p) => {
            if (!p.visible) return null;
            let best = [0, 0, 0];
            for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
              const x = Math.floor(p.x) + dx, y = Math.floor(p.y) + dy;
              if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
              const k = (y * img.width + x) * 4;
              if (Math.max(px[k], px[k + 1], px[k + 2]) > Math.max(...best)) best = [px[k], px[k + 1], px[k + 2]];
            }
            return { x: p.x, y: p.y, rgb: best };
          });
        }, [png, pts, r]);
      };
      const pos = await page.evaluate(async ([a, b]) => {
        const res = await fetch(new URL('geometry', new URL(document.querySelector('meta[name="glowstack-api"]').content, document.baseURI)));
        const v = new DataView(await res.arrayBuffer());
        const out = [];
        for (let i = a; i <= b; i++) out.push([v.getFloat32(16 + i * 16, true), v.getFloat32(20 + i * 16, true), v.getFloat32(24 + i * 16, true)]);
        return out;
      }, [strip.first, strip.last]);
      const at = (i) => pos[i - strip.first];
      const boxAt = (p, r) => [p[0] - r, p[1] - r, p[2] - r, p[0] + r, p[1] + r, p[2] + r];
      /**
       * zoom fits a home (a box, or undefined for the screen's own view: the whole house) and waits for it drawn: that
       * box fitted (it reaches the renderer at the screen's next render; until then the old one is) and drawn.
       */
      const zoom = async (what, home) => {
        await page.evaluate((h) => window.glowstack.house().home(h ?? undefined), home ?? null);
        await within(page, `${what}: drawn`, page.waitForFunction((want) => { const v = window.glowstack.house().fitted(); return !!v && (want === null ? !v.home.startsWith('[') : v.home === want) && v.covered === '' && v.drawn === v.rev && !window.glowstack.house().stats().pending; }, home ? JSON.stringify(home) : null));
      };
      /** pitch is the distance on the screen between neighboring lights about light i, in CSS px. */
      const pitch = async (i) => {
        const [a, b] = await page.evaluate((ps) => window.glowstack.house().project(ps), [at(i), at(i + 1)]);
        return Math.hypot(a.x - b.x, a.y - b.y);
      };
      const midId = Math.floor((strip.first + strip.last) / 2);
      const zooms = [['near', boxAt(at(midId), 0.12)], ['middle', boxAt(at(midId), 4)], ['the whole house', undefined]];

      // One light lit in every eighty: white, then 79 black (far off the dark stretch is about 8 px long, so its middle
      // is read a few pixels clear of the lit lights' ends).
      let layer = 'fx9-one';
      glowctl(lit.url, 'push', '--id', 'fx9-one', strip.place, 'bands', 'bands=[{"color":"#ffffff","width":"1 px"},{"color":"#000000","width":"79 px"}]', 'fade_in=0s', 'fade_out=0s');
      try {
        // Every lone lit light along the strip (its 79 after it dark), and the middle of the dark stretch after each.
        const lone = await within(page, 'one light in eighty lit on the strip', page.waitForFunction(([a, b]) => {
          const h = window.glowstack.house();
          const lit = (i) => (h.colorAt(i) ?? [0, 0, 0]).some((c) => c >= 200);
          const dark = (i) => (h.colorAt(i) ?? [255]).every((c) => c < 8);
          const out = [];
          for (let i = a + 1; i < b - 80; i++) {
            if (!lit(i) || !dark(i - 1)) continue;
            let ok = true;
            for (let k = 1; k < 80 && ok; k++) ok = dark(i + k);
            if (ok) out.push(i);
          }
          return out.length >= 5 ? out : false;
        }, [strip.first, strip.last]));
        const ones = await lone.jsonValue();
        const mids = ones.map((i) => i + 40);
        const both = async () => { const l = await read(ones, 1); const d = await read(mids, 1); return ones.flatMap((_, j) => [l[j], d[j]]); };
        const seen = [];
        for (const [what, home] of zooms) {
          await zoom(what, home);
          // How far apart the lights stand about each lone one (the picture's perspective: less toward its far side).
          const near = await page.evaluate((ps) => window.glowstack.house().project(ps), ones.flatMap((i) => [at(i), at(i + 1)]));
          seen.push({ what, p: await pitch(ones[0]), ps: ones.map((_, j) => Math.hypot(near[2 * j].x - near[2 * j + 1].x, near[2 * j].y - near[2 * j + 1].y)), rd: await both() });
        }
        assert.ok(seen.at(-1).p < 1, `the whole house is far enough that the lights are under a pixel apart (${seen.at(-1).p.toFixed(2)} px)`);
        glowctl(lit.url, 'rm', 'fx9-one');
        layer = 'fx9-dark';
        // The same places with the whole strip dark: what a dark light reads as there (an off light's gray, over the
        // house's edge the strip runs along). Far off another strip can lie within a pixel of a place: such a place is
        // not read (each zoom keeps the places dark there: at least one near, three at the other zooms).
        glowctl(lit.url, 'push', '--id', 'fx9-dark', strip.place, 'solid', 'color="#000000"', 'fade_in=0s', 'fade_out=0s');
        await within(page, 'the strip dark', page.waitForFunction(([a, b]) => { const h = window.glowstack.house(); for (let i = a; i <= b; i++) if ((h.colorAt(i) ?? [255]).some((c) => c >= 8)) return false; return true; }, [strip.first, strip.last]));
        for (const [k, [what, home]] of zooms.entries()) {
          await zoom(what, home);
          const ref = await both();
          const { p: p0, ps, rd } = seen[k];
          let n = 0;
          let shown = 0;
          for (let j = 0; j < ones.length; j++) {
            const [l, d, rl, rdk] = [rd[2 * j], rd[2 * j + 1], ref[2 * j], ref[2 * j + 1]];
            const p = ps[j];
            if (!l || !d || !rl || !rdk || Math.max(...rl.rgb) > 160 || Math.max(...rdk.rgb) > 160) continue;
            n++;
            // A pixel shows its closest light (FX12). Lights two pixels or more apart, the lone lit light is seen at its
            // place, white; a pixel or more apart, seen (the pixels nearest it may be at its core's edge); closer, it may
            // be the closest light to no pixel's center and unseen (counted, not held).
            const seen = Math.max(...l.rgb) >= Math.max(...rl.rgb) + 40;
            if (seen) shown++;
            if (p >= 2) assert.ok(Math.min(...l.rgb) >= 230, `${what} (lights ${p.toFixed(2)} px apart): the lone lit light ${ones[j]} is seen at its place, white (${l.rgb}; dark there ${rl.rgb})`);
            else if (p >= 1) assert.ok(seen, `${what} (lights ${p.toFixed(2)} px apart): the lone lit light ${ones[j]} is seen at its place (${l.rgb}; dark there ${rl.rgb})`);
            assert.ok(d.rgb.every((v, c) => v <= rdk.rgb[c] + 12), `${what} (lights ${p.toFixed(2)} px apart, the dark stretch ${(p * 79).toFixed(1)} px): the middle of the dark stretch after ${ones[j]} is as dark as a dark strip (${d.rgb} against ${rdk.rgb})`);
          }
          assert.ok(n >= (k === 0 ? 1 : 3), `${what}: at least ${k === 0 ? 'one lone light' : 'three lone lights'} read where nothing else is drawn (${n} of ${ones.length})`);
          console.error(`house: FX12, ${what} (lights ${p0.toFixed(2)} px apart about the first): ${shown} of ${n} lone lit lights seen`);
        }
      } finally {
        glowctl(lit.url, 'rm', layer);
      }

      // The strip all one color: never brighter than near, never fainter than the color, at its lights' places.
      glowctl(lit.url, 'push', '--id', 'fx9-even', strip.place, 'solid', 'color="#a07040"', 'fade_in=0s', 'fade_out=0s');
      try {
        await within(page, 'the even color on the strip', page.waitForFunction(([a, b]) => { const h = window.glowstack.house(); for (let i = a; i <= b; i += 7) if (h.colorAt(i)?.join(',') !== '160,112,64') return false; return true; }, [strip.first, strip.last]));
        const ids = Array.from({ length: 9 }, (_, k) => midId - 40 + k * 10);
        let nearMax = null;
        for (const [what, home] of zooms) {
          await zoom(what, home);
          const seen = (await read(ids, 0)).filter(Boolean);
          assert.ok(seen.length >= 5, `${what}: the lights are on the picture`);
          const top = [0, 1, 2].map((c) => Math.max(...seen.map((x) => x.rgb[c])));
          nearMax ??= top;
          assert.ok(top.every((v, c) => v <= nearMax[c] + 6), `${what}: no brighter than near (${top} against ${nearMax})`);
          const full = seen.filter((x) => x.rgb[0] >= 160 - 6 && x.rgb[1] >= 112 - 6 && x.rgb[2] >= 64 - 6);
          assert.ok(full.length >= Math.ceil(seen.length / 2), `${what}: the color as it is at the lights' places, not fainter: ${full.length} of ${seen.length} (${JSON.stringify(seen.map((x) => x.rgb))})`);
        }

        // Zooming out through a range in small steps (7.5% each): the share of the strip's line drawn lit changes with no
        // jump (the thinning's halving changed it by about 0.3 at a step).
        const share = async () => {
          const ids = Array.from({ length: 41 }, (_, k) => midId - 200 + k * 10);
          const { png, pts } = await steadyShot(page, () => page.evaluate((ps) => window.glowstack.house().project(ps), ids.map(at)));
          return page.evaluate(async ([png, pts]) => {
            const img = new Image();
            await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = 'data:image/png;base64,' + png; });
            const oc = new OffscreenCanvas(img.width, img.height);
            const g = oc.getContext('2d');
            g.drawImage(img, 0, 0);
            const px = g.getImageData(0, 0, img.width, img.height).data;
            // Along the line through the lights, a sample every half pixel; lit where the brightest pixel within one
            // across is near the color.
            let n = 0, on = 0;
            for (let k = 0; k + 1 < pts.length; k++) {
              const a = pts[k], b = pts[k + 1];
              if (!a.visible || !b.visible) continue;
              const len = Math.hypot(b.x - a.x, b.y - a.y);
              for (let t = 0; t < len; t += 0.5) {
                const x = a.x + ((b.x - a.x) * t) / len, y = a.y + ((b.y - a.y) * t) / len;
                let best = 0;
                for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
                  const q = ((Math.floor(y) + dy) * img.width + Math.floor(x) + dx) * 4;
                  best = Math.max(best, px[q]);
                }
                n++;
                if (best >= 130) on++;
              }
            }
            return n > 0 ? on / n : null;
          }, [png, pts]);
        };
        const shares = [];
        // From lights about 7 px apart (each its own dot) to under half a pixel apart (one line).
        // In steps of 7.5%: at about 7 px apart the dots grow into a line by about 0.11 of it in a step of 15%, which is the
        // slope, not a step (FX9 after review 3: in every build, the starting pitch a little different from run to run).
        for (let k = 0; k <= 54; k++) {
          const r = 0.3 * Math.pow(1.075, k);
          await zoom(`zoomed to a box ${(2 * r).toFixed(1)} m across`, boxAt(at(midId), r));
          shares.push({ r: +r.toFixed(2), pitch: +(await pitch(midId)).toFixed(2), share: await share() });
        }
        for (let k = 1; k < shares.length; k++) {
          const [a, b] = [shares[k - 1].share, shares[k].share];
          assert.ok(a !== null && b !== null, `the strip on the picture at each step (${JSON.stringify(shares)})`);
          assert.ok(Math.abs(a - b) <= 0.12, `no jump between steps ${k - 1} and ${k}: the lit share ${a.toFixed(2)} then ${b.toFixed(2)} (${JSON.stringify(shares)})`);
        }
      } finally {
        glowctl(lit.url, 'rm', 'fx9-even');
      }

      // A dead light is a gap at every zoom: on a working strip whose controller answers, lit white, the dead light's
      // place is dark at the near zoom, the middle one and the whole house, while the strip a few lights on (sixty, beyond the near zoom) is lit.
      const dead = await page.evaluate(async () => {
        const res = await fetch(new URL('geometry', new URL(document.querySelector('meta[name="glowstack-api"]').content, document.baseURI)));
        const v = new DataView(await res.arrayBuffer());
        const out = [];
        for (let i = 0; i < v.getUint32(8, true); i++) if (v.getUint16(30 + i * 16, true) & 1) out.push(i);
        return out;
      });
      const holder = site.strips.find((s, i) => s.condition === 'working' && looks[i] && !looks[i].unanswered && dead.some((d) => d - s.first >= 70 && s.last - d >= 70));
      assert.ok(holder, `a working strip whose controller answers holds a dead light (dead: ${dead.join(', ')})`);
      const gone = dead.find((d) => d - holder.first >= 70 && holder.last - d >= 70);
      glowctl(lit.url, 'push', '--id', 'fx9-gap', holder.place, 'solid', 'color="#ffffff"', 'fade_in=0s', 'fade_out=0s');
      try {
        await within(page, 'the strip with the dead light white', page.waitForFunction(([a, b]) => { const h = window.glowstack.house(); return (h.colorAt(a) ?? [0]).every((c) => c >= 250) && (h.colorAt(b) ?? [0]).every((c) => c >= 250); }, [gone - 60, gone + 60]));
        const posOf = async (i) => page.evaluate(async (i) => {
          const res = await fetch(new URL('geometry', new URL(document.querySelector('meta[name="glowstack-api"]').content, document.baseURI)));
          const v = new DataView(await res.arrayBuffer());
          return [v.getFloat32(16 + i * 16, true), v.getFloat32(20 + i * 16, true), v.getFloat32(24 + i * 16, true)];
        }, i);
        const centre = await posOf(gone);
        for (const [what, home, k] of [['near', boxAt(centre, 0.12), 4], ['middle', boxAt(centre, 4), 60], ['the whole house', undefined, 60]]) {
          await zoom(what, home);
          const [g] = await read([gone], 0);
          const lit = (await read([gone - k, gone + k], 1)).filter(Boolean);
          assert.ok(g && lit.length > 0, `${what}: the dead light and its strip are on the picture`);
          assert.ok(lit.some((x) => Math.max(...x.rgb) >= 200), `${what}: the strip is lit about it (${JSON.stringify(lit.map((x) => x.rgb))})`);
          // Nothing is drawn there: the background or a face shows (an off light's gray is about 100).
          assert.ok(Math.max(...g.rgb) <= 90, `${what}: the dead light ${gone} is a gap (${g.rgb})`);
        }
      } finally {
        glowctl(lit.url, 'rm', 'fx9-gap');
      }
    } finally {
      await ctx.close();
    }
  });

  // FX9 review 1, as FX12 has it (the owner: "Far off color mixing: Show the closest color for that pixel."): a pixel
  // shows one light's color, never a mixture; where strips of two colors meet, each pixel is one strip's, never their
  // blend or their sum; a dark stretch about a CSS pixel long stays dark wherever it falls against the grid; a lone red
  // light far off is red where it is the closest light, and else not seen, never a dimmer red; the pass through the
  // house never piles up; the hover halo is seen over the empty sky. Each read at a desk's ratio 1 and at the phone's
  // ratio 2 (3 for the halo), on the canvas as composited into the page (a screenshot), with known colors pushed to the
  // lights of the large fictional site.
  test('FX9 review 1: primaries in turn far off are each one light\'s, red and green strips never blend, a dark pixel-long stretch stays dark, a lone red light is red or unseen, the lights through the house never pile up, the halo is seen over the sky', { skip }, async () => {
    const geo = new DataView(await (await fetch(lit.url + '/api/ui/v1/geometry')).arrayBuffer());
    const count = geo.getUint32(8, true);
    const at = (i) => [geo.getFloat32(16 + i * 16, true), geo.getFloat32(20 + i * 16, true), geo.getFloat32(24 + i * 16, true)];
    const boxAt = (p, r) => [p[0] - r, p[1] - r, p[2] - r, p[0] + r, p[1] + r, p[2] + r];
    // Each push its own layer name (a name taken off is not free again at once), by the name the read gives it.
    const pushed = new Map();
    let pushes = 0;
    const push = (id, place, ...args) => { const name = `${id}-${++pushes}`; glowctl(lit.url, 'push', '--id', name, place, ...args, 'fade_in=0s', 'fade_out=0s'); pushed.set(id, name); };
    const rm = (...ids) => { for (const id of ids) { const name = pushed.get(id); if (name) { pushed.delete(id); glowctl(lit.url, 'rm', name); } } };
    const bands = (...b) => `bands=${JSON.stringify(b.map(([color, n]) => ({ color, width: `${n} px` })))}`;
    try {
      // Every light dark under what each read pushes (the case's other looks, the shed's, hidden).
      push('fx9r-base', 'everything', 'solid', 'color="#000000"');
      // At a desk, ratio 1, every read; on the phone, ratio 2, all but the halo (Tonight has no pointer over the picture;
      // ratio 2, as the drawing buffer is at most: a phone's screen at 3 shows it scaled up by the browser, which blends
      // neighboring pixels, a stated limit, docs/architecture.md); at a desk's size with the phone's ratio 3, the halo.
      // And at a desk, ratio 1, the same reads with the lights' layer at half the buffer's size (forced: halfLayer), the
      // other way of drawing them.
      for (const [ratio, opts, reads, none] of [[1, { ...DESK, deviceScaleFactor: 1 }, 'all', false], [2, { ...PHONE, deviceScaleFactor: 2 }, 'mixing', false], [3, { ...DESK, deviceScaleFactor: 3 }, 'halo', false], [1, { ...DESK, deviceScaleFactor: 1 }, 'mixing', true]]) {
        const tag = `${none ? 'half layer, ' : ''}ratio ${ratio}${reads === 'halo' ? ' at a desk' : ''}`;
        const ctx = await browser.newContext(opts);
        if (none) await ctx.addInitScript(halfLayer);
        const page = await ctx.newPage();
        try {
          await goto(page, `${lit.url}/v2/`);
          await within(page, `${tag}: drawn`, page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
          assert.equal(await diag(page, (d) => d.stats().lightLayer), none ? 0.5 : 1, `${tag}: drawn on the lights' layer${none ? ' at half size' : ''}`);
          // The picture framed as if nothing were drawn over it: the key over its corner changes with the looks on, and
          // the picture would refit to what it leaves clear (HS3) between the reads compared.
          await diag(page, (d) => d.covered(null));
          await settled(page);
          const looks = await diag(page, (d) => d.looks());
          const working = site.strips.filter((s, i) => s.condition === 'working' && looks[i] && !looks[i].unanswered);
          const strip = [...working].sort((a, b) => (b.last - b.first) - (a.last - a.first))[0];
          const midId = mid(strip);
          // Drawn once the picture has the box asked for (the home goes to the renderer at the screen's next render: until
          // then the old one is fitted and drawn), and no other: the screen's own where none is given.
          const zoom = async (what, home) => {
            await page.evaluate((h) => window.glowstack.house().home(h ?? undefined), home ?? null);
            await within(page, `${tag}, ${what}: drawn`, page.waitForFunction((want) => { const v = window.glowstack.house().fitted(); return !!v && (want === null ? !v.home.startsWith('[') : v.home === want) && v.covered === '' && v.drawn === v.rev && !window.glowstack.house().stats().pending; }, home ? JSON.stringify(home) : null));
          };
          const project = (ids) => diag(page, (d, ps) => d.project(ps), ids.map(at));
          const pitch = async (i) => { const [a, b] = await project([i, i + 1]); return Math.hypot(a.x - b.x, a.y - b.y); };
          /**
           * far zooms so that neighboring lights about the strip's middle are `px` CSS px apart, its box moved `shift`
           * lights along the strip (the lights then fall otherwise against the pixels: `shift` of `px` of a pixel).
           */
          const farBox = new Map();
          const far = async (px, shift = 0) => {
            let r = farBox.get(px);
            if (r === undefined) {
              r = 4;
              for (let k = 0; k < 3; k++) {
                await zoom(`a box ${(2 * r).toFixed(1)} m across`, boxAt(at(midId), r));
                r *= (await pitch(midId)) / px;
              }
              farBox.set(px, r);
            }
            const [a, b] = [at(midId), at(midId + 1)];
            await zoom(`a box ${(2 * r).toFixed(1)} m across, moved ${shift} lights`, boxAt(a.map((v, j) => v + shift * (b[j] - v)), r));
            return pitch(midId);
          };
          /** shot is the canvas as composited into the page, of one live, drawn state (steadyShot), with what `p` projects then. */
          const shot = (p = null) => steadyShot(page, p);
          /**
           * read projects lights and reads the canvas round each, within r CSS px: the brightest pixel and the darkest
           * (by their brightest channel), and the pixels themselves where `all` is asked.
           */
          const read = async (ids, r = 0) => {
            const taken = await shot(async () => ({ pts: await project(ids), size: (await diag(page, (d) => d.fitted()?.size))?.join('x') }));
            const { png, css } = taken;
            const { pts, size } = taken.pts;
            const got = await page.evaluate(async ([png, css, pts, r]) => {
              const img = new Image();
              await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = 'data:image/png;base64,' + png; });
              const oc = new OffscreenCanvas(img.width, img.height);
              const g = oc.getContext('2d');
              g.drawImage(img, 0, 0);
              const px = g.getImageData(0, 0, img.width, img.height).data;
              const k = img.width / css;
              const R = Math.max(0, Math.round(r * k));
              return pts.map((p) => {
                if (!p.visible) return null;
                let hi = null, lo = null;
                const cx = Math.floor(p.x * k), cy = Math.floor(p.y * k);
                for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
                  const x = cx + dx, y = cy + dy;
                  if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
                  const q = (y * img.width + x) * 4;
                  const c = [px[q], px[q + 1], px[q + 2]];
                  if (!hi || Math.max(...c) > Math.max(...hi)) hi = c;
                  if (!lo || Math.max(...c) < Math.max(...lo)) lo = c;
                }
                return hi && { hi, lo };
              });
            }, [png, css, pts, r]);
            // What the shot was of: the canvas's CSS width and size, and where the lights were in it.
            got.view = { css, size, pts };
            return got;
          };
          const until = (what, fn, arg) => within(page, `${tag}: ${what}`, page.waitForFunction(fn, arg));
          const colored = (ids, rgbs) => until(`the lights ${ids.join(', ')} as pushed`, ([ids, rgbs]) => ids.every((i, k) => { const c = window.glowstack.house().colorAt(i); return !!c && c.every((v, j) => Math.abs(v - rgbs[k][j]) <= 6); }), [ids, rgbs]);
          /** primary is which channel alone a light's color holds (-1 none): one 200 or more, the others under 8. */
          const primaryOf = (c) => (c && c.filter((v) => v >= 200).length === 1 && c.filter((v) => v < 8).length === 2 ? c.findIndex((v) => v >= 200) : -1);

          if (reads !== 'halo') {
            // Alternating primaries: near, each light its own primary; with four lights to a pixel, each light's own pixel
            // one light's primary, whole (its core covers the pixel), never their gray mixture, and all three seen.
            push('fx9r-rgb', strip.place, 'bands', bands(['#ff0000', 1], ['#00ff00', 1], ['#0000ff', 1]));
            const ids = Array.from({ length: 31 }, (_, k) => midId - 45 + k * 3);
            const trio = [midId, midId + 1, midId + 2];
            await until('three primaries in turn', (i) => {
              const h = window.glowstack.house();
              const p = (c) => (c && c.filter((v) => v >= 200).length === 1 && c.filter((v) => v < 8).length === 2 ? c.findIndex((v) => v >= 200) : -1);
              return [i, i + 1, i + 2].map((j) => p(h.colorAt(j))).sort().join(',') === '0,1,2';
            }, midId);
            await zoom('near', boxAt(at(midId), 0.12));
            for (const [k, x] of (await read(trio, 0)).entries()) {
              const want = (await diag(page, (d, i) => d.colorAt(i), trio[k]));
              const c = primaryOf(want);
              assert.ok(x && x.hi[c] >= 180 && x.hi.every((v, j) => j === c || v <= 90), `${tag}, near: the light ${trio[k]} its own primary (${x?.hi} for ${want})`);
            }
            const p4 = await far(0.25);
            const mixed = (await read(ids, 0)).filter(Boolean);
            assert.ok(mixed.length >= 15, `${tag}: the strip on the picture`);
            for (const x of mixed) assert.ok(primaryOf(x.hi) >= 0 || (x.hi.filter((v) => v >= 200).length === 1 && x.hi.filter((v) => v <= 40).length === 2), `${tag}, lights ${p4.toFixed(2)} px apart: each pixel one light's primary, never their mixture (${x.hi}; all: ${JSON.stringify(mixed.map((y) => y.hi))})`);
            const primaries = new Set(mixed.map((x) => x.hi.findIndex((v) => v >= 200)));
            assert.equal(primaries.size, 3, `${tag}, lights ${p4.toFixed(2)} px apart: red, green and blue each seen (${JSON.stringify(mixed.map((y) => y.hi))})`);
            rm('fx9r-rgb');

            // A dark stretch of 8, 10 and 16 lights with eight lights to a CSS pixel, after 72, 70 and 64 white, with the
            // view moved by each eighth of a pixel along the strip (review 2, R2-M3: so at every place against the
            // pixels): read along the strip's core, the pixels that are white with every light lit, within a pixel of
            // each stretch's middle. Their darkest is nearer the dark strip's pixel there than the white one (16: well
            // under half): a pixel dark beside the line is not a dark stretch in it.
            const PHASES = 8;
            const views = Array.from({ length: PHASES }, (_, k) => k);
            let shots = {};
            let p8 = 0;
            // The three looks compared at each view are shot minutes apart: the page's key can change its height meanwhile
            // (a controller missing a check), and the canvas with it. Shots of different sizes are not compared; they are
            // all taken again (R3-M5).
            const sizes = () => [8, 10, 16].every((n) => views.every((k) => new Set([`#ffffff@${k}`, `${n}@${k}`, `#000000@${k}`].map((key) => shots[key].size)).size === 1));
            for (;;) {
              shots = {};
              for (const look of ['#ffffff', '#000000', 8, 10, 16]) {
                if (typeof look === 'string') {
                  push('fx9r-ref', strip.place, 'solid', `color="${look}"`);
                  const v = look === '#ffffff' ? 255 : 0;
                  await colored([midId, midId + 7], [[v, v, v], [v, v, v]]);
                } else {
                  push('fx9r-ref', strip.place, 'bands', bands(['#ffffff', 80 - look], ['#000000', look]));
                  const s0 = await (await until(`dark stretches of ${look}`, ([a, b, n]) => {
                    const h = window.glowstack.house();
                    const dark = (i) => (h.colorAt(i) ?? [255]).every((c) => c < 8);
                    const white = (i) => (h.colorAt(i) ?? [0]).every((c) => c >= 250);
                    const out = [];
                    for (let i = a + 1; i + n < b; i++) {
                      if (!white(i - 1) || !dark(i) || !white(i + n)) continue;
                      let ok = true;
                      for (let k = 1; k < n && ok; k++) ok = dark(i + k);
                      if (ok) out.push(i);
                    }
                    return out.length >= 4 ? out : false;
                  }, [strip.first, strip.last, look])).jsonValue();
                  shots[`starts${look}`] = s0;
                }
                for (const k of views) {
                  p8 = await far(0.125, k);
                  // Each with the canvas's size and, for a stretch, its middles as projected then (the canvas is another
                  // size with no look on).
                  const s0 = shots[`starts${look}`];
                  // A stretch's middle: halfway between its two middle lights (n even).
                  const taken = await shot(async () => ({ size: (await diag(page, (d) => d.fitted().size)).join('x'), ends: typeof look === 'number' ? await project(s0.flatMap((i) => [i + look / 2 - 1, i + look / 2])) : null }));
                  const { size, ends } = taken.pts;
                  const at = { png: taken.png, css: taken.css, size };
                  if (ends) at.pts = s0.map((_, j) => { const [a, b] = [ends[2 * j], ends[2 * j + 1]]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, visible: a.visible && b.visible }; });
                  shots[`${look}@${k}`] = at;
                }
                rm('fx9r-ref');
              }
              if (sizes()) break;
              console.error(`house: FX9 review 1, ${tag}: the canvas changed size between the looks compared; all taken again`);
            }
            /** core reads, about each point, the pixels within a CSS px that are white in `w`: the darkest of them in `g`, and in `w` and `d` there. */
            const core = (pts, shots) => page.evaluate(async ([pts, shots]) => {
              const decode = async ({ png }) => {
                const img = new Image();
                await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = 'data:image/png;base64,' + png; });
                const oc = new OffscreenCanvas(img.width, img.height);
                const g = oc.getContext('2d');
                g.drawImage(img, 0, 0);
                return { w: img.width, h: img.height, px: g.getImageData(0, 0, img.width, img.height).data };
              };
              const [W, G, D] = await Promise.all(shots.map(decode));
              const k = W.w / shots[0].css;
              const R = Math.max(1, Math.round(k));
              const at = (im, x, y) => { const q = (y * im.w + x) * 4; return Math.max(im.px[q], im.px[q + 1], im.px[q + 2]); };
              return pts.map((p) => {
                if (!p.visible) return null;
                let best = null;
                let cores = 0;
                const cx = Math.floor(p.x * k), cy = Math.floor(p.y * k);
                for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
                  const x = cx + dx, y = cy + dy;
                  if (x < 0 || y < 0 || x >= W.w || y >= W.h || at(W, x, y) < 240) continue;
                  cores++;
                  const v = { g: at(G, x, y), w: at(W, x, y), d: at(D, x, y), x, y };
                  if (!best || v.g < best.g) best = v;
                }
                return best && { ...best, cores };
              });
            }, [pts, shots]);
            // Not on a layer at half size: a layer pixel is 2 buffer pixels there, and a dark stretch under two layer
            // pixels (4 CSS px at ratio 1) may hold no layer pixel's center and go to the lit lights about it (a stated
            // limit of that way of drawing, docs/architecture.md).
            for (const n of none ? [] : [8, 10, 16]) {
              const s0 = shots[`starts${n}`];
              let seen = 0;
              let worst = null;
              for (const k of views) {
                const three = [shots[`#ffffff@${k}`], shots[`${n}@${k}`], shots[`#000000@${k}`]];
                assert.ok(three.every((x) => x.size === three[0].size), `${tag}: the three pictures compared the same size (${three.map((x) => x.size)})`);
                const got = await core(three[1].pts, three.map(({ png, css }) => ({ png, css })));
                for (const [j, x] of got.entries()) {
                  if (!x) continue;
                  seen++;
                  const share = (x.g - x.d) / Math.max(1, x.w - x.d);
                  if (!worst || share > worst.share) worst = { share, ...x, k, at: s0[j] };
                  const most = n >= 16 ? 0.35 : 0.6;
                  assert.ok(x.g <= x.d + most * (x.w - x.d), `${tag}, lights ${p8.toFixed(3)} px apart, the view moved ${k}/${PHASES} of a pixel: the dark stretch of ${n} at ${s0[j]} (${(n * p8).toFixed(2)} CSS px) stays dark along the strip's core: its darkest core pixel ${x.g} against dark ${x.d} and white ${x.w} there (of ${x.cores} core pixels at ${x.x},${x.y})`);
                }
              }
              assert.ok(seen >= 3 * PHASES, `${tag}: dark stretches of ${n} read along the core (${seen} of ${s0.length * PHASES})`);
              console.error(`house: FX9 review 2, ${tag}: dark stretches of ${n}, ${seen} read along the core over ${PHASES} places against the pixels; the lightest ${worst.g} against dark ${worst.d} and white ${worst.w} (${worst.k}/${PHASES} of a pixel, at ${worst.at})`);
            }
            // A saturated lone sparkle: one red light in eighty, far off (the whole house, and eight lights to a pixel):
            // where it is the closest light, red, whole (FX12: never a dimmer red); else not seen, its place as a dark
            // strip shows it (no red in it).
            push('fx9r-spark', strip.place, 'bands', bands(['#ff0000', 1], ['#000000', 79]));
            const ones = await (await until('one red light in eighty', ([a, b]) => {
              const h = window.glowstack.house();
              const out = [];
              for (let i = a + 1; i < b - 80; i++) {
                const c = h.colorAt(i);
                if (c && c[0] >= 200 && c[1] < 8 && c[2] < 8 && (h.colorAt(i - 1) ?? [255]).every((v) => v < 8) && (h.colorAt(i + 1) ?? [255]).every((v) => v < 8)) out.push(i);
              }
              return out.length >= 4 ? out : false;
            }, [strip.first, strip.last])).jsonValue();
            for (const [what, go] of [['the whole house', () => zoom('the whole house')], ['eight lights to a pixel', () => far(0.125)]]) {
              await go();
              const got = await read(ones, 1);
              let seenAt = 0, red = 0;
              for (const [j, x] of got.entries()) {
                if (!x) continue;
                seenAt++;
                const [r, g, b] = x.hi;
                const isRed = r >= 230 && Math.max(g, b) <= 40;
                if (isRed) red++;
                assert.ok(isRed || r <= Math.max(g, b) + 12, `${tag}, ${what}: the lone red light ${ones[j]} red and whole where it is the closest light, else not seen, never a dimmer red (${x.hi})`);
              }
              assert.ok(seenAt >= 3, `${tag}, ${what}: lone lights on the picture (${seenAt})`);
              console.error(`house: FX12, ${tag}, ${what}: ${red} of ${seenAt} lone red lights seen`);
            }
            rm('fx9r-spark');

            // Crossing and close parallel runs of different colors: every strip red or green in turn, the whole house and
            // nearer: no pixel holds both red and green (a blend of the two, or their sum: one light's color at its
            // strength over what is under it, never two), and pixels where the two meet (a red pixel and a green one
            // touching) are read (the read is not empty). Only the pixels within 3 CSS px of a light are read (not the key
            // over the picture), and not those within 10 of a strip ringed or ticked (not answering, to be repaired or
            // replaced: marks in the warning's orange).
            const places = [...new Set(site.strips.map((s) => s.place))];
            places.forEach((p, k) => push(`fx9r-x${k}`, p, 'solid', `color="${k % 2 ? '#00ff00' : '#ff0000'}"`));
            await until('red and green on the strips', (a) => { const h = window.glowstack.house(); return (h.colorAt(a) ?? [0]).some((c) => c >= 200); }, midId);
            await settled(page);
            // Nearer: a box 3 m across about the light nearest where the two met in the whole house.
            let meetAt = null;
            for (const what of ['the whole house', 'nearer']) {
              await zoom(what, what === 'nearer' ? boxAt(at(meetAt), 1.5) : undefined);
              const placedIds = Array.from({ length: count }, (_, i) => i).filter((i) => Number.isFinite(at(i)[0]));
              // The marked strips as drawn in the shot: a controller can miss a check meanwhile, and its strips get rings.
              const { png, css, pts: [mp, pq] } = await shot(async () => {
                const now = await diag(page, (d) => d.looks().map((l) => !!l.unanswered));
                const markedNow = site.strips.filter((s, i) => s.condition === 'repair' || s.condition === 'replace' || now[i]).flatMap((s) => Array.from({ length: s.last - s.first + 1 }, (_, k) => s.first + k));
                return [await project(markedNow), await project(placedIds)];
              });
              // Every marked light's place, on the picture or just off it: its ring reaches in.
              const masks = mp.filter((q) => Number.isFinite(q.x) && Number.isFinite(q.y)).map((q) => [q.x, q.y]);
              const near = pq.filter((q) => q.visible).map((q) => [q.x, q.y]);
              const res = await page.evaluate(async ([png, css, masks, near]) => {
                const img = new Image();
                await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = 'data:image/png;base64,' + png; });
                const oc = new OffscreenCanvas(img.width, img.height);
                const g = oc.getContext('2d');
                g.drawImage(img, 0, 0);
                const px = g.getImageData(0, 0, img.width, img.height).data;
                const k = img.width / css;
                const out = new Uint8Array(img.width * img.height).fill(1);
                const N = Math.ceil(3 * k);
                for (const [mx, my] of near) {
                  const cx = Math.round(mx * k), cy = Math.round(my * k);
                  for (let y = Math.max(0, cy - N); y <= Math.min(img.height - 1, cy + N); y++) for (let x = Math.max(0, cx - N); x <= Math.min(img.width - 1, cx + N); x++) out[y * img.width + x] = 0;
                }
                const R = Math.ceil(10 * k);
                for (const [mx, my] of masks) {
                  const cx = Math.round(mx * k), cy = Math.round(my * k);
                  for (let y = Math.max(0, cy - R); y <= Math.min(img.height - 1, cy + R); y++) for (let x = Math.max(0, cx - R); x <= Math.min(img.width - 1, cx + R); x++) out[y * img.width + x] = 1;
                }
                let worst = null, meet = 0, first = null, both = 0, bothAt = null;
                const redAt = (i) => px[i * 4] >= 150 && px[i * 4 + 1] <= 60;
                const greenAt = (i) => px[i * 4 + 1] >= 150 && px[i * 4] <= 60;
                // Only the picture's own pixels: a page element over the canvas (the power limit's bolt, say) is in the shot.
                const cv = document.querySelector('canvas[role="img"]');
                const box = cv.getBoundingClientRect();
                const ours = (i) => document.elementFromPoint(box.x + (i % img.width) / k, box.y + Math.floor(i / img.width) / k) === cv;
                for (let i = 0; i < out.length; i++) {
                  if (out[i]) continue;
                  const q = i * 4;
                  const [r, gg, b] = [px[q], px[q + 1], px[q + 2]];
                  if (r + gg > 255 && !ours(i)) continue;
                  // Red and green both well above what a face or the sky holds, and above blue: two lights in one pixel.
                  if (r >= 70 && gg >= 70 && b < Math.min(r, gg) - 30 && both++ === 0) bothAt = [r, gg, b, +((i % img.width) / k).toFixed(1), +(Math.floor(i / img.width) / k).toFixed(1)];
                  if (redAt(i) && [1, -1, img.width, -img.width].some((o) => i + o >= 0 && i + o < out.length && greenAt(i + o)) && meet++ === 0) first = [(i % img.width) / k, Math.floor(i / img.width) / k];
                  // Over the sky or a face (each channel about 60 at most), a pixel's red and green add to a light's worth at most.
                  if (!worst || r + gg - b > worst[0] + worst[1] - worst[2]) worst = [r, gg, b, +((i % img.width) / k).toFixed(1), +(Math.floor(i / img.width) / k).toFixed(1)];
                }
                return { worst, meet, first, both, bothAt };
              }, [png, css, masks, near]);
              assert.ok(res.meet >= 4, `${tag}, ${what}: pixels where red and green strips meet, a red one beside a green one (${res.meet})`);
              assert.equal(res.both, 0, `${tag}, ${what}: no pixel holds red and green both, one light's color in each (${res.both}, the first ${JSON.stringify(res.bothAt)})`);
              if (!meetAt) {
                let best = Infinity;
                pq.forEach((q, j) => { const d = q.visible ? Math.hypot(q.x - res.first[0], q.y - res.first[1]) : Infinity; if (d < best) { best = d; meetAt = placedIds[j]; } });
              }
              const [r, g] = res.worst;
              assert.ok(r + g <= 255 + 70 && !(r >= 180 && g >= 180), `${tag}, ${what}: red and green strips never add up to yellow (${res.worst})`);
            }
            rm(...places.map((_, k) => `fx9r-x${k}`));

            // Through the house: every strip white, then alternating white and off; a strip seen through a face (dim at its
            // middle, where with the surface layers off it is bright) is never brighter alternating than all lit, at the
            // whole house and nearer; and with the surface layers switched off (FX8), then on again, the same.
            places.forEach((p, k) => push(`fx9r-w${k}`, p, 'solid', 'color="#ffffff"'));
            await colored([midId], [[255, 255, 255]]);
            await zoom('the whole house');
            // The model's layers the house draws now (FX8); the site's document need not list them.
            const surfaces = (await diag(page, (d) => d.stats().layers)) ?? [];
            // Switched as another window of this device would (FX8, app/layers.ts): this site's choice kept in the device's
            // record, and the storage event that tells the page.
            const canSwitch = surfaces.length > 0;
            const layersTo = async (on) => {
              if (!canSwitch) return;
              await page.evaluate(({ names, on }) => {
                const KEY = 'glowstack.device';
                const site = new URL(document.querySelector('meta[name="glowstack-api"]')?.getAttribute('content') ?? '../api/ui/v1/', document.baseURI).href;
                let rec = {};
                try { rec = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { rec = {}; }
                rec.layers = { ...(rec.layers ?? {}), [site]: Object.fromEntries(names.map((n) => [n, on])) };
                localStorage.setItem(KEY, JSON.stringify(rec));
                window.dispatchEvent(new StorageEvent('storage', { key: KEY }));
              }, { names: surfaces, on });
              await until(`the model's layers ${on ? 'drawn' : 'switched off'}`, ([n, on]) => window.glowstack.house().stats().layers.length === (on ? n : 0), [surfaces.length, on]);
              await settled(page);
            };
            // Nine points along each strip; those seen through a face (dim with the faces drawn, bright without), seven at most
            // from each of three strips at most.
            const cands = working.flatMap((s) => Array.from({ length: 9 }, (_, k) => s.first + Math.round(((k + 1) * (s.last - s.first)) / 10)));
            const withFaces = await read(cands, 1);
            let seenThrough;
            let bare = [];
            if (canSwitch && surfaces.length) {
              await layersTo(false);
              bare = await read(cands, 1);
              await layersTo(true);
              seenThrough = (k) => withFaces[k] && bare[k] && Math.max(...bare[k].hi) >= 220 && Math.max(...withFaces[k].hi) <= 0.75 * Math.max(...bare[k].hi);
            } else {
              seenThrough = (k) => withFaces[k] && Math.max(...withFaces[k].hi) <= 150 && Math.max(...withFaces[k].hi) >= 40;
            }
            const stripOf = (i) => working.find((s) => i >= s.first && i <= s.last);
            const along = [];
            const behind = [];
            cands.forEach((i, k) => {
              if (!seenThrough(k)) return;
              const s = stripOf(i);
              if (!behind.includes(s)) { if (behind.length >= 3) return; behind.push(s); }
              if (along.filter((j) => stripOf(j) === s).length < 7) along.push(i);
            });
            assert.ok(along.length >= 3, `${tag}: lights seen through a face (layers: ${surfaces.join(', ')}; ${along.length}; with the faces and without: ${cands.map((_, k) => `${withFaces[k] ? Math.max(...withFaces[k].hi) : '-'}/${bare[k] ? Math.max(...bare[k].hi) : '-'}`).join(' ')})`);
            const states = canSwitch && surfaces.length ? [['the model\'s layers drawn', true], ['the model\'s layers switched off', false], ['the model\'s layers switched on again', true]] : [['the model\'s layers drawn', true]];
            for (const [state, on] of states) {
              await layersTo(on);
              for (const [what, home] of [['the whole house', undefined], ['middle', boxAt(at(along[0]), 4)]]) {
                // Both reads under the same looks, edited in place: all lit, then lit and dark in turn. A look added
                // between them changes Tonight's newest card, and on a phone the canvas's height with it, and the house
                // is fitted again (review 1, M3): the two reads would be of different views.
                behind.forEach((s, k) => push(`fx9r-alt${k}`, s.place, 'bands', bands(['#ffffff', 1], ['#ffffff', 1])));
                // Their cards in where Tonight lists the looks (a phone: its cards fit the canvas, li[data-fit-end]), so the
                // canvas has the size it keeps for both reads. The studio at a desk lists no card for them.
                await until('the looks to alternate in, their cards shown', (names) => !document.querySelector('li[data-fit-end]') || names.every((n) => !!document.querySelector(`li[data-look="${CSS.escape(n)}"]`)), behind.map((_, k) => pushed.get(`fx9r-alt${k}`)));
                await settled(page);
                await zoom(what, home);
                const view = () => diag(page, (d) => { const f = d.fitted(); return f && { home: f.home, covered: f.covered, size: f.size.join('x') }; });
                const before = { view: await view(), pts: await project(along) };
                const solid = await read(along, 1);
                behind.forEach((_, k) => glowctl(lit.url, 'edit', pushed.get(`fx9r-alt${k}`), bands(['#ffffff', 1], ['#000000', 1])));
                await until('alternating lights', (i) => { const h = window.glowstack.house(); const a = h.colorAt(i), b = h.colorAt(i + 1); return !!a && !!b && a.join(',') !== b.join(','); }, along[0]);
                await settled(page);
                const after = { view: await view(), pts: await project(along) };
                const alt = await read(along, 1);
                // The same picture's size, fitting and places of the lights for both reads, before their colors are compared.
                assert.deepEqual(after, before, `${tag}, ${state}, ${what}: both reads of one view (the canvas's size, its fitting, the lights' places)`);
                assert.deepEqual(alt.view, solid.view, `${tag}, ${state}, ${what}: both shots of one view`);
                let n = 0;
                for (const [j, x] of alt.entries()) {
                  if (!x || !solid[j]) continue;
                  n++;
                  assert.ok(Math.max(...x.hi) <= Math.max(...solid[j].hi) + 10, `${tag}, ${state}, ${what}: alternating lights no brighter than all lit (${x.hi} against ${solid[j].hi} at ${along[j]})`);
                }
                assert.ok(n >= 3, `${tag}, ${state}, ${what}: lights read (${n})`);
                rm(...behind.map((_, k) => `fx9r-alt${k}`));
                await colored([along[0], along[0] + 1], [[255, 255, 255], [255, 255, 255]]);
              }
            }
            rm(...places.map((_, k) => `fx9r-w${k}`));

          }
          if (reads !== 'mixing') {
            // The halo over the sky: a lit strip under the pointer is ringed by its halo where nothing else is drawn: about
            // its lights, three CSS px to either side of the strip, over pixels dark before, the halo is seen.
            push('fx9r-h', strip.place, 'solid', 'color="#a07040"');
            await colored([midId], [[160, 112, 64]]);
            const rows = [];
            for (const [what, home] of [['the whole house', undefined], ['middle', boxAt(at(midId), 4)]]) {
              await zoom(what, home);
              const step = Math.max(1, Math.round((strip.last - strip.first) / 40));
              const pts = Array.from({ length: Math.floor((strip.last - strip.first - 2) / step) }, (_, k) => strip.first + 1 + k * step);
              /** besideOf is, for each light read, the two places three CSS px to either side of the strip (null where not on the picture). */
              const besideOf = (pr) => pts.flatMap((_, k) => {
                const [a, c, b] = pr.slice(3 * k, 3 * k + 3);
                const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
                if (!c.visible || len < 1e-6) return [null, null];
                return [-3, 3].map((side) => ({ x: c.x - (dy / len) * side, y: c.y + (dx / len) * side }));
              });
              let pr = null;
              const sample = async () => {
                // The places projected in the same steady shot (pushing a look can change the key, and the view refits).
                const { png, css, pts: now } = await shot(() => project(pts.flatMap((i) => [i - 1, i, i + 1])));
                pr = now;
                return page.evaluate(async ([png, css, pts]) => {
                  const img = new Image();
                  await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = 'data:image/png;base64,' + png; });
                  const oc = new OffscreenCanvas(img.width, img.height);
                  const g = oc.getContext('2d');
                  g.drawImage(img, 0, 0);
                  const px = g.getImageData(0, 0, img.width, img.height).data;
                  const k = img.width / css;
                  return pts.map((p) => {
                    if (!p) return null;
                    const x = Math.floor(p.x * k), y = Math.floor(p.y * k);
                    if (x < 0 || y < 0 || x >= img.width || y >= img.height) return null;
                    const q = (y * img.width + x) * 4;
                    return 0.2126 * px[q] + 0.7152 * px[q + 1] + 0.0722 * px[q + 2];
                  });
                }, [png, css, besideOf(now)]);
              };
              const before = await sample();
              // The pointer over the strip's light nearest the middle of the picture's part of it, as a person would.
              const box = await page.locator('canvas[role="img"]').boundingBox();
              const onPic = pr.filter((q, j) => j % 3 === 1 && q.visible && q.x > 20 && q.y > 20 && q.x < box.width - 20 && q.y < box.height - 20);
              assert.ok(onPic.length > 0, `${tag}, ${what}: the strip on the picture`);
              const hp = onPic[Math.floor(onPic.length / 2)];
              await page.mouse.move(box.x + hp.x, box.y + hp.y);
              await until(`${what}: the strip under the pointer marked`, () => window.glowstack.house().marked().highlight > 0);
              await settled(page);
              const lit2 = await sample();
              await page.mouse.move(box.x + 2, box.y + box.height - 2);
              await until(`${what}: the pointer gone, nothing marked`, () => window.glowstack.house().marked().highlight === 0);
              await settled(page);
              const sky = before.map((v, k) => (v !== null && lit2[k] !== null && v <= 25 ? lit2[k] - v : null)).filter((v) => v !== null);
              const shown = sky.filter((v) => v >= 15).length;
              rows.push(`${what}: ${shown} of ${sky.length}`);
              assert.ok(sky.length >= 6, `${tag}, ${what}: points beside the strip over the sky (${sky.length}; beside it: ${before.map((v) => v?.toFixed(0)).join(' ')})`);
              assert.ok(shown >= sky.length / 2, `${tag}, ${what}: the halo is seen over the sky, at least 15 brighter in gray, at half the points beside the strip or more (${shown} of ${sky.length}: ${sky.map((v) => v.toFixed(0)).join(' ')})`);
            }
            rm('fx9r-h');
            console.error(`house: FX9 review 1, ${tag}: halo over the sky ${rows.join('; ')}`);
          }
        } finally {
          await ctx.close();
        }
      }
    } finally {
      rm(...pushed.keys());
    }
  });

  // FX12 review 1, M2: a device that makes the lights' layers at no size (checkFramebufferStatus incomplete at every
  // size, as house.ts's draw finds it) can draw the house but not its lights. The picture is then not shown as the
  // lights' picture: the house's place says why in plain words and lists the places, as for a browser with no WebGL;
  // no picture named "drawn from its lights" is shown. Refused at the first draw; at a resize after drawing with the
  // layers; and at the draw after a context lost and restored.
  test('FX12 review 1, M2: a device that can draw no lights says so and lists the places, at the first draw, a resize or a restored context', { skip }, async () => {
    {
      for (const when of ['the first draw', 'a resize', 'a restored context']) {
        const ctx = await browser.newContext({ ...DESK, deviceScaleFactor: 1 });
        await ctx.addInitScript((first) => {
          window.__refuseLayers = first;
          const was = WebGL2RenderingContext.prototype.checkFramebufferStatus;
          WebGL2RenderingContext.prototype.checkFramebufferStatus = function (t) { return window.__refuseLayers ? 0 : was.call(this, t); };
        }, when === 'the first draw');
        try {
          const page = await ctx.newPage();
          await goto(page, `${lit.url}/v2/`);
          if (when !== 'the first draw') {
            await within(page, `${when}: drawn with the lights' layer`, page.waitForFunction(() => window.glowstack.house()?.state === 'drawn' && window.glowstack.house().stats()?.lightLayer === 1));
            if (when === 'a resize') {
              await page.evaluate(() => { window.__refuseLayers = true; });
              await page.setViewportSize({ width: 1200, height: 800 });
            } else {
              await page.evaluate(() => {
                window.__refuseLayers = true;
                window.__lose = document.querySelector('canvas[role="img"]').getContext('webgl2').getExtension('WEBGL_lose_context');
                window.__lose.loseContext();
              });
              await within(page, `${when}: the context lost`, page.waitForFunction(() => window.glowstack.house().stats()?.lost === true));
              await page.evaluate(() => window.__lose.restoreContext());
            }
          }
          await within(page, `${when}: the places listed instead`, page.waitForFunction(() => window.glowstack.house()?.state === 'fallback'));
          assert.equal(await diag(page, (d) => d.stats()?.lightLayer), 0, `${when}: no layer made`);
          const why = await diag(page, (d) => d.why);
          assert.match(why ?? '', /can’t draw the house’s lights/, `${when}: why, in the diagnostics`);
          assert.ok(await page.getByText(why).isVisible(), `${when}: why, said on the page`);
          assert.ok(await page.getByRole('list', { name: 'Places' }).isVisible(), `${when}: the places listed`);
          assert.ok(await page.getByRole('list', { name: 'Places' }).getByRole('listitem').count() > 0, `${when}: places in the list`);
          const pictures = page.getByRole('img', { name: /drawn from its lights/ });
          for (let k = 0; k < (await pictures.count()); k++) assert.ok(!(await pictures.nth(k).isVisible()), `${when}: no picture shown as the lights' picture`);
          assert.ok(!(await page.getByText(/strips lit/).first().isVisible().catch(() => false)), `${when}: no count of lit strips over a picture with no lights`);
        } finally {
          await ctx.close();
        }
      }
    }
  });

  // FX9 review 2, R2-M1 and R2-M2. A made-up plan: examples/fictional's five runs, each laid straight on a plan of its
  // own height, so that from above the eave crosses each of the others: the tower 2 cm under it and the porch 49 cm under
  // it (the eave, nearer, drawn first: its lights come first), the fence's west run 2 cm over it and its east run 49 cm
  // over it (the nearer drawn second). At three zooms (lights 2.5, 0.5 and 0.1 CSS px apart about the crossing) and at
  // ratios 1 and 3, with the eave red and the others green, each crossing's pixel is the nearer strip's color, where the
  // nearer alone lit covers it whole; and with the nearer dark and the farther lit, the farther is hidden there. Then red, green and blue lights in turn on the eave, 0.29 and a
  // tenth of a CSS px apart, on the lights' layer and with the device refusing it at the buffer's size (halfLayer):
  // every pixel along the eave is one light's primary over the sky, never a mixture (FX12),
  // and all three are seen.
  test('FX9 review 2: where strips cross the nearer shows, 2 cm or 49 cm nearer, drawn first or second, near to far; red, green and blue in turn far off are each pixel one light\'s, on the lights\' layer at full and half size', { skip }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'glowstack-fx9x-'));
    cpSync(join(ROOT, 'examples/fictional'), dir, { recursive: true });
    const conf = join(dir, 'config');
    // One plan unit is 5 cm; each run's length is its lights' at 30 a meter.
    const runs = { eave: ['M0 200 L80 200 L160 200 L240 200 L321 200', 'shed-se,shed-sw,shed-nw,shed-eave-mid,shed-ne', 0.1], tower: ['M40 150 L40 190 L40 230', 'tower-l,tower-top,tower-r', 0.08], 'fence-west': ['M120 120 L120 280', 'yard-nw,gate-w', 0.12], 'fence-east': ['M200 150 L200 250', 'gate-e,fence-end', 0.59], porch: ['M280 170 L280 230', 'porch-w,porch-e', -0.39] };
    for (const [id, [d, nodes]] of Object.entries(runs)) writeFileSync(join(conf, `${id}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="800" height="800"><path id="${id}" d="${d}" data-nodes="${nodes}" fill="none" stroke="#f80"/></svg>\n`);
    writeFileSync(join(conf, 'layout.yaml'), [
      'schema: 1', 'pitch: 1/30 m', 'plans:',
      ...Object.entries(runs).map(([id, [, , z]]) => `  - { svg: ${id}.svg, scale: 0.05 m, z: ${z} m }`),
      'runs:',
      '  - { id: shed-eave, controller: shed, output: 1, leds: [0, 481], path: [shed-se, shed-sw, shed-nw, shed-eave-mid, shed-ne], plan: { svg: "eave.svg#eave" } }',
      '  - { id: tower, controller: shed, output: 2, plan: { svg: "tower.svg#tower" } }',
      '  - { id: fence-west, controller: yard, output: 1, leds: [0, 239], path: [yard-nw, gate-w], plan: { svg: "fence-west.svg#fence-west" } }',
      '  - { id: fence-east, controller: yard, output: 1, leds: [240, 389], path: [gate-e, fence-end], plan: { svg: "fence-east.svg#fence-east" } }',
      '  - { id: porch, controller: yard, output: 2, reverse: true, path: [porch-e, porch-w], plan: { svg: "porch.svg#porch", reverse: true } }',
      'edges:', '  - { kind: gap, from: gate-w, to: gate-e, length: 1.2 m }', '  - { kind: link, from: tower-top, to: shed-eave-mid }',
      'dead:', '  - { controller: shed, output: 1, leds: [482, 483] }', '',
    ].join('\n'));
    const areas = readFileSync(join(conf, 'areas.yaml'), 'utf8');
    writeFileSync(join(conf, 'areas.yaml'), areas.replace('\nareas:\n', ['', 'areas:', '  - { id: x-eave, include: [shed-eave] }', '  - { id: x-tower, include: [tower] }', '  - { id: x-west, include: [fence-west] }', '  - { id: x-east, include: [fence-east] }', '  - { id: x-porch, include: [porch] }', ''].join('\n')));
    const gs = await startGlowstack(dir, { fps: SITE_FPS });
    const pushes = [];
    let made = 0;
    const push = (place, ...args) => { const id = `fx9x-${++made}`; glowctl(gs.url, 'push', '--id', id, place, ...args, 'fade_in=0s', 'fade_out=0s'); pushes.push(id); return id; };
    const rm = (id) => { glowctl(gs.url, 'rm', id); pushes.splice(pushes.indexOf(id), 1); };
    try {
      const site = await (await fetch(gs.url + '/api/ui/v1/site')).json();
      const geo = new DataView(await (await fetch(gs.url + '/api/ui/v1/geometry')).arrayBuffer());
      const at = (i) => [geo.getFloat32(16 + i * 16, true), geo.getFloat32(20 + i * 16, true), geo.getFloat32(24 + i * 16, true)];
      const stripOf = (id) => site.strips.find((s) => s.id === id);
      const eave = stripOf('shed-eave');
      // Each crossing: the other strip, how far it is over the eave, and the place to color it by.
      const crossings = [['tower', -0.02, 'x-tower'], ['porch', -0.49, 'x-porch'], ['fence-west', 0.02, 'x-west'], ['fence-east', 0.49, 'x-east']].map(([id, over, place]) => ({ s: stripOf(id), over, place }));
      push('everything', 'solid', 'color="#000000"');
      for (const [ratio, opts] of [[1, { ...DESK, deviceScaleFactor: 1 }], [3, { ...DESK, deviceScaleFactor: 3 }]]) {
        const ctx = await browser.newContext(opts);
        try {
          const page = await ctx.newPage();
          await goto(page, `${gs.url}/v2/`);
          await within(page, `ratio ${ratio}: drawn`, page.waitForFunction(() => window.glowstack.house()?.state === 'drawn' && window.glowstack.house()?.scene() === 'plan'));
          // Framed as if nothing were drawn over it (the key changes with the looks: HS3 would refit between reads).
          await diag(page, (d) => d.covered(null));
          await settled(page);
          const shot = (p = null) => steadyShot(page, p);
          /** pixels reads each shot at each point (CSS px): its RGB there. */
          const pixels = (shots, pts) => page.evaluate(async ([shots, pts]) => Promise.all(shots.map(async ({ png, css }) => {
            const img = new Image();
            await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = 'data:image/png;base64,' + png; });
            const oc = new OffscreenCanvas(img.width, img.height);
            const g = oc.getContext('2d');
            g.drawImage(img, 0, 0);
            const px = g.getImageData(0, 0, img.width, img.height).data;
            const k = img.width / css;
            return pts.map((p) => { const q = (Math.floor(p.y * k) * img.width + Math.floor(p.x * k)) * 4; return [px[q], px[q + 1], px[q + 2]]; });
          })), [shots, pts]);
          const zoom = async (what, box) => {
            await page.evaluate((h) => window.glowstack.house().home(h), box);
            await within(page, `ratio ${ratio}, ${what}: drawn`, page.waitForFunction((want) => { const v = window.glowstack.house().fitted(); return !!v && v.home === want && v.covered === '' && v.drawn === v.rev && !window.glowstack.house().stats().pending; }, JSON.stringify(box)));
          };
          const project = (ids) => diag(page, (d, ps) => d.project(ps), ids.map(at));
          const colored = (pairs) => within(page, `ratio ${ratio}: the lights as pushed`, page.waitForFunction((pairs) => pairs.every(([i, c]) => { const v = window.glowstack.house().colorAt(i); return !!v && v.every((x, j) => Math.abs(x - c[j]) <= 6); }), pairs));
          /** around zooms to a box about p so that lights there are `px` CSS px apart (the box found once, then kept). */
          const boxes = new Map();
          const around = async (p, px, what) => {
            const key = `${p.near}@${px}`;
            const box = (r) => [p[0] - r, p[1] - r, p[2] - 1, p[0] + r, p[1] + r, p[2] + 1];
            let r = boxes.get(key);
            if (r === undefined) {
              r = 2;
              for (let k = 0; k < 3; k++) {
                await zoom(`${what}: a box ${(2 * r).toFixed(2)} m across`, box(r));
                const [a, b] = await project([p.near, p.near + 1]);
                r *= Math.hypot(a.x - b.x, a.y - b.y) / px;
              }
              boxes.set(key, r);
            }
            await zoom(`${what}: a box ${(2 * r).toFixed(2)} m across`, box(r));
          };
          /** cross finds where the eave and strip s cross on the picture now: by the segments between their lights' places on it. */
          const cross = async (s) => {
            const ids = [...Array.from({ length: eave.last - eave.first + 1 }, (_, k) => eave.first + k), ...Array.from({ length: s.last - s.first + 1 }, (_, k) => s.first + k)];
            const P = await project(ids);
            const of = new Map(ids.map((i, k) => [i, P[k]]));
            for (let i = eave.first; i < eave.last; i++) for (let j = s.first; j < s.last; j++) {
              const [p1, p2, q1, q2] = [of.get(i), of.get(i + 1), of.get(j), of.get(j + 1)];
              if (!p1.visible || !p2.visible || !q1.visible || !q2.visible) continue;
              const rx = p2.x - p1.x, ry = p2.y - p1.y, sx = q2.x - q1.x, sy = q2.y - q1.y;
              const den = rx * sy - ry * sx;
              if (Math.abs(den) < 1e-9) continue;
              const t = ((q1.x - p1.x) * sy - (q1.y - p1.y) * sx) / den, u = ((q1.x - p1.x) * ry - (q1.y - p1.y) * rx) / den;
              if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return { x: p1.x + rx * t, y: p1.y + ry * t, visible: true, i, j };
            }
            return null;
          };
          const RED = [255, 0, 0], GREEN = [0, 255, 0], BLACK = [0, 0, 0];
          // The crossings' places, from the whole picture.
          for (const c of crossings) {
            const x = await cross(c.s);
            assert.ok(x, `ratio ${ratio}: the eave crosses ${c.s.id} on the picture`);
            c.at = Object.assign(at(x.i), { near: x.i });
          }
          const looks = { eave: push('x-eave', 'solid', 'color="#000000"') };
          for (const c of crossings) looks[c.place] = push(c.place, 'solid', 'color="#000000"');
          const paint = async (eaveRed, othersGreen) => {
            rm(looks.eave);
            looks.eave = push('x-eave', 'solid', `color="${eaveRed ? '#ff0000' : '#000000'}"`);
            for (const c of crossings) { rm(looks[c.place]); looks[c.place] = push(c.place, 'solid', `color="${othersGreen ? '#00ff00' : '#000000'}"`); }
            await colored([[eave.first + 10, eaveRed ? RED : BLACK], ...crossings.map((c) => [c.s.first + 10, othersGreen ? GREEN : BLACK])]);
            await settled(page);
          };
          const rows = [];
          const ZOOMS = [['near', 2.5], ['middle', 0.5], ['far', 0.1]];
          const seen = {};
          for (const [state, eaveRed, othersGreen] of [['red alone', true, false], ['green alone', false, true], ['both', true, true]]) {
            await paint(eaveRed, othersGreen);
            for (const [what, px] of ZOOMS) for (const c of crossings) {
              await around(c.at, px, `${c.s.id}, ${what}`);
              const taken = await shot(() => cross(c.s));
              assert.ok(taken.pts, `ratio ${ratio}, ${what}: the eave crosses ${c.s.id}`);
              seen[`${c.s.id}@${what}`] = { ...(seen[`${c.s.id}@${what}`] ?? {}), [state]: (await pixels([taken], [taken.pts]))[0][0] };
            }
          }
          for (const [what] of ZOOMS) for (const c of crossings) {
            const { 'red alone': r, 'green alone': g, both: b } = seen[`${c.s.id}@${what}`];
            const nearer = c.over > 0 ? 1 : 0;
            rows.push(`${c.s.id} ${what}: ${b}`);
            // The nearer strip alone lit covers the pixel whole; the farther alone lit is hidden by the nearer one dark,
            // whose light is the closest there, as it is: off (FX12; before, an off light was drawn only where no lit
            // one drew, and the farther showed).
            const [nearAlone, farAlone] = nearer === 0 ? [r, g] : [g, r];
            assert.ok(nearAlone[nearer] >= 230, `ratio ${ratio}, ${what}, the eave and ${c.s.id}: the nearer alone lit covers the crossing's pixel (${nearAlone})`);
            assert.ok(farAlone[1 - nearer] <= Math.max(farAlone[nearer], farAlone[2]) + 25, `ratio ${ratio}, ${what}, the eave and ${c.s.id}: the farther alone lit is hidden there by the nearer, dark (${farAlone})`);
            assert.ok(b[nearer] >= 230 && b[1 - nearer] <= 25, `ratio ${ratio}, ${what}: where the eave and ${c.s.id} cross, ${Math.round(Math.abs(c.over) * 100)} cm ${c.over > 0 ? 'over' : 'under'} it (${c.over > 0 ? 'drawn second' : 'drawn first'}), the nearer shows: ${b}`);
          }
          console.error(`house: FX9 review 2, ratio ${ratio}, the crossings: ${rows.join('; ')}`);
        } finally {
          await ctx.close();
        }
      }
      for (const id of [...pushes].slice(1)) rm(id);

      // On the lights' layer and on one at half size (forced: halfLayer): the same view of the eave in each, red, green
      // and blue lights in turn.
      push('x-eave', 'bands', `bands=${JSON.stringify([['#ff0000', 1], ['#00ff00', 1], ['#0000ff', 1]].map(([color, n]) => ({ color, width: `${n} px` })))}`);
      const mid = Math.round((eave.first + eave.last) / 2);
      for (const refused of [false, true]) {
        const ctx = await browser.newContext({ ...DESK, deviceScaleFactor: 1 });
        if (refused) await ctx.addInitScript(halfLayer);
        const name = refused ? 'on the lights\' layer at half size' : 'on the lights\' layer';
        try {
          const page = await ctx.newPage();
          await goto(page, `${gs.url}/v2/`);
          await within(page, 'drawn', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
          await diag(page, (d) => d.covered(null));
          await within(page, 'three primaries in turn', page.waitForFunction((i) => { const h = window.glowstack.house(); return [i, i + 1, i + 2].map((j) => (h.colorAt(j) ?? [0, 0, 0]).findIndex((v) => v >= 200)).sort().join(',') === '0,1,2'; }, mid));
          await settled(page);
          assert.equal(await diag(page, (d) => d.stats().lightLayer), refused ? 0.5 : 1, `${name}: drawn so`);
          const project = (ids) => diag(page, (d, ps) => d.project(ps), ids.map(at));
          const ids = Array.from({ length: 41 }, (_, k) => mid - 20 + k);
          // 0.29, not a third: at exactly three lights to a pixel every pixel's center falls closest to the same one of
          // red, green and blue, and a long stretch reads all one of them (the closest light's color, aliased: FX12's
          // rule as it is, said in docs/architecture.md); 0.29 apart the closest drifts through all three.
          for (const px of [0.29, 0.1]) {
            let r = 2;
            for (let k = 0; k < 4; k++) {
              const p = at(mid);
              const box = [p[0] - r, p[1] - r, p[2] - 1, p[0] + r, p[1] + r, p[2] + 1];
              await page.evaluate((h) => window.glowstack.house().home(h), box);
              await within(page, 'the box drawn', page.waitForFunction((want) => { const v = window.glowstack.house().fitted(); return !!v && v.home === want && v.covered === '' && v.drawn === v.rev && !window.glowstack.house().stats().pending; }, JSON.stringify(box)));
              const [a, b] = await project([mid, mid + 1]);
              if (k < 3) r *= Math.hypot(a.x - b.x, a.y - b.y) / px;
            }
            const shot = await steadyShot(page, () => project(ids));
            // Every pixel within a CSS px of the eave's lights there: on the line from the sky to one primary (that primary
            // at its strength over the sky), or to an off light's gray (a dark strip crossing in front of the eave, whose
            // off light is the closest there: FX12), never off it by more than 6 levels; those at half strength or more
            // counted by their primary.
            const got = await page.evaluate(async ({ png, css, pts }) => {
              const img = new Image();
              await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = 'data:image/png;base64,' + png; });
              const oc = new OffscreenCanvas(img.width, img.height);
              const g = oc.getContext('2d');
              g.drawImage(img, 0, 0);
              const px = g.getImageData(0, 0, img.width, img.height).data;
              const k = img.width / css;
              const B = [px[0], px[1], px[2]];
              // An off light's gray: the picture's strongest gray (its channels within 20 of each other).
              let OFF = B;
              for (let q = 0; q < px.length; q += 4) {
                const c = [px[q], px[q + 1], px[q + 2]];
                if (Math.max(...c) - Math.min(...c) <= 20 && c[0] - B[0] > OFF[0] - B[0]) OFF = c;
              }
              const seen = [0, 0, 0];
              let read = 0, worst = 0, worstAt = null;
              const done = new Set();
              for (const p of pts) {
                if (!p.visible) continue;
                const cx = Math.floor(p.x * k), cy = Math.floor(p.y * k);
                for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) {
                  const q = (y * img.width + x) * 4;
                  if (done.has(q)) continue;
                  done.add(q);
                  const c = [px[q], px[q + 1], px[q + 2]];
                  if (Math.max(...c.map((v, j) => v - B[j])) < 20) continue;
                  read++;
                  // The nearest of the three lines from the sky to a primary, and how far along it.
                  let best = Infinity, which = -1, share = 0;
                  for (let m = 0; m < 4; m++) {
                    const D = [0, 1, 2].map((j) => (m === 3 ? OFF[j] : j === m ? 255 : 0) - B[j]);
                    const a = Math.min(1, Math.max(0, c.reduce((s, v, j) => s + (v - B[j]) * D[j], 0) / D.reduce((s, v) => s + v * v, 0)));
                    const off = Math.max(...c.map((v, j) => Math.abs(v - (B[j] + a * D[j]))));
                    if (off < best) { best = off; which = m; share = a; }
                  }
                  if (best > worst) { worst = best; worstAt = { x, y, c }; }
                  if (share >= 0.5 && which < 3) seen[which]++;
                }
              }
              return { read, worst, worstAt, seen };
            }, shot);
            const tag = `${name}, lights ${px.toFixed(2)} CSS px apart`;
            console.error(`house: FX12, ${tag}: ${got.read} pixels of the eave read, worst ${got.worst} off one primary over the sky; red, green, blue at half or more: ${got.seen}`);
            assert.ok(got.read >= 20, `${tag}: the eave's pixels read (${got.read})`);
            // Within 6: the bands effect gives a light at a band's edge up to 5 levels of its neighbor's channel (0,5,255).
            assert.ok(got.worst <= 6, `${tag}: each pixel one light's primary over the sky, never a mixture (worst ${got.worst} off: ${JSON.stringify(got.worstAt)})`);
            // Each seen, but on a layer at half size a tenth of a CSS px apart: its pixels there are a few, each the closest of
            // twenty lights, and may alias to two of the three.
            if (!refused || px > 0.2) assert.ok(got.seen.every((v) => v > 0), `${tag}: red, green and blue each seen (${got.seen})`);
          }
        } finally {
          await ctx.close();
        }
      }
    } finally {
      for (const id of [...pushes]) glowctl(gs.url, 'rm', id);
      await gs.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // FX12 (the owner, 2026-11-17: "Far off color mixing: Show the closest color for that pixel."), on FX9 review 3's
  // and review 4's dense strips: a made-up 3-D site with no model, its strips crowding on the picture: one running
  // steeply away from the camera, one end-on, a corner turning into the distance, a spiral along the line of sight, a
  // fan of rays out and back, the same strip seen square, and two 12 m rails turning into depth. Each is framed by a box
  // about it three sizes over (near to far), at pixel ratios 1 and 2, and at ratio 1 with the lights' layer at half the
  // buffer's size (forced: halfLayer). Every pixel about each light is one light's color
  // over what is behind it (the sky, one color):
  // - all of one color that is not a primary: that color, within 3 levels, and no hole (a lit light's pixel is the
  //   strip's color by a fair share);
  // - lit and dark in turn, and one lit in four: each pixel the strip's color or an off light's, never a blend; each of
  //   the strip's core pixels the all-lit picture's or the all-dark picture's at the same view (the closest light, lit
  //   or off, as it is), never a dimmer color in between; the core pixels lit in about that share;
  // - red, green and blue in turn, red and green in turn, and a rainbow: the color laid over the sky at each pixel is
  //   one that a light about it has, never gray or any color no light has; and red, green and blue each seen.
  // Then the same site with the strips drawn in the other order: the same frames give the same picture, pixel for
  // pixel; and with every strip numbered from its other end too: the same picture but where two lights are within a
  // hundredth of a buffer pixel of equally close to a pixel's center, where the GPU's rounding may give it to either.
  test('FX12: on dense strips each pixel is one light\'s color: one color exact, half and a quarter lit as lit and unlit pixels, primaries, two colors and a rainbow never mixed, the same in another order of drawing; steep, end-on, a corner, a spiral, a fan, broadside and rails, near to far', { skip }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'glowstack-fx12d-'));
    const dirRev = mkdtempSync(join(tmpdir(), 'glowstack-fx12r-'));
    const dirOrd = mkdtempSync(join(tmpdir(), 'glowstack-fx12o-'));
    // Meters, Z up. The camera looks along +Y from a little above; u is away from it, e across the picture, w up it.
    const d = [0, -1, 0.15], n = Math.hypot(...d);
    const u = d.map((v) => -v / n), e = [1, 0, 0], w = [0, -u[2], u[1]];
    const plus = (p, ...terms) => terms.reduce((q, [v, s]) => q.map((x, k) => x + v[k] * s), p);
    const shapes = {
      steep: (o) => [o, plus(o, [u, 3], [e, 0.09])],
      'end-on': (o) => [o, plus(o, [u, 12])],
      corner: (o) => [o, plus(o, [e, 1]), plus(o, [e, 1], [u, 3])],
      spiral: (o) => Array.from({ length: 241 }, (_, k) => plus(o, [u, (3 * k) / 240], [e, 0.15 * Math.cos((k / 240) * 12 * Math.PI)], [w, 0.15 * Math.sin((k / 240) * 12 * Math.PI)])),
      fan: (o) => [-0.5, -0.25, 0, 0.25, 0.5].flatMap((s, k) => [...(k ? [] : [o]), plus(o, [u, 1.5], [e, s]), o]),
      broadside: (o) => [o, plus(o, [e, 3])],
      rail: (o) => [o, plus(o, [u, 12], [e, 3.6])],
      'rail-steep': (o) => [o, plus(o, [u, 12], [e, 1.2])],
    };
    // A light every centimeter, as many as one more than a multiple of four: so a strip numbered from its other end has
    // the same lights lit, one in two or one in four, and the same colors red and green in turn, at the same places.
    const runs = Object.entries(shapes).map(([id, f], k) => {
      const pts = f([k * 4, 0, 1]);
      let len = 0;
      for (let j = 1; j < pts.length; j++) len += Math.hypot(...pts[j].map((x, i) => x - pts[j - 1][i]));
      const count = Math.floor(len / 0.01) + 1;
      return { id, pts, count: count - ((count - 1) % 4) };
    });
    const glb = (doc) => {
      let js = Buffer.from(JSON.stringify(doc));
      js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
      const h = Buffer.alloc(20);
      h.write('glTF', 0);
      h.writeUInt32LE(2, 4);
      h.writeUInt32LE(20 + js.length, 8);
      h.writeUInt32LE(js.length, 12);
      h.writeUInt32LE(0x4e4f534a, 16);
      return Buffer.concat([h, js]);
    };
    // The site; again with the runs in the other order (so drawn in the other order); and so with every run numbered
    // from its other end too (reverse: its path starts at its last light).
    for (const [at, rev, other] of [[dir, false, false], [dirOrd, false, true], [dirRev, true, true]]) {
      const conf = join(at, 'config');
      cpSync(join(ROOT, 'examples/fictional-3d'), at, { recursive: true });
      for (const f of ['presets.yaml', 'mappings.yaml', 'site.glb']) rmSync(join(conf, f), { force: true });
      rmSync(join(at, 'data'), { recursive: true, force: true });
      const order = other ? [...runs].reverse() : runs;
      writeFileSync(join(conf, 'site.glb'), glb({
        asset: { version: '2.0' }, scene: 0,
        scenes: [{ nodes: runs.map((_, k) => k), extras: { glowstack: { schema: 1, units: 'm', axes: 'gltf-y-up' } } }],
        // glTF is Y up: a point (x, y, z) here is (x, z, -y) there.
        nodes: runs.map((r) => ({ name: r.id, extras: { glowstack_run: r.id, points: r.pts.map(([x, y, z]) => [x, z, -y]), nodes: r.pts.map(() => '').join(',') } })),
      }));
      writeFileSync(join(conf, 'controllers.yaml'), ['schema: 1', 'controllers:', '  - id: dense', '    host: 192.0.2.40', '    channels: rgb', '    outputs:', ...order.map((r, k) => `      - { output: ${k + 1}, count: ${r.count} }`), ''].join('\n'));
      writeFileSync(join(conf, 'layout.yaml'), ['schema: 1', 'pitch: 1/100 m', 'scene: { glb: site.glb }', 'runs:', ...order.map((r, k) => `  - { id: ${r.id}, controller: dense, output: ${k + 1}, ${rev ? 'reverse: true, ' : ''}model: { glb: "site.glb#${r.id}" } }`), ''].join('\n'));
      writeFileSync(join(conf, 'areas.yaml'), ['schema: 1', 'areas:', ...runs.map((r) => `  - { id: a-${r.id}, include: [${r.id}] }`), ''].join('\n'));
      writeFileSync(join(conf, 'glowstack.yaml'), ['schema: 1', 'fps: 40', 'map:', `  view: { direction: [${d.join(', ')}], fov: 40 }`, ''].join('\n'));
    }
    const gs = await startGlowstack(dir, { fps: SITE_FPS });
    let gsRev = null;
    let gsOrd = null;
    const C = [180, 110, 50];
    const bad = [];
    // The frames, each pushed on every strip on its own (so each strip's lights count from its own start): all lit,
    // all dark, lit and dark in turn, one lit in four, red, green and blue in turn, red and green in turn, a rainbow ten
    // lights long.
    const bands = (...b) => ['bands', `bands=${JSON.stringify(b.map(([color, n]) => ({ color, width: `${n} px` })))}`];
    const FRAMES = [
      ['solid', ['solid', 'color="#b46e32"']],
      ['dark', ['solid', 'color="#000000"']],
      ['half', bands(['#b46e32', 1], ['#000000', 1])],
      ['quarter', bands(['#b46e32', 1], ['#000000', 3])],
      ['rgb', bands(['#ff0000', 1], ['#00ff00', 1], ['#0000ff', 1])],
      ['two', bands(['#ff0000', 1], ['#00ff00', 1])],
      ['rainbow', ['gradient', 'span="10 px"']],
    ];
    const PART = { half: 0.5, quarter: 0.25 };
    const pushedOn = new Map();
    let made = 0;
    const frameOn = (server, args) => {
      for (const id of pushedOn.get(server) ?? []) glowctl(server.url, 'rm', id);
      const ids = runs.map((r) => {
        const id = `fx12d-${++made}`;
        glowctl(server.url, 'push', '--id', id, `a-${r.id}`, ...args, 'fade_in=0s', 'fade_out=0s');
        return id;
      });
      pushedOn.set(server, ids);
    };
    /** zoomTo fits the box and waits until it is drawn. */
    const zoomTo = async (page, box, what) => {
      await page.evaluate((b) => window.glowstack.house().home(b), box);
      await within(page, `${what}: drawn`, page.waitForFunction((want) => { const v = window.glowstack.house().fitted(); return !!v && v.home === want && v.covered === '' && v.drawn === v.rev && !window.glowstack.house().stats().pending; }, JSON.stringify(box)));
    };
    /** pushed waits until each strip's opening lights are as the frame has them (its colors, read in the house). */
    const pushedAs = (page, strips, frame, what) => within(page, `${what}: the lights as pushed`, page.waitForFunction(([firsts, frame]) => firsts.every((f) => {
      const h = window.glowstack.house();
      const c = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => h.colorAt(f + k));
      if (c.some((v) => !v)) return false;
      // Within 8: a band's edge falls a little into the next light, more so counted from a strip's other end (an off
      // light at 5,0,0, drawn as any off light is).
      const near = (v, x) => v.every((y, j) => Math.abs(y - x[j]) <= 8);
      const C = [180, 110, 50], K = [0, 0, 0], R = [255, 0, 0], G = [0, 255, 0], B = [0, 0, 255];
      const want = { solid: (k) => C, dark: () => K, half: (k) => (k % 2 ? K : C), quarter: (k) => (k % 4 ? K : C), rgb: (k) => [R, G, B][k % 3], two: (k) => [R, G][k % 2] }[frame];
      if (frame === 'rainbow') return new Set(c.map((v) => v.join(','))).size >= 6 && c.every((v) => Math.max(...v) >= 100);
      // Light 0 is the strip's start or its end: either way its pattern, one way or the other.
      return c.every((v, k) => near(v, want(k))) || c.every((v, k) => near(v, want(k + 1))) || c.every((v, k) => near(v, want(k + 2)));
    }), [strips.map((s) => s.first), frame]));
    try {
      const site = await (await fetch(gs.url + '/api/ui/v1/site')).json();
      const geo = new DataView(await (await fetch(gs.url + '/api/ui/v1/geometry')).arrayBuffer());
      const at = (i) => [geo.getFloat32(16 + i * 16, true), geo.getFloat32(20 + i * 16, true), geo.getFloat32(24 + i * 16, true)];
      const strips = runs.map((r) => site.strips.find((s) => s.id === r.id));
      // Each strip's views: a box about it, one, four and sixteen times its size.
      const views = strips.flatMap((s) => {
        const ps = Array.from({ length: s.last - s.first + 1 }, (_, k) => at(s.first + k));
        const lo = [0, 1, 2].map((k) => Math.min(...ps.map((p) => p[k]))), hi = [0, 1, 2].map((k) => Math.max(...ps.map((p) => p[k])));
        const mid = lo.map((v, k) => (v + hi[k]) / 2), half = Math.max(...hi.map((v, k) => (v - lo[k]) / 2), 0.2);
        return [['near', 1], ['middle', 4], ['far', 16]].map(([what, m]) => ({ s, ps, what, box: [...mid.map((v) => v - half * m), ...mid.map((v) => v + half * m)] }));
      });
      /**
       * shootAll shoots every view of every frame: shots[frame][view] = { png, css, pts, colors }, the strip's lights
       * projected in the shot and their colors (here: the server's strips, which may be numbered the other way, `here`).
       */
      const shootAll = async (page, server, frames, what, here = strips) => {
        const shots = {};
        for (const [frame, args] of FRAMES.filter(([f]) => frames.includes(f))) {
          frameOn(server, args);
          await pushedAs(page, here, frame, `${what}, ${frame}`);
          shots[frame] = [];
          for (const v of views) {
            const s = here.find((x) => x.id === v.s.id);
            // The same places in the order of the forward strip: numbered the other way, its colors read from its end.
            const rev = here !== strips;
            await zoomTo(page, v.box, `${what}, ${frame}, ${v.s.id}, ${v.what}`);
            const shot = await steadyShot(page, () => diag(page, (h, q) => h.project(q), v.ps));
            const colors = await diag(page, (h, [a, b]) => Array.from({ length: b - a + 1 }, (_, k) => h.colorAt(a + k)), [s.first, s.last]);
            shot.colors = rev ? colors.reverse() : colors;
            shots[frame].push(shot);
          }
        }
        return shots;
      };
      const rows = [];
      // Ratio 2, not 3: a pixel is the drawing buffer's, which is the screen's at 2 at most; a screen past 2 is the buffer
      // scaled up by the browser, which blends neighboring pixels as it does (a stated limit, docs/architecture.md).
      for (const [layer, ratio] of [['layer', 1], ['layer', 2], ['half', 1]]) {
        const ctx = await browser.newContext({ ...DESK, deviceScaleFactor: ratio });
        if (layer === 'half') await ctx.addInitScript(halfLayer);
        try {
          const page = await ctx.newPage();
          await goto(page, `${gs.url}/v2/`);
          await within(page, `ratio ${ratio}: drawn`, page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
          await diag(page, (h) => h.covered(null));
          assert.equal(await diag(page, (h) => h.stats().lightLayer), layer === 'layer' ? 1 : 0.5, `${layer}, ratio ${ratio}: drawn on the lights' layer${layer === 'layer' ? '' : ' at half size'}`);
          const shots = await shootAll(page, gs, FRAMES.map(([f]) => f), `${layer}, ratio ${ratio}`);
          // Every frame of a view read at the all-lit frame's places: the same canvas and the same places in each (review 1, M3).
          for (const f of Object.keys(shots)) for (const [k, v] of views.entries()) assert.deepEqual([shots[f][k].css, shots[f][k].pts], [shots.solid[k].css, shots.solid[k].pts], `${layer}, ratio ${ratio}, ${v.s.id}, ${v.what}: the ${f} frame of the same view as the all-lit one`);
          for (const [k, v] of views.entries()) {
            const tag = `${layer}, ratio ${ratio}, ${v.s.id}, ${v.what}`;
            const got = await page.evaluate(readDense, { shots: Object.fromEntries(Object.entries(shots).map(([f, s]) => [f, s[k]])), C });
            rows.push(`${tag} (${got.apart.toFixed(3)} CSS px apart): ${got.n} lights read; one color worst ${got.worst} off; least share ${got.least.toFixed(2)}; half ${got.half.share?.toFixed(2) ?? '-'} of ${got.half.core}, quarter ${got.quarter.share?.toFixed(2) ?? '-'} of ${got.quarter.core}; blends ${got.half.between + got.quarter.between}, core neither picture ${got.half.neither + got.quarter.neither}; no light's color ${got.rgb.foreign}/${got.two.foreign}/${got.rainbow.foreign} (worst ${got.rgb.worstOff}/${got.two.worstOff}/${got.rainbow.worstOff}); red, green, blue seen ${got.rgb.seen}`);
            if (got.n < 20) bad.push(`${tag}: the strip's lights on the picture (${got.n})`);
            if (got.worst > 3) bad.push(`${tag}: all of one color, each pixel about each light that color over the sky (worst ${got.worst} off, ${JSON.stringify(got.worstAt)})`);
            if (got.least < 0.5) bad.push(`${tag}: no hole: about each light the strip shows (least share ${got.least.toFixed(2)}, ${JSON.stringify(got.leastAt)})`);
            if (got.close && got.own < 0.5) bad.push(`${tag}: no hole at a light's own pixel, its lights ${(got.apart * 100).toFixed(2)} hundredths of a CSS px apart (share ${got.own.toFixed(2)}, ${JSON.stringify(got.ownAt)})`);
            for (const f of ['half', 'quarter']) {
              const x = got[f];
              if (x.between > 0) bad.push(`${tag}: ${f} lit, each pixel the strip's color or an off light's over the sky, never a blend of the two (${x.between} of ${x.read} not, ${JSON.stringify(x.betweenAt)})`);
              if (x.neither > 0) bad.push(`${tag}: ${f} lit, each of the strip's core pixels the all-lit picture's or the all-dark one's, never a dimmer color in between (${x.neither} not, ${JSON.stringify(x.neitherAt)})`);
              // The fan's spokes go out and back over themselves: its pixels are not one strip's run, so not counted.
              if (v.s.id !== 'fan' && x.core >= 100 && Math.abs(x.share - PART[f]) > 0.12) bad.push(`${tag}: ${f} lit, the strip's core pixels lit in about that share (${x.share.toFixed(2)} for ${PART[f]}, of ${x.core})`);
            }
            for (const f of ['rgb', 'two', 'rainbow']) {
              const x = got[f];
              if (x.foreign > 0) bad.push(`${tag}: ${f}, each pixel a color some light about it has, over the sky (${x.foreign} of ${x.read} not, ${JSON.stringify(x.foreignAt)})`);
            }
            if (got.rgb.core >= 40 && got.rgb.seen < 3) bad.push(`${tag}: red, green and blue in turn, each seen (${got.rgb.seen} of 3 in ${got.rgb.core} core pixels)`);
          }
        } finally {
          await ctx.close();
        }
      }
      console.error(`house: FX12, dense strips: ${rows.join("; ")}`);
      rows.length = 0;

      // The same frames on the same strips drawn in the other order, and numbered from their other ends too.
      gsOrd = await startGlowstack(dirOrd, { fps: SITE_FPS });
      gsRev = await startGlowstack(dirRev, { fps: SITE_FPS });
      const siteOf = {};
      for (const [what, server, rev] of [['in the other order', gsOrd, false], ['numbered the other way', gsRev, true]]) {
        const site2 = await (await fetch(server.url + '/api/ui/v1/site')).json();
        const geo2 = new DataView(await (await fetch(server.url + '/api/ui/v1/geometry')).arrayBuffer());
        const at2 = (i) => [geo2.getFloat32(16 + i * 16, true), geo2.getFloat32(20 + i * 16, true), geo2.getFloat32(24 + i * 16, true)];
        for (const s of strips) {
          const r = site2.strips.find((x) => x.id === s.id);
          assert.ok(r && r.last - r.first === s.last - s.first, `${what}, ${s.id}: the same strip`);
          for (let k = 0; k <= s.last - s.first; k += 97) assert.deepEqual(at2(rev ? r.last - k : r.first + k), at(s.first + k), `${what}, ${s.id}: its light ${k} from the start at the same place`);
        }
        assert.ok(strips.some((s) => site2.strips.find((x) => x.id === s.id).first !== s.first), `${what}: the strips drawn in another order`);
        siteOf[what] = site2;
      }
      const order = {};
      for (const [what, server] of [['in order', gs], ['in the other order', gsOrd], ['numbered the other way', gsRev]]) {
        const ctx = await browser.newContext({ ...DESK, deviceScaleFactor: 1 });
        try {
          const page = await ctx.newPage();
          await goto(page, `${server.url}/v2/`);
          await within(page, `${what}: drawn`, page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
          await diag(page, (h) => h.covered(null));
          const stripsHere = server === gs ? strips : strips.map((s) => siteOf[what].strips.find((x) => x.id === s.id));
          // shootAll reads a strip's colors from its end where its strips are not the forward site's.
          order[what] = await shootAll(page, server, ['half', 'quarter', 'two'], what, stripsHere);
          if (server === gsOrd) for (const f of Object.keys(order[what])) for (const shot of order[what][f]) shot.colors.reverse();
        } finally {
          await ctx.close();
        }
      }
      const page = await (await browser.newContext(DESK)).newPage();
      try {
        for (const [other, ties] of [['in the other order', false], ['numbered the other way', true]]) for (const f of ['half', 'quarter', 'two']) {
          for (const [k, v] of views.entries()) {
            const [a, b] = [order['in order'][f][k], order[other][f][k]];
            assert.deepEqual([b.css, b.pts], [a.css, a.pts], `${f}, ${v.s.id}, ${v.what}, ${other}: the same view as in order (the canvas, the lights' places)`);
            // How far the two frames' colors differ at the same places (a band's edge, counted from either end); a light
            // under LIT_MIN (8) is off either way and drawn the same.
            const lit = (c) => Math.max(...c) >= 8;
            const apartBy = Math.max(0, ...a.colors.map((c, j) => (lit(c) || lit(b.colors[j]) ? Math.max(...c.map((v, m) => Math.abs(v - b.colors[j][m]))) : 0)));
            const got = await page.evaluate(async ([a, b, slack, ties]) => {
              const decode = async ({ png }) => {
                const img = new Image();
                await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = 'data:image/png;base64,' + png; });
                const oc = new OffscreenCanvas(img.width, img.height);
                const g = oc.getContext('2d');
                g.drawImage(img, 0, 0);
                return { w: img.width, h: img.height, px: g.getImageData(0, 0, img.width, img.height).data };
              };
              const [A, B] = await Promise.all([decode(a), decode(b)]);
              if (A.w !== B.w || A.h !== B.h) return { size: [A.w, A.h, B.w, B.h] };
              const k = A.w / a.css;
              const R = Math.round(k) + 1;
              const seen = new Set();
              let read = 0, diff = 0, tied = 0, worst = 0, worstAt = null;
              // Two or more lights within a hundredth of a buffer pixel of the closest to the pixel's center (as the
              // shader takes it: TIE_PX off, gl_FragCoord's y up).
              const tie = (x, y) => {
                const d = a.pts.filter((p) => p.visible).map((p) => Math.hypot(p.x * k - (x + 0.5 + 0.0123), p.y * k - (y + 0.5 - 0.0047)));
                const m = Math.min(...d);
                return d.filter((v) => v <= m + 0.01).length >= 2;
              };
              for (const p of a.pts) {
                if (!p.visible) continue;
                const cx = Math.floor(p.x * k), cy = Math.floor(p.y * k);
                for (let y = cy - R; y <= cy + R; y++) for (let x = cx - R; x <= cx + R; x++) {
                  if (x < 0 || y < 0 || x >= A.w || y >= A.h || seen.has(y * A.w + x)) continue;
                  seen.add(y * A.w + x);
                  read++;
                  const q = (y * A.w + x) * 4;
                  const off = Math.max(...[0, 1, 2].map((j) => Math.abs(A.px[q + j] - B.px[q + j])));
                  if (off > slack && ties && tie(x, y)) { tied++; continue; }
                  if (off > slack) diff++;
                  if (off > worst) { worst = off; worstAt = { x, y, a: [A.px[q], A.px[q + 1], A.px[q + 2]], b: [B.px[q], B.px[q + 1], B.px[q + 2]] }; }
                }
              }
              return { read, diff, tied, worst, worstAt };
            }, [a, b, apartBy + 1, ties]);
            const tag = `${f}, ${v.s.id}, ${v.what} (the lights' colors ${apartBy} apart at most)`;
            if (got.size) bad.push(`${tag}: the two pictures the same size (${got.size})`);
            else if (got.diff > 0) bad.push(`${tag}: ${other}, the same picture pixel for pixel${ties ? ' but at a tie' : ''} (${got.diff} of ${got.read} pixels about the lights differ, worst ${got.worst}: ${JSON.stringify(got.worstAt)})`);
            if (got.tied) rows.push(`${tag}: ${other}, ${got.tied} of ${got.read} pixels at a tie differ`);
          }
        }
      } finally {
        await page.context().close();
      }
      if (rows.length) console.error(`house: FX12, dense strips, at ties: ${rows.join('; ')}`);
      assert.deepEqual(bad, [], 'dense strips, each pixel one light\'s color');
    } finally {
      for (const [server, ids] of pushedOn) for (const id of ids) glowctl(server.url, 'rm', id);
      await gs.stop();
      await gsRev?.stop();
      await gsOrd?.stop();
      rmSync(dir, { recursive: true, force: true });
      rmSync(dirRev, { recursive: true, force: true });
      rmSync(dirOrd, { recursive: true, force: true });
    }
  });

  // HS4 review 1, M1: the pixel ratio changed with the page's size unchanged (a window moved to another display):
  // the drawing buffer, the copies and what is measured on the screen follow it together, with the house idle (a
  // view asks for no frames), both ways. The buffer's real size, the count and the line as rendered.
  //
  // The ratio is changed for real, by the browser's emulation (DevTools' Emulation.setDeviceMetricsOverride): the
  // page's devicePixelRatio, its media queries' matches and what is drawn to the screen change. Chrome tells the page
  // nothing of it so (no media query's change, no resize, no ResizeObserver's device pixels), where a window moved to
  // another display is told by its media queries; so the case tells the page's own media query lists whose answer
  // changed, as the browser does, and nothing else.
  test('HS4: the pixel ratio changed under a still page, 2 to 1 and 1 to 2: the buffer and a line follow it', { skip }, async () => {
    const ctx = await browser.newContext({ ...DESK, deviceScaleFactor: 2 });
    await ctx.addInitScript(() => {
      const made = window.matchMedia.bind(window);
      window.__lists = [];
      window.matchMedia = (q) => {
        const l = made(q);
        window.__lists.push({ l, was: l.matches });
        return l;
      };
    });
    const page = await ctx.newPage();
    try {
      await goto(page, `${lit.url}/v2/workshop/views/measured`);
      await within(page, 'Measured: drawn', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
      await settled(page);
      const cdp = await ctx.newCDPSession(page);
      // The newest picture's buffer (the diagnostics' house), and every picture's: Measured draws the house from the
      // front and from the back.
      const buffer = () => page.evaluate(() => {
        const cs = [...document.querySelectorAll('canvas[role="img"]')];
        const c = cs.at(-1);
        return { w: c.width, h: c.height, cw: c.clientWidth, ch: c.clientHeight, all: cs.map((x) => x.width / x.clientWidth), copies: window.glowstack.house().stats().lineCopies, renders: window.glowstack.house().stats().renders };
      });
      const at2 = await buffer();
      assert.deepEqual([at2.w, at2.h, at2.copies], [at2.cw * 2, at2.ch * 2, 3], `ratio 2: the buffer twice the canvas, three across (${JSON.stringify(at2)})`);
      for (const [from, to, copies] of [[2, 1, 2], [1, 2, 3]]) {
        const before = await buffer();
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: DESK.viewport.width, height: DESK.viewport.height, deviceScaleFactor: to, mobile: false });
        await within(page, `${from} to ${to}: the page's ratio`, page.waitForFunction((r) => window.devicePixelRatio === r, to));
        const told = await page.evaluate(() => {
          let n = 0;
          for (const x of window.__lists) {
            if (x.l.matches === x.was) continue;
            x.was = x.l.matches;
            x.l.dispatchEvent(new MediaQueryListEvent('change', { matches: x.l.matches, media: x.l.media }));
            n++;
          }
          return n;
        });
        assert.ok(told >= 1, `${from} to ${to}: a media query on the ratio to tell (${told})`);
        await within(page, `${from} to ${to}: drawn again at the new ratio`, page.waitForFunction(([r, n]) => {
          const cs = [...document.querySelectorAll('canvas[role="img"]')];
          const s = window.glowstack.house().stats();
          return cs.every((c) => c.width === Math.round(c.clientWidth * r)) && s.renders > n && !s.pending;
        }, [to, before.renders]));
        const now = await buffer();
        assert.deepEqual([now.cw, now.ch], [before.cw, before.ch], `${from} to ${to}: the canvas's size unchanged`);
        assert.deepEqual([now.w, now.h, now.copies], [now.cw * to, now.ch * to, copies], `${from} to ${to}: the buffer at the new ratio, ${copies} across (${JSON.stringify(now)})`);
        assert.ok(now.all.length >= 1 && now.all.every((r) => r === to), `${from} to ${to}: every picture's buffer at the new ratio (${JSON.stringify(now.all)})`);
        // The picture as the screen has it at the new ratio: DevTools' capture is at the emulated ratio (Playwright's
        // screenshot is at the context's, 2, whatever the emulation).
        const shoot = async () => {
          const box = await page.locator('canvas[role="img"]').last().boundingBox();
          return (await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 1 } })).data;
        };
        const read = await readLines(page, `ratio ${from} to ${to}`, 40, 90, 2, shoot);
        assert.ok(read.every((r) => r.dpr === to), `${from} to ${to}: read at the new ratio (${read.map((r) => r.dpr)})`);
      }
    } finally {
      await ctx.close();
    }
  });

  // T-house: on the phone's Tonight the picture keeps its size while the same looks are on. A look put on (on the
  // porch) adds a card above the one on (Northern veil on the shed), and the picture gives way, as designed. Then,
  // with the same looks on, the server says that the look under it is not showing (the shed's dimmer set to 0%), and
  // that card's words wrap to more lines: the picture and the newest card stay where they are, the card under it
  // keeps its top and grows downward. The server's states after the one that brings the new look are held back, in
  // order, until the read lets them go, so the read sees both steps apart however fast the server answers (the
  // lights' frames and pongs come as they come). The look under is found by its name (the suite put it on with an id
  // of the server's). Before WP21 the new look went over Northern veil on the shed and the server's covered answer
  // was the second step; a covered look is now said covered in one line (F2), shorter than its card, so the read
  // takes a later answer that adds words instead.
  test('T-house: on the phone, a card whose words wrap grows downward; the picture and the newest card stay; a card added, the picture gives way', { skip }, async () => {
    const ctx = await browser.newContext(PHONE);
    const page = await ctx.newPage();
    const held = { on: false, passed: false, queue: [], ws: null };
    await page.routeWebSocket(/./, (ws) => {
      const server = ws.connectToServer();
      server.onMessage((m) => {
        const state = typeof m === 'string' && m.startsWith('{"type":"state"');
        if (held.on && held.passed && state) {
          held.queue.push(m);
          held.ws = ws;
          return;
        }
        // The states up to the one that brings the new look pass (the power topic's own, every half second, may come
        // first); every state after that one is held.
        if (held.on && state && m.includes('"t-house"')) held.passed = true;
        ws.send(m);
      });
      ws.onMessage((m) => server.send(m));
    });
    const release = () => {
      held.on = false;
      for (const m of held.queue.splice(0)) held.ws.send(m);
    };
    // The fit done for the page as it stands (T-frame's witness, as adjust.test.mjs reads it).
    const fitDone = () => page.waitForFunction(() => {
      const el = document.querySelector('[data-fit-asked]');
      if (!el || Number(el.dataset.fit ?? 0) < Number(el.dataset.fitAsked)) return false;
      const end = el.querySelector('[data-fit-end]');
      const stage = el.querySelector('section[data-house]');
      if (!end || !stage || !el.dataset.fitAt) return true;
      return el.dataset.fitAt === `${Math.round(stage.getBoundingClientRect().top + scrollY)}|${Math.round(end.getBoundingClientRect().bottom + scrollY)}`;
    });
    const boxes = () => page.evaluate(() => {
      const r = (e) => { const b = e?.getBoundingClientRect(); return b ? [Math.round(b.left), Math.round(b.top + scrollY), Math.round(b.width), Math.round(b.height)] : null; };
      const under = [...document.querySelectorAll('li[data-look]')].find((x) => x.textContent.includes('Northern veil'));
      return { picture: r(document.querySelector('canvas[role="img"]')), newest: r(document.querySelector('li[data-look="t-house"]')), under: r(under), favs: r(document.querySelector('[data-favs]')), words: (under?.textContent ?? '').replace(/\s+/g, ' ') };
    });
    try {
      await goto(page, `${lit.url}/v2/`);
      await within(page, 'Tonight: drawn', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn' && [...document.querySelectorAll('li[data-look]')].some((x) => x.textContent.includes('Northern veil'))));
      await within(page, 'Tonight: fitted', fitDone());
      const one = await boxes();
      const shedZone = site.zones.find((z) => z.name === 'Shed').id;
      const dim = (level) => fetch(`${lit.url}/api/ui/v1/do/dimmer.set`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ zone: shedZone, level }) });
      held.on = true;
      glowctl(lit.url, 'push', '--id', 't-house', 'porch', 'solid', 'color="#40a0ff"', 'fade_in=0s', 'fade_out=0s');
      try {
        // A card added: the picture gives way.
        await within(page, 'the new card', page.waitForFunction(() => !!document.querySelector('li[data-look="t-house"]')));
        await within(page, 'the new card: fitted', fitDone());
        const added = await boxes();
        console.error(`T-house, one look on: ${JSON.stringify(one)}; a card added: ${JSON.stringify(added)}; held states: ${held.queue.length}`);
        assert.ok(!/Hidden under |Not showing/.test(added.words), `the under card's words not yet the server's second answer (${added.words})`);
        assert.ok(added.picture[3] < one.picture[3], `a card added: the picture gives way (${one.picture[3]} to ${added.picture[3]} px)`);
        // As the fit promises (FX1c, PT8): the two newest cards whole above the favorites, the card arrived whole (its
        // tag with it) when the fit measured it.
        assert.ok(added.under[1] + added.under[3] <= added.favs[1], `a card added: the second card ends above the favorites (${added.under[1] + added.under[3]} against ${added.favs[1]})`);
        // The shed's dimmer to 0%, its state held with the rest; the server's later answers let go: the card under the
        // newest says why it is not showing, a line more.
        assert.equal((await dim(0)).status, 200, "the shed's dimmer at 0%");
        release();
        await within(page, 'the under card says it is not showing', page.waitForFunction(() => /Not showing/.test([...document.querySelectorAll('li[data-look]')].find((x) => x.textContent.includes('Northern veil'))?.textContent ?? '')));
        await within(page, 'the words: fitted', fitDone());
        await within(page, 'the words: drawn', page.waitForFunction(() => !window.glowstack.house().stats().pending));
        const wrapped = await boxes();
        console.error(`T-house, the under card's words in: ${JSON.stringify(wrapped)}`);
        assert.ok(wrapped.under[3] > added.under[3], `the under card grew (${added.under[3]} to ${wrapped.under[3]} px): the read reads a change`);
        assert.deepEqual(wrapped.picture, added.picture, 'the picture where it was');
        assert.deepEqual(wrapped.newest, added.newest, 'the newest card where it was');
        assert.equal(wrapped.under[1], added.under[1], "the under card's top where it was");
        assert.ok(wrapped.under[1] + wrapped.under[3] > added.under[1] + added.under[3], "the under card's bottom lower");
      } finally {
        release();
        await dim(1);
        glowctl(lit.url, 'rm', 't-house');
      }
    } finally {
      await ctx.close();
    }
  });

  // HS, 2: the phone's Tonight canvas, with a look on, at its stage's size in every frame of its first second (FX3a's
  // first fix held it at 122 px of 260 for over a second and a half).
  test("HS: Tonight's canvas on a phone, and its drawing buffer, are its stage's size from its first frame, a look on", { skip }, async () => {
    const ctx = await browser.newContext(PHONE);
    await ctx.addInitScript(() => {
      window.__hsSizes = [];
      const t0 = performance.now();
      const read = () => {
        const c = document.querySelector('canvas[role="img"]');
        const st = c?.closest('[class*="_stage_"]');
        // [ms, the canvas's height, the height the stage is given (--stage-h), the canvas's width, and its drawing
        // buffer's width and height, and what they are for that size (the renderer's pixel ratio, at most 2: N1)]
        const pr = Math.min(2, devicePixelRatio);
        if (c && st && document.querySelector('[data-house="drawn"]')) window.__hsSizes.push([Math.round(performance.now() - t0), c.clientHeight, parseFloat(getComputedStyle(st).getPropertyValue('--stage-h')), c.clientWidth, c.width, c.height, Math.floor(c.clientWidth * pr), Math.floor(c.clientHeight * pr)]);
        if (window.__hsSizes.length === 0 || performance.now() - t0 - window.__hsSizes[0][0] < 1000) requestAnimationFrame(read);
      };
      requestAnimationFrame(read);
    });
    const page = await ctx.newPage();
    try {
      await goto(page, `${lit.url}/v2/`);
      await within(page, 'its first second drawn', page.waitForFunction(() => window.__hsSizes.length > 0 && window.__hsSizes.at(-1)[0] - window.__hsSizes[0][0] >= 1000, null, { timeout: 30_000 }));
      const sizes = await page.evaluate(() => window.__hsSizes);
      // The drawing buffer too (review 1, N1: the first drawn frame had the canvas's default 300 by 150): within a pixel
      // of the size it is shown at, from the first frame drawn.
      const off = sizes.filter(([, ch, given, cw, bw, bh, ww, wh]) => ch !== given || cw === 0 || Math.abs(bw - ww) > 1 || Math.abs(bh - wh) > 1);
      assert.equal(off.length, 0, `the canvas at the height its stage is given in every frame: ${JSON.stringify(off.slice(0, 5))} of ${sizes.length}`);
      assert.equal(sizes[0][2], 260, "Tonight's stage is given 260 px");
    } finally {
      await ctx.close();
    }
  });

  // HS, 2: a change of view that changes the overlay (the Workshop's Wiring, which draws controllers' badges over the
  // house, to Travel, which draws its path's marks instead: on the phone every view draws its own since FX6a's WT5)
  // leaves the house drawn: the same canvas, the renderer's, drawing on.
  test('HS: a view\'s overlay changed for another\'s leaves the house drawn on the same canvas', { skip }, async () => {
    const ctx = await browser.newContext(PHONE);
    const page = await ctx.newPage();
    try {
      await goto(page, `${lit.url}/v2/workshop/views/wiring`);
      await within(page, 'Wiring drawn', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn' && !!document.querySelector('[class*="_overlay_"]')));
      const canvas = await page.locator('canvas[role="img"]').elementHandle();
      const before = await stats(page);
      await within(page, 'to Travel', page.locator('[data-view-chip="travel"]').click());
      await within(page, 'Travel shown', page.waitForFunction(() => location.pathname.endsWith('/views/travel')));
      await within(page, "Travel's marks over the house", page.locator('[class*="_overlay_"] [data-path-arrow], [class*="_overlay_"] [data-pin]').first().waitFor());
      assert.equal(await page.locator('[class*="_overlay_"] [data-badge]').count(), 0, "Wiring's badges gone with its overlay");
      assert.equal(await canvas.evaluate((c) => c.isConnected), true, 'the same canvas: the stage was not remounted');
      await within(page, 'drawing on', page.waitForFunction((n) => (window.glowstack.house()?.stats()?.renders ?? 0) > n, before.renders));
      assert.equal(await diag(page, (d) => d.state), 'drawn');
    } finally {
      await ctx.close();
    }
  });

  // Review 2, R2-M1: every result the picture waits for while it loads was asked for at one
  // generation of one running server, and is dropped if either has moved when it arrives. Which
  // request answers which caller across a reload and a restart is site.test.ts's; which load's
  // outcome is drawn, in every order, loads.test.ts's; that HouseStage loads again for every new
  // generation and every new boot at the same generation, loads.test.ts's (loadKey, and the load
  // effect's dependencies read from HouseStage.tsx). A reload reaching HouseStage is the list's
  // case below; a restart, R1's (restart.test.mjs). The boot dropped from the key, and the effect
  // not following the key, were red there and in the walk this file had.

  // Review 2, R2-S1: setSite builds its model on the side and only the newest call puts it in the
  // scene; one overtaken, or one finishing after dispose, leaves nothing behind. newest.ts's rule,
  // newest.test.ts's every order: the newest-call check dropped is red there, and was green in the
  // browser case this file had, whose draw count could not tell two commits from one.

  // Review 1's M2 (reloaded, then restarted at generation 0), review 3's R3-M1 (a failed load's
  // late list) and review 4's R4-M1 (a parse finishing after a newer load) are an old load's outcome
  // arriving late: loads.test.ts holds decide over every order (its first line dropped is red there,
  // and in R4-M1's case here); which request answers which generation and boot is site.test.ts's.

  // Review 5, R5-M1: under reduced motion a frame can be held back and drawn later; once a newer
  // load has started, or another site is in, it is dropped. The pacer's rule is pacer.test.ts's; the
  // renderer asking the check as it draws and dropping a held frame on commit, drawing.test.ts's;
  // HouseStage handing reduced motion on as it changes, the quiet session's read above; and a check
  // passed with every frame, the type (setFrame's check is required). HouseStage's onReducedMotion
  // removed, the check not passed, and the drop on commit removed were red there and in the cases
  // this file had.

  // FX1c, PT4: a chosen place is marked beside its lights, never over them (the design's picture of a place: a band
  // along the strip). A look on the largest place none of whose strips is out of order; its screen at 390 px. The
  // canvas positions of its lights come from the picture's own projection (window.glowstack.house().project) of the
  // geometry the page parses. At each, the pixel is read: a mark's color there (neutral and fairly bright: the band
  // blends to about 73 of 255, FX1b's cream ring to about 185; the house's surfaces stay under 50, a lit blue light is
  // saturated) is a mark over a light. A coarse read: a projected position can also fall on another strip's dot or on
  // a light hidden behind the house, and dense dots add up to white, so a share is allowed. The band, which a stencil
  // keeps off every light (house.ts), reads 1.5% on the dev site and 6.2% here; FX1b's rings, drawn over the lights,
  // 61% and 59%. It fails at 20%. Holds: one look on one working place, the camera the place screen gives it. Does not
  // hold: a mark over a few lights only (under a fifth); the stencil's construction is what keeps the band off each.
  test('a chosen place is marked beside its lights, never over them (FX1c, PT4), at 390 px', { skip }, async () => {
    const place = site.places.filter((p) => !p.everything && (p.strips ?? []).length > 0 && p.strips.every((i) => site.strips[i].condition === 'working')).sort((a, b) => b.lights - a.lights)[0];
    const look = await within(null, 'a look on the place', fetch(lit.url + '/api/v1/layers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ effect: 'solid', target: place.id, params: { color: '#40a0ff' } }) }).then((r) => r.json()));
    const { parseGeometry } = await import('../src/house/geometry.ts');
    const g = parseGeometry(await within(null, 'the geometry', fetch(`${lit.url}/api/ui/v1/geometry?gen=${site.gen}`).then((r) => r.arrayBuffer())));
    const pts = [];
    for (const [lo, hi] of place.spans) for (let i = lo; i <= hi; i++) { const p = [g.positions[i * 3], g.positions[i * 3 + 1], g.positions[i * 3 + 2]]; if (!p.some(Number.isNaN)) pts.push(p); }
    const { ctx, page } = await open(lit, PHONE, `place/${encodeURIComponent(place.id)}`);
    try {
      await within(page, 'the place drawn, its look on it', settled(page));
      await within(page, 'the look drawn on the place', page.waitForFunction((n) => (window.glowstack.house()?.looks() ?? []).some((l) => l.state === 'lit'), pts.length, { timeout: 0 }));
      await within(page, 'the picture at rest', settled(page));
      const { png, pts: at } = await steadyShot(page, () => page.evaluate((p) => window.glowstack.house().project(p).filter((x) => x.visible).map(({ x, y }) => [x, y]), pts));
      const { n: marked, width } = await page.evaluate(async ([src, at]) => {
        const img = new Image();
        await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = 'data:image/png;base64,' + src; });
        const c = new OffscreenCanvas(img.width, img.height);
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, img.width, img.height).data;
        let n = 0;
        // FX1c, PT11: each lit light's drawn width along its row, in the look's own blue (blue over 150 and over red by 60).
        const blue = (x, y) => { if (x < 0 || y < 0 || x >= img.width || y >= img.height) return false; const k = (y * img.width + x) * 4; return d[k + 2] > 150 && d[k + 2] - d[k] > 60; };
        const widths = [];
        for (const [x0, y0] of at) {
          const x = Math.round(x0), y = Math.round(y0);
          if (!blue(x, y)) continue;
          let a = x, b = x;
          while (blue(a - 1, y)) a--;
          while (blue(b + 1, y)) b++;
          widths.push(b - a + 1);
        }
        widths.sort((p, q) => p - q);
        for (const [x, y] of at) {
          const px = Math.round(x), py = Math.round(y);
          if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue;
          const k = (py * img.width + px) * 4;
          const [r, gg, b] = [d[k], d[k + 1], d[k + 2]];
          if (Math.max(r, gg, b) - Math.min(r, gg, b) < 30 && (r + gg + b) / 3 > 60) n++;
        }
        return { n, width: widths[Math.floor(widths.length / 2)] ?? 0 };
      }, [png, at]);
      console.error(`house: PT4, ${marked} of ${at.length} of ${place.id}'s lights with a mark's color at their own position; PT11, a lit light's median width ${width} px`);
      assert.ok(at.length > 50, `the place's lights are on the canvas (${at.length})`);
      // FX1c, PT11: a lit strip reads as lit at a phone's size: its lights' median drawn width is at least 5 px (the floor
      // chosen; the dots before were 3).
      assert.ok(width >= 5, `a lit light's drawn width at 390 px: ${width} px, the floor 5`);
      assert.ok(marked < at.length * 0.2, `no mark over the chosen place's lights: ${marked} of ${at.length} show a mark's color where a light is`);
    } finally {
      await ctx.close();
      await fetch(lit.url + `/api/v1/layers/${look.id}`, { method: 'DELETE' });
    }
  });

  // WP21, R2-M3: the same look twice on a place. The top changes nothing sent (the one under it gives the same light),
  // so by removal it adds nothing of its own, and the one under it is covered; but its lights are sent lit, so it
  // shows, and no screen says it is dark. The bytes are internal/uiapi's TestTheSameLookTwiceShowsOnTop; this is one
  // rendered line of it on the phone (the place's row, Tonight's card) and at a desk (the stack's row, its Why).
  test('the same look twice: the top one shows, the same as the look under it, on the phone and at a desk (WP21, R2-M3)', { skip }, async () => {
    const place = site.places.filter((p) => !p.everything && (p.strips ?? []).length > 0 && p.strips.every((i) => site.strips[i].condition === 'working')).sort((a, b) => b.lights - a.lights)[0];
    const putOn = () => fetch(lit.url + '/api/v1/layers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ effect: 'solid', target: place.id, params: { color: '#ff2020', fade_in: '0 s', fade_out: '0 s' } }) }).then((r) => r.json());
    const under = await within(null, 'the look under', putOn());
    const top = await within(null, 'the same look on top', putOn());
    const SAME = 'the same as the look under it';
    try {
      // Measured: the server's light path for the top says every light lit (a state, asked until it holds).
      const w = await within(null, "the top's light path measured lit", (async () => {
        for (;;) {
          const r = await (await fetch(`${lit.url}/api/ui/v1/why?look=${encodeURIComponent(top.id)}`)).json();
          // Lit in every light, and the window past any sample from before the top was on top (a sample in which it
          // changed what was sent counts it as lighting them).
          if (r.shows === 'all' && /It shows the same as the look under it/.test(r.steps?.[0]?.text ?? '')) return r;
          await new Promise((ok) => setTimeout(ok, 100));
        }
      })());
      assert.match(w.steps[0].text, /It shows the same as the look under it/, `the look step: ${w.steps[0].text}`);
      assert.doesNotMatch(w.says, /\bdark because\b|sends no light/, `the summary: ${w.says}`);
      // The phone: the place's row for the top says it shows, the same as the look under it; Tonight's card says no
      // "Not showing".
      {
        const { ctx, page } = await open(lit, PHONE, `place/${encodeURIComponent(place.id)}`);
        try {
          const row = page.locator(`li[data-look="${top.id}"] [data-claim]`);
          // The claim's kind and its words, read at one moment, the words taken from that moment (FX7's landing runs: a
          // row's claim goes back to "Checking…" whenever the house changes after it was measured, and a read of the
          // attribute, then of the words, caught it between). A row that never says it shows is said below, its words read then.
          const shown = await within(page, "the top's row on the place says it shows", page.waitForFunction(([id, same]) => {
            const el = document.querySelector(`li[data-look="${CSS.escape(id)}"] [data-claim]`);
            const t = el?.textContent?.trim() ?? '';
            return el?.getAttribute('data-claim') === 'all' && t.startsWith('Shows here') && t.includes(same) ? t : false;
          }, [top.id, SAME])).then((h) => h.jsonValue()).catch(() => null);
          const said = shown ?? (await row.innerText()).trim();
          assert.ok(said.startsWith('Shows here') && said.includes(SAME), `the top's row on the place: ${said}`);
          assert.doesNotMatch(await page.locator('body').innerText(), /Dark here|sends no light/, 'nothing on the place says the top is dark');
          console.error(`house: R2-M3, the phone's place row: "${said}"`);
        } finally {
          await ctx.close();
        }
        const { ctx: tctx, page: tonight } = await open(lit, PHONE);
        try {
          const card = tonight.locator(`[data-look="${top.id}"]`).first();
          await within(tonight, "the top's card on Tonight", card.waitFor());
          assert.doesNotMatch(await card.innerText(), /Not showing|sends no light/, "the top's card on Tonight");
        } finally {
          await tctx.close();
        }
      }
      // A desk: the stack's row for the top has no "Not showing" line; its Why says it shows the same as the one under.
      {
        const { ctx, page } = await open(lit, DESK);
        try {
          await within(page, "the top's row in the stack", page.locator(`[data-stack] [data-row-line="${top.id}"]`).first().waitFor());
          assert.equal(await page.locator(`[data-row-why="${top.id}"]`).count(), 0, "the top's row has no line of not showing");
          await goto(page, `${lit.url}/v2/why/look/${encodeURIComponent(top.id)}`);
          const step = page.locator('[data-step="look"]').first();
          await within(page, "the top's Why, its look step", step.waitFor());
          await within(page, 'the look step says it shows the same as the look under it', page.waitForFunction(() => {
            const s = document.querySelector('[data-step="look"]');
            return !!s && ((s.getAttribute('title') ?? '') + s.textContent).includes('It shows the same as the look under it');
          }));
          const text = await page.locator('body').innerText();
          assert.doesNotMatch(text, /sends no light|Dark on th/, `the top's Why at a desk says nothing dark of it: ${text.slice(0, 300)}`);
        } finally {
          await ctx.close();
        }
      }
    } finally {
      await fetch(lit.url + `/api/v1/layers/${top.id}`, { method: 'DELETE' });
      await fetch(lit.url + `/api/v1/layers/${under.id}`, { method: 'DELETE' });
    }
  });
  // FX8: the model's drawing layers, switched for this device. A copy of examples/fictional-3d, whose model has a layer
  // of each kind ("walls lines", lines; "walls faces", surfaces), with the lines marked hidden in its config. At a
  // desk: the studio's "Show" menu, on the picture's corner, adds nothing to the picture's size or the key line's place,
  // at 1440 by 900 and 1024 by 768, at 100% and 130% text; by the keyboard it opens, a switch says its new state, Escape closes it and gives
  // the keyboard back to its button; the walls' surfaces switched off leave no surface drawn, the camera where it was,
  // and nothing sent; a reload keeps the choice. A phone-sized window in the same browser shows it on This phone, and
  // a config-hidden layer switched on there is drawn at the desk without a reload; "Show as the site has it" puts
  // both back. Which layers are kept, forgotten and named how is layers.test.ts's; that a switch reloads nothing, the
  // framing is the config's and picking goes on with every layer off is drawing.test.ts's.
  test('FX8: the studio\'s Show menu and This phone switch the model\'s layers on this device: the picture changes and nothing else', { skip }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'glowstack-fx8-'));
    cpSync(join(ROOT, 'examples/fictional-3d'), dir, { recursive: true });
    appendFileSync(join(dir, 'config/glowstack.yaml'), 'map:\n  layers:\n    walls lines: { visible: false }\n');
    const gs = await startGlowstack(dir, { fps: SITE_FPS });
    const ctx = await browser.newContext(DESK);
    try {
      const page = await ctx.newPage();
      const sent = [];
      page.on('request', (r) => { if (r.method() !== 'GET') sent.push(`${r.method()} ${r.url()}`); });
      const drawnLayers = () => diag(page, (d) => d.stats().layers.join(','));
      const ready = async () => {
        await within(page, 'the studio drawn', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn' && document.querySelector('[data-show-layers]') !== null));
        await settled(page);
      };
      await goto(page, `${gs.url}/v2/`);
      await ready();
      assert.equal(await drawnLayers(), 'walls faces', 'no choice yet: as the config marks them');

      // The button moves nothing: each box beside it is where it is with the button taken out of the layout.
      // Read once they hold still: the same over three animation frames (a new text size lays the panels out again).
      const boxes = () => page.evaluate(async () => {
        const read = () => {
          const r = (el) => { const b = el?.getBoundingClientRect(); return b ? [b.x, b.y, b.width, b.height].map((v) => Math.round(v * 10) / 10).join(' ') : 'none'; };
          const line = document.querySelector('[data-house-keyline]');
          return { canvas: r(document.querySelector('canvas[role="img"]')), line: r(line), key: r(line?.querySelector('ul')), end: r(line?.lastElementChild), panel: r(document.querySelector('[data-stack]')) };
        };
        const frame = () => new Promise((ok) => requestAnimationFrame(ok));
        let last = '', same = 0;
        for (;;) {
          const now = JSON.stringify(read());
          same = now === last ? same + 1 : 0;
          if (same >= 2) return JSON.parse(now);
          last = now;
          await frame();
        }
      });
      // In both arrangements of the key line: over the picture's corner (from 1280 px) or under it, and, with a try-on
      // waiting, under it with the hold chip, the line centered (where a button in the line moved the key).
      for (const waiting of [false, true]) {
      if (waiting) {
        await page.locator('[data-look]').first().click();
        // (FX10: the key's line is placed by the window's width alone, so the try-on's own mark is its frame.)
        await within(page, 'a try-on waiting', page.locator('[data-try-frame] section[data-house]').waitFor());
        await within(page, 'its try-on known', page.waitForFunction(() => window.glowstack.mine?.()?.tryon != null));
      }
      for (const [w, h] of [[1440, 900], [1024, 768]]) {
        for (const size of ['', '130%']) {
          await page.setViewportSize({ width: w, height: h });
          await page.evaluate((f) => { document.documentElement.style.fontSize = f; document.getElementById('fx8-out')?.remove(); }, size);
          await settled(page);
          // The first frame's count fills the key line's end (review 2, R2-M4): hold it there before either read, so
          // the two compare the Show button alone. With a try-on waiting there is no count, and the frame is the mark.
          if (!waiting) await within(page, 'the first frame counted', page.locator('[data-lit-count]').waitFor());
          const withIt = await boxes();
          await page.evaluate(() => document.head.insertAdjacentHTML('beforeend', '<style id="fx8-out">[data-show-layers]{display:none!important}</style>'));
          const without = await boxes();
          await page.evaluate(() => document.getElementById('fx8-out')?.remove());
          assert.deepEqual(withIt, without, `${w}x${h}, ${size || '100%'} text${waiting ? ', a try-on waiting' : ''}: the Show button moves nothing`);
        }
      }
      }
      // FX10: with the studio's left column hidden, the try-on's settings are laid over the picture's left; Show is right
      // of them, seen (the point at its middle is the button), and clear of the try-on's words over the picture's corner.
      // Then shown again: Show at the picture's corner, right of the column.
      await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
      const toggle = page.locator('header [aria-controls="studio-left-column"]');
      const showClear = async (what) => {
        await settled(page);
        const r = await page.evaluate(() => {
          const box = (e) => e?.getBoundingClientRect();
          const b = box(document.querySelector('[data-show-layers]'));
          const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
          const col = box(document.querySelector('[data-left-column]'));
          const words = [...document.querySelectorAll('[data-try-over], [data-place-why-over]')].map(box);
          const meets = (a, c) => a.left < c.right && c.left < a.right && a.top < c.bottom && c.top < a.bottom;
          return { seen: !!hit?.closest('[data-show-layers]'), clearOfColumn: getComputedStyle(document.querySelector('[data-left-column]')).visibility === 'hidden' || !meets(b, col), clearOfWords: !words.some((w) => meets(b, w)) };
        });
        assert.deepEqual(r, { seen: true, clearOfColumn: true, clearOfWords: true }, `${what}: Show seen, clear of the column and the try-on's words`);
      };
      for (const [w, h] of [[1440, 900], [1024, 768]]) {
        await page.setViewportSize({ width: w, height: h });
        await showClear(`${w}x${h}, the column shown`);
        await toggle.click();
        await within(page, 'the column laid over', page.waitForFunction(() => document.querySelector('[data-left-column="over"]') && !document.querySelector('[data-studio][data-sliding]') && !document.getAnimations().some((a) => a.playState === 'running' && a.effect?.target?.matches?.('[data-left-column]'))));
        await showClear(`${w}x${h}, the column laid over`);
        await toggle.click();
        await within(page, 'the column shown', page.waitForFunction(() => document.querySelector('[data-left-column="shown"]') && !document.querySelector('[data-studio][data-sliding]')));
      }
      await page.setViewportSize(DESK.viewport);
      await boxes(); // laid out at the desk's size again, and the picture fitted to it
      await settled(page);

      // By the keyboard: open it, the first switch says its state, Space changes it, Escape gives the keyboard back.
      sent.length = 0; // the page's own session, asked for as it loaded, and the try-on's
      const tryon = await page.evaluate(() => JSON.stringify(window.glowstack.mine().tryon));
      const view0 = await diag(page, (d) => JSON.stringify([d.project([[0, 0, 0], [5, 3, 2]]), d.fitted()?.rev, d.moved()]));
      const before = await surfaces(page);
      assert.ok(before.roofs + before.walls > 0, 'the walls\' surfaces are drawn');
      await page.locator('[data-show-layers]').focus();
      await page.keyboard.press('Enter');
      const outline = page.getByRole('switch', { name: 'Walls outline' });
      const faces = page.getByRole('switch', { name: 'Walls surfaces' });
      await within(page, 'the menu open', outline.waitFor());
      assert.equal(await outline.getAttribute('aria-checked'), 'false', 'the config hides the walls\' lines');
      assert.equal(await faces.getAttribute('aria-checked'), 'true');
      assert.equal(await page.locator('[data-layers-popover] [data-layer="walls lines"]').innerText().then((t) => t.includes('Hidden')), true, 'its state in words');
      assert.equal(await page.getByRole('button', { name: 'Show as the site has it' }).count(), 0, 'nothing differs: no row to put it back');
      await faces.focus();
      await page.keyboard.press('Space');
      await within(page, 'the switch says Hidden', page.waitForFunction(() => document.querySelector('[data-layers-popover] [data-layer="walls faces"] [role="switch"]')?.getAttribute('aria-checked') === 'false'));
      assert.equal(await page.evaluate(() => document.activeElement?.closest('[data-layer]')?.getAttribute('data-layer')), 'walls faces', 'the keyboard stays on it');
      await within(page, 'the surfaces gone from the picture', page.waitForFunction(() => window.glowstack.house().stats().layers.length === 0));
      await page.keyboard.press('Escape');
      await within(page, 'the menu closed', page.locator('[data-layers-popover]').waitFor({ state: 'detached' }));
      // React Aria gives it back as the popover goes: a state, waited for.
      await within(page, 'Escape gives the keyboard back to Show', page.waitForFunction(() => document.activeElement?.hasAttribute('data-show-layers') === true)).catch(async (e) => {
        throw new Error(`${e.message}; the keyboard is on ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 200))}`);
      });
      await settled(page);
      const after = await surfaces(page);
      assert.equal(after.roofs + after.walls, 0, `no surface drawn: ${JSON.stringify(after)}`);
      assert.equal(await diag(page, (d) => JSON.stringify([d.project([[0, 0, 0], [5, 3, 2]]), d.fitted()?.rev, d.moved()])), view0, 'the camera, its fit and the picture did not move');
      assert.deepEqual(sent, [], 'nothing sent');
      assert.equal(await page.evaluate(() => JSON.stringify(window.glowstack.mine().tryon)), tryon, 'the try-on still waits, untouched');
      await page.getByRole('button', { name: /^Discard/ }).click();
      await within(page, 'the try-on discarded', page.locator('section[data-key-below]').waitFor({ state: 'detached' }));

      // A reload keeps it.
      await goto(page, `${gs.url}/v2/`);
      await ready();
      assert.equal(await drawnLayers(), '', 'kept across a reload');
      // Every picture on this device follows it, a Workshop view's too, with no menu of its own.
      await goto(page, `${gs.url}/v2/workshop/views/wiring`);
      await within(page, 'the view drawn', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
      assert.equal(await drawnLayers(), '', 'the Workshop view draws the same layers');
      assert.equal(await page.locator('[data-show-layers]').count(), 0, 'and has no Show menu');
      await goto(page, `${gs.url}/v2/`);
      await ready();
      sent.length = 0;

      // The phone-sized window in the same browser: This phone shows the same choice, and switching a hidden layer on
      // there draws it at the desk without a reload.
      const phone = await ctx.newPage();
      await phone.setViewportSize(PHONE.viewport);
      await goto(phone, `${gs.url}/v2/device?shell=phone`);
      const list = phone.locator('[data-this-phone-layers]');
      await within(phone, 'This phone\'s list', list.waitFor());
      assert.equal(await phone.getByRole('switch', { name: 'Walls surfaces' }).getAttribute('aria-checked'), 'false', 'the desk\'s choice, on This phone');
      await phone.getByRole('switch', { name: 'Walls outline' }).click();
      await within(page, 'the hidden lines drawn at the desk, no reload', page.waitForFunction(() => window.glowstack.house().stats().layers.join(',') === 'walls lines'));
      // Everything back as the site has it, from the desk; This phone follows.
      await page.locator('[data-show-layers]').click();
      await page.getByRole('button', { name: 'Show as the site has it' }).click();
      await within(page, 'the config\'s marking again', page.waitForFunction(() => window.glowstack.house().stats().layers.join(',') === 'walls faces'));
      assert.equal(await page.getByRole('button', { name: 'Show as the site has it' }).count(), 0, 'the row goes once nothing differs');
      await within(phone, 'This phone follows', phone.waitForFunction(() => document.querySelector('[data-this-phone-layers] [data-layer="walls lines"]')?.getAttribute('data-shown') === 'false'));
      assert.deepEqual(sent, [], 'still nothing sent');

      // Review 1, M1: a window away from every picture still hears the other. The desk hides the walls' surfaces, goes
      // to the Workshop's landing page (no house, no list) in the app, the phone shows them again meanwhile, and the
      // desk comes back in the app: it draws them. Then a switch of another layer at the desk changes the phone's newer
      // choice and does not write the old one back: each window shows it, and the record holds it.
      const record = () => page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem('glowstack.device') ?? '{}').layers ?? {}));
      const phoneShows = (name) => phone.evaluate((n) => document.querySelector(`[data-this-phone-layers] [data-layer="${n}"]`)?.getAttribute('data-shown'), name);
      await page.keyboard.press('Escape'); // the menu left open above
      await within(page, 'the menu closed', page.locator('[data-layers-popover]').waitFor({ state: 'detached' }));
      await page.locator('[data-show-layers]').click();
      await page.getByRole('switch', { name: 'Walls surfaces' }).click();
      await within(page, 'the surfaces hidden at the desk', page.waitForFunction(() => window.glowstack.house().stats().layers.length === 0));
      await page.keyboard.press('Escape');
      await within(page, 'the menu closed again', page.locator('[data-layers-popover]').waitFor({ state: 'detached' }));
      await within(phone, 'and on This phone', phone.waitForFunction(() => document.querySelector('[data-this-phone-layers] [data-layer="walls faces"]')?.getAttribute('data-shown') === 'false'));
      await page.getByRole('link', { name: 'Workshop' }).click();
      await within(page, 'the Workshop\'s landing page, no picture and no list', page.waitForFunction(() => location.pathname.endsWith('/workshop') && !document.querySelector('[data-house]') && !document.querySelector('[data-layer-list]')));
      await phone.getByRole('switch', { name: 'Walls surfaces' }).click();
      await within(phone, 'the surfaces shown again on This phone', phone.waitForFunction(() => document.querySelector('[data-this-phone-layers] [data-layer="walls faces"]')?.getAttribute('data-shown') === 'true'));
      assert.equal(await record(), '{}', 'the phone\'s choice kept');
      await page.getByRole('link', { name: 'Glowstack: the studio' }).click();
      await ready();
      assert.equal(await drawnLayers(), 'walls faces', 'back at the studio, the desk draws the phone\'s newer choice');
      await page.locator('[data-show-layers]').click();
      await page.getByRole('switch', { name: 'Walls outline' }).click();
      await within(page, 'the lines switched on at the desk', page.waitForFunction(() => window.glowstack.house().stats().layers.join(',') === 'walls lines,walls faces'));
      const site = await page.evaluate(() => new URL(document.querySelector('meta[name="glowstack-api"]')?.getAttribute('content') ?? '../api/ui/v1/', document.baseURI).href);
      assert.equal(await record(), JSON.stringify({ [site]: { 'walls lines': true } }), 'the record: the lines on, the surfaces as the site has them');
      await within(phone, 'This phone shows the lines', phone.waitForFunction(() => document.querySelector('[data-this-phone-layers] [data-layer="walls lines"]')?.getAttribute('data-shown') === 'true'));
      assert.equal(await phoneShows('walls faces'), 'true', 'and the surfaces still shown');
      assert.deepEqual(sent, [], 'still nothing sent');
    } finally {
      await ctx.close();
      await gs.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
