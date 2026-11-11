// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Pictures of a look made by its real pattern (api/thumbs.ts), never by
// WebGL: dots on a 2-D canvas (plan 3.4).
//
//   LookThumb   the moving thumbnail on a tile in Looks: a grid of dots,
//               each row the strip a moment later than the one above, so
//               the pattern's movement reads as it travels. Still under
//               reduced motion (the look at rest), still while off screen
//               or while the page is hidden, and still when stale.
//   LookRibbon  the still picture beside a name (a favorite, a folded
//               card): the kit's ribbon in the look's colors at rest.
//
// Every moving thumbnail on the page is drawn from one animation loop, at
// the sprites' own rate (10 a second), and only those on screen.

import { useEffect, useRef, useState } from 'react';
import { colorAt, loadSprite, restColors, thumbKey, type Sprite, type ThumbOf } from '../api/thumbs.ts';
import { Ribbon } from '../kit/Ribbon.tsx';
import type { RGB } from '../kit/Ribbon.tsx';
import { cx } from '../styles/cx.ts';
import { cssColor } from '../styles/color.ts';
import styles from './Thumb.module.css';

/** useSprite is a look's sprite: undefined while it loads, null when it has none. */
export function useSprite(of: ThumbOf | null): Sprite | null | undefined {
  const key = of === null ? '' : thumbKey(of);
  const [got, setGot] = useState<{ key: string; sprite: Sprite | null } | null>(null);
  useEffect(() => {
    if (!of) return;
    let live = true;
    loadSprite(of).then((s) => live && setGot({ key, sprite: s }));
    return () => {
      live = false;
    };
    // `key` names `of` exactly, so it alone decides when to fetch again.
  }, [key]);
  if (of === null) return null;
  return got?.key === key ? got.sprite : undefined;
}

/** The warm white a picture is drawn in when the look gives it no color. */
const WARM: RGB = [255, 217, 168];

/** LookRibbon is the still picture of a look: dots in its colors at rest. */
export function LookRibbon({ of, width = 32, height = 32, round = true, off = false }: { of: ThumbOf | null; width?: number; height?: number; round?: boolean; off?: boolean }) {
  const sprite = useSprite(of);
  const colors = sprite ? restColors(sprite, 6) : [WARM];
  return <Ribbon colors={colors} width={width} height={height} round={round} off={off || sprite === undefined} />;
}

// One loop for every moving thumbnail.
type Drawer = (now: number) => void;
const drawers = new Set<Drawer>();
let raf = 0;
function loop(now: number) {
  for (const d of drawers) d(now);
  raf = drawers.size > 0 ? requestAnimationFrame(loop) : 0;
}
function animate(d: Drawer): () => void {
  drawers.add(d);
  if (!raf) raf = requestAnimationFrame(loop);
  return () => {
    drawers.delete(d);
  };
}

const REDUCED = '(prefers-reduced-motion: reduce)';

/** cssVar reads a token's color for a canvas, which never writes a hex number of its own. */
function cssVar(el: Element, name: string): string {
  return getComputedStyle(el).getPropertyValue(name).trim();
}

const PITCH = 9; // px between dots, as the mockups' tiles draw them

/**
 * LookThumb is a look's moving thumbnail, filling its box. `still` holds it
 * at rest (a stale screen; reduced motion is read here).
 */
export function LookThumb({ of, still = false, className }: { of: ThumbOf; still?: boolean; className?: string | undefined }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const sprite = useSprite(of);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !sprite) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let cols = 0;
    let rows = 0;
    let shown = -1;
    let visible = true;
    const unlit = cssVar(canvas, '--unlit');
    const size = () => {
      const r = canvas.getBoundingClientRect();
      const dpr = Math.min(2, devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.round(r.width * dpr));
      canvas.height = Math.max(1, Math.round(r.height * dpr));
      cols = Math.max(1, Math.floor(r.width / PITCH));
      rows = Math.max(1, Math.floor(r.height / PITCH));
      shown = -1;
    };
    const draw = (frame: number) => {
      if (frame === shown) return;
      shown = frame;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      const dx = w / cols;
      const dy = h / rows;
      const rad = Math.min(dx, dy) * 0.32;
      for (let r = 0; r < rows; r++) {
        // Each row is the strip a moment later: the pattern travels down the tile.
        const f = still ? sprite.rest : (frame + r) % sprite.frames;
        for (let c = 0; c < cols; c++) {
          const [R, G, B] = colorAt(sprite, f, Math.floor(((c + 0.5) * sprite.width) / cols));
          // A light the pattern leaves dark is drawn as an unlit dot; a lit one in its own color, from data.
          const paint = R + G + B < 24 ? unlit : cssColor(R, G, B);
          ctx.fillStyle = paint;
          ctx.beginPath();
          ctx.arc((c + 0.5) * dx, (r + 0.5) * dy, rad, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };
    // Reduced motion is followed as it changes, not read once: a thumbnail
    // already moving stops when it is asked for, and moves again when not.
    const motion = matchMedia(REDUCED);
    size();
    const ro = new ResizeObserver(() => {
      size();
      draw(still || motion.matches ? sprite.rest : 0);
    });
    ro.observe(canvas);
    const io = new IntersectionObserver((e) => {
      visible = e.some((x) => x.isIntersecting);
    });
    io.observe(canvas);
    draw(sprite.rest);
    let stop: () => void = () => undefined;
    const run = () => {
      stop();
      if (still || motion.matches) {
        stop = () => undefined;
        draw(sprite.rest);
        return;
      }
      stop = animate((now) => {
        if (!visible || document.hidden) return;
        draw(Math.floor((now / 1000) * sprite.fps) % sprite.frames);
      });
    };
    run();
    motion.addEventListener('change', run);
    return () => {
      stop();
      motion.removeEventListener('change', run);
      ro.disconnect();
      io.disconnect();
    };
  }, [sprite, still]);
  return <canvas ref={ref} className={cx(styles.thumb, sprite === undefined && styles.loading, className)} aria-hidden="true" />;
}
