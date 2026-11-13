// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The router: history.pushState and popstate, and nothing else. The table
// is routes.ts; the path arithmetic is paths.ts (both tested in node).
//
// Every path is relative to the mount, which <base href> names. The server
// writes <base> as a relative path ("../../" at /v2/look/12/more), and a
// relative <base> would be read against whatever URL pushState sets next,
// so startRouter() pins it to the absolute mount once, at boot. After that
// every link, the API and the lazy chunks resolve the same way at /v2/,
// at a deep path and under a proxy's prefix.
//
// Each history entry made here carries its depth (`idx`) and where the
// page was scrolled. Depth 0 is the entry the app was opened at, so a
// sheet opened by a link closes with history.back() (the phone's Back does
// the same), and a sheet opened from a link someone shared closes to its
// parent instead of leaving the app.

import { useSyncExternalStore } from 'react';
import { relative, resolve, segments } from './paths.ts';

export interface Location {
  /** The path's segments inside the mount, each decoded. */
  parts: string[];
  /** The query string, with its "?", or "". */
  search: string;
  /** Path and query relative to the mount, as a link would name it. */
  path: string;
  /** How deep in this app's history the entry is: 0 is where the app was opened. */
  idx: number;
  /** Where the page was scrolled when this entry was left; 0 for a new one. */
  scroll: number;
  /** How the app got here. */
  how: 'load' | 'push' | 'replace' | 'pop';
}

type Entry = { idx: number; scroll: number };

let mount = '';
let loc: Location;
const listeners = new Set<() => void>();

function entry(): Entry {
  const e = (history.state as { glowstack?: Entry } | null)?.glowstack;
  return { idx: e?.idx ?? 0, scroll: e?.scroll ?? 0 };
}

function update(how: Location['how']) {
  const { idx, scroll } = entry();
  loc = { parts: segments(location.href, mount) ?? [], search: location.search, path: relative(location.href, mount) ?? '', idx, scroll, how };
  for (const fn of listeners) fn();
}

/** startRouter pins <base> to the mount and starts following history. It returns the mount's URL. */
export function startRouter(doc: Document): string {
  mount = new URL('./', doc.baseURI).href;
  doc.querySelector('base')?.setAttribute('href', mount);
  history.scrollRestoration = 'manual';
  if (!(history.state as { glowstack?: Entry } | null)?.glowstack) history.replaceState({ glowstack: { idx: 0, scroll: 0 } }, '');
  addEventListener('popstate', () => update('pop'));
  update('load');
  return mount;
}

/** hrefFor is the absolute URL of a path relative to the mount. */
export function hrefFor(to: string): string {
  return resolve(to, mount);
}

/**
 * navigate goes to a path relative to the mount ("looks", "place/a%2Fb").
 * Going where the app already is (a tap on the current tab) replaces the
 * entry, as a browser does for a link to the current page, so Back never
 * has to be pressed for nothing.
 */
export function navigate(to: string, opts: { replace?: boolean } = {}): void {
  const url = hrefFor(to);
  const here = new URL(location.href);
  here.hash = '';
  const replace = opts.replace || url === here.href;
  if (replace) {
    history.replaceState({ glowstack: { idx: loc.idx, scroll: 0 } }, '', url);
  } else {
    history.replaceState({ glowstack: { idx: loc.idx, scroll: scrollY } }, '');
    history.pushState({ glowstack: { idx: loc.idx + 1, scroll: 0 } }, '', url);
  }
  update(replace ? 'replace' : 'push');
}

/** closeTo closes a sheet or task screen: Back when this app opened it, else straight to its parent. */
export function closeTo(parent: string): void {
  if (loc.idx > 0) history.back();
  else navigate(parent, { replace: true });
}

/** currentLocation is where the app is now. */
export function currentLocation(): Location {
  return loc;
}

/** onLocation calls fn whenever the app moves, until the function it returns is called. */
export function onLocation(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** useLocation reads where the app is, and redraws when it moves. */
export function useLocation(): Location {
  return useSyncExternalStore(onLocation, currentLocation);
}
