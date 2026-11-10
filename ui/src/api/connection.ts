// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Whether this screen is connected to Glowstack: the one fact the shells
// and LightsGate need before any screen has data.
//
// THE SEAM. The server owns all state and the client draws what it is sent
// (plan 3.2). That state arrives on the socket, which slice F3b builds,
// with the store that holds its topics and its connection status
// (api/store.ts): the store is where the connection will come from.
//
// Everything the shells read about the connection goes through one
// function, useLink() below: connecting, open or lost, and since when.
// LightsGate and the reconnecting bar call nothing else. When the socket
// lands, useLink() is rewritten over the store's status (keeping `since`
// from the moment the status turned lost), watchServer() and the little
// store in this file are deleted, and no reader changes.
//
// Until then watchServer() stands in for the socket: it asks the existing
// `server` endpoint, says "open" when it answers and "lost" when it does
// not or takes longer than ASK_LIMIT_MS, and retries 1 to 10 seconds
// apart.

import { useSyncExternalStore } from 'react';
import type { ServerInfo } from './types.gen.ts';

export type Connection =
  | { kind: 'connecting' }
  | { kind: 'open'; server: ServerInfo }
  | { kind: 'lost'; server: ServerInfo | null; since: number };

let current: Connection = { kind: 'connecting' };
const listeners = new Set<() => void>();

export function getConnection(): Connection {
  return current;
}

/** setConnection replaces the connection and tells every reader. */
export function setConnection(next: Connection): void {
  current = next;
  for (const fn of listeners) fn();
}

export function subscribeConnection(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** What the shells know about the connection: the one shape they read. */
export interface Link {
  kind: 'connecting' | 'open' | 'lost';
  /** When it was lost (ms since the epoch), or null. */
  since: number | null;
}

function toLink(c: Connection): Link {
  return { kind: c.kind, since: c.kind === 'lost' ? c.since : null };
}

let lastLink: Link = toLink(current);
export function getLink(): Link {
  const next = toLink(current);
  if (next.kind !== lastLink.kind || next.since !== lastLink.since) lastLink = next;
  return lastLink;
}

/** useLink is the one way the shells read the connection (see the top of this file). */
export function useLink(): Link {
  return useSyncExternalStore(subscribeConnection, getLink, getLink);
}

/** retryDelay is how long to wait before try number `attempt` (0 first) after losing the server: 1, 2, 4, 8, then 10 seconds. */
export function retryDelay(attempt: number): number {
  return Math.min(1000 * 2 ** Math.max(0, attempt), 10_000);
}

/** How long one ask may take before the server counts as gone: a host that stops answering without refusing. */
export const ASK_LIMIT_MS = 5_000;

/** While connected, how often the stand-in asks again, so a server that went away is noticed. */
export const RECHECK_MS = 10_000;

/**
 * watchServer is the stand-in for the socket (see the top of this file).
 * It asks `server` at `url` now, then every RECHECK_MS while connected and
 * on retryDelay's schedule while not, pauses while the page is hidden,
 * and asks at once when the page comes back or the browser goes online.
 * It returns a function that stops it.
 */
export function watchServer(url: string): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let stopped = false;
  let inflight: AbortController | null = null;

  const schedule = (ms: number) => {
    clearTimeout(timer);
    if (!stopped && document.visibilityState !== 'hidden') timer = setTimeout(ask, ms);
  };

  async function ask() {
    clearTimeout(timer);
    inflight?.abort();
    const mine = (inflight = new AbortController());
    try {
      const res = await fetch(url, { signal: AbortSignal.any([mine.signal, AbortSignal.timeout(ASK_LIMIT_MS)]), cache: 'no-store' });
      if (!res.ok) throw new Error(`server answered ${res.status}`);
      const server = (await res.json()) as ServerInfo;
      failures = 0;
      setConnection({ kind: 'open', server });
      schedule(RECHECK_MS);
    } catch {
      if (mine.signal.aborted) return;
      const was = getConnection();
      if (was.kind !== 'lost') {
        setConnection({ kind: 'lost', server: was.kind === 'open' ? was.server : null, since: Date.now() });
      }
      schedule(retryDelay(failures++));
    }
  }

  const wake = () => {
    if (document.visibilityState !== 'hidden') void ask();
    else clearTimeout(timer);
  };
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('online', wake);
  void ask();

  return () => {
    stopped = true;
    clearTimeout(timer);
    inflight?.abort();
    document.removeEventListener('visibilitychange', wake);
    window.removeEventListener('online', wake);
  };
}
