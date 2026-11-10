// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Where the API is. The server writes the relative path from the page's
// mount to the API into <meta name="glowstack-api">, and <base href> points
// back at the mount, so resolving against document.baseURI works at /v2/,
// at a deep path and behind a proxy under any prefix. Nothing in the client
// builds an absolute path by hand.

/** The meta tag's content when the page has none (the default mount). */
export const DEFAULT_API = '../api/ui/v1/';

/**
 * apiBase resolves the API's root URL from the meta tag's content and the
 * document's base URI. It always ends in a slash.
 */
export function apiBase(meta: string | null | undefined, baseURI: string): string {
  const root = new URL(meta || DEFAULT_API, baseURI);
  root.search = '';
  root.hash = '';
  if (!root.pathname.endsWith('/')) root.pathname += '/';
  return root.href;
}

/** apiURL is the URL of one API path, such as "server", under apiBase. */
export function apiURL(base: string, path: string): string {
  return new URL(path.replace(/^\/+/, ''), base).href;
}

/** pageAPIBase reads the API root from the current document. */
export function pageAPIBase(doc: Document): string {
  const meta = doc.querySelector('meta[name="glowstack-api"]')?.getAttribute('content');
  return apiBase(meta, doc.baseURI);
}

/**
 * pagePath is where the page is inside its mount, without a leading slash:
 * "" at the mount itself, "kit" at /v2/kit. Until the router (slice F4a)
 * it picks between the scaffold and the token specimen.
 */
export function pagePath(href: string, baseURI: string): string {
  const page = new URL(href).pathname;
  const mount = new URL(baseURI).pathname;
  if (!page.startsWith(mount)) return '';
  const rest = page.slice(mount.length);
  try {
    return decodeURIComponent(rest).replace(/\/+$/, '');
  } catch {
    return rest.replace(/\/+$/, ''); // a malformed escape: no page has that name
  }
}
