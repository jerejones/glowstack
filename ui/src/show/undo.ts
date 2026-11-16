// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The show editor's Undo and Redo (FX4, T2 and T34; decision 35; FX11):
// what a key can do, from the server's offer for the show the editor was
// opened for (mine.editing.offers[root]), never from the list's newest
// step, and what the top bar's line says it did. An editor offers only
// steps of its root or of a show inside it. There is no control: a key
// with nothing in scope says "Nothing to undo in {root}"; one the engine
// refuses (it would put a show inside itself; the cap) says the server's
// words. The words of what a step did are the server's; a step that
// changed a show other than the one in view says which. Pure, so node
// --test runs it as a table (undo.test.ts).

import type { ShowEditOffer } from '../api/types.gen.ts';

export type UndoKind = 'undo' | 'redo';

export const UNDO_WORDS = {
  nothing: (kind: UndoKind, root: string) => `Nothing to ${kind} in ${root}`,
};

/** What a key can do now: the step it names, or why it cannot, in words for the line. */
export interface UndoOffer {
  why: string | null;
  step: string | null;
}

export function undoControl(kind: UndoKind, offer: ShowEditOffer | null | undefined, rootName: string, w = UNDO_WORDS): UndoOffer {
  if (!offer) return { why: w.nothing(kind, rootName), step: null };
  if (offer.refused) return { why: offer.refused.fix ? `${offer.refused.text} ${offer.refused.fix}` : offer.refused.text, step: null };
  return { why: null, step: offer.step };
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
