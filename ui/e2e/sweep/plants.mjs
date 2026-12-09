// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The sweep's own test table (docs/architecture.md, F4c.2): each row's
// HTML (on a clean page, or in a box of its own on a board of rows), and
// every check the row must trip with the exact widths and settings it must
// be found at. A row
// with no checks must report nothing anywhere. sweep-planted.test.mjs
// runs it; guarantees.test.mjs checks that every guarantee in the docs
// names rows that exist here, and that every row is named.
//
// Rows marked r1 or r2 are the probes of F4c's reviews 1 and 2.

import { BOOT, EDGE_SETTINGS, label, SETTINGS, WIDTHS } from './sweep.mjs';

/** Every screen the sweep measures, by its label: the four widths in four settings, the edges in two, the two loads under settings from the start. */
export const SCREENS = Object.freeze([
  ...WIDTHS.flatMap((w) => SETTINGS.map((s) => label(w.width, s))),
  ...WIDTHS.flatMap((w) => w.edges.flatMap((e) => EDGE_SETTINGS.map((s) => label(e.width, s)))),
  ...BOOT.map((b) => label(b.width, b.setting)),
]);
/** Every load, by its label: errors and font files are collected per load, the two loads under settings from the start marked as such. */
export const LOADS = Object.freeze([...WIDTHS.map((w) => label(w.width)), ...BOOT.map((b) => label(b.width) + ' · from load')]);

const where = (pred) => SCREENS.filter(pred);
const widthOf = (l) => Number(l.split(' ')[0]);
export const EVERYWHERE = SCREENS;
const AT_130 = where((l) => l.includes('130%'));
const REDUCED = where((l) => l.includes('reduced motion'));
const FROM_LOAD = where((l) => l.includes('from load'));
/** The first screen measured on each load: each width at 100% with motion, and each load made under settings from the start. */
const FIRST_OF_LOAD = [...WIDTHS.map((w) => label(w.width, SETTINGS[0])), ...BOOT.map((b) => label(b.width, b.setting))];
const atWidths = (...ws) => where((l) => ws.includes(widthOf(l)));
const notAtWidths = (...ws) => where((l) => !ws.includes(widthOf(l)));

/** The clean page every row is added to. Its text and controls sit on the thresholds: 12 px, gray at 4.56 to 1, a 44 px link. */
export const CLEAN = `
  <h1>A clean page</h1>
  <p>Words that are easy to read.</p>
  <p style="font-size: 12px">Twelve pixels is allowed.</p>
  <p style="color: #7c7c7c">Gray at 4.56 to 1 is allowed.</p>
  <a class="c" href="#top">Top</a>
  <button class="c">Go</button>`;

export const STYLE = `
  body { margin: 0; padding: 16px; background: #101010; color: #f0f0f0; font: 16px/1.4 sans-serif; }
  .c { display: inline-block; min-width: 44px; min-height: 44px; background: #333; color: #fff; border: 0; }
  .c:focus-visible { outline: 3px solid #fc6; }
  .w { background: #fff; padding: 4px; }
  .stage { position: relative; background: #000; height: 40px; }
  .stage canvas, .stage img, .stage .layer { position: absolute; inset: 0; width: 100%; height: 100%; }
  .stage .on { position: relative; margin: 0; padding: 8px; }
  @keyframes slide { from { transform: translateX(0); } to { transform: translateX(8px); } }
  @media (prefers-reduced-motion: no-preference) { .calm { animation: slide 1s infinite alternate; } }
  .spin { width: 8px; height: 8px; background: #333; animation: slide 1s infinite alternate; }
  @font-face { font-family: Rest; src: url(/fonts/Inter-Regular-rest.woff2); }`;

/**
 * A tall gallery of ordinary controls, every text easy to read: headings,
 * captions and notes on the page, words on warm, cool, amber and gray
 * fills with icons, disabled words on a quieter surface, a spinner that
 * turns, buttons whose fills change with a transition and a chip whose
 * color pulses under its words, at sizes in rem, so every setting lays it
 * out again. Rasterized on the GPU, with other pages measured in the same
 * browser, this is where the sweep read stale tiles before C3
 * (docs/architecture.md, C3.1).
 */
const GALLERY = (() => {
  const icon = '<svg class="g-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19.5V5M5.5 11.5L12 5l6.5 6.5"/></svg>';
  const state = (cap, cls, words, spin) => `<div class="g-state"><p class="g-cap">${cap}</p><button class="g-b ${cls}">${spin ? '<i class="g-spin" aria-hidden="true"></i>' : icon}<span>${words}</span></button></div>`;
  const kinds = [['Main button', 'One per screen', 'g-warm', 'Put on the house'], ['Cool button', 'This screen only', 'g-cool', 'Try it here'], ['Amber button', 'It needs you', 'g-amber', 'Raise the dimmers'], ['Gray button', 'Filled, not the main one', 'g-gray', 'Save as a look']];
  const section = (n) => kinds.map(([name, note, cls, words], k) => `<section class="g-sec"><h3 class="g-name">${name} ${n}</h3><p class="g-note">${note}</p><div class="g-row">${
    state('Resting', cls, words) + state('Pointer over it', cls + ' g-over', words) + state('Pressed', cls + ' g-press', words) + state('Loading', cls, 'Working…', true)
  }<div class="g-state"><p class="g-cap">Disabled</p><button class="g-b g-dis" disabled aria-describedby="g-why-${n}-${k}">${icon}<span>${words}</span></button><p class="g-why" id="g-why-${n}-${k}">Nothing is on here</p></div><p class="g-live">Live now</p></div></section>`).join('');
  return `<style>
    .g-sec { border-top: 1px solid #333; padding: 1rem 0; }
    .g-name { margin: 0; font-size: 1rem; color: #f4eee6; }
    .g-note { margin: 0; font-size: 0.875rem; color: #b5ab9e; }
    .g-row { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; margin-top: 0.5rem; }
    .g-cap { margin: 0 0 0.25rem; font-size: 0.75rem; letter-spacing: 0.08em; text-transform: uppercase; color: #968d82; }
    .g-why { margin: 0.25rem 0 0; font-size: 0.8125rem; color: #b5ab9e; }
    .g-b { display: inline-flex; align-items: center; gap: 0.5rem; min-height: 44px; padding: 0 1.25rem; border: 0; border-radius: 22px; font: 600 1.0625rem/1.2 sans-serif; transition: background-color 200ms; }
    .g-live { align-self: center; margin: 0; padding: 0.25rem 0.75rem; border-radius: 1rem; font-size: 0.875rem; color: #f4eee6; background: #24405e; animation: g-pulse 1.4s ease-in-out infinite alternate; }
    @keyframes g-pulse { to { background: #34587e; } }
    .g-warm { background: #fbe9cf; color: #17120b; } .g-warm.g-over { background: #fff4e3; } .g-warm.g-press { background: #e8d6bc; }
    .g-cool { background: #24405e; color: #f4eee6; } .g-cool.g-over { background: #2c4c6e; } .g-cool.g-press { background: #1e3650; }
    .g-amber { background: #f0a020; color: #1c1200; } .g-amber.g-over { background: #f6b040; } .g-amber.g-press { background: #dd8f10; }
    .g-gray { background: #2e2a26; color: #f4eee6; } .g-gray.g-over { background: #3a3530; } .g-gray.g-press { background: #26221f; }
    .g-dis { background: #1c1a18; color: #b5ab9e; }
    .g-icon { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .g-spin { width: 14px; height: 14px; border: 2px solid currentColor; border-right-color: transparent; border-radius: 50%; animation: g-turn 900ms linear infinite; }
    @keyframes g-turn { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .g-spin, .g-live { animation: none; } }
  </style><h2 style="font-size: 1.5rem; margin: 1rem 0 0">Every control, in every state</h2>${Array.from({ length: 6 }, (_, i) => section(i + 1)).join('')}`;
})();

const paint = (cls, color) => `<script>for (const c of document.querySelectorAll("canvas.${cls}")) { const g = c.getContext("2d"); g.fillStyle = "${color}"; g.fillRect(0, 0, c.width, c.height); }</script>`;
const whiteSvg = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#fff"/></svg>');
const SHRINK_AT_320 = '<style>@media (max-width: 320px) { body { min-width: 1000px; } }</style>';

/**
 * The rows. expect maps each check to the screen labels it must be found
 * at, exactly; errors and restFonts are found per load (LOADS). A row with
 * bare: true is its HTML alone, without the clean page around it. Every
 * page is inside a gate that is open (data-gate on its body), as the
 * app's screens are, but a row with ungated: true. The sweep is told
 * (plantExpect) that each page's title is "Planted", its heading the
 * clean page's (not checked on a bare row), and that no link may leave it
 * but to the paths a row needs (needs), which it must link to.
 */
export const plantExpect = (plants) => (route) => {
  const needs = plants[route.slice(1)]?.needs ?? [];
  return {
    title: 'Planted',
    heading: plants[route.slice(1)]?.bare ? null : 'A clean page',
    link: (path) => needs.includes(path),
    needs: needs.map((path) => ({ path, words: 'On' })),
  };
};
/**
 * scroller is a row 160 px wide that scrolls sideways, dark, in a white
 * box: light words first, a gap of `gap` px, then words in `color`; with
 * `end` the row is scrolled to its end, so the first words are the ones
 * out of view. With a gap of 200 the second words lie wholly past the
 * row's edge (still inside the window); with 100 they straddle it.
 */
const scroller = (color, gap, end) =>
  `<div class="w"><div class="${end ? 'sc end' : 'sc'}" style="width: 160px; overflow-x: auto; white-space: nowrap; background: #101010; scrollbar-width: none"><span>First</span><i style="display: inline-block; width: ${gap}px"></i><span style="color: ${color}">Words</span></div></div>` +
  (end ? '<script>for (const r of document.querySelectorAll(".sc.end")) r.scrollLeft = r.scrollWidth;</script>' : '');

/**
 * clipped puts words in `color` at `at` px into a box `width` px wide
 * with the given style, starting 20 px into the window, in a white box
 * 80 px tall, so whatever of the words is painted is read on white. LOW
 * is gray on white (2.3 to 1); FINE is near black. With a box that does
 * not clip (overflow visible), one that clips but is scaled twice (120 px
 * across, its clip ends at 260 px in the window), or one whose clip is
 * grown 100 px by overflow-clip-margin (160 px across, it ends at 280 px),
 * words past the box's own edge are painted all the same: they are
 * measured. Past the scaled or the grown clip, none of them is: they are
 * not. Everything stays inside the narrowest window (320 px).
 */
const LOW = '#aaa', FINE = '#222';
const clipped = (color, at, style, width = 160) =>
  `<div class="w" style="height: 80px"><div style="width: ${width}px; height: 30px; white-space: nowrap; ${style}"><span style="display: inline-block; margin-left: ${at}px; color: ${color}">Low words</span></div></div>`;
const VISIBLE = 'overflow: visible';
const SCALED = 'overflow: hidden; transform: scale(2); transform-origin: top left';
const MARGIN = 'overflow: clip; overflow-clip-margin: 100px';
/**
 * footer is low-contrast words (#ddd on white, 24 px tall) fixed 60 px
 * above the window's bottom on a black page that scrolls further, under a
 * fixed footer to the bottom in `fill`, `height` px tall: 72 covers their
 * lower half, 94 all of them.
 */
const footer = (fill, height) =>
  `<body style="margin: 0; height: 3000px; background: #000"><p style="position: fixed; left: 0; bottom: 60px; margin: 0; font: 20px/24px sans-serif; color: #ddd; background: linear-gradient(#fff, #fff)">Visible low contrast words</p><i style="position: fixed; left: 0; right: 0; bottom: 0; height: ${height}px; background: ${fill}"></i></body>`;

/**
 * overlapped is words in `color` on white, alone on the page, crossed by
 * fixed strips one pixel across (a #ccc column over their left edge and
 * a row through their middle): the words are measured, the strips with
 * what is behind them.
 */
const overlapped = (color) =>
  `<p class="w" style="margin: 0; font-size: 20px; color: ${color}">Words crossed by a strip</p><i style="position: fixed; left: 20px; top: 0; width: 1px; height: 60px; background: #ccc"></i><i style="position: fixed; left: 0; top: 33px; width: 100%; height: 1px; background: #ccc"></i>`;

export const PLANTS = {
  // Text in a row that scrolls sideways (a chip row), inside a white box so a
  // reading of a part that does not show would read white: wholly clipped
  // away by the row it is not on screen (not measured, no finding, not a
  // pass either); scrolled into view, or half inside, it is measured on the
  // part that shows.
  scrollerHidden: { // dark words wholly outside the row's clip, inside the window: not measured
    expect: {}, html: scroller('#333', 200, false),
  },
  scrollerShown: { // the same words scrolled into view: a finding
    expect: { contrast: EVERYWHERE }, html: scroller('#333', 200, true),
  },
  scrollerHalf: { // dark words half inside the row: measured on the half that shows, a finding
    expect: { contrast: EVERYWHERE }, html: scroller('#333', 100, false),
  },
  scrollerFine: { // light words in each of the three places: no finding; read whole, the hidden parts would read white
    expect: {}, html: scroller('#f0f0f0', 200, false) + scroller('#f0f0f0', 200, true) + scroller('#f0f0f0', 100, false),
  },
  // Words painted, by geometry the browser reports, are measured: past a
  // box that does not clip, in a clipping box scaled twice, inside a clip
  // grown by its margin, or crossed by an element one pixel across. Each
  // has a low-contrast row (a finding) and a fine one (none); only words
  // none of which is painted are skipped.
  paintedVisibleLow: { expect: { contrast: EVERYWHERE }, html: clipped(LOW, 180, VISIBLE) },
  paintedVisibleFine: { expect: {}, html: clipped(FINE, 180, VISIBLE) },
  paintedScaledLow: { expect: { contrast: EVERYWHERE }, html: clipped(LOW, 70, SCALED, 120) },
  paintedScaledFine: { expect: {}, html: clipped(FINE, 70, SCALED, 120) },
  paintedMarginLow: { expect: { contrast: EVERYWHERE }, html: clipped(LOW, 180, MARGIN) },
  paintedMarginFine: { expect: {}, html: clipped(FINE, 180, MARGIN) },
  overlappedLow: { expect: { contrast: EVERYWHERE }, bare: true, html: overlapped(LOW) },
  overlappedFine: { expect: {}, bare: true, html: overlapped(FINE) },
  // None of the words painted: past the scaled clip (at 280 px), and past
  // the grown one (at 300 px); low contrast, and no finding.
  unpaintedScaled: { expect: {}, html: clipped(LOW, 130, SCALED, 120) },
  unpaintedMargin: { expect: {}, html: clipped(LOW, 280, MARGIN) },

  // Sound pages: nothing to report anywhere.
  clean: { expect: {} },
  cleanCanvas: { // r2, M1: black words over a white canvas, in a black box; styles alone say 1 to 1
    expect: {}, html: `<div class="stage"><canvas class="white" width="300" height="40"></canvas><p class="on" style="color: #000">Black words over a white canvas</p></div>${paint('white', '#fff')}`,
  },
  cleanImage: { // r2, M1: the same over an image
    expect: {}, html: `<div class="stage"><img src="${whiteSvg}" alt=""><p class="on" style="color: #000">Black words over a white picture</p></div>`,
  },
  cleanLayer: { // r2, M2: black words over a white layer that takes no pointer events
    expect: {}, html: '<div class="stage"><div class="layer" style="background: #fff; pointer-events: none"></div><p class="on" style="color: #000">Black words over a white layer</p></div>',
  },
  cleanPixels: { // light words on a dark gradient, over a dark canvas, in a color-mix() color
    expect: {}, html: `<p style="background: linear-gradient(#000, #222)">Light words on a dark gradient</p><p style="color: color-mix(in srgb, white 90%, black)">A modern color with good contrast</p><div class="stage"><canvas class="dark" width="300" height="40"></canvas><p class="on">Light words over a dark canvas</p></div>${paint('dark', '#000')}`,
  },
  cleanRotated: { // r2, M3: turning is not shrinking
    expect: {}, html: '<div style="margin: 40px 0"><span style="display: inline-block; transform: rotate(10deg)">Words turned a little</span></div><div style="margin: 40px 0"><span style="display: inline-block; rotate: 180deg">Words upside down</span></div>',
  },
  cleanHidden: { // r2, S2: hidden words, and a hidden sibling over them
    expect: {}, html: '<p style="visibility: hidden; color: #111; font-size: 10px">Hidden words, small and dark</p><div style="position: relative"><p>Shown words</p><p style="visibility: hidden; position: absolute; top: 0; left: 0; margin: 0; color: #111">Hidden words over them</p></div>',
  },
  cleanBottomBar: { // r2, S2: words running under a bar at the bottom, which scrolling uncovers
    expect: {}, html: `<div>${'<p>A line of words in a long page</p>'.repeat(60)}</div><div style="position: fixed; left: 0; right: 0; bottom: 0; height: 60px; background: #222"></div>`,
  },
  cleanInline: { // r3, M1: a word with its own background inside a paragraph; every word reads well
    expect: {}, html: '<p style="background: white; color: black">Read <span style="background: black; color: white">this</span> now</p>',
  },
  cleanGallery: { // C3: a tall gallery of controls in every state, measured beside the other rows; on the GPU its stale tiles read as low contrast before C3
    expect: {}, html: GALLERY,
  },
  repainted: { // C3: words on a backdrop a script repaints every frame, always dark; nothing is held still, so it is read as it was when pictured, and reads well (C3.2)
    expect: {},
    html: '<p id="paint" style="color: #f0f0f0">Words on a backdrop that never holds still</p><script>let n = 0; (function step() { document.getElementById("paint").style.background = `rgb(0 0 ${n++ % 64})`; requestAnimationFrame(step); })()</script>',
  },
  reflowed: { // light words on dark, a row on a backdrop only its pixels decide that reflows while the sweep reads it, between the picture of the words shown and the one after (as the house's key grows when the try-on's frames arrive): a light block comes in where they were and they move on. Read where they now are, it reads well
    expect: {},
    html: '<div id="row" style="display: flex; gap: 6px; background: linear-gradient(#111, #161616); padding: 8px"><p style="margin: 0; color: #ddd">Words that move on as they are read</p></div><script>let hides = 0; new MutationObserver(() => { if (!document.getElementById("sweep-hide") || ++hides !== 2) return; const b = document.createElement("span"); b.style.cssText = "flex: none; width: 30%; height: 1.2em; background: #c8c8c8"; document.getElementById("row").prepend(b); }).observe(document.head, { childList: true })</script>',
  },
  reflowedOnMeasure: { // the same row, reflowing the moment the sweep has measured where its words are, before anything else is asked of the page
    expect: {},
    html: '<div id="row2" style="display: flex; gap: 6px; background: linear-gradient(#111, #161616); padding: 8px"><p style="margin: 0; color: #ddd">Words that move on once measured</p></div><script>new MutationObserver((_, o) => { if (!document.getElementById("sweep-still")) return; o.disconnect(); const b = document.createElement("span"); b.style.cssText = "flex: none; width: 30%; height: 1.2em; background: #c8c8c8"; document.getElementById("row2").prepend(b); }).observe(document.head, { childList: true })</script>',
  },
  midTransition: { // C3 reviews 1 and 2, M1: white words on a backdrop a transition is taking from white to black over ten minutes; at every screen it is still light, and it is read from the pixels as it stands, the transition left running (C3.2; every other state is ui/e2e/sweep-motion.test.mjs)
    expect: { contrast: EVERYWHERE, motion: REDUCED },
    html: '<style>.dusk { background: #fff; transition: background-color 600s linear; padding: 8px; } .dusk p { margin: 0; color: #fff; }</style><div class="dusk" id="dusk"><p>White words on a backdrop that darkens slowly</p></div><script>setTimeout(() => { document.getElementById("dusk").style.backgroundColor = "#000"; }, 50)</script>',
  },
  midAnimation: { // C3 review 1, M1: the same, by an animation, left running and read from the pixels as it stands
    expect: { contrast: EVERYWHERE, motion: REDUCED },
    html: '<style>@keyframes dusk { from { background: #fff; } to { background: #000; } } .dusk2 { animation: dusk 600s linear forwards; padding: 8px; } .dusk2 p { margin: 0; color: #fff; }</style><div class="dusk2"><p>White words on a backdrop an animation darkens slowly</p></div>',
  },
  layeredOver: { // C3: white words wholly under a black layer that takes no pointer events; they show in no picture and what is read reads well, so they are not read, and the screen is incomplete
    expect: { incomplete: EVERYWHERE },
    html: '<div style="position: relative"><p style="margin: 0; color: #fff">Words a layer hides</p><div style="position: absolute; inset: 0; background: #000; pointer-events: none"></div></div>',
  },
  calm: { // motion that stops under reduced motion, and light that does not
    expect: {}, html: '<p class="calm">Moving words that stop under reduced motion.</p><div data-light><div class="spin" aria-hidden="true"></div></div>',
  },

  // The page wider than the window.
  sideways: { expect: { sideways: EVERYWHERE }, html: '<div style="width: 2100px">A row wider than any window.</div>' },
  narrow: { // on a touch browser measure.js misses this: the layout viewport widens to it
    expect: { sideways: atWidths(320, 390, 768, 899, 900) }, html: '<div style="width: 1000px">A row wider than a phone or a tablet.</div>',
  },
  shrunk: { expect: { sideways: atWidths(320) }, html: SHRINK_AT_320 }, // r1, M5
  shrunkContrast: { // r1, M5: on the shrunk page the pixels are not read; the other widths still are
    expect: { sideways: atWidths(320), contrast: notAtWidths(320) },
    html: SHRINK_AT_320 + '<p style="width: 280px; background: linear-gradient(90deg, #101010, #b0b0b0)">Light words over a gradient that turns light</p>',
  },

  shrunkStyle: { // r3: where the pixels are not read, measure.js's style estimate still decides
    expect: { sideways: atWidths(320), contrast: EVERYWHERE },
    html: SHRINK_AT_320 + '<p style="color: #555">Dim words on a page shrunk at 320</p>',
  },

  // Clipped and hidden words.
  clipped: { expect: { clipped: EVERYWHERE }, html: '<p style="width: 60px; overflow: hidden; white-space: nowrap">A sentence that does not fit</p>' },
  ellipsis: { expect: { clipped: EVERYWHERE }, html: '<p style="width: 60px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis">A sentence that does not fit</p>' }, // r1
  clamp: { expect: { clipped: EVERYWHERE }, html: '<p style="width: 120px; display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden">A sentence of several words that wraps to more lines</p>' }, // r1
  clipped130: { expect: { clipped: AT_130 }, html: '<p style="width: 230px; overflow: hidden; white-space: nowrap; font-size: 1rem">Fits at one hundred percent</p>' }, // r1
  clipPath: { expect: { clipPath: EVERYWHERE }, html: '<p style="clip-path: inset(0 75% 0 0)">Only the first quarter of these words shows</p>' }, // r2, S2
  clipPathAncestor: { // r3, M2: inline words inside a block whose clip path cuts them
    expect: { clipPath: EVERYWHERE }, html: '<div style="clip-path: inset(0 75% 0 0)"><span>Only the first quarter of these words shows</span></div>',
  },
  stickyTop: { // r2, S2: a bar over the top of the first words as the page loads
    expect: { occluded: EVERYWHERE },
    html: '<div style="position: sticky; top: 0; height: 40px; background: #333"></div><p style="margin-top: -30px">Words a bar at the top covers</p>',
  },
  covered: { // a panel drawn over words; their contrast is not read from the panel's pixels
    expect: { occluded: EVERYWHERE },
    html: '<div style="position: relative"><p style="color: #fff; background: linear-gradient(#fff, #fff)">Words under a cover</p><div style="position: absolute; inset: 0; background: #101010"></div></div>',
  },
  // A panel that scrolls, its lower lines clipped away, and words right under it (WP8: the studio's Looks panel and stack).
  // The clipped lines lie under the words below without being drawn there: no overlap, nothing covered.
  scrolledAbove: {
    expect: {},
    html: '<div><div style="height: 40px; overflow-y: auto; scrollbar-width: none"><p style="margin: 0">First line</p><p style="margin: 0">Second line</p><p style="margin: 0">Third line</p><p style="margin: 0">Fourth line</p></div><p style="margin: 0">Words under the panel</p></div>',
  },
  // A line scrolled so that only its top pixel shows above the words under the panel: a sliver, not covered words.
  scrolledSliver: {
    expect: {},
    html: '<div><div style="height: 37px; overflow-y: auto; scrollbar-width: none; line-height: 18px"><p style="margin: 0">First line</p><p style="margin: 0">Second line</p><p style="margin: 0">Third line</p></div><p style="margin: 0">Words under the panel</p></div>',
  },
  // A 4 px sliver of a line whose letters reach no higher than an "x" (the space above them): it shows none of the
  // words in any picture, so it is not read and the screen is measured (WP8, the stack's rows scrolled under the
  // result row; before, the screen was incomplete). Its ink decides, not its size (review 1, M2: scrolledInkLow).
  // The gradient behind them is so that its pixels are read, not its styles (exactBackdrop).
  scrolledSliverTop: {
    expect: {},
    html: '<div><div style="height: 40px; overflow-y: auto; scrollbar-width: none; line-height: 18px; background: linear-gradient(#101010, #1c1c1c)"><p style="margin: 0">First line</p><p style="margin: 0">Second line</p><p style="margin: 0">a woman sew a canoe</p></div><p style="margin: 0">Words under the panel</p></div>',
  },
  // Review 1, M2: light capitals cut by their box to their top 8 px, on a near-white gradient: what shows is ink,
  // and it is read and fails (1.18 to 1), however little of the line is left. Its twin in dark ink reads well.
  scrolledInkLow: {
    expect: { contrast: EVERYWHERE },
    html: '<div style="height: 8px; overflow: hidden; background: linear-gradient(white, #eeeeee)"><span style="font: 30px/30px sans-serif; color: #ddd">MMMMMMMM</span></div>',
  },
  // Review 2, S1: the same light capitals cut to their box's top 2 px, where none of their ink is: nothing of them
  // is on screen, so they are not judged, though their styles read low (the pixels read 1.21 to 1 before).
  scrolledBlankLow: {
    expect: {},
    html: '<div style="height: 2px; overflow: hidden; background: linear-gradient(white, #eeeeee)"><span style="font: 30px/30px sans-serif; color: #ddd">MMMMMMMM</span></div>',
  },
  // Its other side: words drawn in their backdrop's own color, not cut, show in no picture and are reported low.
  sameColorLow: {
    expect: { contrast: EVERYWHERE },
    html: '<p style="margin: 0; color: #e8e8e8; background: linear-gradient(#e8e8e8, #e8e8e8)">Words in their backdrop\'s own color</p>',
  },
  scrolledInkGood: {
    expect: {},
    html: '<div style="height: 8px; overflow: hidden; background: linear-gradient(white, #eeeeee)"><span style="font: 30px/30px sans-serif; color: #222">MMMMMMMM</span></div>',
  },
  // The same words pulled up over the panel's painted part: an overlap, and words covered.
  scrolledAboveCrossed: {
    expect: { overlap: EVERYWHERE, occluded: EVERYWHERE },
    html: '<div><div style="height: 40px; overflow-y: auto; scrollbar-width: none"><p style="margin: 0">First line</p><p style="margin: 0">Second line</p><p style="margin: 0">Third line</p></div><p style="margin: -1.2em 0 0">Words over the panel</p></div>',
  },
  narrowOver: { // WP4 review 1, M6: a fixed element one pixel wide over the start of low-contrast words; the words beside it are read, and fail
    bare: true, expect: { contrast: EVERYWHERE },
    html: '<body style="margin: 0; background: #000"><p style="margin: 0; font: 20px sans-serif; color: #ddd; background: linear-gradient(#fff, #fff)">Visible low contrast words</p><i id="narrow" style="position: fixed; left: 0; top: 0; width: 1px; height: 30px; background: #000"></i><script>const r = document.querySelector("p").getBoundingClientRect(); const n = document.getElementById("narrow"); n.style.left = r.left + "px"; n.style.top = r.top - 2 + "px"; n.style.height = r.height + 4 + "px";</script></body>',
  },
  cleanFootUnderBar: { // WP4 review 1, M6: dark words on white whose foot runs under a full-width bar at the bottom; what the bar covers is not read as their backdrop, the rest reads well
    expect: {},
    html: '<div style="height: 3000px"></div><p style="position: fixed; left: 0; right: 0; bottom: 50px; margin: 0; padding: 0 8px; font-size: 20px; line-height: 24px; background: #fff; color: #000">Dark words on white, their foot under a bar</p><div style="position: fixed; left: 0; right: 0; bottom: 0; height: 60px; background: #000"></div>',
  },
  // WP4 review 2, R3: what is drawn over words hides them only where it is opaque. Low-contrast words
  // near the window's foot on a page that scrolls further, under a fixed footer over them: transparent and
  // half transparent footers hide nothing (the words are read, and fail); an opaque one over their lower
  // half leaves the upper half read (and failing); one over all of them leaves nothing read, and no
  // finding (a bar low on a page that scrolls is taken for words scrolling under it). A transparent box
  // over words at the top of a page as it loads is no occlusion.
  footerClear: { bare: true, expect: { contrast: EVERYWHERE }, html: footer('transparent', 94) },
  footerHalfClear: { bare: true, expect: { contrast: EVERYWHERE }, html: footer('rgba(0, 0, 0, 0.3)', 94) },
  footerOverFoot: { bare: true, expect: { contrast: EVERYWHERE }, html: footer('#000', 72) },
  footerOverAll: { bare: true, expect: {}, html: footer('#000', 94) },
  clearOverTop: {
    expect: {},
    html: '<p style="margin: 0">Words a clear box lies over</p><i style="position: fixed; left: 0; right: 0; top: 0; height: 80px; background: transparent"></i>',
  },
  overlap: { expect: { overlap: EVERYWHERE, occluded: EVERYWHERE }, html: '<div><p style="margin: 0">First words here</p><p style="margin: -1.2em 0 0">Second words here</p></div>' }, // r1

  // Contrast, judged from the pixels under the words.
  contrast: { expect: { contrast: EVERYWHERE }, html: '<p style="color: #7b7b7b">Gray at 4.496 to 1, just under</p>' },
  light: { expect: { contrast: EVERYWHERE }, html: '<div class="w"><p style="color: #aaa">Light gray on white</p></div>' }, // r1
  runtime: { expect: { contrast: EVERYWHERE }, html: '<p id="late">Words dimmed by a script</p><script>setTimeout(() => { document.getElementById("late").style.color = "#444"; }, 50)</script>' },
  mixOpaque: { expect: { contrast: EVERYWHERE }, html: '<div class="w"><p style="color: color-mix(in srgb, white 80%, black)">An opaque mix too light</p></div>' }, // r1, M2
  gradient: { expect: { contrast: EVERYWHERE }, html: '<p style="width: 280px; background: linear-gradient(90deg, #101010, #b0b0b0)">Light words over a gradient that turns light</p>' }, // r1
  gradientEdge: { expect: { contrast: EVERYWHERE }, html: '<p style="color: #7b7b7b; background: linear-gradient(#101010, #101010)">Gray at 4.496 to 1 over a gradient</p>' }, // r1, M4
  gradientLarge: { expect: { contrast: EVERYWHERE }, html: '<p style="font-size: 24px; color: #666; background: linear-gradient(#1b1b1b, #1b1b1b)">Large gray at 2.9998 to 1</p>' }, // r2: just under 3
  canvas: { expect: { contrast: EVERYWHERE }, html: `<div class="stage"><canvas class="white" width="300" height="40"></canvas><p class="on">White words over a white canvas</p></div>${paint('white', '#fff')}` }, // r1, M3
  image: { expect: { contrast: EVERYWHERE }, html: `<div class="stage"><img src="${whiteSvg}" alt=""><p class="on">White words over a white picture</p></div>` }, // r2
  layer: { expect: { contrast: EVERYWHERE }, html: '<div class="stage"><div class="layer" style="background: #fff; pointer-events: none"></div><p class="on">White words over a white layer that takes no pointer events</p></div>' }, // r2, M2
  inline: { // r3, M1: the paragraph's own words are too light; the word with its own background reads well
    expect: { contrast: EVERYWHERE }, html: '<p style="background: white; color: #aaa">Read <span style="background: black; color: white">this</span> now</p>',
  },
  pseudo: { expect: { contrast: EVERYWHERE }, html: '<style>.ps { position: relative; } .ps::before { content: ""; position: absolute; inset: 0; background: #fff; z-index: -1; }</style><div class="stage" style="isolation: isolate"><p class="on ps">White words over a white pseudo-element</p></div>' },

  // Faded, filtered, scaled, small.
  alpha: { expect: { contrast: EVERYWHERE, faded: EVERYWHERE }, html: '<p style="color: rgb(240 240 240 / 0.3)">Words in a color with alpha</p>' },
  alpha20: { expect: { contrast: EVERYWHERE, faded: EVERYWHERE }, html: '<div class="w"><p style="color: rgba(0, 0, 0, 0.2)">Black at a fifth</p></div>' }, // r1
  alpha80: { expect: { faded: EVERYWHERE }, html: '<div class="w"><p style="color: rgba(0, 0, 0, 0.8)">Black at four fifths keeps its contrast</p></div>' }, // r1, S1
  mixAlpha: { expect: { contrast: EVERYWHERE, faded: EVERYWHERE }, html: '<div class="w"><p style="color: color-mix(in srgb, black 20%, transparent)">A translucent mix</p></div>' }, // r1, M2
  faded: { expect: { faded: EVERYWHERE }, html: '<div style="opacity: 0.4"><p>Words under an opacity</p></div>' },
  fadedOwn: { expect: { faded: EVERYWHERE }, html: '<p style="opacity: 0.5">Words at half opacity</p>' }, // r1
  fadedAncestor: { expect: { faded: EVERYWHERE }, html: '<div style="opacity: 0.5"><div><p>Words under a faded ancestor</p></div></div>' }, // r1
  filtered: { expect: { filtered: EVERYWHERE }, html: '<div style="filter: brightness(0.6)"><p>Words under a filter</p></div>' }, // r1
  filteredOwn: { expect: { filtered: EVERYWHERE }, html: '<p style="filter: opacity(0.3)">Words with their own filter</p>' }, // r1
  scaled: { expect: { scaled: EVERYWHERE }, html: '<div style="transform: scale(0.8); transform-origin: 0 0"><p>Words drawn smaller</p></div>' },
  scaledX: { expect: { scaled: EVERYWHERE }, html: '<div style="transform: scaleX(0.5); transform-origin: 0 0"><p>Words squeezed across</p></div>' }, // r2, M3
  scaledY: { expect: { scaled: EVERYWHERE }, html: '<div style="transform: scaleY(0.5); transform-origin: 0 0"><p>Words squeezed in height</p></div>' }, // r2
  scaleProperty: { expect: { scaled: EVERYWHERE }, html: '<p style="scale: 0.5 1; transform-origin: 0 0">Words squeezed by the scale property</p>' }, // r2, M3
  zoomed: { expect: { scaled: EVERYWHERE }, html: '<div style="zoom: 0.8"><p>Words zoomed out</p></div>' },
  small: { expect: { smallText: EVERYWHERE }, html: '<p style="font-size: 11.9px">Just under twelve pixels</p>' },
  small11: { expect: { smallText: EVERYWHERE }, html: '<p style="font-size: 11px">Eleven pixels</p>' }, // r1
  smallAtBoot: { // r1, S2: small only when the page starts under reduced motion
    expect: { smallText: FROM_LOAD },
    html: '<p id="boot">Small only when the page starts under reduced motion</p><script>if (matchMedia("(prefers-reduced-motion: reduce)").matches) document.getElementById("boot").style.fontSize = "10px";</script>',
  },

  // Controls.
  target: { expect: { targets: EVERYWHERE }, html: '<button class="c" style="min-width: 0; min-height: 0; width: 20px; height: 20px">x</button>' },
  targetMid: { // r3: a 30 px control everywhere is small for a phone and enough at a desk
    expect: { targets: atWidths(320, 390, 768, 899) },
    html: '<button class="c" style="min-width: 0; min-height: 0; width: 30px; height: 30px">x</button>',
  },
  targetPhone: { // r1: 30 px only below 900
    expect: { targets: atWidths(320, 390, 768, 899) },
    html: '<style>@media (max-width: 899px) { .t30 { min-width: 0; min-height: 0; width: 30px; height: 30px; } }</style><button class="c t30">x</button>',
  },
  unnamed: { expect: { unnamed: EVERYWHERE }, html: '<button class="c"><svg width="20" height="20"><circle cx="10" cy="10" r="8" fill="currentColor"/></svg></button>' }, // r1
  // The app's frame (F4c.2, 20 to 24): every control measured the whole page down, disabled ones
  // too; a disabled control says why; the page's title, heading and links; the gate.
  targetDisabled: { expect: { targets: EVERYWHERE }, html: '<button class="c" disabled aria-describedby="why-d" style="min-width: 0; min-height: 0; width: 20px; height: 20px">x</button><p id="why-d">Nothing to do here</p>' },
  targetBelow: { expect: { targets: EVERYWHERE }, html: '<div style="height: 3000px"></div><button class="c" style="min-width: 0; min-height: 0; width: 20px; height: 20px">y</button>' },
  undescribed: { expect: { undescribed: EVERYWHERE }, html: '<button class="c" disabled>Off</button>' },
  undescribedGroup: { expect: { undescribed: EVERYWHERE }, html: '<div role="radiogroup" aria-label="Where" aria-disabled="true"><span>Porch</span></div>' },
  undescribedEmpty: { expect: { undescribed: EVERYWHERE }, html: '<button class="c" aria-disabled="true" aria-describedby="why-e">Off</button><p id="why-e"></p>' },
  cleanDisabled: { // described, or busy: nothing
    expect: {},
    html: '<button class="c" disabled aria-describedby="why-c">Off</button><p id="why-c">Nothing is on here</p><button class="c" disabled data-pending>Putting on…</button>',
  },
  untitled: { expect: { title: EVERYWHERE }, html: '<script>document.title = "Another page"</script>' },
  misheaded: { expect: { heading: EVERYWHERE }, html: '<script>document.querySelector("main h1").textContent = "Another heading"</script>' },
  deadLink: { expect: { deadLinks: EVERYWHERE }, html: '<a class="c" href="/not-built">Not built</a>' },
  ungated: { ungated: true, expect: { outsideGate: EVERYWHERE } },
  toolsGated: { expect: { toolsOff: EVERYWHERE }, html: '<p class="c" data-calibrate="tools-off">Owner tools are off on this phone</p>' },
  noWayOn: { needs: ['/way-on'], expect: { noWayOn: EVERYWHERE } },
  wayOn: { needs: ['/way-on'], expect: {}, html: '<a class="c" href="/way-on">On</a>' },
  wayOnHidden: { needs: ['/way-on'], expect: { noWayOn: EVERYWHERE }, html: '<a class="c" href="/way-on" style="display: none">On</a>' },
  wayOnWords: { needs: ['/way-on'], expect: { noWayOn: EVERYWHERE }, html: '<a class="c" href="/way-on">Elsewhere</a>' },
  unnamedLink: { expect: { unnamed: EVERYWHERE }, html: '<a class="c" href="#x"><svg width="20" height="20"><circle cx="10" cy="10" r="8" fill="currentColor"/></svg></a>' }, // r1
  ring: { expect: { noFocusRing: EVERYWHERE }, html: '<a class="c" href="#x" style="outline: none">No ring</a>' }, // r1
  // Review 4, finding 5: a ring the sweep took for one, transparent, or the color of what is behind it.
  ringClear: { expect: { noFocusRing: EVERYWHERE }, html: '<style>.rc:focus-visible { outline-color: transparent; }</style><a class="c rc" href="#x">A clear ring</a>' },
  ringUnseen: { expect: { noFocusRing: EVERYWHERE }, html: '<style>.ru:focus-visible { outline-color: #101010; }</style><a class="c ru" href="#x">A ring the page\'s color</a>' },
  ringAutoClear: { expect: { noFocusRing: EVERYWHERE }, html: '<style>.ra:focus-visible { outline: auto 2px transparent; }</style><a class="c ra" href="#x">The browser\'s ring, clear</a>' },
  ringShadow: { expect: {}, html: '<style>.rs:focus-visible { outline: none; box-shadow: 0 0 0 3px #fc6; }</style><a class="c rs" href="#x">A ring drawn as a shadow</a>' },
  ring130: { expect: { noFocusRing: AT_130 }, html: '<style>html[style*="130%"] .r130:focus-visible { outline: none; }</style><a class="c r130" href="#x">A ring at 100% only</a>' }, // r1, S2

  // Motion, colors, fonts, errors.
  moving: { expect: { motion: REDUCED }, html: '<p class="spin" style="width: auto; height: auto; background: none">Words that keep moving</p>' }, // r1, S2
  movingCanvas: { // r3, M2: a canvas a style moves, outside [data-light]
    expect: { motion: REDUCED }, html: '<canvas class="spin" width="8" height="8"></canvas>',
  },

  // Screens that are not ready when measured (r3, N2).
  delayed: { // everything arrives 1.5 s after the load; the defect in it must still be found
    bare: true, expect: { smallText: EVERYWHERE },
    html: '<main id="late"></main><script>setTimeout(() => { document.getElementById("late").innerHTML = "<h1>Late</h1><p style=\\"font-size: 11px\\">Small words that came late</p>"; }, 1500)</script>',
  },
  unsettled: { // r4: content shown, but an element is added every 50 ms, so its structure never holds still; the first screen of each load is incomplete
    bare: true, expect: { incomplete: FIRST_OF_LOAD },
    html: '<main><h1>Never still</h1><p>Words beside something that keeps changing</p></main><script>setInterval(() => document.body.append(document.createElement("i")), 50)</script>',
  },
  empty: { // nothing ever arrives: the screen is incomplete, not clean
    bare: true, expect: { incomplete: EVERYWHERE }, html: '<main></main>',
  },
  rest: { expect: { restFonts: LOADS }, html: '<p style="font-family: Rest">Ж</p>' },
  error: { expect: { errors: LOADS }, html: '<script>console.error("planted")</script>' },
};

/**
 * Executable guarantee catalog: every sweep guarantee names the PLANTS rows
 * that verify it, and guarantees.test.mjs enforces complete bidirectional
 * coverage with PLANTS. Pixel reads use a consistency check (not a proof of
 * current GPU pixels).
 */
export const GUARANTEES = Object.freeze([
  { id: 1, summary: 'Clean pages on thresholds report nothing', rows: ['clean', 'cleanCanvas', 'cleanImage', 'cleanLayer', 'cleanPixels', 'cleanInline', 'cleanRotated', 'cleanHidden', 'cleanBottomBar', 'calm', 'cleanGallery'] },
  { id: 2, summary: 'Horizontal overflow or shrunk viewport is reported', rows: ['sideways', 'narrow', 'shrunk', 'shrunkContrast'] },
  { id: 3, summary: 'Clipped, ellipsized, or line-clamped text is reported', rows: ['clipped', 'ellipsis', 'clamp', 'clipped130'] },
  { id: 4, summary: 'Text under clip-path is reported', rows: ['clipPath', 'clipPathAncestor'] },
  { id: 5, summary: 'Text covered by opaque/blur elements on load is reported', rows: ['stickyTop', 'covered', 'overlap', 'clearOverTop', 'scrolledAboveCrossed', 'scrolledSliver'] },
  { id: 6, summary: 'Overlapping sibling texts and fixed footers are reported', rows: ['overlap', 'scrolledAbove', 'scrolledAboveCrossed', 'narrowOver', 'cleanFootUnderBar', 'footerClear', 'footerHalfClear', 'footerOverFoot', 'footerOverAll'] },
  { id: 7, summary: 'Text contrast under WCAG AA is reported against painted pixels', rows: ['contrast', 'light', 'runtime', 'mixOpaque', 'gradient', 'gradientEdge', 'gradientLarge', 'canvas', 'image', 'layer', 'pseudo', 'inline', 'shrunkContrast', 'shrunkStyle', 'alpha', 'alpha20', 'mixAlpha', 'scrolledSliverTop', 'scrolledInkLow', 'scrolledInkGood', 'scrolledBlankLow', 'sameColorLow'] },
  { id: 8, summary: 'Faded text via opacity or alpha is reported', rows: ['faded', 'fadedOwn', 'fadedAncestor', 'alpha', 'alpha20', 'alpha80', 'mixAlpha'] },
  { id: 9, summary: 'Text under CSS filter is reported', rows: ['filtered', 'filteredOwn'] },
  { id: 10, summary: 'Scaled-down text is reported; rotation is not', rows: ['scaled', 'scaledX', 'scaledY', 'scaleProperty', 'zoomed', 'cleanRotated'] },
  { id: 11, summary: 'Text under 12 px is reported, including at boot', rows: ['small', 'small11', 'smallAtBoot'] },
  { id: 12, summary: 'Controls under 44 px (phone) or 24 px (desk) are reported', rows: ['target', 'targetPhone', 'targetMid'] },
  { id: 13, summary: 'Controls without accessible names are reported', rows: ['unnamed', 'unnamedLink'] },
  { id: 14, summary: 'Tab stops without visible focus rings are reported', rows: ['ring', 'ringClear', 'ringUnseen', 'ringAutoClear', 'ringShadow', 'ring130'] },
  { id: 15, summary: 'Animations outside [data-light] under reduced motion are reported', rows: ['moving', 'movingCanvas', 'calm'] },
  { id: 16, summary: 'Non-latin font loads and console errors are reported per load', rows: ['rest', 'error'] },
  { id: 17, summary: 'Screens wait for render; empty/unsettled screens report incomplete', rows: ['delayed', 'empty', 'unsettled'] },
  { id: 18, summary: 'Pixel contrast uses a consistency check without altering scene state', rows: ['midAnimation', 'midTransition', 'repainted', 'reflowed', 'reflowedOnMeasure', 'layeredOver', 'cleanGallery'] },
  { id: 19, summary: 'Unpainted/clipped-out text is skipped; painted portions are measured', rows: ['scrollerHidden', 'scrollerShown', 'scrollerHalf', 'scrollerFine', 'paintedVisibleLow', 'paintedVisibleFine', 'paintedScaledLow', 'paintedScaledFine', 'paintedMarginLow', 'paintedMarginFine', 'overlappedLow', 'overlappedFine', 'unpaintedScaled', 'unpaintedMargin'] },
  { id: 20, summary: 'Disabled and below-the-fold controls are checked for size', rows: ['targetDisabled', 'targetBelow'] },
  { id: 21, summary: 'Disabled controls must explain why via aria-describedby', rows: ['undescribed', 'undescribedGroup', 'undescribedEmpty', 'cleanDisabled'] },
  { id: 22, summary: 'Document title and main heading must match route expectations', rows: ['untitled', 'misheaded'] },
  { id: 23, summary: 'Outbound links must be allowed and required ways-on must be present', rows: ['deadLink', 'noWayOn', 'wayOn', 'wayOnHidden', 'wayOnWords'] },
  { id: 24, summary: 'Screen content must sit inside [data-gate]', rows: ['ungated'] },
  { id: 25, summary: 'Owner-tools-off gate is detected when unexpected', rows: ['toolsGated'] },
]);
