// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The tokens, the type and the fonts as Chrome draws them (slice F1b): text
// is drawn in the shipped fonts and no request leaves the host; a first load
// fetches only the Latin font files; bare elements draw on the type scale.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { VIEWPORTS, chrome, playwright, restFonts, startGlowstack, watch, goto } from './harness.mjs';

// Its two tests read one page: the Looks screen at a desk, loaded once; the fonts first, as the first
// load fetched them, then the bare elements put on it.
describe('the styles tests', { concurrency: 1 }, () => {
  const pw = playwright();
  const skip = pw ? false : 'PLAYWRIGHT is not set';

  let gs, browser, kit;
  before(async () => {
    if (skip) return;
    [gs, browser] = await Promise.all([startGlowstack(), chrome(pw)]);
  });
  after(async () => {
    await kit?.ctx.close();
    await browser?.close();
    await gs?.stop();
  });

  /** open loads the page once, and gives the same page to each test. */
  async function open(options, url) {
    if (kit) return kit;
    const ctx = await browser.newContext(options);
    const page = await ctx.newPage();
    const seen = watch(page);
    await goto(page, url, { waitUntil: 'load' });
    await page.waitForFunction(() => window.glowstack?.ready?.() === true);
    // The screen's own text in each face: the first element with words of its own set in the display face, and
    // the first in the text face's regular weight.
    await page.evaluate(() => {
      const own = (e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim() !== '');
      for (const [face, family, weight] of [['display', 'Red Hat Display', '700'], ['text', 'Inter', '400']]) {
        const el = [...document.querySelectorAll('main *')].find((e) => {
          const st = getComputedStyle(e);
          return own(e) && st.fontFamily.replace(/["']/g, '').startsWith(family) && st.fontWeight === weight;
        });
        el?.setAttribute('data-face', face);
      }
    });
    await page.evaluate(() => document.fonts.ready);
    kit = { ctx, page, seen };
    return kit;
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

  // One page at one width (nothing in the type styles asks for one).
  test('text is drawn in the shipped fonts, fetched from this host only', { skip }, async (t) => {
    for (const vp of [VIEWPORTS[1]]) {
      for (const path of ['/looks']) {
        await t.test(`${vp.name}: ${path}`, async () => {
          const { ctx, page, seen } = await open(vp, gs.url + path);
          try {
            assert.deepEqual(await rendered(page, '[data-face="display"]'), ['Red Hat Display']);
            assert.deepEqual(await rendered(page, '[data-face="text"]'), ['Inter']);
            const fonts = seen.requests.filter((u) => /\.woff2$/.test(u));
            assert.ok(fonts.length >= 2, 'fetched the fonts');
            for (const u of fonts) {
              assert.ok(u.startsWith(gs.url + '/assets/'), `${u} is served by Glowstack`);
              // An English page fetches the Latin files only; the rest files hold other scripts.
              assert.match(u, /\/(Inter-(Regular|SemiBold)-latin|RedHatDisplay-Bold)-[\w-]+\.woff2$/);
            }
            assert.deepEqual(restFonts(seen.requests), [], 'a first load fetches no rest file');
            assert.deepEqual(seen.requests.filter((u) => !u.startsWith(gs.url + '/')), [], 'no request leaves the host');
            assert.deepEqual(seen.errors, []);
            const features = await page.evaluate(() => getComputedStyle(document.querySelector('[data-face="text"]')).fontFeatureSettings);
            assert.match(features, /"tnum"/, 'tabular numbers survive the type styles');
          } finally {
            void ctx; // the page is the file's (after)
          }
        });
      }
    }
  });

  // The design's symbols in the latin files, a character outside them in the rest files, and each
  // face's unicode-range what its file holds: tools/fonts.test.ts, from the files' recorded code points
  // and digests (fonts.py). That Chrome fetches a rest file only for a character in its range is the
  // browser's. The command key left out of the latin range was red there and here.

  // At 130% every type style scales: the six styles are in rem (tokens.test.ts, "six type styles, in
  // rem…"); nothing scrolls sideways is the smoke check's, on every route. Reduced motion makes every chrome transition instant: every motion
  // token is 0s under it (tokens.test.ts), and transitions are set to none under it. A type token in px, and a motion token left moving, were
  // each red here and in tokens.test.ts.

  // Thumbnails follow reduced motion as it changes: thumbMotion.ts follows the page's setting itself
  // (thumbMotion.test.ts, with a matchMedia stand-in), and Thumb gives it nothing of its own (the same
  // test reads Thumb.tsx). The setting read once, and a follow of Thumb's own, were red there and here.

  // The manifest and its icons from wherever the page is mounted: every URL relative,
  // every icon shipped and each PNG the size the manifest says (tools/manifest.test.ts), the page and its
  // files under a proxy's prefix Go's TestBehindProxy; an icon from the host's root, one not shipped and
  // one said to be 256 px were red there (the last was green here, which read the PNG, not the manifest).

  // Review 2 of F1b, M1: an element no component has styled yet still draws on
  // the type scale and in the tokens. Each is put on the page bare, and what
  // Chrome computes is checked: one of the six sizes, a shipped family and
  // weight, upright, a text or meaning token's color, fully opaque, and
  // (review 3, S4) a background, border and accent color from the tokens.
  // At one width: base.css has no width rule.
  test('bare elements draw on the type scale, in the tokens', { skip }, async (t) => {
    for (const vp of [VIEWPORTS[1]]) {
      await t.test(vp.name, async () => {
        const { ctx, page, seen } = await open(vp, gs.url + '/looks');
        try {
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
          void ctx; // the page is the file's (after)
        }
      });
    }
  });
});
