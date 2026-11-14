// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The measure of a cue's plate: a name's width in the plate's own font
// (read from a probe drawn with the plate's class), so what is drawn is
// what was measured (timeline.ts fits names with it).

import { useLayoutEffect, useMemo, useState, type RefObject } from 'react';

/** useMeasure measures a name as a cue's plate draws it, from the plate's own font. */
export function useMeasure(probe: RefObject<HTMLElement | null>): (s: string) => number {
  // The plate's font, and a count of reads: fonts arriving after first paint, or the text size changing (the probe's
  // box follows it), measure again.
  const [font, setFont] = useState({ font: '', n: 0 });
  useLayoutEffect(() => {
    const el = probe.current;
    if (!el) return;
    const read = () => {
      const cs = getComputedStyle(el);
      setFont((f) => ({ font: `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`, n: f.n + 1 }));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    let alive = true;
    void document.fonts?.ready.then(() => alive && read());
    return () => {
      alive = false;
      ro.disconnect();
    };
  }, [probe]);
  return useMemo(() => {
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx || !font.font) return (s: string) => [...s].length * 8;
    ctx.font = font.font;
    const cache = new Map<string, number>();
    return (s: string) => {
      let w = cache.get(s);
      if (w === undefined) {
        w = Math.ceil(ctx.measureText(s).width);
        cache.set(s, w);
      }
      return w;
    };
  }, [font]);
}

