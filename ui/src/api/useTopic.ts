// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// React's view of the store: a component reads a topic, or the
// connection's status, and draws again when it changes.

import { useEffect, useSyncExternalStore } from 'react';
import { store as appStore, type Snapshot, type Store } from './store.ts';
import type { TopicWants, WorkshopTopic } from './topics.ts';
import type { Holds } from './calibrating.ts';
import type { Topics, WorkshopTopics } from './types.gen.ts';

let wants: TopicWants | null = null;
let calHolds: Holds | null = null;

/** provideCalibrating gives useCalibrating the app's record of whether the screen shows Calibrate (main.tsx). */
export function provideCalibrating(h: Holds): void {
  calHolds = h;
}

/** useCalibrating says, while the component is mounted, that this screen shows Calibrate (api/calibrating.ts). */
export function useCalibrating(): void {
  useEffect(() => calHolds?.hold(), []);
}

/** provideTopicWants gives the hooks the app's record of wanted topics (main.tsx). */
export function provideTopicWants(w: TopicWants): void {
  wants = w;
}

/** workshopTopics: what the screens want now, for the socket's watch. */
export const workshopTopics = { names: (): WorkshopTopic[] => wants?.names() ?? [] };

/**
 * useWorkshopTopic watches a Workshop topic while the component is
 * mounted and reads it; undefined until it arrives (and after the link was
 * lost and a new socket has not sent it yet).
 */
export function useWorkshopTopic<K extends WorkshopTopic>(name: K, store: Store = appStore): WorkshopTopics[K] {
  useEffect(() => wants?.want(name), [name]);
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
