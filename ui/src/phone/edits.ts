// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The changes to a try-on's sentence that have been sent and not yet
// settled, by part (look, place, time, brightness), and the last one's
// answer when it was not done. The trying-on screen and the list of places
// share them, so Put on knows whether the server's try-on is yet the
// sentence shown: it waits while any change is unsettled.
//
// The sentence shows the server's try-on. A part being changed shows the
// person's value only while its change is unsettled (the brightness being
// dragged); once settled it is the server's again, with the answer beside
// it when it was a refusal or no answer at all.

import { useSyncExternalStore } from 'react';
import type { Outcome } from '../api/commands.ts';
import { WORDS } from '../words.ts';

export type Part = 'look' | 'place' | 'time' | 'bright' | 'leave';

interface PartState {
  pending: number;
  error: string | null;
}

let parts: Record<string, PartState> = {};
const listeners = new Set<() => void>();
const emit = () => {
  parts = { ...parts };
  for (const fn of listeners) fn();
};

/** says is what a part shows after an answer that was not done; null when it was. */
export function says(out: Outcome): string | null {
  switch (out.kind) {
    case 'done':
      return null;
    case 'refused':
      return out.fix ? `${out.text} ${out.fix}` : out.text;
    case 'unconfirmed':
      return WORDS.editUnconfirmed;
    case 'restarted':
      return WORDS.restartedPending;
  }
}

/** track counts a settled change of a part while it is unsettled, and keeps its answer. */
export function track(part: Part, outcome: Promise<Outcome>): Promise<Outcome> {
  const was = parts[part] ?? { pending: 0, error: null };
  parts[part] = { pending: was.pending + 1, error: null };
  emit();
  return outcome.then((out) => {
    const now = parts[part] ?? { pending: 1, error: null };
    parts[part] = { pending: Math.max(0, now.pending - 1), error: says(out) };
    emit();
    return out;
  });
}

/** clearEdits forgets the answers (a new try-on). */
export function clearEdits(): void {
  for (const k of Object.keys(parts)) parts[k] = { pending: parts[k]?.pending ?? 0, error: null };
  emit();
}

export interface Edits {
  /** Any change to the sentence unsettled. */
  pending: boolean;
  busy(part: Part): boolean;
  error(part: Part): string | null;
}

export function useEdits(): Edits {
  const p = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => parts,
  );
  return {
    pending: Object.entries(p).some(([k, s]) => k !== 'leave' && s.pending > 0),
    busy: (part) => (p[part]?.pending ?? 0) > 0,
    error: (part) => p[part]?.error ?? null,
  };
}
