// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What this screen has sent about its try-on and not yet resolved, by
// part (look, place, time, brightness, the raise, leaving), and the last
// answer of each when it was not done. Kept outside any one screen, so
// every route reads the same: the trying-on screen, the list of places,
// the time sheet, Looks, and a link that arrives at /try (app/lock.ts).
//
// A change is resolved when its answer is settled (api/settle.ts). A lost
// answer leaves the sentence showing what the server has said so far; if
// the change lands later, the try-on's version moves and a Put on naming
// the version on screen is refused as "changed" (decision 19), so nothing
// the screen did not show can go on.

import { useSyncExternalStore } from 'react';
import type { Outcome } from '../api/commands.ts';
import { WORDS } from './tryWords.ts';

/**
 * A part of the try-on: a part of one sentence, named with its item
 * (partOf: "place:3"), or one of the whole try-on's ('raise', 'leave',
 * 'add', 'drop:3', and the desk's 'settings').
 */
export type Part = string;

/** The parts of one sentence. */
export type SentencePart = 'look' | 'place' | 'time' | 'bright' | 'settings';

/** partOf names a part of one sentence: its kind and its item. */
export const partOf = (kind: SentencePart, item: string): Part => `${kind}:${item}`;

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

/** refusedText formats a refused command outcome as one sentence (text plus optional fix). */
export function refusedText(out: Extract<Outcome, { kind: 'refused' }>): string {
  return out.fix ? `${out.text} ${out.fix}` : out.text;
}

/** outcomeText formats any non-done command outcome using caller-supplied unconfirmed/restarted wording; null when done. */
export function outcomeText(out: Outcome, unconfirmed: string, restarted: string = WORDS.restartedPending): string | null {
  switch (out.kind) {
    case 'done':
      return null;
    case 'refused':
      return refusedText(out);
    case 'unconfirmed':
      return unconfirmed;
    case 'restarted':
      return restarted;
  }
}

/** says is what a part shows after an answer that was not done; null when it was. */
export function says(out: Outcome): string | null {
  return outcomeText(out, WORDS.editUnconfirmed);
}

/** track counts a change of a part until it is resolved, keeps its answer, and resolves with it. */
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

/** refuse says at a part that a change was not sent, and why (the try-on is locked). */
export function refuse(part: Part, why: string): void {
  parts[part] = { pending: parts[part]?.pending ?? 0, error: why };
  emit();
}

/** clearEdits forgets the answers (a new try-on). */
export function clearEdits(): void {
  for (const k of Object.keys(parts)) parts[k] = { pending: parts[k]?.pending ?? 0, error: null };
  emit();
}

/** pendingParts lists the parts with something unresolved. */
export function pendingParts(): Part[] {
  return (Object.keys(parts) as Part[]).filter((k) => (parts[k]?.pending ?? 0) > 0);
}

export function subscribeEdits(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** editOf is a part's state now, outside React: whether a change is unresolved, and the last answer's line. */
export function editOf(part: Part): { busy: boolean; error: string | null } {
  return { busy: (parts[part]?.pending ?? 0) > 0, error: parts[part]?.error ?? null };
}

/**
 * putOnHeld says why Put on waits, or null when it may be pressed: while
 * any change to the sentence is unsettled (the edits pending), or the
 * sentence is locked (lock: a Put on unanswered), never while Put on is
 * itself busy (putting or checking: it says so in its own words). It
 * takes the edits whole, as useEdits gives them, not a field picked at
 * the call: a change still pending held Put on back only through the
 * argument TryOn passed, and a browser case alone saw it dropped.
 */
export function putOnHeld(busy: boolean, edits: Pick<Edits, 'pending'>, lock: string | null): string | null {
  if (busy || (!edits.pending && !lock)) return null;
  return lock ?? WORDS.waitForChange;
}

/**
 * saveTravelHeld is why Save this travel waits, or null (D6; WP11 review 3, M2): it commits the travel shown, so,
 * as Put on and the phone's Save, it waits while a change of the try-on is unanswered or the try-on is locked; and,
 * since a drag's released value may still wait in the panel's sender behind an unanswered step (not yet sent, so
 * not pending), while that sender is not idle. Nothing is queued to save later: the person presses again.
 */
export function saveTravelHeld(edits: Pick<Edits, 'pending'>, idle: boolean, lock: string | null): string | null {
  if (lock) return lock;
  return edits.pending || !idle ? WORDS.waitForChange : null;
}

export interface Edits {
  /** Any change to the try-on unresolved. */
  pending: boolean;
  busy(part: Part): boolean;
  error(part: Part): string | null;
}

export function useEdits(): Edits {
  const p = useSyncExternalStore(subscribeEdits, () => parts);
  return {
    pending: Object.values(p).some((s) => s.pending > 0),
    busy: (part) => (p[part]?.pending ?? 0) > 0,
    error: (part) => p[part]?.error ?? null,
  };
}
