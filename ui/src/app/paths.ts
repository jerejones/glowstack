// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Paths inside the mount, as the router reads and writes them. Pure: no
// window, no React, so node --test runs it.
//
// A path is a list of segments, each decoded on its own. So an id with a
// slash in it travels as one segment ("place/a%2Fb" is ["place", "a/b"]),
// and a malformed escape never throws: that segment stays as written, and
// no route has a segment like it.

/**
 * segments is where an absolute URL is inside the mount, as decoded
 * segments: [] at the mount itself, ["look", "12", "more"] at
 * /v2/look/12/more. Empty segments (a trailing or doubled slash) are
 * dropped. A URL outside the mount is null.
 */
export function segments(href: string, mount: string): string[] | null {
  const page = new URL(href).pathname;
  let root = new URL(mount).pathname;
  if (!root.endsWith('/')) root += '/';
  if (page !== root.slice(0, -1) && !page.startsWith(root)) return null;
  return page
    .slice(root.length)
    .split('/')
    .filter((s) => s !== '')
    .map(decodeSegment);
}

/** decodeSegment decodes one segment; a malformed escape is kept as written. */
export function decodeSegment(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** join writes segments back as a path relative to the mount: ["place", "a/b"] is "place/a%2Fb". */
export function join(parts: readonly string[]): string {
  return parts.map((p) => encodeURIComponent(p)).join('/');
}

/**
 * resolve turns a path relative to the mount ("looks?for=porch", "" for
 * the mount itself) into an absolute URL. A leading slash means the
 * mount, never the host, so nothing can leave a proxy's prefix.
 */
export function resolve(to: string, mount: string): string {
  return new URL(to.replace(/^\/+/, ''), mount).href;
}

/** relative is the inverse of resolve for a URL inside the mount: its path and query, without a leading slash. */
export function relative(href: string, mount: string): string | null {
  const parts = segments(href, mount);
  if (parts === null) return null;
  return join(parts) + new URL(href).search;
}
