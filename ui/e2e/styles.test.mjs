// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The tokens, the type and the fonts as Chrome draws them (slice F1b): text
// is drawn in the shipped fonts and no request leaves the host; a first load
// fetches only the Latin font files; at 130% root size every type style
// scales and nothing scrolls sideways; reduced motion zeroes the durations;
// the manifest and its icons load from wherever the page is mounted.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { VIEWPORTS, chrome, playwright, proxy, restFonts, startGlowstack, watch } from './harness.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

// The six styles, in px at the browser's default 16 px root.
const SIZES = { d1: [30, 34], d2: [22, 28], h: [17, 22], b: [15, 20], m: [13, 18], cap: [12, 16] };

let gs, px, browser;
before(async () => {
  if (skip) return;
  gs = await startGlowstack();
  px = await proxy(gs.url, '/prefix');
  browser = await chrome(pw);
});
after(async () => {
  await browser?.close();
  await px?.close();
  await gs?.stop();
});

async function open(options, url) {
  const ctx = await browser.newContext(options);
  const page = await ctx.newPage();
  const seen = watch(page);
  await page.goto(url, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  return { ctx, page, seen };
}

/** rendered names the font faces Chrome actually drew an element's text with. */
async function rendered(page, selector) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const doc = await cdp.send('DOM.getDocument', { depth: -1 });
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector });
  const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
  return fonts.map((f) => `${f.familyName}${f.isCustomFont ? '' : ' (installed)'}`);
}

test('text is drawn in the shipped fonts, fetched from this host only', { skip }, async (t) => {
  for (const vp of VIEWPORTS) {
    for (const path of ['/v2/', '/v2/kit']) {
      await t.test(`${vp.name}: ${path}`, async () => {
        const { ctx, page, seen } = await open(vp, gs.url + path);
        try {
          if (path === '/v2/') await page.getByRole('status').filter({ hasText: 'Connected' }).waitFor();
          else await page.getByText('Loaded fonts, all from this server: Inter').waitFor();
          assert.deepEqual(await rendered(page, 'h1'), ['Red Hat Display']);
          assert.deepEqual(await rendered(page, 'p'), ['Inter']);
          const fonts = seen.requests.filter((u) => /\.woff2$/.test(u));
          assert.ok(fonts.length >= 2, 'fetched the fonts');
          for (const u of fonts) {
            assert.ok(u.startsWith(gs.url + '/v2/assets/'), `${u} is served by Glowstack`);
            // An English page fetches the Latin files only; the rest files hold other scripts.
            assert.match(u, /\/(Inter-(Regular|SemiBold)-latin|RedHatDisplay-Bold)-[\w-]+\.woff2$/);
          }
          assert.deepEqual(restFonts(seen.requests), [], 'a first load fetches no rest file');
          assert.deepEqual(seen.requests.filter((u) => !u.startsWith(gs.url + '/')), [], 'no request leaves the host');
          assert.deepEqual(seen.errors, []);
          const features = await page.evaluate(() => getComputedStyle(document.querySelector('p')).fontFeatureSettings);
          assert.match(features, /"tnum"/, 'tabular numbers survive the type styles');
        } finally {
          await ctx.close();
        }
      });
    }
  }
});

test('the design\'s symbols are in the Latin file; a character outside it fetches the rest file, from this host', { skip }, async () => {
  const { ctx, page, seen } = await open(VIEWPORTS[1], gs.url + '/v2/kit');
  try {
    await page.evaluate(async () => {
      const p = document.createElement('p');
      p.id = 'symbols';
      p.innerHTML = '✓ ✗ ⚠ ★ ☆ ⌘K ⇧ ⌥ ⌃ ⏎ ↵ ⌫ ⎋ ▲ ▼ ▶ ◀ ● ○ <b>✓ ⚠ ⌘K</b>';
      document.body.append(p);
      await document.fonts.ready;
    });
    assert.deepEqual((await rendered(page, '#symbols')).sort(), ['Inter', 'Inter SemiBold']);
    assert.deepEqual(restFonts(seen.requests), [], 'the symbols come from the Latin files');
    const fetched = page.waitForRequest(/\/Inter-Regular-rest-[\w-]+\.woff2$/);
    await page.evaluate(() => {
      const p = document.createElement('p');
      p.id = 'greek';
      p.textContent = 'Ωραία φώτα';
      document.body.append(p);
    });
    await fetched;
    await page.evaluate(() => document.fonts.ready);
    assert.deepEqual(await rendered(page, '#greek'), ['Inter']);
    assert.ok(seen.requests.some((u) => /\/Inter-Regular-rest-[\w-]+\.woff2$/.test(u)));
    assert.deepEqual(seen.requests.filter((u) => !u.startsWith(gs.url + '/')), []);
  } finally {
    await ctx.close();
  }
});

test('at 130% root size every type style scales, and nothing scrolls sideways', { skip }, async (t) => {
  for (const vp of VIEWPORTS) {
    await t.test(vp.name, async () => {
      const { ctx, page, seen } = await open(vp, gs.url + '/v2/kit');
      try {
        await page.getByText('d1, display: 30 px').waitFor();
        for (const scale of [1, 1.3]) {
          await page.evaluate((s) => { document.documentElement.style.fontSize = `${s * 100}%`; }, scale);
          const got = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-type]')].map((e) => {
            const st = getComputedStyle(e);
            return [e.dataset.type, [parseFloat(st.fontSize), parseFloat(st.lineHeight)]];
          })));
          for (const [name, [size, line]] of Object.entries(SIZES)) {
            assert.deepEqual(got[name].map((n) => Math.round(n * 10) / 10), [size * scale, line * scale].map((n) => Math.round(n * 10) / 10), `${name} at ${scale * 100}%`);
          }
          // the readout follows the new size
          await page.getByText(`d1, display: ${30 * scale} px`).waitFor();
          const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          assert.equal(wide, 0, `scrolls sideways at ${scale * 100}%`);
        }
        assert.deepEqual(seen.errors, []);
      } finally {
        await ctx.close();
      }
    });
  }
});

test('reduced motion makes every chrome transition instant', { skip }, async () => {
  const read = async (reducedMotion) => {
    const { ctx, page } = await open({ ...VIEWPORTS[0], reducedMotion }, gs.url + '/v2/kit');
    try {
      return await page.evaluate(() => {
        const st = getComputedStyle(document.documentElement);
        // The build's minifier writes 240ms as .24s, so read each as a number of ms.
        const ms = (v) => (v.endsWith('ms') ? parseFloat(v) : parseFloat(v) * 1000);
        return [
          ...['--dur-sheet', '--dur-pulse', '--dur-collapse', '--dur-step', '--dur-path'].map((k) => ms(st.getPropertyValue(k).trim())),
          parseFloat(st.getPropertyValue('--press-scale')),
        ];
      });
    } finally {
      await ctx.close();
    }
  };
  assert.deepEqual(await read('no-preference'), [240, 600, 200, 80, 500, 0.98]);
  assert.deepEqual(await read('reduce'), [0, 0, 0, 0, 0, 1]);
});

test('the manifest and its icons load from wherever the page is mounted', { skip }, async (t) => {
  for (const base of [gs.url + '/v2/look/12', px.url + '/prefix/v2/look/12/more']) {
    await t.test(base, async () => {
      const { ctx, page } = await open(VIEWPORTS[0], base);
      try {
        const found = await page.evaluate(async () => {
          const link = document.querySelector('link[rel="manifest"]');
          const res = await fetch(link.href);
          const manifest = await res.json();
          const icons = await Promise.all(manifest.icons.map(async (i) => {
            const url = new URL(i.src, res.url).href;
            const r = await fetch(url);
            if (i.type !== 'image/png') return [url, r.status, i.sizes];
            const img = await createImageBitmap(await r.blob());
            return [url, r.status, `${img.width}x${img.height}`];
          }));
          const touch = await fetch(document.querySelector('link[rel="apple-touch-icon"]').href);
          return { url: res.url, type: res.headers.get('content-type'), manifest, icons, touch: touch.status };
        });
        const mount = base.replace(/\/look\/.*$/, '/');
        assert.equal(found.url, mount + 'manifest.webmanifest');
        assert.equal(found.type, 'application/manifest+json');
        assert.equal(new URL(found.manifest.start_url, found.url).href, mount);
        for (const [url, status, size] of found.icons) {
          assert.ok(url.startsWith(mount), url);
          assert.equal(status, 200, url);
          assert.match(size, /^(any|192x192|512x512)$/);
        }
        assert.equal(found.icons.find(([u]) => u.endsWith('icon-512.png'))?.[2], '512x512');
        assert.equal(found.touch, 200);
      } finally {
        await ctx.close();
      }
    });
  }
});
