// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A look's thumbnail: a sprite of a short strip of lights rendered by the
// real pattern, one row per frame (GET presets/{id}/thumb.png, or
// effects/{id}/thumb.png for a raw pattern at its defaults). Its headers
// say how many frames, at what rate, and which row is the look at rest:
// what reduced motion shows, and where a still picture takes its colors.
//
// Fetched once per look and version and shared by every picture of it. The
// pure parts (reading the colors out of a sprite) are tested in node; the
// fetching and decoding need a browser.

import { apiURL, pageAPIBase } from './base.ts';

export type RGB = readonly [number, number, number];

export interface Sprite {
  /** Lights across. */
  width: number;
  /** Frames (rows). */
  frames: number;
  fps: number;
  /** The row that is the look at rest. */
  rest: number;
  /** RGBA, row by row. */
  data: Uint8ClampedArray;
}

/** colorAt is one light of one frame. */
export function colorAt(s: Sprite, frame: number, light: number): RGB {
  const o = ((frame % s.frames) * s.width + (light % s.width)) * 4;
  return [s.data[o] ?? 0, s.data[o + 1] ?? 0, s.data[o + 2] ?? 0];
}

/** restColors is n lights of the look at rest, evenly across the strip: the colors of its still picture. */
export function restColors(s: Sprite, n: number): RGB[] {
  const out: RGB[] = [];
  for (let i = 0; i < n; i++) out.push(colorAt(s, s.rest, Math.floor(((i + 0.5) * s.width) / n)));
  return out;
}

/**
 * A thumbnail: by the path the looks topic gives a saved look (its `thumb`,
 * which carries its version), by a look's id, or a raw pattern's.
 */
export type ThumbOf = { url: string } | { look: string } | { pattern: string };

/** thumbKey names a thumbnail, for keeping and comparing. */
export function thumbKey(of: ThumbOf): string {
  return path(of);
}

const sprites = new Map<string, Promise<Sprite | null>>();

function path(of: ThumbOf): string {
  if ('url' in of) return of.url;
  if ('pattern' in of) return `effects/${encodeURIComponent(of.pattern)}/thumb.png`;
  return `presets/${encodeURIComponent(of.look)}/thumb.png`;
}

async function fetchSprite(url: string): Promise<Sprite | null> {
  const res = await fetch(url);
  if (!res.ok) return null; // a show with no thumbnail yet, a pattern not loaded: the picture says so
  const frames = Number(res.headers.get('X-Strip-Frames')) || 1;
  const fps = Number(res.headers.get('X-Strip-FPS')) || 10;
  const rest = Number(res.headers.get('X-Strip-Rest')) || 0;
  const bmp = await createImageBitmap(await res.blob());
  const canvas = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(bmp, 0, 0);
  const data = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
  return { width: bmp.width, frames: Math.min(frames, bmp.height), fps, rest: Math.min(rest, bmp.height - 1), data };
}

/** loadSprite fetches a thumbnail once per look and version; a failure is forgotten so the next asks again. */
export function loadSprite(of: ThumbOf): Promise<Sprite | null> {
  const url = apiURL(pageAPIBase(document), path(of));
  let p = sprites.get(url);
  if (!p) {
    p = fetchSprite(url).catch(() => {
      sprites.delete(url);
      return null;
    });
    sprites.set(url, p);
  }
  return p;
}
