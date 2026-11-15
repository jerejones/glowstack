// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Which of the key's marks over the picture the picture shown draws whole
// (FX6a, WT5). The phone shows one side at a time, and its key names the
// marks on the screen: a mark that falls only at the picture's edge, or on
// the other side, is left out of the key until it is drawn.

import { OVER_PICTURE } from './parts.tsx';

/** A mark's box on the page: an SVG mark's own box through its transform, else its client rect. */
function boxOf(e: Element): { left: number; right: number; top: number; bottom: number } {
  if (!(e instanceof SVGGraphicsElement) || e instanceof SVGSVGElement || !e.ownerSVGElement) return e.getBoundingClientRect();
  const b = e.getBBox();
  const m = e.getCTM();
  const o = e.ownerSVGElement.getBoundingClientRect();
  const pts = [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]].map(([x, y]) => (m ? new DOMPoint(x, y).matrixTransform(m) : new DOMPoint(x, y)));
  const xs = pts.map((p) => p.x + o.left);
  const ys = pts.map((p) => p.y + o.top);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}

/** absentFrom is the ids of the key's marks over the picture that no mark in root draws whole inside canvas. */
export function absentFrom(root: Element, canvas: Element): Set<string> {
  const c = canvas.getBoundingClientRect();
  const whole = (e: Element) => {
    const r = boxOf(e);
    return r.right > r.left && r.left >= c.left - 0.5 && r.right <= c.right + 0.5 && r.top >= c.top - 0.5 && r.bottom <= c.bottom + 0.5;
  };
  const out = new Set<string>();
  for (const [id, sel] of Object.entries(OVER_PICTURE)) if (![...root.querySelectorAll(sel)].some(whole)) out.add(id);
  return out;
}
