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

/**
 * fetchSite fetches the document; with gen, the one at that generation
 * (the server answers 409 once it has reloaded past it), so an answer is
 * never another generation's, whatever a cache or a proxy holds.
 */
async function fetchSite(gen?: number): Promise<Site> {
  const res = await fetch(apiURL(base(), gen === undefined ? 'site' : `site?gen=${gen}`));
  if (res.status === 409) throw new GenChanged('The config was reloaded.');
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
 * caller compares with what it asked for. fresh asks again whatever is
 * on the way (a request that failed or never answers, retried).
 */
export function loadSite(gen?: number, boot?: string, fresh = false): Promise<Site> {
  const c = current;
  // fresh (a screen's Retry, WP18c review 1, M3): a new request whatever is on the way, which then is the newest.
  const fits = !fresh && c !== null && (gen === undefined || c.gen === gen) && (boot === undefined || c.boot === boot);
  if (c && fits) return c.promise;
  const req: Request = { gen, boot, promise: Promise.resolve(null as unknown as Site) };
  req.promise = fetchSite(gen).catch((err: unknown) => {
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

/**
 * Kept files, by version, each with the generation its request was made
 * at. The same content asked for at another generation shares the request,
 * but the server's refusal of that request (409: it has reloaded past its
 * generation) is not a refusal for the caller's: then the caller asks
 * again at its own.
 */
const kept = new Map<string, { gen: number; promise: Promise<ArrayBuffer> }>();

function keep(key: string, gen: number, path: string, fresh = false): Promise<ArrayBuffer> {
  // fresh (the house's Try again, HS): a new request whatever is kept or on the way, which then is the one kept.
  if (fresh) kept.delete(key);
  const k = kept.get(key);
  if (k) {
    if (k.gen === gen) return k.promise;
    return k.promise.catch((err: unknown) => {
      if (err instanceof GenChanged) return keep(key, gen, path);
      throw err;
    });
  }
  const entry = { gen, promise: fetchBytes(path) };
  kept.set(key, entry);
  // Forgotten on failure, before any caller's own handling runs, so asking again fetches again.
  entry.promise.catch(() => {
    if (kept.get(key) === entry) kept.delete(key);
  });
  // Only the newest of each kind is worth keeping.
  for (const other of kept.keys()) if (other !== key && other.split(':')[0] === key.split(':')[0]) kept.delete(other);
  return entry.promise;
}

/** loadGeometry is the site's light table, kept while geometry_version is the same; fresh asks again. */
export function loadGeometry(site: Site, fresh = false): Promise<ArrayBuffer> {
  return keep(`geometry:${site.geometry_version || site.gen}`, site.gen, `geometry?gen=${site.gen}`, fresh);
}

/** loadScene is the scene model (.glb) or the first plan drawing (SVG), kept while scene.version is the same; null for none; fresh asks again. */
export function loadScene(site: Site, fresh = false): Promise<ArrayBuffer> | null {
  if (site.scene.kind === 'none' || !site.scene.url) return null;
  return keep(`scene:${site.scene.version || site.gen}`, site.gen, site.scene.url, fresh);
}

/** forgetSite drops the document held, so the next loadSite fetches it again (the config was reloaded). */
export function forgetSite(): void {
  current = null;
}
