// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Whether this screen is connected to Glowstack: the one fact the shells
// and LightsGate need before any screen has data (decision F4a.6).
//
// It comes from the socket's store (api/store.ts): the socket (api/socket.ts)
// says connecting, open or lost there, and nothing else in the client
// does. Everything the shells read about it goes through useLink() below;
// LightsGate and the reconnecting bar call nothing else. While the link is
// lost, LightsGate disables every control that changes the lights, so a
// change is never queued or sent late, and nothing is sent when the link
// comes back.

import { useSyncExternalStore } from 'react';
import { store as appStore, type Snapshot, type Store } from './store.ts';

/** What the shells know about the connection: the one shape they read. */
export interface Link {
  /**
   * open: controls may change the lights. connecting: not yet, or the page
   * has no answer to a ping sent since its last uncertainty (nothing may be sent).
   * lost: the reconnecting bar is up.
   */
  kind: 'connecting' | 'open' | 'lost';
  /** The time of day it was lost (ms since the Unix epoch, for display), or null. */
  since: number | null;
  /** The server's own words when it is serving as many screens as it can, or null. */
  tooMany: string | null;
  /** Whether this page has ever had the house's state: only then is "how the house looked at" true. */
  seen: boolean;
}

/**
 * linkOf reads the link from a store snapshot. The same link is the same
 * object, so a reader redraws only when the link changes, not on every
 * state message.
 */
export function linkOf(snap: Snapshot, last: Link): Link {
  const s = snap.status;
  const next: Link = {
    kind: s.kind === 'lost' ? 'lost' : s.kind === 'open' ? 'open' : 'connecting',
    since: s.kind === 'lost' ? s.since : null,
    tooMany: s.kind === 'lost' ? (s.tooMany ?? null) : null,
    seen: snap.epoch > 0,
  };
  return next.kind === last.kind && next.since === last.since && next.tooMany === last.tooMany && next.seen === last.seen ? last : next;
}

const CONNECTING: Link = { kind: 'connecting', since: null, tooMany: null, seen: false };

/** linkReader returns a getLink for a store that keeps its last answer. */
export function linkReader(store: Store): () => Link {
  let last: Link = CONNECTING;
  return () => (last = linkOf(store.getSnapshot(), last));
}

const getLink = linkReader(appStore);

/** useLink is the one way the shells read the connection (see the top of this file). */
export function useLink(): Link {
  return useSyncExternalStore(appStore.subscribe, getLink, getLink);
}
