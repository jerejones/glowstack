// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The show editor's Undo and Redo (FX4, T2 and T34; decision 35): what each
// says, from the server's offer for the show the editor was opened for
// (mine.editing.offers[root]), never from the list's newest step. An
// editor offers only steps of its root or of a show inside it.
//
//   - Nothing in scope: disabled, "Nothing to undo in {root}".
//   - A step of the show in view: "Undo: {text}".
//   - A step of another show (one inside the one in view, or the show
//     around it): "In {name}: {text}", the spoken name in full, so it
//     cannot be read as being about this one.
//   - A step older than its show's last save: it says so.
//   - Refused by the engine (it would put a show inside itself; the cap):
//     offered, disabled, with the server's words and the show to open.
//
// The words of what a step did are the server's, shown whole. Pure, so
// node --test runs it as a table (undo.test.ts).

import type { ShowEditOffer } from '../api/types.gen.ts';

export type UndoKind = 'undo' | 'redo';

export interface UndoControl {
  /** The button's words, and its spoken name. */
  words: string;
  spoken: string;
  /** Why it cannot be pressed, or null. */
  why: string | null;
  /** The step a press names, or null. */
  step: string | null;
  /** A show to open, named by a refusal (contains), with the words to offer it. */
  open: { show: string; words: string } | null;
}

export const UNDO_WORDS = {
  undo: 'Undo',
  redo: 'Redo',
  nothing: (kind: UndoKind, root: string) => `Nothing to ${kind} in ${root}`,
  here: (kind: UndoKind, text: string) => `${kind === 'undo' ? 'Undo' : 'Redo'}: ${text}`,
  inShow: (name: string, text: string) => `In ${name}: ${text}`,
  spokenIn: (kind: UndoKind, name: string, text: string) => `${kind === 'undo' ? 'Undo' : 'Redo'} in ${name}, not the show in view: ${text}`,
  pastSave: (words: string) => `${words}, from before its last save`,
  open: (name: string) => `Open ${name}`,
  /** The line said once an undo or redo has changed a show other than the one in view (the server's words). */
  openIt: 'Open it',
};

export function undoControl(kind: UndoKind, offer: ShowEditOffer | null | undefined, inView: string, rootName: string, nameOf: (show: string) => string, w = UNDO_WORDS): UndoControl {
  if (!offer) return { words: w[kind], spoken: w.nothing(kind, rootName), why: w.nothing(kind, rootName), step: null, open: null };
  const here = offer.show === inView;
  let words = here ? w.here(kind, offer.text) : w.inShow(offer.name, offer.text);
  let spoken = here ? words : w.spokenIn(kind, offer.name, offer.text);
  if (offer.saved) {
    words = w.pastSave(words);
    spoken = w.pastSave(spoken);
  }
  if (offer.refused) {
    const why = offer.refused.fix ? `${offer.refused.text} ${offer.refused.fix}` : offer.refused.text;
    const open = offer.refused.code === 'contains' && offer.refused.show ? { show: offer.refused.show, words: w.open(nameOf(offer.refused.show)) } : null;
    return { words, spoken, why, step: null, open };
  }
  return { words, spoken, why: null, step: offer.step, open: null };
}

/**
 * doneElsewhere is the line said once an undo or redo changed a show other than the one in view (FX4, T2): the
 * server's words, with that show's name when they do not already say it (the server names a show only when it is not
 * the one the editor was opened for; the line names it whenever it is not the one in view).
 */
export function doneElsewhere(kind: UndoKind, said: string, name: string): string {
  if (/^(Undone|Redone) in /.test(said)) return said;
  const what = said.replace(/^(Undone|Redone): /, '');
  return `${kind === 'undo' ? 'Undone' : 'Redone'} in ${name}: ${what}`;
}
