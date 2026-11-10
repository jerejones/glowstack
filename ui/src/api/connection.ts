// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Whether this screen is connected to Glowstack: the one fact the shells
// and LightsGate need before any screen has data.
//
// THE SEAM. The server owns all state and the client draws what it is sent
// (plan 3.2). That state arrives on the socket, which slice F3b builds,
// with the store that holds its topics (api/store.ts, useTopic). Until
// then, watchServer() below stands in for the socket: it asks the existing
// `server` endpoint, says "open" when it answers and "lost" when it does
// not, and retries 1 to 10 seconds apart. When the socket lands, it calls
// setConnection() from its open and close handlers instead, watchServer()
// is deleted, and nothing that reads the connection changes.

import { useSyncExternalStore } from 'react';
import type { ServerInfo } from './types.gen.ts';

export type Connection =
  | { state: 'connecting' }
  | { state: 'open'; server: ServerInfo }
  | { state: 'lost'; server: ServerInfo | null; since: number };

let current: Connection = { state: 'connecting' };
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

/** useConnection reads the connection in a component, and redraws it when it changes. */
export function useConnection(): Connection {
  return useSyncExternalStore(subscribeConnection, getConnection, getConnection);
}

/** retryDelay is how long to wait before try number `attempt` (0 first) after losing the server: 1, 2, 4, 8, then 10 seconds. */
export function retryDelay(attempt: number): number {
  return Math.min(1000 * 2 ** Math.max(0, attempt), 10_000);
}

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
      const res = await fetch(url, { signal: mine.signal, cache: 'no-store' });
      if (!res.ok) throw new Error(`server answered ${res.status}`);
      const server = (await res.json()) as ServerInfo;
      failures = 0;
      setConnection({ state: 'open', server });
      schedule(RECHECK_MS);
    } catch {
      if (mine.signal.aborted) return;
      const was = getConnection();
      if (was.state !== 'lost') {
        setConnection({ state: 'lost', server: was.state === 'open' ? was.server : null, since: Date.now() });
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
