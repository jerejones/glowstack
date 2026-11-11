// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The site document: what changes only on a reload (plan 3.2). Fetched
// once, when a screen first needs it, and shared; fetched again when the
// server's generation is not the one it was fetched at (a reload: saving a
// look is one), or the server restarted (its boot changed: generations
// start again at 0, and the config may have changed at the same number).
//
// The renderer's two files come with it. The light table and the scene are
// kept by their versions (geometry_version, scene.version), which do not
// change across a reload that moved nothing, so a reload costs only the
// site document; their URLs carry the generation, so the browser's own
// cache would miss every time.

import { apiURL, pageAPIBase } from './base.ts';
import type { Site } from './types.gen.ts';

/**
 * The newest request for the site document, with what it was asked for: a
 * generation and a server boot, either of which may be left open. A
 * request asked for something else is never handed out for this, even
 * while it is still on the way; once a newer request is made, an older
 * one's answer or failure changes nothing here.
 */
interface Request {
  gen: number | undefined;
  boot: string | undefined;
  promise: Promise<Site>;
}
let current: Request | null = null;

const base = () => pageAPIBase(document);

async function fetchSite(): Promise<Site> {
  const res = await fetch(apiURL(base(), 'site'));
  if (!res.ok) throw new Error(`The server answered ${res.status}.`);
  return (await res.json()) as Site;
}

/**
 * loadSite fetches the site document once and shares it; a failure is
 * forgotten so the next caller asks again. With gen and boot (the server
 * topic's), the document is the one asked for at that generation of that
 * running server: a request made for another generation or another boot,
 * finished or still on the way, is not reused, and a new one is made. A
 * caller that names neither takes whatever is newest. The answer's own
 * gen says which generation the server was at when it answered, which a
 * caller compares with what it asked for.
 */
export function loadSite(gen?: number, boot?: string): Promise<Site> {
  const c = current;
  const fits = c !== null && (gen === undefined || c.gen === gen) && (boot === undefined || c.boot === boot);
  if (c && fits) return c.promise;
  const req: Request = { gen, boot, promise: Promise.resolve(null as unknown as Site) };
  req.promise = fetchSite().catch((err: unknown) => {
    if (current === req) current = null;
    throw err;
  });
  current = req;
  return req.promise;
}

/** GenChanged says the server reloaded past the generation asked for: fetch the site again. */
export class GenChanged extends Error {}

async function fetchBytes(path: string): Promise<ArrayBuffer> {
  const res = await fetch(apiURL(base(), path));
  if (res.status === 409) throw new GenChanged('The config was reloaded.');
  if (!res.ok) throw new Error(`The server answered ${res.status} for ${path.replace(/\?.*/, '')}.`);
  return res.arrayBuffer();
}

/** Kept files, by version. */
const kept = new Map<string, Promise<ArrayBuffer>>();

function keep(key: string, path: string): Promise<ArrayBuffer> {
  let p = kept.get(key);
  if (!p) {
    p = fetchBytes(path);
    kept.set(key, p);
    p.catch(() => kept.delete(key));
    // Only the newest of each kind is worth keeping.
    for (const k of kept.keys()) if (k !== key && k.split(':')[0] === key.split(':')[0]) kept.delete(k);
  }
  return p;
}

/** loadGeometry is the site's light table, kept while geometry_version is the same. */
export function loadGeometry(site: Site): Promise<ArrayBuffer> {
  return keep(`geometry:${site.geometry_version || site.gen}`, `geometry?gen=${site.gen}`);
}

/** loadScene is the scene model (.glb) or the first plan drawing (SVG), kept while scene.version is the same; null for none. */
export function loadScene(site: Site): Promise<ArrayBuffer> | null {
  if (site.scene.kind === 'none' || !site.scene.url) return null;
  return keep(`scene:${site.scene.version || site.gen}`, site.scene.url);
}
