// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// When a test may read the house's picture as a frame drew it (WP7
// review 5, M4). A frame applied (framesApplied: written into the house's
// colors) is drawn at the render after it; the house records, at each
// render, the frames applied so far (framesDrawn). The frame applied last
// is drawn when the two are equal: that holds whether the test looks
// before that render (it waits) or after it (it is true already, with
// nothing more to draw on a static house).

/**
 * appliedDrawn says whether the house (its state and its stats(), or null
 * while there is none) has drawn the last frame it applied, and has
 * applied one. Pure, and self-contained: the page runs it as its source
 * (page.waitForFunction), and unit/houseDrawn.test.mjs runs it here.
 */
export function appliedDrawn(house) {
  if (!house || house.state !== 'drawn') return false;
  const s = house.stats;
  return s.framesApplied > 0 && s.framesDrawn === s.framesApplied;
}

/** The page's own reading of it: the expression page.waitForFunction runs. */
export const appliedDrawnInPage = `(${appliedDrawn.toString()})((() => { const h = window.glowstack.house(); return h ? { state: h.state, stats: h.stats() } : null; })())`;
