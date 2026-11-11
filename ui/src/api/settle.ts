// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A command's answer, settled: what a screen may show as its result.
//
// A reply that says "done" is not yet what is on: the change is pending
// until the store holds the state at the reply's version (plan 3.2,
// "Pending"). settle waits for that, so a screen that shows a result, or
// moves on because of one, shows the server's state, never the reply
// alone. Whatever happened since (someone else changed it again) is in
// that state too, and is what the screen then shows.
//
// A refusal, no answer, and a restart are settled as they come. A server
// that restarted after answering has a new boot, and its first state is
// the truth: settle ends there too, as done.
//
// Pure apart from the store it is given, so node --test runs it.

import type { Outcome, Sent } from './commands.ts';
import type { Store } from './store.ts';

/** settle resolves with the outcome once a done command's effect is in the store's state. */
export function settle(store: Store, outcome: Promise<Outcome>): Promise<Outcome> {
  const bootAtSend = store.getSnapshot().topics.server?.boot;
  return outcome.then(
    (out) =>
      new Promise<Outcome>((resolve) => {
        if (out.kind !== 'done') {
          resolve(out);
          return;
        }
        const holds = () => {
          const s = store.getSnapshot();
          return s.v >= out.reply.v || (bootAtSend !== undefined && s.topics.server?.boot !== undefined && s.topics.server.boot !== bootAtSend);
        };
        if (holds()) {
          resolve(out);
          return;
        }
        const off = store.subscribe(() => {
          if (!holds()) return;
          off();
          resolve(out);
        });
      }),
  );
}

/** settled is a sent command whose outcome is settled. */
export function settled(store: Store, sent: Sent): Sent {
  return { id: sent.id, outcome: settle(store, sent.outcome) };
}
