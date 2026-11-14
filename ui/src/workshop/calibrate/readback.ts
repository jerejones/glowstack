// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// One source for every Calibrate screen (FX3b review 2, M1). The session a
// screen shows is the calibration topic's, or, when a save's answer did not
// come and the session was read from the server to learn what it holds, that
// read's, while it is newer than the topic's (by rev, on the same socket):
// never over a newer one. The read's answer is offered here; every screen and
// every save's outcome reads calNow, so the alert and each control agree.
//
// waiting counts the saves whose outcome is not known yet. While one is, the
// controls that would act on the session as it was are shown as waiting.

import { useSyncExternalStore } from 'react';
import { apiURL, pageAPIBase } from '../../api/base.ts';
import { store } from '../../api/store.ts';
import type { Session } from './cal.ts';

/** READ_MS bounds a read of the session: past it the read is given up (aborted), and the outcome stays not known. */
export const READ_MS = 4000;

let back: { s: Session; epoch: number } | null = null;
let waiting = 0;
const listeners = new Set<() => void>();
const tell = () => {
  for (const fn of [...listeners]) fn();
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** newest is the session to show: the topic's, or the read's when it is newer on the same socket. */
function newest(t: Session | null, b: typeof back, epoch: number): Session | null {
  if (!b || b.epoch !== epoch) return t;
  if (!t || b.s.rev > t.rev) return b.s;
  return t;
}

/** calNow is the session every Calibrate screen shows now. */
export function calNow(): Session | null {
  const snap = store.getSnapshot();
  return newest(snap.topics.calibration?.session ?? null, back, snap.epoch);
}

/** offer takes a session read from the server; it is kept only while it is newer than what is shown. */
export function offer(s: Session): void {
  const now = calNow();
  if (now && s.rev <= now.rev) return;
  back = { s, epoch: store.getSnapshot().epoch };
  tell();
}

/** wait marks one save's outcome not known; the function it returns marks it known (once). */
export function wait(): () => void {
  waiting += 1;
  tell();
  let done = false;
  return () => {
    if (done) return;
    done = true;
    waiting -= 1;
    tell();
  };
}

/** useBack is the read's session while it is the one shown, else null (a screen's hook reads it beside the topic). */
export function useBack(): { s: Session; epoch: number } | null {
  return useSyncExternalStore(subscribe, () => back);
}

/** useWaiting: some save's outcome is not known yet. */
export function useWaiting(): boolean {
  return useSyncExternalStore(subscribe, () => waiting > 0);
}

/** shown is the session a screen shows, from the topic it holds and the read (useBack). */
export function shown(t: Session | null, b: { s: Session; epoch: number } | null): Session | null {
  return newest(t, b, store.getSnapshot().epoch);
}

/**
 * readSession reads the session as the server holds it now (the old API's GET /api/v1/calibration), bounded by
 * READ_MS and aborted with signal: null when it cannot (no answer in time, the link, an answer that is not one).
 */
export async function readSession(signal?: AbortSignal): Promise<Session | null> {
  const abort = new AbortController();
  const stop = () => abort.abort();
  signal?.addEventListener('abort', stop);
  const timer = setTimeout(stop, READ_MS);
  try {
    const res = await fetch(apiURL(pageAPIBase(document), '../../v1/calibration'), { cache: 'no-store', signal: abort.signal });
    return res.ok ? ((await res.json()) as Session) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

/** reset forgets the read and the waits (tests). */
export function reset(): void {
  back = null;
  waiting = 0;
  tell();
}
