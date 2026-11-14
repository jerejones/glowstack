// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Workshop's topics (health), watched only while a screen that shows
// one is open (decision E5.1: the server sends them only to a screen whose
// watch names them, and reads health once a second only while one does).
// A screen wants a topic for as long as it is mounted; the socket's watch
// is the default topics plus every topic wanted now. When the last screen
// that wanted one closes, the store forgets it, so a later visit never
// shows its old figures as now. Pure apart from what it is given, so node
// --test runs it (topics.test.ts).

import { ALL_TOPICS } from './socket.ts';
import type { AllTopics } from './store.ts';
import type { WorkshopTopics } from './types.gen.ts';

export type WorkshopTopic = keyof WorkshopTopics;

export interface TopicWants {
  /** want asks for a topic until the returned function is called (once; a second call does nothing). */
  want(name: WorkshopTopic): () => void;
  /** The topics wanted now, in the order first asked. */
  names(): WorkshopTopic[];
}

/**
 * createTopicWants keeps who wants which Workshop topic. changed is told
 * when the set wanted changes; gone when a topic is no longer wanted by
 * anyone (after changed).
 */
export function createTopicWants(changed: () => void, gone: (name: WorkshopTopic) => void): TopicWants {
  const counts = new Map<WorkshopTopic, number>();
  return {
    want(name) {
      const n = counts.get(name) ?? 0;
      counts.set(name, n + 1);
      if (n === 0) changed();
      let done = false;
      return () => {
        if (done) return;
        done = true;
        const left = (counts.get(name) ?? 1) - 1;
        if (left > 0) {
          counts.set(name, left);
          return;
        }
        counts.delete(name);
        changed();
        gone(name);
      };
    },
    names: () => [...counts.keys()],
  };
}

/** topicsFor is the watch's topics: null (the defaults) when nothing more is wanted, else the defaults and those. */
export function topicsFor(extra: readonly WorkshopTopic[]): (keyof AllTopics)[] | null {
  return extra.length === 0 ? null : [...ALL_TOPICS, ...extra];
}
