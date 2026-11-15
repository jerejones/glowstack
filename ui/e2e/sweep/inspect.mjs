// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The sweep's in-page checks. The first eight are a port of the review
// skill's measure.js (the version of 2026-11-10 that came with "review
// rubric 2"; docs/architecture.md, F4c.1), with the same logic and the
// same thresholds, so the sweep is never weaker than what the council's
// facts come from:
//
//   sideways    the page scrolls sideways (against the visible window,
//               where measure.js reads innerWidth; see the end of inspect)
//   clipped     text cut off by its own box
//   contrast    text under WCAG AA (4.5 to 1, or 3 to 1 for large text),
//               kept as measure.js has it (its facts); the sweep's verdict
//               reads the pixels instead (see texts below)
//   smallText   text under 12 px
//   targets     controls smaller than 44 px (phone widths) or 24 px (desktop)
//   unnamed     controls with no accessible name
//   noFocusRing Tab stops with no visible focus indicator
//   errors      (collected outside the page, in sweep.mjs)
//
// and the sweep's own, for what measure.js cannot see and what the
// static style rules leave to the rendered page (F1b.8):
//
//   faded       text under an opacity below 1, its own or an ancestor's;
//               reported with the contrast it ends up with
//   filtered    text under a CSS filter, its own or an ancestor's
//   scaled      text drawn smaller than its computed size, in either axis
//               (a transform's scale, the scale property, zoom)
//   clipPath    text under a clip-path, its own or an ancestor's
//   occluded    text something else is drawn over as the page loads (not
//               a modal sheet over the screen it opened from, nor a bar the
//               page can still scroll the words out from under)
//   overlap     sibling elements whose text (or, for a control, whose box)
//               overlaps
//   texts       every visible text, marked for sweep.mjs to read its
//               contrast from the pixels under its words with the text
//               hidden; the low ones are the sweep's contrast findings
//   restFonts   (collected outside the page) a font file outside the Latin set
//   unreadColor text in a color the browser gives in a form nothing here reads
//   motion      under reduced motion, an animation still running outside
//               [data-light]
//   undescribed a disabled control with no reason given by aria-describedby
//   outsideGate the screen (main) or an open sheet's heading outside [data-gate]
//   page        the document's title, the heading shown and every link
//               that leaves the page, judged in sweep.mjs (title, heading,
//               deadLinks) against what the route should show
//
// targets is stricter than measure.js's: it measures every control the
// whole page down, disabled ones too.
//
// These say what each check looks at. What the sweep guarantees is
// docs/architecture.md, F4c.2, each sentence with the rows of plants.mjs
// that prove it; what it does not see is F4c.6.
//
// Every number is in THRESHOLDS; the functions below take it as an
// argument and contain none of their own. thresholds.test.mjs fails if
// one is looser than measure.js's. The functions run in the page through
// Playwright's evaluate, so each is self-contained.

/** The thresholds, as measure.js has them, then the sweep's own. */
export const THRESHOLDS = Object.freeze({
  // measure.js
  minText: 12, //            px; smaller text is reported
  contrast: 4.5, //          to 1, for normal text
  contrastLarge: 3, //       to 1, for large text
  largeText: 24, //          px; text this size or larger is large
  largeBoldText: 18.66, //   px; bold text this size or larger is large
  boldWeight: 700, //        the weight that counts as bold
  phoneTarget: 44, //        px, on the phone widths
  deskTarget: 24, //         px, on the desktop widths
  targetSlack: 0.5, //       px a control may fall short by (rounding)
  clipSlack: 1, //           px of sideways overflow allowed in a clipping box
  clipLine: 0.5, //          lines of downward overflow allowed in a clipping box
  clipMinBox: 2, //          px; a box this small or smaller is visually hidden, not clipped
  sidewaysSlack: 1, //       px the page may be wider than the window
  minBox: 1, //              px; a box narrower or shorter is not visible
  tabStops: 60, //           Tab presses before the focus walk stops: a route's later stops are not read (kit.test.mjs walks all of /kit's)
  // the sweep's own
  fade: 0.995, //            an opacity product under this is faded text
  scale: 0.99, //            a drawn-to-computed size ratio under this is scaled text
  overlapPx: 2, //           px both ways an overlap must exceed to count
  overlapShare: 0.25, //     and the share of the smaller box it must cover
  readyStableMs: 300, //     ms a page's structure must hold still before it is first measured
  readyCapMs: 8000, //       ms the sweep waits for that before reporting the screen incomplete
  shadowReach: 64, //        px a box shadow is taken to reach beyond its box, when deciding what paints under words
  exactSlack: 1, //          channel steps a backdrop's pixels may differ from its styles by (rounding), when judging from styles
  checkRounds: 3, //         rounds of pictures before a text's pixels count as inconsistent and its screen incomplete
  focusContrast: 3, //       to 1: a focus ring against what is behind it (the design's 3 to 1 for what is not text)
  focusMinWidth: 1, //       px; a thinner outline is no ring
  solidAlpha: 0.999, //      a background's alpha at or over this is opaque: it hides words under it (WP4 review 2, R3)
  sliverPx: 3, //            px; a piece of words a cover leaves this narrow or narrower is not read
  sliverLine: 0.4, //        and one under this share of its line's height (the tops of glyphs above a bar) is not read
  // where across a text's box to look for something painted behind it
  behindPoints: Object.freeze([Object.freeze([0.5, 0.5]), Object.freeze([0.1, 0.5]), Object.freeze([0.9, 0.5])]),
});

/**
 * inspect runs in the page. It returns plain data: measure.js's fields
 * (clipped, contrast, contrastUnknown, textChecked, smallText, targets,
 * unnamed, controls, sideways, pageWidth) and the sweep's (faded,
 * filtered, scaled, clipPath, occluded, overlap, unreadColor, motion, and
 * texts: every visible text, those to be read marked with
 * data-sweep-behind for sweep.mjs's judgeContrast).
 */
export function inspect({ minTarget, viewport, T }) {
  // shownOf: the part of a box (a text's own fragment, or an element's
  // box) that its overflow clips leave painted, or null only when one of
  // them leaves none of it. The window is not one of them; it is checked
  // on its own. Only geometry the browser reports is used, and a clip it
  // cannot place for certain is not applied, so a doubt keeps the text
  // measured rather than skipped. Elements merely over or near the box
  // change nothing here.
  //
  // A clip is an ancestor whose computed overflow on an axis is not
  // visible, on that axis: its padding box,
  // grown by its overflow-clip-margin where the overflow is clip, placed
  // through every transform from its border box as the browser reports
  // it. Not clips: inline and table-part boxes (overflow does not apply),
  // the root, and the body when its overflow goes to the window. A clip
  // under a rotation, a skew, a flip or a 3-D transform cannot be placed
  // as a rectangle, and is not applied. An absolutely positioned box
  // escapes the clips inside its containing block; a fixed one escapes
  // them all.
  const squares = new Map(); // square's answers, this call only
  const shownOf = (e, r) => {
    let l = r.left, t = r.top, rt = r.right, b = r.bottom;
    const noClip = /^(inline|contents|none|table-row|table-row-group|table-header-group|table-footer-group|table-column|table-column-group)$/;
    const html = document.documentElement;
    const rootCs = getComputedStyle(html);
    const bodyToWindow = rootCs.overflowX === 'visible' && rootCs.overflowY === 'visible';
    // square: every transform from n up is a translation or a positive
    // scale, so its boxes stay rectangles the browser's rects describe;
    // 'scaled' when one of them (or a zoom) scales, else true. An
    // element's answer is its own and its parent's, so each is worked out
    // once a call (squares): the page does not change while it runs, and
    // every text under the same clips asks of the same ancestors.
    const square = (n) => {
      if (!n || n.nodeType !== 1) return true;
      if (squares.has(n)) return squares.get(n);
      const cs = getComputedStyle(n);
      let own = true;
      if (cs.rotate && cs.rotate !== 'none' && !/^0(deg|rad|turn|grad)?$/.test(cs.rotate)) own = false;
      else if (cs.scale && cs.scale !== 'none' && cs.scale.split(/\s+/).some((v) => !(parseFloat(v) > 0))) own = false;
      else {
        if (cs.scale && cs.scale !== 'none') own = 'scaled';
        if (cs.transform && cs.transform !== 'none') {
          const k = new DOMMatrixReadOnly(cs.transform);
          if (!k.is2D || k.b !== 0 || k.c !== 0 || !(k.a > 0) || !(k.d > 0)) own = false;
          else if (k.a !== 1 || k.d !== 1) own = 'scaled';
        }
        if (own && cs.zoom && cs.zoom !== '1' && cs.zoom !== 'normal') own = 'scaled';
      }
      const up = own === false ? false : square(n.parentElement);
      const out = own === false || up === false ? false : own === 'scaled' || up === 'scaled' ? 'scaled' : true;
      squares.set(n, out);
      return out;
    };
    // clipOf: n's clip in the window's coordinates, per axis (null for an
    // axis it does not clip), or null when it cannot be placed.
    const clipOf = (n, cs, cx, cy) => {
      const sq = n instanceof HTMLElement && square(n);
      if (!sq) return null;
      const q = n.getBoundingClientRect();
      if (!(n.offsetWidth > 0 && n.offsetHeight > 0)) return null;
      // The scale from layout to the window: 1 unless a transform or a
      // zoom scales (then from the boxes; layout sizes are whole pixels).
      const sx = sq === 'scaled' ? q.width / n.offsetWidth : 1, sy = sq === 'scaled' ? q.height / n.offsetHeight : 1;
      // The reference box and margin: padding box, unless the overflow is clip.
      let box = 'padding-box', grow = 0;
      if (cs.overflowX === 'clip' || cs.overflowY === 'clip') {
        const m = /^\s*(content-box|padding-box|border-box)?\s*(-?[\d.]+px)?\s*$/.exec(cs.overflowClipMargin || '');
        if (!m) return null;
        box = m[1] || 'padding-box';
        grow = parseFloat(m[2] || '0');
      }
      const px = (v) => parseFloat(v) || 0;
      let x0 = n.clientLeft, y0 = n.clientTop, x1 = x0 + n.clientWidth, y1 = y0 + n.clientHeight;
      if (box === 'border-box') { x0 = 0; y0 = 0; x1 = n.offsetWidth; y1 = n.offsetHeight; }
      if (box === 'content-box') { x0 += px(cs.paddingLeft); x1 -= px(cs.paddingRight); y0 += px(cs.paddingTop); y1 -= px(cs.paddingBottom); }
      const gx = cs.overflowX === 'clip' ? grow : 0, gy = cs.overflowY === 'clip' ? grow : 0;
      return {
        x: cx ? [q.left + (x0 - gx) * sx, q.left + (x1 + gx) * sx] : null,
        y: cy ? [q.top + (y0 - gy) * sy, q.top + (y1 + gy) * sy] : null,
      };
    };
    let escapeTo = null;
    for (let n = e; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      // The text's own box is not one of its clips: a box a pixel across
      // (the visually-hidden label) would leave a pixel that shows nothing.
      if (n !== e && (!escapeTo || n === escapeTo)) {
        escapeTo = null;
        const cx = cs.overflowX !== 'visible', cy = cs.overflowY !== 'visible';
        const clips = (cx || cy) && n !== html && !(n === document.body && bodyToWindow) && !noClip.test(cs.display);
        const c = clips ? clipOf(n, cs, cx, cy) : null;
        if (c) {
          if (c.x) { l = Math.max(l, c.x[0]); rt = Math.min(rt, c.x[1]); }
          if (c.y) { t = Math.max(t, c.y[0]); b = Math.min(b, c.y[1]); }
          if (rt <= l || b <= t) return null;
        }
      }
      if (cs.position === 'fixed') break;
      if (cs.position === 'absolute' && !escapeTo) escapeTo = n.offsetParent;
    }
    return { left: l, top: t, right: rt, bottom: b, width: rt - l, height: b - t };
  };
  // painted: some fragment of e's own words is left painted by its
  // overflow clips (shownOf) and is inside the window. Words none of which
  // is painted are not on screen, the same as scrolled out of the window:
  // not measured, no finding, and not a passed reading.
  const painted = (e) => {
    for (const n of e.childNodes) {
      if (n.nodeType !== 3 || !n.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const q of range.getClientRects()) {
        const s = shownOf(e, q);
        if (s && s.bottom > 0 && s.right > 0 && s.top < innerHeight && s.left < innerWidth) return true;
      }
    }
    return false;
  };
  // visible: shown by its styles, at least minBox across, and on screen:
  // for an element, its box inside the window; for a text (words), some
  // of its own words painted (painted).
  // styled: nothing from e up hides it by its styles (display none, visibility hidden, opacity 0). An element's
  // answer is its own and its parent's, so each is worked out once a call (unhidden).
  const unhidden = new Map();
  const styled = (n) => {
    if (!n || n.nodeType !== 1) return true;
    if (unhidden.has(n)) return unhidden.get(n);
    const cs = getComputedStyle(n);
    const out = !(cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) && styled(n.parentElement);
    unhidden.set(n, out);
    return out;
  };
  const visible = (e, words = false) => {
    const r = e.getBoundingClientRect();
    if (r.width < T.minBox || r.height < T.minBox) return false;
    // Catches what the style walk below cannot, such as a closed <details>.
    if (e.checkVisibility && !e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    if (!styled(e)) return false;
    if (words) return painted(e);
    return r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  };
  const describe = (e) => {
    const cls = typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
    const text = (e.getAttribute('aria-label') || e.innerText || e.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 50);
    // box: the planted row it is in, on a board of rows (sweep-planted.test.mjs), else null
    return { el: e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + cls, text, box: e.closest('[data-plant]')?.getAttribute('data-plant') ?? null };
  };
  const ownText = (e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 0);

  const parse = (s) => {
    const m = /rgba?\(([^)]+)\)/.exec(s);
    if (!m) return null;
    const p = m[1].split(/[,/ ]+/).filter(Boolean).map(parseFloat);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  // The sweep's own: any color the browser computes, as channels. parse() is
  // measure.js's and reads only rgb() and rgba(); Chrome gives color-mix()
  // and the newer color spaces as color(srgb …) or keeps the function, and
  // measure.js counts such text as "unknown" and checks nothing. Anything
  // else is painted on a one-pixel canvas and read back. Null only when the
  // browser itself cannot parse it.
  const resolved = new Map();
  const resolve = (str) => {
    const known = parse(str);
    if (known) return known;
    if (resolved.has(str)) return resolved.get(str);
    let c = null;
    const m = /^color\(srgb\s+([-\d.e]+)\s+([-\d.e]+)\s+([-\d.e]+)(?:\s*\/\s*([-\d.e]+)(%?))?\)$/.exec(str);
    if (m) {
      const a = m[4] === undefined ? 1 : parseFloat(m[4]) / (m[5] ? 100 : 1);
      c = { r: parseFloat(m[1]) * 255, g: parseFloat(m[2]) * 255, b: parseFloat(m[3]) * 255, a };
    } else if (CSS.supports('color', str)) {
      const g = new OffscreenCanvas(1, 1).getContext('2d');
      g.fillStyle = str;
      g.fillRect(0, 0, 1, 1);
      const d = g.getImageData(0, 0, 1, 1).data;
      c = { r: d[0], g: d[1], b: d[2], a: d[3] / 255 };
    }
    resolved.set(str, c);
    return c;
  };
  const over = (top, under) => ({
    r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a),
    b: top.b * top.a + under.b * (1 - top.a), a: 1,
  });
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const ratioOf = (a, b) => {
    const l1 = lum(a), l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  // The color behind an element, or null when an image, gradient or canvas
  // makes it unknowable from styles alone.
  const backdrop = (e) => {
    const layers = [];
    let opaque = false;
    for (let n = e; n && n.nodeType === 1 && !opaque; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage !== 'none') return null;
      const c = parse(cs.backgroundColor);
      if (c && c.a > 0) { layers.push(c); opaque = c.a === 1; }
    }
    if (!opaque) {
      // Nothing solid behind the text in its own ancestors: whatever is
      // painted under it decides, and a canvas or image cannot be read.
      const r = e.getBoundingClientRect();
      const under = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (under.some((u) => u.tagName === 'CANVAS' || u.tagName === 'IMG' || u.tagName === 'VIDEO')) return null;
    }
    let color = { r: 255, g: 255, b: 255, a: 1 };
    for (const c of layers.reverse()) color = over(c, color);
    return color;
  };
  const hex = (c) => '#' + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

  // The sweep's own: what a text pixel and the pixel beside it end up as
  // once every ancestor's opacity is applied. Each element is a group: its
  // background, then its content, faded by its opacity as one, over what
  // is under it. Premultiplied alpha, from the text out to the page's
  // white, as backdrop() assumes. Null where backdrop() is unknowable.
  const faded = (e, fg) => {
    if (backdrop(e) === null) return null;
    const pm = (c) => ({ r: c.r * c.a, g: c.g * c.a, b: c.b * c.a, a: c.a });
    const pmOver = (top, under) => ({
      r: top.r + under.r * (1 - top.a), g: top.g + under.g * (1 - top.a),
      b: top.b + under.b * (1 - top.a), a: top.a + under.a * (1 - top.a),
    });
    const scale = (c, k) => ({ r: c.r * k, g: c.g * k, b: c.b * k, a: c.a * k });
    let text = pm(fg);
    let bare = { r: 0, g: 0, b: 0, a: 0 };
    for (let n = e; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      const bg = resolve(cs.backgroundColor);
      if (bg && bg.a > 0) { text = pmOver(text, pm(bg)); bare = pmOver(bare, pm(bg)); }
      const o = parseFloat(cs.opacity);
      if (o < 1) { text = scale(text, o); bare = scale(bare, o); }
    }
    const white = { r: 255, g: 255, b: 255, a: 1 };
    const flat = (c) => { const p = pmOver(c, white); return { r: p.r, g: p.g, b: p.b, a: 1 }; };
    return { text: flat(text), on: flat(bare) };
  };
  // The sweep's own: text rectangles of an element (its text nodes'), for
  // overlap: the part of each that its overflow clips leave painted
  // (shownOf), as the contrast reading takes it. Words scrolled out of a
  // panel lie under whatever is beyond the panel without being drawn there.
  const textRects = (e) => {
    const rects = [];
    const walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      if (!t.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(t);
      for (const q of range.getClientRects()) {
        const r = t.parentElement ? shownOf(t.parentElement, q) : q;
        if (r && r.width > T.clipMinBox && r.height > T.clipMinBox) rects.push(r);
      }
    }
    return rects;
  };

  // The sweep's own: what is drawn over the words, if anything. Text under
  // an open modal sheet is inert, and the sheet over it is the design: it
  // is not covered, it is left out of the pixel read. Otherwise the first
  // element at any of the sample points that is neither the text's
  // ancestor nor inside it is the cover.
  const modal = [...document.querySelectorAll('dialog')].find((d) => d.matches(':modal'));
  const underModal = (e) => !!modal && !modal.contains(e);
  // hides: whether an element hides what is under it, inside its box. Only
  // paint known to cover counts (WP4 review 2, R3): an opaque background
  // color, or a background of gradients whose every stop is opaque and
  // which fills the box; or a backdrop filter, which blurs what is behind
  // it so its words are not drawn as words there. And nothing from it up
  // to the root makes it see-through (opacity, an opacity filter, a blend
  // mode, hidden). A transparent or partly transparent box hides nothing:
  // the words show through it, and are read. Paint that cannot be told
  // (an image, a color not parsed, a sized background) hides nothing, so
  // the words are kept. Each element that hides is marked data-sweep-solid
  // for markTexts, which leaves out exactly the regions they cover.
  const solidColor = (str) => {
    const c = resolve(str);
    return !!c && c.a >= T.solidAlpha;
  };
  const solidImage = (cs) => {
    const img = cs.backgroundImage;
    if (img === 'none' || /url\(|image-set\(|element\(|cross-fade\(|paint\(/.test(img)) return false;
    if (!/^(auto|auto auto|100% 100%)$/.test(cs.backgroundSize)) return false;
    const stops = img.match(/(?:rgba?|color|oklch|oklab|lab|lch|hsla?|hwb)\([^()]*(?:\([^()]*\)[^()]*)*\)/g);
    return !!stops && stops.every(solidColor);
  };
  const seeThrough = (n) => {
    for (let p = n; p && p.nodeType === 1; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 1 || /opacity\(/.test(cs.filter) || cs.mixBlendMode !== 'normal') return true;
    }
    return false;
  };
  const hides = (n) => {
    const cs = getComputedStyle(n);
    const paints = solidColor(cs.backgroundColor) || solidImage(cs) || (cs.backdropFilter && cs.backdropFilter !== 'none');
    return paints && !seeThrough(n);
  };
  for (const n of document.querySelectorAll('[data-sweep-solid]')) n.removeAttribute('data-sweep-solid');
  for (const n of document.querySelectorAll('body *')) if (hides(n)) n.setAttribute('data-sweep-solid', '');
  // coverAt: what is drawn over e's words at a point and hides them there:
  // an element above the words in the hit order, or one of its ancestors
  // below the words' own, whose box holds the point and which hides; or
  // other words whose own glyphs are at the point (words over words).
  const glyphsAt = (n, x, y) => [...n.childNodes].some((t) => {
    if (t.nodeType !== 3 || !t.textContent.trim()) return false;
    const range = document.createRange();
    range.selectNodeContents(t);
    return [...range.getClientRects()].some((q) => x >= q.left && x < q.right && y >= q.top && y < q.bottom);
  });
  const coverAt = (e, x, y) => {
    for (const hit of document.elementsFromPoint(x, y)) {
      if (hit === e || e.contains(hit) || hit.contains(e)) return null; // the words come first
      if (glyphsAt(hit, x, y)) return hit;
      for (let n = hit; n && !n.contains(e); n = n.parentElement) {
        if (!n.hasAttribute('data-sweep-solid')) continue;
        const q = n.getBoundingClientRect();
        if (x >= q.left && x < q.right && y >= q.top && y < q.bottom) return hit;
      }
    }
    return null;
  };
  // coverOf samples the words' own lines (their text nodes' rectangles),
  // not the element's box, which may run far past them; the box when it
  // has no lines of its own.
  const coverOf = (e) => {
    const lines = [];
    for (const t of e.childNodes) {
      if (t.nodeType !== 3 || !t.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(t);
      lines.push(...range.getClientRects());
    }
    if (!lines.length) lines.push(e.getBoundingClientRect());
    for (const q of lines) {
      // Only the part of a line its overflow clips leave painted: what lies past a scroller's edge is not on
      // screen to be covered (a panel or the stack's rows scrolled beside other things; WP8).
      const r = shownOf(e, q);
      if (!r || (r.width <= T.clipMinBox && r.width < q.width) || (r.height <= T.clipMinBox && r.height < q.height)) continue;
      for (const [x, y] of T.behindPoints) {
        const top = coverAt(e, r.left + r.width * x, r.top + r.height * y);
        if (top) return top;
      }
    }
    return null;
  };
  // A cover that is a fixed or sticky bar (or inside one) is content
  // scrolling under a bar, which is the design, when scrolling can still
  // uncover the words: the bar is in the lower half of the window and the
  // page can scroll further down, or in the upper half and the page is
  // scrolled down already. As a page first loads, a bar over the top of the
  // words, or any other element drawn over them, is a finding.
  const pinnedOf = (u) => {
    for (let n = u; n && n.nodeType === 1; n = n.parentElement) if (/fixed|sticky/.test(getComputedStyle(n).position)) return n;
    return null;
  };
  const occludedBy = (e) => {
    if (underModal(e)) return null;
    const cover = coverOf(e);
    if (!cover) return null;
    const bar = pinnedOf(cover);
    if (bar && !bar.contains(e)) {
      const q = bar.getBoundingClientRect();
      const lower = q.top + q.height / 2 > innerHeight / 2;
      const se = document.scrollingElement;
      if (lower && se.scrollTop + innerHeight < se.scrollHeight - 1) return null;
      if (!lower && se.scrollTop > 0) return null;
    }
    return cover;
  };

  // The sweep's own: whether a text's backdrop is decided by its styles
  // alone, exactly, so its pixels need not be read (sweep.mjs reads only
  // the others). It is, when everything painted under its words is its
  // ancestors' backgrounds down to an opaque one, solid colors laid over
  // each other: no image, gradient, mask, filter, blend, transparency, inset
  // shadow, border reaching the words, painting pseudo-element or running
  // animation on that chain or above it, and no other element that paints
  // (a background, a border, a shadow, an outline, a canvas, an image, an
  // svg, a native control, a list marker, a pseudo-element) over any part
  // of the words, a layer that takes no pointer events included. Then the
  // picture under the words is one color, the one the styles give.
  // SWEEP_VERIFY_STYLES=1 in sweep.mjs reads their pixels too, and fails on
  // any text where the two disagree.
  const solidBg = (cs) => { const c = resolve(cs.backgroundColor); return c && c.a > 0 ? c : null; };
  const pseudoPaints = (n) => ['::before', '::after'].some((w) => {
    const ps = getComputedStyle(n, w);
    if (ps.content === 'none' || ps.content === 'normal') return false;
    return ps.backgroundImage !== 'none' || !!solidBg(ps) || ps.boxShadow !== 'none' || ['Top', 'Right', 'Bottom', 'Left'].some((k) => parseFloat(ps[`border${k}Width`]) > 0) || (ps.outlineStyle !== 'none' && parseFloat(ps.outlineWidth) > 0);
  });
  const PAINTS_ITSELF = /^(CANVAS|IMG|VIDEO|svg|IFRAME|OBJECT|EMBED|INPUT|SELECT|TEXTAREA|PROGRESS|METER)$/;
  const paints = (n, cs) =>
    PAINTS_ITSELF.test(n.tagName) || cs.display === 'list-item' || cs.backgroundImage !== 'none' || !!solidBg(cs) || cs.boxShadow !== 'none' ||
    ['Top', 'Right', 'Bottom', 'Left'].some((k) => parseFloat(cs[`border${k}Width`]) > 0 && cs[`border${k}Style`] !== 'none') ||
    (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || pseudoPaints(n);
  let painters = null; // every element that paints, with its box: worked out once a screen
  const paintersNow = () => {
    painters ??= [...document.querySelectorAll('body *')].flatMap((n) => {
      const cs = getComputedStyle(n);
      if (cs.visibility === 'hidden' || cs.display === 'none' || !paints(n, cs)) return [];
      const r = n.getBoundingClientRect();
      // an outline or a shadow reaches outside the box: count it in, generously
      const reach = Math.max(0, parseFloat(cs.outlineWidth) || 0) + Math.max(0, parseFloat(cs.outlineOffset) || 0) + (cs.boxShadow !== 'none' ? T.shadowReach : 0);
      return r.width || r.height || reach ? [{ n, l: r.left - reach, t: r.top - reach, r: r.right + reach, b: r.bottom + reach }] : [];
    });
    return painters;
  };
  const exactBackdrop = (e) => {
    const words = textRects(e);
    if (!words.length) return false;
    let opaque = false;
    for (let n = e; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (parseFloat(cs.opacity) < 1 || cs.filter !== 'none' || cs.backdropFilter !== 'none' || cs.mixBlendMode !== 'normal') return false;
      if ((cs.maskImage && cs.maskImage !== 'none') || (cs.webkitMaskImage && cs.webkitMaskImage !== 'none')) return false; // a fade at a row's edge
      if (n.getAnimations().some((a) => a.playState === 'running' || a.playState === 'paused')) return false;
      if (opaque) continue; // above the opaque layer only what changes the whole of it counts
      if (cs.backgroundImage !== 'none' || /inset/.test(cs.boxShadow) || pseudoPaints(n)) return false;
      if (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 && parseFloat(cs.outlineOffset) < 0) return false;
      // a border may stand around the words, never under them
      const bw = ['Top', 'Right', 'Bottom', 'Left'].map((k) => (cs[`border${k}Style`] === 'none' ? 0 : parseFloat(cs[`border${k}Width`]) || 0));
      if (bw.some((w) => w > 0)) {
        const r = n.getBoundingClientRect();
        const inner = { l: r.left + bw[3], t: r.top + bw[0], r: r.right - bw[1], b: r.bottom - bw[2] };
        if (words.some((w) => w.left < inner.l || w.top < inner.t || w.right > inner.r || w.bottom > inner.b)) return false;
      }
      const bg = solidBg(cs);
      if (bg && bg.a === 1) opaque = true;
    }
    if (!opaque) return false;
    for (const p of paintersNow()) {
      if (p.n.contains(e)) continue; // an ancestor: its own background is the backdrop, judged above
      if (words.some((w) => w.left < p.r && w.right > p.l && w.top < p.b && w.bottom > p.t)) return false;
    }
    return true;
  };

  const out = {
    clipped: [], contrast: [], contrastUnknown: 0, textChecked: 0, smallText: [], targets: [], unnamed: [], controls: 0,
    faded: [], filtered: [], scaled: [], overlap: [], texts: [], unreadColor: [], motion: [], occluded: [], clipPath: [],
    undescribed: [], outsideGate: [],
  };
  for (const e of document.querySelectorAll('body *')) {
    if (!ownText(e) || !visible(e, true)) continue;
    const cs = getComputedStyle(e);
    const size = parseFloat(cs.fontSize);
    if (size < T.minText) out.smallText.push({ ...describe(e), px: size });
    // Cut off sideways by more than a pixel, or by half a line or more in
    // height (a line box as tall as its type always overflows a few pixels).
    // Boxes a pixel or two across are the visually-hidden label pattern.
    const line = parseFloat(cs.lineHeight) || size * 1.2;
    const cut = /hidden|clip/.test(cs.overflowX + cs.overflowY) && e.clientWidth > T.clipMinBox && e.clientHeight > T.clipMinBox &&
      (e.scrollWidth > e.clientWidth + T.clipSlack || e.scrollHeight - e.clientHeight >= line * T.clipLine);
    if (cut) out.clipped.push({ ...describe(e), ellipsis: cs.textOverflow === 'ellipsis', needs: e.scrollWidth + ' x ' + e.scrollHeight, has: e.clientWidth + ' x ' + e.clientHeight });

    // The sweep's own checks come before the contrast check's early exit.
    const large = size >= T.largeText || (size >= T.largeBoldText && parseInt(cs.fontWeight, 10) >= T.boldWeight);
    const need = large ? T.contrastLarge : T.contrast;
    // Opacity, filters, clip paths and scale, multiplied down from every
    // ancestor. The drawn scale is kept per axis of the words: each
    // element's zoom, the length its transform gives each axis (so a pure
    // rotation is no shrink) and its `scale` property; layout sizes are
    // whole pixels, so it is read from the styles, not from the boxes.
    let fade = 1, drawnX = 1, drawnY = 1;
    const filters = [], clips = [];
    for (let n = e; n && n.nodeType === 1; n = n.parentElement) {
      const ns = getComputedStyle(n);
      fade *= parseFloat(ns.opacity);
      if (ns.filter && ns.filter !== 'none') filters.push(ns.filter);
      if (ns.clipPath && ns.clipPath !== 'none') clips.push(ns.clipPath);
      const z = parseFloat(ns.zoom) || 1;
      drawnX *= z; drawnY *= z;
      if (ns.transform && ns.transform !== 'none') {
        const m = new DOMMatrixReadOnly(ns.transform);
        drawnX *= Math.hypot(m.m11, m.m12);
        drawnY *= Math.hypot(m.m21, m.m22);
      }
      if (ns.scale && ns.scale !== 'none') {
        const p = ns.scale.split(/\s+/).map(parseFloat);
        drawnX *= Math.abs(p[0]);
        drawnY *= Math.abs(p[1] ?? p[0]);
      }
    }
    const drawn = Math.min(drawnX, drawnY);
    const fg = parse(cs.color);
    const fgAll = resolve(cs.color);
    // A text color with alpha fades the words as an opacity does.
    if (fgAll) fade *= fgAll.a;
    if (fade < T.fade) {
      const end = fgAll && faded(e, fgAll);
      out.faded.push({
        ...describe(e), opacity: Math.round(fade * 1000) / 1000, need,
        ratio: end ? Math.round(ratioOf(end.text, end.on) * 100) / 100 : null,
        color: end ? hex(end.text) : null, on: end ? hex(end.on) : null,
      });
    }
    if (filters.length) out.filtered.push({ ...describe(e), filter: filters.join(' / ').slice(0, 80) });
    if (drawn < T.scale) {
      const axis = drawnX < T.scale && drawnY < T.scale ? '' : drawnX < drawnY ? ' across' : ' in height';
      out.scaled.push({ ...describe(e), px: size, drawn: Math.round(size * drawn * 100) / 100, axis });
    }
    // A clip path, the text's own or an ancestor's, can hide part of the
    // words; a box of a pixel or two is the visually-hidden label pattern,
    // as for clipped text. The drawn box is used, since an inline element
    // has no client size.
    const box = e.getBoundingClientRect();
    if (clips.length && box.width > T.clipMinBox && box.height > T.clipMinBox) out.clipPath.push({ ...describe(e), clip: clips.join(' / ').slice(0, 80) });
    const cover = occludedBy(e);
    if (cover) { const c = describe(cover); out.occluded.push({ ...describe(e), by: c.el + (c.text ? ' "' + c.text + '"' : '') }); }

    // measure.js's contrast check, kept as it is: its facts (styleContrast,
    // textChecked, contrastUnknown) are compared with measure.js's own. They
    // are not the sweep's verdict; that is read from pixels (below).
    const bg = backdrop(e);
    let style = null;
    if (!fg || !bg) out.contrastUnknown++;
    else {
      out.textChecked++;
      const c = over(fg, bg);
      const ratio = ratioOf(c, bg);
      style = { ratio, color: hex(c), on: hex(bg) };
      if (ratio < need) out.contrast.push({ ...describe(e), ratio: Math.round(ratio * 100) / 100, need, color: hex(c), on: hex(bg), px: size });
    }
    // The sweep's own: every text's contrast is decided from what is painted
    // under its words (sweep.mjs reads the pixels, with the text hidden), so
    // a canvas, an image, a gradient, a pseudo-element or a layer that takes
    // no pointer events are all the same case. A color nobody can read is a
    // finding, never a pass. Text under an open modal sheet, or with
    // something drawn over it, keeps its style estimate instead.
    if (!fgAll) { out.unreadColor.push({ ...describe(e), color: cs.color.slice(0, 80) }); continue; }
    // Every text is hidden for the screenshot, so one text's words are never
    // taken for what is behind another's. What is drawn over the words is
    // left out where it hides them, and only there (markTexts); the rest of
    // the words is read.
    const read = !underModal(e);
    // read, but its backdrop one color its styles give: no picture is needed (exactBackdrop)
    // and its verdict the same with the backdrop a rounding step nearer the words (T.exactSlack)
    const near = bg && fg ? { r: bg.r + Math.sign(fg.r - bg.r) * T.exactSlack, g: bg.g + Math.sign(fg.g - bg.g) * T.exactSlack, b: bg.b + Math.sign(fg.b - bg.b) * T.exactSlack, a: 1 } : null;
    const sure = !!style && !!near && (ratioOf(over(fg, near), near) >= need) === (style.ratio >= need);
    const exact = read && sure && exactBackdrop(e);
    e.setAttribute('data-sweep-behind', String(out.texts.length));
    out.texts.push({ ...describe(e), fg: fgAll, need, px: size, read, exact, style });
  }

  const controls = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=switch], [role=slider], [role=checkbox], [role=radio], [role=menuitem], [role=option], [role=link], [tabindex]:not([tabindex="-1"])';
  // shown is visible without the window: drawn anywhere on the page, in no closed dialog.
  const shown = (e) => {
    if (e.closest('dialog:not([open])')) return false;
    const r = e.getBoundingClientRect();
    if (r.width < T.minBox || r.height < T.minBox) return false;
    if (e.checkVisibility && !e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    return true;
  };
  const disabled = (e) => e.disabled === true || e.getAttribute('aria-disabled') === 'true';
  // The sweep's own, stricter than measure.js's: a control's size is measured the whole page
  // down, and disabled ones too (a control is as large whether or not it is enabled, and the
  // window is only where the page starts).
  for (const e of document.querySelectorAll(controls)) {
    if (!shown(e)) continue;
    const r = e.getBoundingClientRect();
    if (r.width < minTarget - T.targetSlack || r.height < minTarget - T.targetSlack) out.targets.push({ ...describe(e), w: Math.round(r.width), h: Math.round(r.height) });
  }
  // The sweep's own: a disabled control says why to assistive technology, through
  // aria-describedby naming elements with words in them. Any disabled control on the page
  // counts, a visually hidden native input among them, and a disabled group; a control
  // waiting for what it asked (data-pending, aria-busy) is busy, not disabled for a reason.
  for (const e of document.querySelectorAll(controls + ', [aria-disabled="true"]')) {
    if (!disabled(e) || e.closest('dialog:not([open])') || e.closest('[data-pending], [aria-busy="true"]')) continue;
    if (e.checkVisibility && !e.checkVisibility({ checkVisibilityCSS: true })) continue;
    const why = (e.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)?.textContent?.trim() ?? '').join(' ').trim();
    if (!why) out.undescribed.push({ ...describe(e), html: e.outerHTML.replace(/\s+/g, ' ').slice(0, 160) });
  }
  // The sweep's own: what the page says it is, for sweep.mjs to judge against what its route
  // should say (the document's title, the heading shown: an open sheet's, else the screen's),
  // every link that leaves the page, and what the gate leaves out: the screen (main) and an
  // open sheet's heading are inside [data-gate].
  const headingEl = document.querySelector('dialog[open] h2') ?? document.querySelector('main h1');
  out.page = {
    title: document.title,
    heading: headingEl ? headingEl.textContent : null,
    // the owner-tools-off gate shown in place of a screen (Calibrate's, the one there is: sweep.mjs, judgePage)
    toolsOff: document.querySelector('[data-calibrate="tools-off"]') !== null,
    links: [...new Set([...document.querySelectorAll('a[href]')].filter((a) => !a.hash).map((a) => new URL(a.href).pathname))],
    // the links a person can follow: shown, with the words they say
    ways: [...document.querySelectorAll('a[href]')].filter((a) => !a.hash && shown(a)).map((a) => ({ path: new URL(a.href).pathname, words: a.innerText.replace(/\s+/g, ' ').trim() })),
  };
  for (const e of document.querySelectorAll('main, dialog[open] h2')) if (!e.closest('[data-gate]')) out.outsideGate.push(describe(e));

  for (const e of document.querySelectorAll(controls)) {
    if (!visible(e) || e.disabled) continue;
    out.controls++;
    const labelled = e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || e.getAttribute('title') ||
      e.getAttribute('alt') || e.getAttribute('placeholder') || (e.innerText || '').trim() ||
      (e.id && document.querySelector(`label[for="${CSS.escape(e.id)}"]`)) || e.closest('label') ||
      e.querySelector('img[alt]:not([alt=""]), svg[aria-label], svg title');
    if (!labelled) out.unnamed.push({ ...describe(e), html: e.outerHTML.replace(/\s+/g, ' ').slice(0, 160) });
  }

  // The sweep's own: siblings that draw over each other. A sibling counts
  // when it is visible and holds text (its text's rectangles) or is a
  // control (its box). Fixed and sticky elements are left out: content
  // scrolling under a bar is the design, not a collision.
  const isControl = (e) => e.matches(controls);
  const pinned = (e) => /fixed|sticky/.test(getComputedStyle(e).position);
  for (const parent of document.querySelectorAll('body, body *')) {
    if (parent.childElementCount < 2 || !visible(parent)) continue;
    const kids = [];
    for (const k of parent.children) {
      if (!visible(k) || pinned(k)) continue;
      const rects = isControl(k) ? [k.getBoundingClientRect()] : textRects(k);
      if (rects.length) kids.push({ k, rects });
    }
    for (let i = 0; i < kids.length; i++) {
      for (let j = i + 1; j < kids.length; j++) {
        let hit = null;
        for (const a of kids[i].rects) {
          for (const b of kids[j].rects) {
            const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            const minW = Math.min(a.width, b.width), minH = Math.min(a.height, b.height);
            if (w > T.overlapPx && h > T.overlapPx && w >= minW * T.overlapShare && h >= minH * T.overlapShare) { hit = { w, h }; break; }
          }
          if (hit) break;
        }
        if (hit) {
          const a = describe(kids[i].k), b = describe(kids[j].k);
          out.overlap.push({ el: a.el, text: a.text, box: a.box, with: b.el + (b.text ? ' "' + b.text + '"' : ''), by: Math.round(hit.w) + ' x ' + Math.round(hit.h) });
        }
      }
    }
  }
  // The sweep's own: under reduced motion nothing moves but the light. A
  // running animation of an element outside [data-light] (the picture of
  // the house and what shows light) is a finding, a canvas included: the
  // light is marked, not guessed. Motion a script drives
  // frame by frame is not an animation and is not seen.
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    for (const a of document.getAnimations()) {
      if (a.playState !== 'running') continue;
      const t = a.effect && a.effect.target;
      const el = t instanceof Element ? t : t && t.element;
      if (!el || el.closest('[data-light]') || !visible(el)) continue;
      out.motion.push({ ...describe(el), name: a.animationName || a.transitionProperty || 'a script animation' });
    }
  }

  // measure.js compares with innerWidth. On a touch browser a page wider
  // than the window widens the layout viewport with it (up to five times),
  // or the browser shrinks the page to fit, and innerWidth and the visual
  // viewport both grow to match, so a page up to that wide passes. The
  // sweep compares with the window it asked for, which is stricter.
  const view = Math.min(innerWidth, window.visualViewport ? visualViewport.width : innerWidth, viewport || innerWidth);
  return { ...out, sideways: document.scrollingElement.scrollWidth > view + T.sidewaysSlack, pageWidth: document.scrollingElement.scrollWidth };
}

/**
 * ready runs in the page before a load is first measured: it resolves when
 * the page shows something (a visible text or control) and its structure
 * (how many elements, texts and controls) has not changed for
 * T.readyStableMs, and nothing on it says it is still loading
 * (aria-busy="true"), or after T.readyCapMs with { ready: false } and why. A
 * page that never settles is measured anyway and the screen is reported
 * incomplete, never passed as clean.
 */
/**
 * atRest runs in the page: whether it says it is ready to be measured
 * (the app's own window.glowstack.ready, on the app's pages),
 * which the sweep waits for after a load instead of a fixed time (it was
 * measure.js's settle time). Its fonts are loaded; its gate, where it has one,
 * is live (the first state is in and a ping was answered); a house, where
 * there is one, is past loading and, when drawn, has drawn a frame of the
 * server's and has nothing more to draw. ready() then holds the page's
 * structure still for T.readyStableMs, and each setting's own transitions
 * are let finish as it is applied (sweep.mjs, settle). An animation is not
 * waited out here: a page may run one for minutes, and is measured as it
 * stands (plants.mjs, midAnimation).
 */
export function atRest() {
  // The app says itself when its screen is its route's own, settled (app/ready.ts: its fonts, its shell, nothing on
  // the way still loading, its gates live, its house drawn or absent): the one signal the sweep and the shots wait
  // for (review 1, S5; review 2, R1). A page without the app's #root (a planted one) is read as below.
  if (document.getElementById('root')) return window.glowstack?.ready?.() === true;
  if (document.fonts.status !== 'loaded') return false;
  for (const g of document.querySelectorAll('[data-gate]')) if (g.getAttribute('data-live') !== 'true') return false;
  if (document.querySelector('[data-house="loading"]')) return false;
  if (document.querySelector('[data-house="drawn"]')) {
    const s = window.glowstack?.house?.()?.stats?.();
    if (!s || !s.renders || !(s.framesApplied || s.framesSame) || s.pending) return false; // a server frame on screen: drawn, or the same as what was
  }
  return true;
}

export async function ready(T) {
  const controls = 'a[href], button, input, select, textarea, [role=button], [tabindex]';
  const shape = () => {
    let texts = 0;
    for (const e of document.querySelectorAll('body *')) {
      if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      const r = e.getBoundingClientRect();
      if (r.width >= T.minBox && r.height >= T.minBox) texts++;
    }
    return { all: document.querySelectorAll('body *').length, texts, controls: document.querySelectorAll(controls).length };
  };
  const start = performance.now();
  let last = null, since = start;
  for (;;) {
    await new Promise((ok) => requestAnimationFrame(() => ok()));
    const now = performance.now();
    const s = shape();
    const busy = document.querySelector('[aria-busy="true"]') !== null;
    const key = s.all + '/' + s.texts + '/' + s.controls + (busy ? '/busy' : '');
    if (key !== last || busy) { last = key; since = now; }
    if ((s.texts || s.controls) && now - since >= T.readyStableMs) return { ready: true, ms: Math.round(now - start) };
    if (now - start >= T.readyCapMs) {
      return { ready: false, why: s.texts || s.controls ? `still changing after ${T.readyCapMs} ms` : `nothing shown after ${T.readyCapMs} ms` };
    }
  }
}

/**
 * focusState runs in the page after each Tab: what has focus, and whether
 * it shows. measure.js counts any outline style with a width, or any box
 * shadow, as shown; that took a transparent ring for a ring (review 4,
 * finding 5). Here an indicator shows only when it can be seen: an outline
 * (not none or hidden) of at least T.focusMinWidth, or a box shadow with spread, blur
 * or offset, whose color has alpha and, laid over what is behind it,
 * reaches T.focusContrast against that. Behind a ring outside the element
 * (a positive offset, or an outer shadow) is its parent's background, made
 * opaque from the ancestors' fills over the page's; behind one inside it
 * (a negative offset, an inset shadow) is the element's own. That is a
 * flat fill, not the ring's painted geometry: a ring that straddles the
 * element's edge (a negative offset smaller than its width) is taken as
 * inside, and a border, a sibling overlapping, a picture behind (a canvas,
 * an image, a gradient) are not read; a picture's fill is. A transition of
 * the ring, outline or shadow, is waited for, so the ring is read as it
 * settles, never part way; a transition of the fill behind it is not, so
 * a backdrop on its way to the ring's own color can read as shown. An
 * outline whose style is auto is the browser's own ring, which it paints
 * by its own rule (two tones at a desk; on a phone, the platform's orange,
 * under 3 to 1 on white): it shows when its color has alpha, so an author's
 * auto ring in the page's own color (outline: 2px auto white on white)
 * passes. The app draws no such ring; base.css's is solid. The sweep calls
 * this on a route's first THRESHOLDS.tabStops stops; kit.test.mjs on all of
 * /kit's.
 */
export async function focusState(T) {
  const e = document.activeElement;
  if (!e || e === document.body) return null;
  await Promise.all(e.getAnimations().filter((a) => /^(?:outline|box-shadow|all)/.test(a.transitionProperty ?? '')).map((a) => a.finished.catch(() => {})));
  const cs = getComputedStyle(e);
  const parse = (c) => {
    const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/.exec(c ?? '');
    return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] } : null;
  };
  const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  const lum = (c) => {
    const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const behind = (el) => {
    const layers = [];
    for (let x = el; x; x = x.parentElement) {
      const c = parse(getComputedStyle(x).backgroundColor);
      if (c && c.a > 0) layers.push(c);
      if (c?.a === 1) break;
    }
    let out = parse(getComputedStyle(document.documentElement).backgroundColor);
    if (!out || out.a < 1) out = over(out ?? { r: 0, g: 0, b: 0, a: 0 }, { r: 255, g: 255, b: 255, a: 1 }); // a page with no fill is drawn on white
    for (const c of layers.reverse()) out = over(c, out);
    return out;
  };
  const seen = (color, inside) => {
    const c = parse(color);
    if (!c || c.a === 0) return false;
    const bg = behind(inside ? e : e.parentElement ?? e);
    return ratio(over(c, bg), bg) >= T.focusContrast;
  };
  // outline-style auto is the browser's own ring, drawn as the browser draws it (two tones at a desk, the
  // platform's color on a phone): shown when its color has alpha, not held to a contrast it does not paint by.
  const auto = cs.outlineStyle === 'auto' && (parse(cs.outlineColor)?.a ?? 0) > 0;
  const outline = auto || (!['none', 'hidden'].includes(cs.outlineStyle) && parseFloat(cs.outlineWidth) >= T.focusMinWidth && seen(cs.outlineColor, parseFloat(cs.outlineOffset) < 0));
  // Each shadow of the list, as Chrome computes it: its color first, then its lengths, then inset.
  const shadows = cs.boxShadow && cs.boxShadow !== 'none' ? cs.boxShadow.split(/,(?![^(]*\))/) : [];
  const shadow = shadows.some((sh) => {
    const color = /rgba?\([^)]*\)/.exec(sh)?.[0];
    const lengths = (sh.replace(/rgba?\([^)]*\)/, '').match(/-?[\d.]+px/g) ?? []).map(parseFloat);
    const [x = 0, y = 0, blur = 0, spread = 0] = lengths;
    return (spread > 0 || blur > 0 || x !== 0 || y !== 0) && seen(color, /\binset\b/.test(sh));
  });
  const cls = typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
  const text = (e.getAttribute('aria-label') || e.innerText || e.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 50);
  // box: the planted row it is in, on a board of rows (sweep-planted.test.mjs), else null
  // outline: the outline as computed, for a caller that also holds its style and width (kit.test.mjs's whole walk)
  return { el: e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + cls, text, box: e.closest('[data-plant]')?.getAttribute('data-plant') ?? null, shown: outline || shadow, outline: { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) } };
}

/**
 * The rule for measuring contrast (C3.2): the sweep never changes what a
 * page is showing in order to measure it. Hiding the marked words to read
 * what is behind them is the one change, and it starts, ends, pauses,
 * resumes or restarts no transition or animation, whatever state each is
 * in. The words' color is overridden (an override hides an animation of
 * it without touching the animation), and the marked elements' transition
 * durations are 0 s while they are marked, so hiding or showing the words
 * starts no transition; a duration changes no transition already running.
 * A transition running or paused on the words' own color cannot be hidden
 * without ending it: then nothing is changed (markTexts says so).
 *
 * The limit (C3 review 3): the words are hidden by making their color
 * transparent, which also changes anything drawn in that color, such as a
 * background, border, fill or stroke set to currentColor on the marked
 * element or inside it. A backdrop that depends on currentColor is read
 * as it is with the words hidden, not as it is shown, so it is misread,
 * and the contrast reading is not evidence for such an element.
 */
/**
 * markTexts runs in the page, after inspect() marked the texts. It returns
 * the fragments each one's own words cover (null for one off the window),
 * so one screenshot of the window, with all of them hidden, is what is
 * behind all of them, and makes their transitions instant. With the page
 * shrunk by a touch browser to fit (a sideways finding already) the
 * screenshot's pixels no longer line up with the page's, and it returns
 * { shrunk: true } instead. Where a transition is running, paused or
 * waiting on a property hiding the words changes (their color, fill,
 * shadow or stroke), it changes nothing and returns { moving: [what, …] }:
 * the screen is reported incomplete (C3.2). With every result it returns
 * where the words were as they were measured (places). Mode 'again'
 * measures the marked texts once more, as they stand now, keeping their
 * marks; mode 'places' only says where their words are now. T is
 * THRESHOLDS (its sliver numbers), passed in, as the page has no import.
 */
export function markTexts({ mode, T } = {}) {
  // placesNow: where each marked text's words are, as the rectangles of its
  // own text nodes to the half pixel; words an animation carries (on them or
  // a box around them) move all the time and are read as they were pictured
  // (C3.2), so theirs is 'carried'. Measured with the fragments, in the same
  // look, and again after the pictures (mode 'places'): the sweep reads a
  // text's pixels only from pictures taken while its words were where they
  // were measured (judgeContrast).
  const placesNow = () => {
    const out = {};
    const h = (v) => Math.round(v * 2) / 2;
    const carried = new Set(document.getAnimations().filter((a) => a.playState === 'running').map((a) => a.effect?.target).filter(Boolean));
    for (const e of document.querySelectorAll('[data-sweep-behind]')) {
      let by = e;
      while (by && !carried.has(by)) by = by.parentElement;
      const at = [];
      if (!by) {
        for (const n of e.childNodes) {
          if (n.nodeType !== 3 || !n.textContent.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          for (const q of range.getClientRects()) at.push([h(q.left), h(q.top), h(q.width), h(q.height)].join(','));
        }
      }
      out[e.getAttribute('data-sweep-behind')] = by ? 'carried' : at.join(' ');
    }
    return out;
  };
  if (mode === 'places') return { places: placesNow() };
  if (window.visualViewport && visualViewport.scale < 1) return { shrunk: true };
  // shownOf: the part of a box (a text's own fragment, or an element's
  // box) that its overflow clips leave painted, or null only when one of
  // them leaves none of it. The window is not one of them; it is checked
  // on its own. Only geometry the browser reports is used, and a clip it
  // cannot place for certain is not applied, so a doubt keeps the text
  // measured rather than skipped. Elements merely over or near the box
  // change nothing here.
  //
  // A clip is an ancestor whose computed overflow on an axis is not
  // visible, on that axis: its padding box,
  // grown by its overflow-clip-margin where the overflow is clip, placed
  // through every transform from its border box as the browser reports
  // it. Not clips: inline and table-part boxes (overflow does not apply),
  // the root, and the body when its overflow goes to the window. A clip
  // under a rotation, a skew, a flip or a 3-D transform cannot be placed
  // as a rectangle, and is not applied. An absolutely positioned box
  // escapes the clips inside its containing block; a fixed one escapes
  // them all.
  const squares = new Map(); // square's answers, this call only
  const shownOf = (e, r) => {
    let l = r.left, t = r.top, rt = r.right, b = r.bottom;
    const noClip = /^(inline|contents|none|table-row|table-row-group|table-header-group|table-footer-group|table-column|table-column-group)$/;
    const html = document.documentElement;
    const rootCs = getComputedStyle(html);
    const bodyToWindow = rootCs.overflowX === 'visible' && rootCs.overflowY === 'visible';
    // square: every transform from n up is a translation or a positive
    // scale, so its boxes stay rectangles the browser's rects describe;
    // 'scaled' when one of them (or a zoom) scales, else true. An
    // element's answer is its own and its parent's, so each is worked out
    // once a call (squares): the page does not change while it runs, and
    // every text under the same clips asks of the same ancestors.
    const square = (n) => {
      if (!n || n.nodeType !== 1) return true;
      if (squares.has(n)) return squares.get(n);
      const cs = getComputedStyle(n);
      let own = true;
      if (cs.rotate && cs.rotate !== 'none' && !/^0(deg|rad|turn|grad)?$/.test(cs.rotate)) own = false;
      else if (cs.scale && cs.scale !== 'none' && cs.scale.split(/\s+/).some((v) => !(parseFloat(v) > 0))) own = false;
      else {
        if (cs.scale && cs.scale !== 'none') own = 'scaled';
        if (cs.transform && cs.transform !== 'none') {
          const k = new DOMMatrixReadOnly(cs.transform);
          if (!k.is2D || k.b !== 0 || k.c !== 0 || !(k.a > 0) || !(k.d > 0)) own = false;
          else if (k.a !== 1 || k.d !== 1) own = 'scaled';
        }
        if (own && cs.zoom && cs.zoom !== '1' && cs.zoom !== 'normal') own = 'scaled';
      }
      const up = own === false ? false : square(n.parentElement);
      const out = own === false || up === false ? false : own === 'scaled' || up === 'scaled' ? 'scaled' : true;
      squares.set(n, out);
      return out;
    };
    // clipOf: n's clip in the window's coordinates, per axis (null for an
    // axis it does not clip), or null when it cannot be placed.
    const clipOf = (n, cs, cx, cy) => {
      const sq = n instanceof HTMLElement && square(n);
      if (!sq) return null;
      const q = n.getBoundingClientRect();
      if (!(n.offsetWidth > 0 && n.offsetHeight > 0)) return null;
      // The scale from layout to the window: 1 unless a transform or a
      // zoom scales (then from the boxes; layout sizes are whole pixels).
      const sx = sq === 'scaled' ? q.width / n.offsetWidth : 1, sy = sq === 'scaled' ? q.height / n.offsetHeight : 1;
      // The reference box and margin: padding box, unless the overflow is clip.
      let box = 'padding-box', grow = 0;
      if (cs.overflowX === 'clip' || cs.overflowY === 'clip') {
        const m = /^\s*(content-box|padding-box|border-box)?\s*(-?[\d.]+px)?\s*$/.exec(cs.overflowClipMargin || '');
        if (!m) return null;
        box = m[1] || 'padding-box';
        grow = parseFloat(m[2] || '0');
      }
      const px = (v) => parseFloat(v) || 0;
      let x0 = n.clientLeft, y0 = n.clientTop, x1 = x0 + n.clientWidth, y1 = y0 + n.clientHeight;
      if (box === 'border-box') { x0 = 0; y0 = 0; x1 = n.offsetWidth; y1 = n.offsetHeight; }
      if (box === 'content-box') { x0 += px(cs.paddingLeft); x1 -= px(cs.paddingRight); y0 += px(cs.paddingTop); y1 -= px(cs.paddingBottom); }
      const gx = cs.overflowX === 'clip' ? grow : 0, gy = cs.overflowY === 'clip' ? grow : 0;
      return {
        x: cx ? [q.left + (x0 - gx) * sx, q.left + (x1 + gx) * sx] : null,
        y: cy ? [q.top + (y0 - gy) * sy, q.top + (y1 + gy) * sy] : null,
      };
    };
    let escapeTo = null;
    for (let n = e; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      // The text's own box is not one of its clips: a box a pixel across
      // (the visually-hidden label) would leave a pixel that shows nothing.
      if (n !== e && (!escapeTo || n === escapeTo)) {
        escapeTo = null;
        const cx = cs.overflowX !== 'visible', cy = cs.overflowY !== 'visible';
        const clips = (cx || cy) && n !== html && !(n === document.body && bodyToWindow) && !noClip.test(cs.display);
        const c = clips ? clipOf(n, cs, cx, cy) : null;
        if (c) {
          if (c.x) { l = Math.max(l, c.x[0]); rt = Math.min(rt, c.x[1]); }
          if (c.y) { t = Math.max(t, c.y[0]); b = Math.min(b, c.y[1]); }
          if (rt <= l || b <= t) return null;
        }
      }
      if (cs.position === 'fixed') break;
      if (cs.position === 'absolute' && !escapeTo) escapeTo = n.offsetParent;
    }
    return { left: l, top: t, right: rt, bottom: b, width: rt - l, height: b - t };
  };

  const hiding = /^(all|color|-webkit-text-fill-color|text-shadow|-webkit-text-stroke(-color|-width)?)$/;
  const marked = (e) => !!e && e.nodeType === 1 && !!e.closest('[data-sweep-behind]');
  const moving = [];
  for (const a of document.getAnimations()) {
    if (typeof CSSTransition === 'undefined' || !(a instanceof CSSTransition) || a.playState === 'finished' || a.playState === 'idle') continue;
    const target = a.effect?.target;
    if (!marked(target) || !hiding.test(a.transitionProperty)) continue;
    const cls = typeof target.className === 'string' && target.className.trim() ? '.' + target.className.trim().split(/\s+/)[0] : '';
    moving.push(`${target.tagName.toLowerCase()}${target.id ? '#' + target.id : ''}${cls} (${a.transitionProperty}, ${a.playState})`);
  }
  if (moving.length) return { moving };
  const still = (mode === 'again' && document.getElementById('sweep-still')) || document.createElement('style');
  still.id = 'sweep-still';
  still.textContent = '[data-sweep-behind], [data-sweep-behind] *, [data-sweep-behind]::before, [data-sweep-behind]::after, [data-sweep-behind] *::before, [data-sweep-behind] *::after { transition-duration: 0s !important; transition-delay: 0s !important; }';
  document.head.append(still);
  // Each text's own fragments: one rectangle per line of each of its own
  // text nodes, never one box around them all, so a child element between
  // two of its runs (an inline span with its own background) and the gaps
  // between lines are not taken for what is behind its words. Each is
  // rounded inward to the pixels it covers whole, so the edge of a
  // neighbor's background is not read either; a fragment under a pixel
  // across keeps its center pixel.
  const vv = window.visualViewport || { offsetLeft: 0, offsetTop: 0, width: innerWidth, height: innerHeight };
  const inward = (q) => {
    const x0 = q.left - vv.offsetLeft, y0 = q.top - vv.offsetTop, x1 = q.right - vv.offsetLeft, y1 = q.bottom - vv.offsetTop;
    let l = Math.ceil(x0), t = Math.ceil(y0), r = Math.floor(x1), b = Math.floor(y1);
    if (r <= l) { l = Math.floor((x0 + x1) / 2); r = l + 1; }
    if (b <= t) { t = Math.floor((y0 + y1) / 2); b = t + 1; }
    // cut: the window's edge cuts this line, so its words may not show (markTexts also marks a line its ancestors' overflow cuts).
    const cut = l < 0 || t < 0 || r > vv.width || b > vv.height;
    l = Math.max(0, l); t = Math.max(0, t); r = Math.min(vv.width, r); b = Math.min(vv.height, b);
    return r > l && b > t ? { x: l, y: t, width: r - l, height: b - t, cut } : null;
  };
  // What is drawn over the words hides them only where it paints solid
  // or blurs (inspect's hides, which marks such elements data-sweep-solid):
  // exactly the region of a fragment that such an element covers, drawn
  // above the words, is left out, in both dimensions, and whatever of the
  // fragment it does not cover is still read (WP4 review 1, M6: an element
  // over one pixel of the words leaves the rest to be measured). A
  // transparent or partly transparent box, a bar's included, leaves out
  // nothing (review 2, R3). A fragment wholly covered is not read; the
  // occluded check says whether that is a finding.
  const covers = [...document.querySelectorAll('[data-sweep-solid]')].map((n) => ({ n, r: n.getBoundingClientRect() }));
  // above says whether a cover is drawn above the words where it meets them.
  const above = (n, e, cx, cy) => {
    for (const hit of document.elementsFromPoint(cx + vv.offsetLeft, cy + vv.offsetTop)) {
      if (n.contains(hit)) return true;
      if (hit === e || e.contains(hit) || hit.contains(e)) return false;
    }
    return false;
  };
  // minus is a rectangle less another: up to four pieces (above, below, left, right).
  const minus = (f, c) => {
    const out = [];
    if (c.y0 > f.y) out.push({ ...f, height: c.y0 - f.y });
    if (c.y1 < f.y + f.height) out.push({ ...f, y: c.y1, height: f.y + f.height - c.y1 });
    const top = Math.max(f.y, c.y0), bottom = Math.min(f.y + f.height, c.y1);
    if (c.x0 > f.x) out.push({ ...f, y: top, height: bottom - top, width: c.x0 - f.x });
    if (c.x1 < f.x + f.width) out.push({ ...f, x: c.x1, y: top, height: bottom - top, width: f.x + f.width - c.x1 });
    return out;
  };
  const outside = (f, e) => {
    let pieces = [f];
    for (const { n, r } of covers) {
      if (n.contains(e) || e.contains(n) || r.width === 0 || r.height === 0) continue;
      const c = { x0: Math.floor(r.left - vv.offsetLeft), x1: Math.ceil(r.right - vv.offsetLeft), y0: Math.floor(r.top - vv.offsetTop), y1: Math.ceil(r.bottom - vv.offsetTop) };
      pieces = pieces.flatMap((p) => {
        const ox0 = Math.max(p.x, c.x0), ox1 = Math.min(p.x + p.width, c.x1), oy0 = Math.max(p.y, c.y0), oy1 = Math.min(p.y + p.height, c.y1);
        if (ox1 <= ox0 || oy1 <= oy0) return [p];
        if (!above(n, e, (ox0 + ox1) / 2, (oy0 + oy1) / 2)) return [p];
        return minus(p, c);
      });
    }
    // A sliver left beside a cover shows too little of the words to read
    // them by: a piece is read only when it is more than 3 px across and
    // holds at least 40% of the line's height (the tops of the glyphs above
    // a tab bar are not the words).
    return pieces.filter((p) => p === f || (p.width > T.sliverPx && p.height > T.sliverPx && p.height >= f.height * T.sliverLine));
  };
  const rects = {};
  for (const e of document.querySelectorAll('[data-sweep-behind]')) {
    const frags = [];
    for (const n of e.childNodes) {
      if (n.nodeType !== 3 || !n.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const q of range.getClientRects()) {
        // Only the part its ancestors' overflow leaves on screen is read (shownOf), less what covers it (outside).
        // A line its ancestors' overflow cuts is cut as one the window's edge cuts: what shows of it may hold
        // none of its ink (the space above its letters). The pictures decide (judgeContrast): words that show
        // are read, words that never show in a cut line are not (WP8; review 1, M2: never its size).
        const shown = shownOf(e, q);
        const f = shown && inward(shown);
        if (f && (shown.width < q.width - 0.5 || shown.height < q.height - 0.5)) f.cut = true;
        if (f) frags.push(...outside(f, e));
      }
    }
    rects[e.getAttribute('data-sweep-behind')] = frags.length ? frags : null;
  }
  // The screenshot is of the whole visible window: a clipped one came back
  // the wrong size after a touch browser's window was resized.
  return { rects, places: placesNow(), any: Object.values(rects).some(Boolean), width: vv.width, height: vv.height };
}

/**
 * hideTexts runs in the page: with hide, every marked text, and everything
 * in it, is made transparent; without, it is shown again. Either way the
 * style is worked out at once, while the marked elements' transitions are
 * still instant, so neither change starts a transition (C3.2).
 */
export function hideTexts(hide) {
  let style = document.getElementById('sweep-hide');
  if (hide && !style) {
    style = document.createElement('style');
    style.id = 'sweep-hide';
    style.textContent = `[data-sweep-behind], [data-sweep-behind] * { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; -webkit-text-stroke: 0 !important; }`;
    document.head.append(style);
  } else if (!hide) style?.remove();
  for (const e of document.querySelectorAll('[data-sweep-behind]')) getComputedStyle(e).color;
}

/**
 * showTexts runs in the page: it shows the words, then (with their style
 * worked out) lets their transitions take their own durations again, and
 * removes every mark. Nothing it does starts a transition.
 */
export function showTexts() {
  document.getElementById('sweep-hide')?.remove();
  for (const e of document.querySelectorAll('[data-sweep-behind]')) getComputedStyle(e).color;
  document.getElementById('sweep-still')?.remove();
  for (const e of document.querySelectorAll('[data-sweep-behind]')) getComputedStyle(e).transitionDuration;
  for (const e of document.querySelectorAll('[data-sweep-behind]')) e.removeAttribute('data-sweep-behind');
}

/**
 * checkBehind runs in the page. It is given three PNGs of the visible
 * window, taken in this order: before (the marked words hidden), shown
 * (the page as it is) and after (hidden again); the window's size in CSS
 * pixels; and each text's fragments and color. A screenshot can show a
 * picture older than the last change made to the page: on the GPU a tile
 * can show what it held before (docs/architecture.md, C3.1). So a text is
 * read only where the pictures followed both changes: shown differs from
 * before and from after somewhere under its words (the words appeared,
 * then went). It is a consistency check, not a guarantee: a fault that
 * keeps the same wrong tile under the words while the words themselves
 * come and go passes it; C3.1 says where that was seen and how the sweep
 * avoids it. Words that never showed in any of the three (drawn in their
 * backdrop's own color, or stuck pictures) are returned as unseen, with
 * the reading, which the caller uses only to report them low. The page is
 * not held still for the pictures (C3.2), so after is read as the page was
 * at that moment. For each text it returns { consistent: false, why },
 * { consistent: false, unseen: true, ratio, … }, or the lowest contrast
 * its color has over any pixel of after in its fragments, and that pixel.
 */
export async function checkBehind({ before, shown, after, width, height, items }) {
  const decode = async (png) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + png;
    await img.decode();
    const c = new OffscreenCanvas(img.width, img.height);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    return { g, width: img.width, height: img.height };
  };
  const [b, s, a] = await Promise.all([before, shown, after].map(decode));
  // A picture that is not the window's shape is not the window: say so, never guess.
  for (const p of [b, s, a]) if (Math.abs(p.width / width - p.height / height) > 0.02 || p.width !== a.width || p.height !== a.height) return { wrong: `${p.width} x ${p.height} for a ${Math.round(width)} x ${Math.round(height)} window` };
  const k = a.width / width; // device pixels per CSS pixel
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  // f of each whole channel value, worked out once: a picture's pixels are whole values
  const F = Float64Array.from({ length: 256 }, (_, v) => f(v));
  const lum = (r, gg, bb) => 0.2126 * f(r) + 0.7152 * f(gg) + 0.0722 * f(bb);
  const lumPx = (d, i) => 0.2126 * F[d[i]] + 0.7152 * F[d[i + 1]] + 0.0722 * F[d[i + 2]];
  const hex = (v) => Math.round(v).toString(16).padStart(2, '0');
  const differ = (p, q, i) => p[i] !== q[i] || p[i + 1] !== q[i + 1] || p[i + 2] !== q[i + 2];
  return { seen: items.map(({ rect: frags, fg }) => {
    let worst = Infinity, at = null, appeared = false, went = false;
    // Opaque words are also judged by their own color: pixels of it (to a
    // rounding step) under the words, in each picture. Over a backdrop that
    // moves, every picture differs from the next whether the words came
    // and went or not, so a picture that lags behind the words would pass
    // on differences alone; the words' own pixels say whether they did.
    const own = fg.a === 1 ? (d, i) => Math.abs(d[i] - fg.r) <= 2 && Math.abs(d[i + 1] - fg.g) <= 2 && Math.abs(d[i + 2] - fg.b) <= 2 : null;
    let ownB = 0, ownS = 0, ownA = 0;
    for (const rect of frags) {
      const x = Math.floor(rect.x * k), y = Math.floor(rect.y * k);
      const w = Math.max(1, Math.min(a.width - x, Math.round(rect.width * k))), h = Math.max(1, Math.min(a.height - y, Math.round(rect.height * k)));
      const [db, ds, d] = [b, s, a].map((p) => p.g.getImageData(x, y, w, h).data);
      // opaque words are one color over every pixel: their luminance once
      const solid = fg.a === 1 ? lum(fg.r, fg.g, fg.b) : null;
      for (let i = 0; i < d.length; i += 4) {
        if (differ(db, ds, i)) appeared = true;
        if (differ(ds, d, i)) went = true;
        if (own) { if (own(db, i)) ownB++; if (own(ds, i)) ownS++; if (own(d, i)) ownA++; }
        const l1 = solid ?? lum(fg.r * fg.a + d[i] * (1 - fg.a), fg.g * fg.a + d[i + 1] * (1 - fg.a), fg.b * fg.a + d[i + 2] * (1 - fg.a));
        const l2 = lumPx(d, i);
        const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        if (ratio < worst) { worst = ratio; at = [d[i], d[i + 1], d[i + 2]]; }
      }
    }
    if (!at) return null;
    // words of their own color in the picture of them shown: they appeared only if that picture has more of it
    // than the one before, and went only if more than the one after (with none at all, as thin words may draw,
    // the differences stand alone)
    if (own && ownS > 0) {
      appeared &&= ownS > ownB;
      went &&= ownS > ownA;
    }
    // The ratio is returned whole: the caller compares, then rounds to show it.
    const read = { ratio: worst, on: '#' + at.map(hex).join(''), color: '#' + [fg.r, fg.g, fg.b].map(hex).join('') };
    if (appeared && went) return { consistent: true, ...read };
    // Words that never showed in any picture are drawn in their backdrop's
    // own color, or the pictures are stuck: unseen, the caller reads the
    // last picture only to report it low, never to pass it.
    if (!appeared && !went) return { consistent: false, unseen: true, ...read };
    return { consistent: false, why: !appeared ? 'the words did not appear in the picture of them shown' : 'the words did not go in the picture of them hidden' };
  }) };
}
