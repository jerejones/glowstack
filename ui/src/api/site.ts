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
  const body: unknown = await res.json();
  // A body that is not a site document is a failure, so a document answered is always one (HS review 2, R2-N2).
  if (!isSite(body)) throw new Error('The server’s answer was not a site document.');
  return body;
}

/** isSite says whether a body is a site document, as far as the screens first read it: its generation and its scene. */
function isSite(body: unknown): body is Site {
  if (typeof body !== 'object' || body === null) return false;
  const b = body as { gen?: unknown; scene?: unknown };
  return typeof b.gen === 'number' && typeof b.scene === 'object' && b.scene !== null;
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
  // The newest request's fate is every screen's of this page (HS review 1, M1; a browser tab has its own, R2-N1): on the way, not answered within SITE_BOUND_MS
  // (slow, and still taken if it answers later), failed, or answered. A request a newer one replaced is not cancelled:
  // the browser lets it finish, and its answer or failure changes nothing here, though a caller holding its promise
  // still has it (HouseStage's loads, whose own tokens keep it out of the picture).
  set({ phase: 'loading', failed: null, retrying: fresh && status.phase !== 'ready' });
  // The bound is the newest request's (bounded), and outlives a 409 (HS review 2, R2-M1): the server has reloaded past
  // what was asked for, and the screens wait for the newer generation, which the socket brings and useSite then asks
  // for. If it comes late or never, the bound still says slow and offers Try again, so nothing waits for ever.
  bounded = req;
  const slow = setTimeout(() => {
    if (bounded === req) set({ phase: 'slow', retrying: false });
  }, SITE_BOUND_MS);
  // Under Node (the unit tests), a request never answered does not keep the process alive for the bound.
  (slow as unknown as { unref?: () => void }).unref?.();
  req.promise = fetchSite(gen).then(
    (site) => {
      clearTimeout(slow);
      if (current === req) {
        bounded = null;
        set({ site, phase: 'ready', failed: null, retrying: false });
      }
      return site;
    },
    (err: unknown) => {
      if (current === req) {
        current = null;
        // A 409 is no failure: the server's newer generation asks again (useSite, on its topic). Its bound runs on.
        if (!(err instanceof GenChanged)) {
          clearTimeout(slow);
          bounded = null;
          set({ phase: 'failed', failed: err instanceof Error ? err.message : String(err), retrying: false });
        }
      } else clearTimeout(slow);
      throw err;
    },
  );
  current = req;
  asked = { gen, boot };
  return req.promise;
}

/** How long the site document may take before the screens waiting for it say so and offer to ask again (HS review 1, M1). */
export const SITE_BOUND_MS = 20_000;

/**
 * What every screen of this page knows of the site document (HS review 1, M1; another tab has its own: R2-N1): the newest one answered, and the newest request's
 * fate. loading: on the way (retrying: asked again by a person, from slow or failed); slow: not answered within
 * SITE_BOUND_MS; failed: answered with an error (failed says it); ready: answered.
 */
export interface SiteStatus {
  site: Site | null;
  phase: 'loading' | 'slow' | 'failed' | 'ready';
  failed: string | null;
  retrying: boolean;
}

let status: SiteStatus = { site: null, phase: 'loading', failed: null, retrying: false };
let asked: { gen: number | undefined; boot: string | undefined } = { gen: undefined, boot: undefined };
/** The request whose bound runs: the newest, until it is answered or fails (a 409 keeps it: R2-M1). */
let bounded: Request | null = null;
const listeners = new Set<() => void>();

function set(next: Partial<SiteStatus>): void {
  status = { ...status, ...next };
  for (const l of listeners) l();
}

/** siteStatus is the site document's status now (for useSyncExternalStore). */
export function siteStatus(): SiteStatus {
  return status;
}

/** onSiteStatus calls back at every change of the status; it returns the way to stop. */
export function onSiteStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * retrySite asks again for what the newest request asked for, as a new request, only while that one is slow or failed:
 * a retry on the way is not asked again until it is answered or reaches the bound (HS review 1, M2).
 */
export function retrySite(): void {
  if (status.phase !== 'slow' && status.phase !== 'failed') return;
  loadSite(asked.gen, asked.boot, true).catch(() => undefined);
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
