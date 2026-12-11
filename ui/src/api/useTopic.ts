// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// React's view of the store: a component reads a topic, or the
// connection's status, and draws again when it changes.

import { useSyncExternalStore } from 'react';
import type { Topics, WorkshopTopics } from './model.ts';
import { store as appStore, type Snapshot, type Store } from './store.ts';

/** useWorkshopTopic reads a Workshop topic; undefined until it arrives. */
export function useWorkshopTopic<K extends keyof WorkshopTopics>(name: K, store: Store = appStore): WorkshopTopics[K] {
  return useSyncExternalStore(store.subscribe, () => store.getSnapshot().topics[name]);
}

/** useTopic is the latest copy of one topic; undefined until the first arrives. */
export function useTopic<K extends keyof Topics>(name: K, store: Store = appStore): Topics[K] {
  return useSyncExternalStore(store.subscribe, () => store.getSnapshot().topics[name]);
}

/** useConnection is the connection's status and the socket's identity. */
export function useConnection(store: Store = appStore): Snapshot {
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}
