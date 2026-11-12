// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The tokens, the type and the fonts as Chrome draws them (slice F1b): text
// is drawn in the shipped fonts and no request leaves the host; a first load
// fetches only the Latin font files; at 130% root size every type style
// scales and nothing scrolls sideways; reduced motion zeroes the durations;
// the manifest and its icons load from wherever the page is mounted.
import { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { VIEWPORTS, busy, chrome, ownServers, playwright, prefixed, restFonts, startGlowstack, stopClock, watch } from './harness.mjs';

// Its tests share the browser, each with a server of its own: they run side by side.
describe('the styles tests', { concurrency: 16 }, () => {
  const pw = playwright();
  const skip = pw ? false : 'PLAYWRIGHT is not set';

  // The six styles, in px at the browser's default 16 px root.
  const SIZES = { d1: [30, 34], d2: [22, 28], h: [17, 22], b: [15, 20], m: [13, 18], cap: [12, 16] };

  // Each test has a server of its own, with a proxy under /prefix (gs.px): they run side by side.
  const { gs, test } = ownServers(async () => prefixed(await startGlowstack()));
  let browser;
  before(async () => {
    if (skip) return;
    browser = await chrome(pw);
  });
  after(async () => {
    await browser?.close();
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
            if (path === '/v2/') await page.locator('main h1').waitFor();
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

  // A thumbnail decided once, as it was drawn, whether to move: reduced
  // motion asked for while the page was open left it moving until a reload.
  test('reduced motion asked for while a page is open stills its thumbnails; asked off, they move again', { skip }, async () => {
    busy(gs.url);
    const ctx = await browser.newContext(VIEWPORTS[0]);
    await ctx.clock.install();
    try {
      const page = await ctx.newPage();
      await page.goto(gs.url + '/v2/looks', { waitUntil: 'load' });
      await page.locator('main canvas').first().waitFor();
      // A thumbnail's canvas is on the page before its sprite: wait until every one has drawn its first
      // picture (on the sprite's arrival, not on the page's clock), or a slow sprite reads as no movement.
      await page.waitForFunction(() => [...document.querySelectorAll('main canvas')].every((c) => {
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        for (let i = 3; i < d.length; i += 4) if (d[i]) return true;
        return false;
      }));
      await stopClock(page);
      // what every thumbnail shows now, then after a second of the page's time
      const shown = () => page.evaluate(() => [...document.querySelectorAll('main canvas')].map((c) => c.toDataURL()).join());
      const moves = async () => {
        const a = await shown();
        await page.clock.runFor(1000);
        return (await shown()) !== a;
      };
      // the page hears a change of the setting a moment after it is made: wait for that, with a listener
      // added after the page's own, so the page's has run when it fires
      const set = async (reducedMotion) => {
        await page.evaluate(() => { window.__heard = new Promise((ok) => matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', ok, { once: true })); });
        await page.emulateMedia({ reducedMotion });
        await page.evaluate(() => window.__heard);
      };
      assert.equal(await moves(), true, 'the thumbnails move');
      await set('reduce');
      assert.equal(await moves(), false, 'reduced motion stills them');
      await set('no-preference');
      assert.equal(await moves(), true, 'and they move again');
    } finally {
      await ctx.close();
    }
  });

  test('the manifest and its icons load from wherever the page is mounted', { skip }, async (t) => {
    for (const base of [gs.url + '/v2/look/12', gs.px.url + '/prefix/v2/look/12/more']) {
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

  // Review 2 of F1b, M1: an element no component has styled yet still draws on
  // the type scale and in the tokens. Each is put on the page bare, and what
  // Chrome computes is checked: one of the six sizes, a shipped family and
  // weight, upright, a text or meaning token's color, fully opaque, and
  // (review 3, S4) a background, border and accent color from the tokens.
  test('bare elements draw on the type scale, in the tokens', { skip }, async (t) => {
    for (const vp of VIEWPORTS) {
      await t.test(vp.name, async () => {
        const { ctx, page, seen } = await open(vp, gs.url + '/v2/kit');
        try {
          await page.getByText('d1, display: 30 px').waitFor();
          const report = await page.evaluate(() => {
            const markup = `
              <small>small</small> <big>big</big> <sub>sub</sub> <sup>sup</sup>
              <h1>h1</h1><h2>h2</h2><h3>h3</h3><h4>h4</h4><h5>h5</h5><h6>h6</h6>
              <kbd>kbd</kbd> <code>code</code> <samp>samp</samp> <pre>pre</pre>
              <table><caption>caption</caption><tr><th>th</th><td>td</td></tr></table>
              <em>em</em> <i>i</i> <cite>cite</cite> <address>address</address> <dfn>dfn</dfn> <var>var</var> <q>q</q>
              <b>b</b> <strong>strong</strong> <a href="#x">a</a> <mark>mark</mark> <abbr>abbr</abbr> <s>s</s> <u>u</u>
              <ul><li>li</li></ul> <label>label</label> <fieldset><legend>legend</legend></fieldset>
              <button>button</button> <button disabled>disabled button</button>
              <input value="input"> <input disabled value="disabled input"> <textarea>textarea</textarea>
              <input placeholder="Search looks"> <textarea placeholder="A line about it"></textarea>
              <select><optgroup label="optgroup"><option>option</option></optgroup></select>
              <select disabled><option>disabled select</option></select>
              <dialog open>dialog</dialog>
              <input type="range"> <input type="checkbox" checked> <input type="radio" checked> <input type="file">
              <ruby>light<rt>rt</rt></ruby>`;
            const box = document.createElement('section');
            box.id = 'bare';
            box.innerHTML = markup;
            document.body.append(box);
            // the colors a text may take: every text and meaning token, as computed
            const probe = document.createElement('span');
            document.body.append(probe);
            const allowed = new Map();
            for (const tk of ['--t1', '--t2', '--t3', '--dis-text', '--dis-chosen-text', '--step-t1', '--step-t2', '--real', '--screen', '--warn', '--bad', '--ok', '--on-real', '--on-chosen', '--on-warn']) {
              probe.style.setProperty('color', `var(${tk})`);
              const c = getComputedStyle(probe).color;
              allowed.set(c, [...(allowed.get(c) ?? []), tk]); // several tokens share a value
            }
            // the surfaces a background or border may take: every token that is a color, or none
            const surfaces = new Map([['rgba(0, 0, 0, 0)', 'transparent']]);
            for (const name of getComputedStyle(document.documentElement)) {
              if (!name.startsWith('--')) continue;
              probe.style.setProperty('background-color', 'transparent');
              probe.style.setProperty('background-color', `var(${name})`);
              const c = getComputedStyle(probe).backgroundColor;
              if (c !== 'rgba(0, 0, 0, 0)' && !surfaces.has(c)) surfaces.set(c, name);
            }
            const real = (() => { probe.style.setProperty('color', 'var(--real)'); return getComputedStyle(probe).color; })();
            probe.remove();
            const out = [];
            const check = (label, st) => {
              const family = st.fontFamily.split(',')[0].replace(/["']/g, '').trim();
              out.push({
                label,
                size: parseFloat(st.fontSize),
                family,
                weight: st.fontWeight,
                style: st.fontStyle,
                color: allowed.get(st.color)?.join(' ') ?? st.color,
                opacity: st.opacity,
                background: surfaces.get(st.backgroundColor) ?? st.backgroundColor,
                border: ['Top', 'Right', 'Bottom', 'Left']
                  .filter((side) => st[`border${side}Style`] !== 'none' && parseFloat(st[`border${side}Width`]) > 0)
                  .map((side) => surfaces.get(st[`border${side}Color`]) ?? st[`border${side}Color`]),
                accent: st.accentColor === real || st.accentColor === 'auto' ? (st.accentColor === real ? '--real' : 'auto') : st.accentColor,
                tap: st.webkitTapHighlightColor,
              });
            };
            for (const el of box.querySelectorAll('*')) {
              if (el.tagName === 'TABLE' || el.tagName === 'TBODY' || el.tagName === 'TR' || el.tagName === 'UL') continue;
              const label = el.tagName.toLowerCase() + (el.type && el.tagName === 'INPUT' ? `[${el.type}]` : '') + (el.disabled ? ' disabled' : '');
              check(label, getComputedStyle(el));
              if (el.placeholder) check(label + '::placeholder', getComputedStyle(el, '::placeholder'));
              if (el.type === 'file') check(label + '::file-selector-button', getComputedStyle(el, '::file-selector-button'));
            }
            return out;
          });
          const problems = [];
          for (const r of report) {
            if (![30, 22, 17, 15, 13, 12].includes(r.size)) problems.push(`${r.label}: ${r.size} px is not one of the six sizes`);
            if (r.family !== 'Inter' && r.family !== 'Red Hat Display') problems.push(`${r.label}: family ${r.family}`);
            const weights = r.family === 'Red Hat Display' ? ['700'] : ['400', '600'];
            if (!weights.includes(r.weight)) problems.push(`${r.label}: weight ${r.weight} in ${r.family}`);
            if (r.style !== 'normal') problems.push(`${r.label}: ${r.style}`);
            if (!r.color.startsWith('--')) problems.push(`${r.label}: color ${r.color} is not a text or meaning token`);
            if (r.opacity !== '1') problems.push(`${r.label}: opacity ${r.opacity}`);
            if (!r.background.startsWith('--') && r.background !== 'transparent') problems.push(`${r.label}: background ${r.background} is not a token`);
            for (const b of r.border) if (!b.startsWith('--')) problems.push(`${r.label}: border ${b} is not a token`);
            if (r.accent !== '--real') problems.push(`${r.label}: accent-color ${r.accent}`);
            if (r.tap !== undefined && r.tap !== 'rgba(0, 0, 0, 0)') problems.push(`${r.label}: the browser's tap highlight ${r.tap}`);
          }
          assert.deepEqual(problems, []);
          assert.ok(report.length >= 45, `checked ${report.length} elements`);
          const by = Object.fromEntries(report.map((r) => [r.label, r]));
          assert.match(by['button disabled'].color, /--dis-text/);
          assert.equal(by['rt'].size, 12);
          assert.match(by['select disabled'].color, /--dis-text/);
          assert.match(by['input[text]::placeholder'].color, /--t3/);
          assert.equal(by['button'].background, 'transparent');
          assert.equal(by['input[range]'].accent, '--real');
          assert.equal(by['button'].tap, 'rgba(0, 0, 0, 0)', 'no tap highlight: each control draws its own pressed state');
          assert.deepEqual(restFonts(seen.requests), [], 'the bare elements draw from the Latin files');
          assert.deepEqual(seen.errors, []);
        } finally {
          await ctx.close();
        }
      });
    }
  });
});
