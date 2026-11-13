// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a settings screen sends of a look's changes (useLookEdit.ts), pure
// so node --test runs it on a clock of its own:
//
//   - one sender per setting (settings sent together, See-through's blend
//     and opacity, are one), each paced to under 30 a second while a
//     control is dragged (paced.ts); the end of a gesture goes at once, in
//     place of any value held back;
//   - an end that repeats the value its gesture just gave is not sent
//     again (a second copy could land after an undo); the memory of it
//     lasts until the gesture ends, by any route, so the same value given
//     by a later gesture is sent (WP5 review 3, M1);
//   - a gesture abandoned ('cancel') sends nothing more: its memory and
//     any value held back are dropped;
//   - leaving with a gesture's value held sends it as the screen goes,
//     never later (review 1, M7).

import { paced, type Paced, type PacedOptions } from '../../api/paced.ts';
import type { Phase } from '../../kit/gesture.ts';

export type Values = Record<string, unknown>;

export interface LookSender {
  /** A step (false), the end of a gesture (true), or its abandonment ('cancel'). */
  set(values: Values, phase: Phase): void;
  /** The screen goes: what is held is sent now, and nothing later. */
  leave(): void;
}

/** createLookSender sends through `send(key, values)`, one sender for each key (the settings' names, sorted, joined by +). */
export function createLookSender(send: (key: string, values: Values) => void, pace: PacedOptions = {}): LookSender {
  const senders = new Map<string, Paced<Values>>();
  // The value the gesture in progress last gave each sender, to know an end that repeats it.
  const given = new Map<string, string>();
  return {
    set(values, phase) {
      const key = Object.keys(values).sort().join('+');
      if (phase === 'cancel') {
        given.delete(key);
        senders.get(key)?.stop();
        return;
      }
      let s = senders.get(key);
      if (!s) {
        s = paced((v: Values) => send(key, v), pace);
        senders.set(key, s);
      }
      const json = JSON.stringify(values);
      if (phase) {
        const repeat = given.get(key) === json;
        given.delete(key);
        if (repeat) s.flush();
        else s(values, true);
        return;
      }
      given.set(key, json);
      s(values, false);
    },
    leave() {
      for (const s of senders.values()) s.flush();
      senders.clear();
      given.clear();
    },
  };
}
