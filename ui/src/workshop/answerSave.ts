// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The one way a save on Places or the Schedule is answered (FX5c review 1,
// M4): every one of the fourteen sends its command and hands it here. What
// it says is saveWords' (WR7); what is known is api/known.ts's: an answer,
// or for none, "Checking…" while the press stays busy (so Save is never a
// second add on a guess), then saved (the editor finishes, as when done) or
// not saved (what is still here, and Save sends it again). Nothing is sent
// again by itself.
//
// What a save says, and whether its press is busy, is kept here by what is
// saved (its key: "timed:<id>", "place:<id>", …), not in the control: a
// row or an editor remounted meanwhile (the tree's lists after another
// hand's write, a page drawn again after its link came back or Glowstack
// restarted: review 1, N1) reads it again. The next press of that key, or
// the control's own clear, lets it go.

import { useCallback, useSyncExternalStore } from 'react';
import { followSave } from '../api/client.ts';
import type { Sent } from '../api/commands.ts';
import { idOf, type Known } from '../api/known.ts';
import { saveWords, type SaveAction } from './saveWords.ts';

/** What a key's save is: which press is busy (null for none) and its words (null for nothing). */
export interface SaveState {
  busy: string | null;
  words: string | null;
}

const IDLE: SaveState = { busy: null, words: null };
const states = new Map<string, SaveState>();
const listeners = new Set<() => void>();
/** Each key's newest save: an older one's answer arriving after it says nothing. */
const newest = new Map<string, number>();
let count = 0;

function put(key: string, s: SaveState) {
  if (s.busy === null && s.words === null) states.delete(key);
  else states.set(key, s);
  for (const fn of listeners) fn();
}

export type Done = Extract<Known, { kind: 'done' } | { kind: 'saved' }>;

/**
 * answerSave follows a sent save of key: busy (press names which, for a form with several) until it is answered or
 * known; its words; and done, once it was done (answered done, or found saved).
 */
export function answerSave(key: string, action: SaveAction, sent: Sent, done?: (k: Done) => void, press = 'save'): void {
  const mine = ++count;
  newest.set(key, mine);
  put(key, { busy: press, words: null });
  followSave(sent, (k) => {
    if (newest.get(key) !== mine) return;
    if (k.kind === 'checking') {
      put(key, { busy: press, words: saveWords(action, k) });
      return;
    }
    const words = saveWords(action, k);
    put(key, { busy: null, words });
    if (!words && (k.kind === 'done' || k.kind === 'saved')) done?.(k);
  });
}

/** useSaveAnswer is what key's save is now, and a way to let its words go (a Cancel, a new start). */
export function useSaveAnswer(key: string): SaveState & { clear: () => void } {
  const s = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => states.get(key) ?? IDLE,
  );
  const clear = useCallback(() => {
    const now = states.get(key);
    if (now?.words && !now.busy) put(key, IDLE);
  }, [key]);
  return { ...s, clear };
}

/** savedId is the id a done save made or changed: from its answer, or from the write the server listed. */
export function savedId(k: Done, kind: 'timed' | 'group'): string | null {
  return k.kind === 'done' ? (k.reply.ids?.[0] ?? null) : idOf(k.things, kind);
}
