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
//
// And it belongs to the draft that made it (review 2, S1 and B4): each save
// carries its draft's token (the draft's id, kept across its edits; for a
// press with no draft, the page visit's), and a form shows a save's words
// and its busy press only while it holds that draft. A new draft starts
// with none; a draft closed, saved or left takes its words with it. A save
// still in flight is not forgotten (it is still that save), but its words
// are never put on another draft.
//
// For a save that makes a new thing left not known (saveWords' makes), the
// state says so (closeOnly): its form offers only to close (B3).

import { useCallback, useSyncExternalStore } from 'react';
import { followSave } from '../api/client.ts';
import type { Sent } from '../api/commands.ts';
import { idOf, type Known } from '../api/known.ts';
import { makes, notKnown, saveWords, type SaveAction } from './saveWords.ts';

/** What a key's save is: which press is busy (null for none), its words (null for nothing), and its draft's token. */
export interface SaveState {
  busy: string | null;
  words: string | null;
  token: string;
  /** It makes a new thing and is not known: its form offers only to close (B3). */
  closeOnly: boolean;
}

const IDLE: SaveState = { busy: null, words: null, token: '', closeOnly: false };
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
export function answerSave(key: string, action: SaveAction, sent: Sent, token: string, done?: (k: Done) => void, press = 'save'): void {
  const mine = ++count;
  newest.set(key, mine);
  put(key, { busy: press, words: null, token, closeOnly: false });
  followSave(sent, (k) => {
    if (newest.get(key) !== mine) return;
    if (k.kind === 'checking') {
      put(key, { busy: press, words: saveWords(action, k), token, closeOnly: false });
      return;
    }
    const words = saveWords(action, k);
    put(key, { busy: null, words, token, closeOnly: makes(action) && notKnown(k) });
    if (!words && (k.kind === 'done' || k.kind === 'saved')) done?.(k);
  });
}

let drafts = 0;
/** newDraft is a new draft's token: kept across the draft's edits, new for each draft begun. */
export function newDraft(): string {
  drafts += 1;
  return `draft-${drafts}`;
}

/**
 * useSaveAnswer is what key's save is now, for a form holding the drafts tokens names (its draft's, and the page
 * visit's for its presses with no draft): idle for a save of any other draft. clear lets its words go (a Cancel).
 */
export function useSaveAnswer(key: string, tokens: readonly (string | null | undefined)[]): SaveState & { clear: () => void } {
  const s = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => states.get(key) ?? IDLE,
  );
  const mine = s !== IDLE && tokens.includes(s.token);
  const clear = useCallback(() => {
    const now = states.get(key);
    if (now?.words && !now.busy) put(key, IDLE);
  }, [key]);
  return { ...(mine ? s : IDLE), clear };
}

/** savedId is the id a done save made or changed: from its answer, or from the write the server listed. */
export function savedId(k: Done, kind: 'timed' | 'group'): string | null {
  return k.kind === 'done' ? (k.reply.ids?.[0] ?? null) : idOf(k.things, kind);
}
