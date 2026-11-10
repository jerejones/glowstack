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
//   contrast    text under WCAG AA (4.5 to 1, or 3 to 1 for large text)
//   smallText   text under 12 px
//   targets     controls smaller than 44 px (phone widths) or 24 px (desktop)
//   unnamed     controls with no accessible name
//   noFocusRing Tab stops with no visible focus indicator
//   errors      (collected outside the page, in sweep.mjs)
//
// and five of the sweep's own, for what measure.js cannot see and what the
// static style rules leave to the rendered page (F1b.8):
//
//   faded       text under an opacity below 1, its own or an ancestor's;
//               reported with the contrast it ends up with
//   filtered    text under a CSS filter, its own or an ancestor's
//   scaled      text drawn smaller than its computed size (a transform's
//               scale, zoom)
//   overlap     sibling elements whose text (or, for a control, whose box)
//               overlaps
//   behind      text whose contrast measure.js calls unknown (over a
//               gradient, an image or a canvas), judged against the pixels
//               actually behind it (read in sweep.mjs, with readBehind)
//   restFonts   (collected outside the page) a font file outside the Latin set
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
  tabStops: 60, //           Tab presses before the focus walk stops
  settleMs: 2500, //         ms after load before measuring
  // the sweep's own
  fade: 0.995, //            an opacity product under this is faded text
  scale: 0.99, //            a drawn-to-computed size ratio under this is scaled text
  overlapPx: 2, //           px both ways an overlap must exceed to count
  overlapShare: 0.25, //     and the share of the smaller box it must cover
});

/**
 * inspect runs in the page. It returns plain data: measure.js's fields
 * (clipped, contrast, contrastUnknown, textChecked, smallText, targets,
 * unnamed, controls, sideways, pageWidth) and the sweep's (faded,
 * filtered, scaled, overlap, and behind: the texts marked with
 * data-sweep-behind for readBehind).
 */
export function inspect({ minTarget, T }) {
  const visible = (e) => {
    const r = e.getBoundingClientRect();
    if (r.width < T.minBox || r.height < T.minBox) return false;
    // Catches what the style walk below cannot, such as a closed <details>.
    if (e.checkVisibility && !e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    for (let n = e; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return false;
    }
    return r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  };
  const describe = (e) => {
    const cls = typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
    const text = (e.getAttribute('aria-label') || e.innerText || e.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 50);
    return { el: e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + cls, text };
  };
  const ownText = (e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 0);

  const parse = (s) => {
    const m = /rgba?\(([^)]+)\)/.exec(s);
    if (!m) return null;
    const p = m[1].split(/[,/ ]+/).filter(Boolean).map(parseFloat);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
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
      const bg = parse(cs.backgroundColor);
      if (bg && bg.a > 0) { text = pmOver(text, pm(bg)); bare = pmOver(bare, pm(bg)); }
      const o = parseFloat(cs.opacity);
      if (o < 1) { text = scale(text, o); bare = scale(bare, o); }
    }
    const white = { r: 255, g: 255, b: 255, a: 1 };
    const flat = (c) => { const p = pmOver(c, white); return { r: p.r, g: p.g, b: p.b, a: 1 }; };
    return { text: flat(text), on: flat(bare) };
  };
  // The sweep's own: text rectangles of an element (its text nodes'), for overlap.
  const textRects = (e) => {
    const rects = [];
    const walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      if (!t.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(t);
      for (const r of range.getClientRects()) if (r.width > T.clipMinBox && r.height > T.clipMinBox) rects.push(r);
    }
    return rects;
  };

  const out = {
    clipped: [], contrast: [], contrastUnknown: 0, textChecked: 0, smallText: [], targets: [], unnamed: [], controls: 0,
    faded: [], filtered: [], scaled: [], overlap: [], behind: [],
  };
  for (const e of document.querySelectorAll('body *')) {
    if (!ownText(e) || !visible(e)) continue;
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
    // Opacity, filters and scale, multiplied down from every ancestor. The
    // drawn scale is the product of each element's zoom, its transform's
    // vertical scale and its `scale` property; layout sizes are whole
    // pixels, so it is read from the styles, not from the boxes.
    let fade = 1, drawn = 1;
    const filters = [];
    for (let n = e; n && n.nodeType === 1; n = n.parentElement) {
      const ns = getComputedStyle(n);
      fade *= parseFloat(ns.opacity);
      if (ns.filter && ns.filter !== 'none') filters.push(ns.filter);
      drawn *= parseFloat(ns.zoom) || 1;
      if (ns.transform && ns.transform !== 'none') {
        const m = new DOMMatrixReadOnly(ns.transform);
        drawn *= Math.hypot(m.m21, m.m22);
      }
      if (ns.scale && ns.scale !== 'none') {
        const p = ns.scale.split(/\s+/).map(parseFloat);
        drawn *= Math.abs(p[1] ?? p[0]);
      }
    }
    const fg = parse(cs.color);
    if (fade < T.fade) {
      const end = fg && faded(e, fg);
      out.faded.push({
        ...describe(e), opacity: Math.round(fade * 1000) / 1000, need,
        ratio: end ? Math.round(ratioOf(end.text, end.on) * 100) / 100 : null,
        color: end ? hex(end.text) : null, on: end ? hex(end.on) : null,
      });
    }
    if (filters.length) out.filtered.push({ ...describe(e), filter: filters.join(' / ').slice(0, 80) });
    if (drawn < T.scale) out.scaled.push({ ...describe(e), px: size, drawn: Math.round(size * drawn * 100) / 100 });

    const bg = backdrop(e);
    if (!fg || !bg) {
      out.contrastUnknown++;
      // The sweep's own: marked, so sweep.mjs can read what is behind it from pixels.
      if (fg) {
        e.setAttribute('data-sweep-behind', String(out.behind.length));
        out.behind.push({ ...describe(e), fg, need, px: size });
      }
      continue;
    }
    out.textChecked++;
    const c = over(fg, bg);
    const ratio = ratioOf(c, bg);
    if (ratio < need) out.contrast.push({ ...describe(e), ratio: Math.round(ratio * 100) / 100, need, color: hex(c), on: hex(bg), px: size });
  }

  const controls = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=switch], [role=slider], [role=checkbox], [role=radio], [role=menuitem], [role=option], [role=link], [tabindex]:not([tabindex="-1"])';
  for (const e of document.querySelectorAll(controls)) {
    if (!visible(e) || e.disabled) continue;
    out.controls++;
    const r = e.getBoundingClientRect();
    if (r.width < minTarget - T.targetSlack || r.height < minTarget - T.targetSlack) out.targets.push({ ...describe(e), w: Math.round(r.width), h: Math.round(r.height) });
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
          out.overlap.push({ el: a.el, text: a.text, with: b.el + (b.text ? ' "' + b.text + '"' : ''), by: Math.round(hit.w) + ' x ' + Math.round(hit.h) });
        }
      }
    }
  }
  // measure.js compares with innerWidth. On a touch browser a page wider
  // than the window widens the layout viewport with it (up to five times),
  // so innerWidth grows to match and a page up to that wide passes. The
  // sweep compares with the window the user sees, which is stricter.
  const view = Math.min(innerWidth, window.visualViewport ? visualViewport.width : innerWidth);
  return { ...out, sideways: document.scrollingElement.scrollWidth > view + T.sidewaysSlack, pageWidth: document.scrollingElement.scrollWidth };
}

/** focusState runs in the page after each Tab: what has focus, and whether it shows (measure.js's rule). */
export function focusState() {
  const e = document.activeElement;
  if (!e || e === document.body) return null;
  const cs = getComputedStyle(e);
  const shown = (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || (cs.boxShadow && cs.boxShadow !== 'none');
  const cls = typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
  const text = (e.getAttribute('aria-label') || e.innerText || e.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 50);
  return { el: e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + cls, text, shown: !!shown };
}

/**
 * hideText runs in the page: it makes one marked text, and everything in
 * it, transparent, and returns the rectangle its own text covers, so a
 * screenshot of that rectangle is what is behind the words. Null when the
 * text is off the window.
 */
export function hideText(id) {
  const e = document.querySelector(`[data-sweep-behind="${id}"]`);
  if (!e) return null;
  let style = document.getElementById('sweep-hide');
  if (!style) {
    style = document.createElement('style');
    style.id = 'sweep-hide';
    style.textContent = '[data-sweep-hidden], [data-sweep-hidden] * { color: transparent !important; text-shadow: none !important; -webkit-text-stroke: 0 !important; transition: none !important; }';
    document.head.append(style);
  }
  e.setAttribute('data-sweep-hidden', '');
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  for (const n of e.childNodes) {
    if (n.nodeType !== 3 || !n.textContent.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    for (const q of range.getClientRects()) {
      l = Math.min(l, q.left); t = Math.min(t, q.top); r = Math.max(r, q.right); b = Math.max(b, q.bottom);
    }
  }
  l = Math.max(0, Math.floor(l)); t = Math.max(0, Math.floor(t));
  r = Math.min(innerWidth, Math.ceil(r)); b = Math.min(innerHeight, Math.ceil(b));
  return r - l >= 1 && b - t >= 1 ? { x: l, y: t, width: r - l, height: b - t } : null;
}

/** showText runs in the page: it undoes hideText, and with all set, removes every mark. */
export function showText({ id, all }) {
  document.querySelector(`[data-sweep-behind="${id}"]`)?.removeAttribute('data-sweep-hidden');
  if (all) {
    for (const e of document.querySelectorAll('[data-sweep-behind]')) e.removeAttribute('data-sweep-behind');
    document.getElementById('sweep-hide')?.remove();
  }
}

/**
 * worstBehind runs in the page: given a PNG of what is behind a text
 * (base64) and the text's color, it returns the lowest contrast the text
 * has over any pixel there, and that pixel.
 */
export async function worstBehind({ png, fg }) {
  const img = new Image();
  img.src = 'data:image/png;base64,' + png;
  await img.decode();
  const c = new OffscreenCanvas(img.width, img.height);
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, img.width, img.height).data;
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const lum = (r, gg, b) => 0.2126 * f(r) + 0.7152 * f(gg) + 0.0722 * f(b);
  let worst = Infinity, at = null;
  for (let i = 0; i < d.length; i += 4) {
    const r = fg.r * fg.a + d[i] * (1 - fg.a), gg = fg.g * fg.a + d[i + 1] * (1 - fg.a), b = fg.b * fg.a + d[i + 2] * (1 - fg.a);
    const l1 = lum(r, gg, b), l2 = lum(d[i], d[i + 1], d[i + 2]);
    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    if (ratio < worst) { worst = ratio; at = [d[i], d[i + 1], d[i + 2]]; }
  }
  const hex = (v) => Math.round(v).toString(16).padStart(2, '0');
  return at ? { ratio: Math.round(worst * 100) / 100, on: '#' + at.map(hex).join(''), color: '#' + [fg.r, fg.g, fg.b].map(hex).join('') } : null;
}
