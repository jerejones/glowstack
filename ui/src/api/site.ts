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

let pending: Promise<Site> | null = null;
let have: Site | null = null;
/** The boot of the server the document came from, once a caller has said it. */
let haveBoot: string | null = null;

const base = () => pageAPIBase(document);

async function fetchSite(): Promise<Site> {
  const res = await fetch(apiURL(base(), 'site'));
  if (!res.ok) throw new Error(`The server answered ${res.status}.`);
  return (await res.json()) as Site;
}

/**
 * loadSite fetches the site document once; a failure is forgotten so the
 * next caller asks again. With gen, a document of another generation is
 * fetched again; with boot (the server topic's), so is one from a server
 * that has since restarted. The first boot given is taken as the kept
 * document's own when its generation matches: it was fetched from the
 * server that is answering now.
 */
export function loadSite(gen?: number, boot?: string): Promise<Site> {
  if (have && pending) {
    const otherGen = gen !== undefined && have.gen !== gen;
    const otherBoot = boot !== undefined && haveBoot !== null && haveBoot !== boot;
    if (otherGen || otherBoot) {
      pending = null;
      have = null;
    } else if (boot !== undefined && haveBoot === null) haveBoot = boot;
  }
  if (!pending) haveBoot = boot ?? null;
  pending ??= fetchSite().then(
    (s) => {
      have = s;
      return s;
    },
    (err: unknown) => {
      pending = null;
      throw err;
    },
  );
  return pending;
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
