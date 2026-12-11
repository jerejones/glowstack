// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a save on Travel paths says when it is not done (FX6c, WT4, WT31,
// WT33), in the form saveWords.ts has for Places and the Schedule: what was
// not done, or is not known, by name; what Glowstack has now (the name read
// from the published list when the line is drawn, never a guess); what is
// still in the form, and that Save sends it again; for a press with no form
// (Duplicate, Delete, Restore, a move in the list), Try again. A refused save
// changed nothing (decision 25). A save with no answer is checked against
// the server's list of writes (api/known.ts): found, it was done and nothing
// is said; not found, it is not known, and stays so. Pure (pathWords.test.ts).

import type { Known } from '../../api/client.ts';

/** Every save on Travel paths, by what the person was doing. */
export type PathAction =
  | 'rename' | 'duplicate' | 'delete' | 'restore' | 'save' | 'save.new' | 'discard' | 'order.up' | 'order.down' | 'handle';

/** The names a line speaks of: the path's name as Glowstack has it now, and what was typed (a rename, a new path's name). */
export interface PathNames {
  saved: string;
  typed?: string | undefined;
}

/** tryAgain says whether a save's line offers Try again: the presses with no form to press again. */
export const tryAgain = (action: PathAction): boolean =>
  action === 'duplicate' || action === 'delete' || action === 'restore' || action === 'order.up' || action === 'order.down';

/** settled says whether what is known of a save is final: not still being checked. */
export const settled = (k: Known): boolean => k.kind !== 'checking';

const q = (name: string | undefined) => `“${name ?? ''}”`;
const RESTARTED = 'Glowstack restarted before it answered, so it isn’t known';

interface Words {
  /** Refused: what was not done. */
  not: (n: PathNames) => string;
  /** Not answered: what is not known. */
  unknown: (n: PathNames) => string;
  /** What Glowstack has now, and where the page shows it. */
  has: (n: PathNames) => string;
  /** What is still in the form, and how it is sent again; or, for a press with no form, what Try again does. */
  again: (n: PathNames) => string;
}

const WORDS: Readonly<Record<PathAction, Words>> = {
  rename: {
    not: () => 'It was not renamed',
    unknown: () => 'We couldn’t confirm it was renamed',
    has: (n) => `Glowstack has it as ${q(n.saved)}`,
    again: (n) => `${q(n.typed)} is not confirmed: it is still in the field, and Save sends it again`,
  },
  duplicate: {
    not: (n) => `${q(n.saved)} was not copied`,
    unknown: (n) => `We couldn’t confirm ${q(n.saved)} was copied`,
    has: () => 'The list shows the copy if one was made',
    again: () => 'if there is none, Try again makes it',
  },
  delete: {
    not: (n) => `${q(n.saved)} was not deleted`,
    unknown: (n) => `We couldn’t confirm ${q(n.saved)} was deleted`,
    has: () => 'The list shows it while Glowstack has it',
    again: () => 'Try again deletes it',
  },
  restore: {
    not: (n) => `${q(n.saved)} was not put back to its original`,
    unknown: (n) => `We couldn’t confirm ${q(n.saved)} was put back to its original`,
    has: () => '“Changed here” shows on its row while Glowstack has it changed',
    again: () => 'Try again puts it back',
  },
  save: {
    not: (n) => `The move of ${q(n.saved)} was not saved`,
    unknown: (n) => `We couldn’t confirm the move of ${q(n.saved)} was saved`,
    has: () => 'Once saved, “Moved, not saved” goes from its row',
    again: () => 'the move is still here, on this screen only, and Save sends it again',
  },
  'save.new': {
    not: (n) => `${q(n.typed)} was not saved as a new path`,
    unknown: (n) => `We couldn’t confirm ${q(n.typed)} was saved as a new path`,
    has: () => 'The list shows it if it was',
    again: () => 'if it is not there, Save as a new path sends it again',
  },
  discard: {
    not: () => 'The move was not discarded',
    unknown: () => 'We couldn’t confirm the move was discarded',
    has: () => 'Once it is, “Moved, not saved” goes from its row',
    again: () => 'while it is there, Discard throws the move away',
  },
  'order.up': {
    not: (n) => `${q(n.saved)} was not moved up`,
    unknown: (n) => `We couldn’t confirm ${q(n.saved)} was moved up`,
    has: () => 'The list shows the order Glowstack has',
    again: () => 'Try again moves it',
  },
  'order.down': {
    not: (n) => `${q(n.saved)} was not moved down`,
    unknown: (n) => `We couldn’t confirm ${q(n.saved)} was moved down`,
    has: () => 'The list shows the order Glowstack has',
    again: () => 'Try again moves it',
  },
  handle: {
    not: () => 'The move was not kept',
    unknown: () => 'We couldn’t confirm the move reached Glowstack',
    has: () => 'The handle shows where this screen last heard it is',
    again: () => 'move it again to send it',
  },
};

const sentence = (s: string) => (s ? `${s[0]!.toUpperCase()}${s.slice(1)}${/[.…]$/.test(s) ? '' : '.'}` : '');

/**
 * pathWords is what a save on Travel paths says, or null when it is done. A rename not known whose typed name is the
 * one Glowstack has now says only that (it is renamed, by whichever hand): nothing is left to send.
 */
export function pathWords(action: PathAction, out: Known, names: PathNames): string | null {
  const w = WORDS[action];
  switch (out.kind) {
    case 'done':
    case 'saved':
      return null;
    case 'refused':
      return [`${w.not(names)}: ${out.text}`, out.fix, w.again(names)].filter((x): x is string => !!x).map(sentence).join(' ');
    case 'checking':
      return `${w.unknown(names)}. Checking…`;
    case 'unconfirmed':
    case 'not_known':
      if (action === 'rename' && names.typed !== undefined && names.typed.trim() === names.saved) return `Glowstack has it as ${q(names.saved)}, the name you typed.`;
      return [w.unknown(names), w.has(names), w.again(names)].map(sentence).join(' ');
    case 'restarted':
      return [`${RESTARTED} whether ${lower(w.unknown(names))}`, w.has(names), w.again(names)].map(sentence).join(' ');
  }
}

/** "We couldn’t confirm X was copied" as the rest of a sentence: "X was copied". */
function lower(unknown: string): string {
  return unknown.replace(/^We couldn’t confirm /, '');
}
