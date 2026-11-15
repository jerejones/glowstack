// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The show editor's Undo and Redo (FX4, T2 and T34; decision 35): what each
// says, from the server's offer for the show the editor was opened for
// (mine.editing.offers[root]), never from the list's newest step. An
// editor offers only steps of its root or of a show inside it.
//
//   - Nothing in scope: disabled, "Nothing to undo in {root}"; a Redo with
//     nothing to redo is not drawn (the studio's rule).
//   - A step of the show in view: "Undo: {text}".
//   - A step of another show (one inside the one in view, or the show
//     around it): "Undo in {name}: {text}", the spoken name in full, so it
//     cannot be read as being about this one.
//   - A step older than its show's last save: it says so.
//   - Refused by the engine (it would put a show inside itself; the cap):
//     offered, disabled, with the server's words and the show to open.
//
// The words of what a step did are the server's. On the button they are one
// line (FX4b, TB3): its verb, another show's name, the thing the step did
// something to, what was done to it (and a rename's new name), and a short
// mark when it is from before its show's last save. When the line must be
// cut, fitLabel cuts a name, in its middle: the other show's first, then the
// thing's, then a rename's new name. The verb, what was
// done and the mark are never cut, nor "Nothing to undo". The tip and the
// spoken name say them whole. Pure, so node --test runs it as a table
// (undo.test.ts).

import type { ShowEditOffer } from '../api/types.gen.ts';

export type UndoKind = 'undo' | 'redo';

/** A label's parts: only show and thing are ever cut, each in its middle. */
export interface UndoLabel {
  /** What leads: "Undo: ", "Undo in ", or the whole of "Nothing to undo". */
  lead: string;
  /** Another show's name, the one cut first; '' for the show in view. */
  show: string;
  /** ": " after another show's name, else ''. */
  sep: string;
  /** What the step did something to (a cue's, an act's, a show's name), cut after the show's. */
  thing: string;
  /** What was done to it, with the space before it ("moved", " taken out", " renamed "); the whole of words that name nothing. */
  action: string;
  /** What a rename named it, cut last; '' for any other step. */
  now: string;
  /** The short mark of a step from before its show's last save, or ''. */
  past: string;
}

/** labelText is a label's words, its names as given. */
export const labelText = (l: UndoLabel, show = l.show, thing = l.thing, now = l.now): string => l.lead + show + l.sep + thing + l.action + now + l.past;

// What the engine says a step did (uiapi/editundo.go, editWords): the thing's name, then what was done to it.
const ACTION = /^(.+?)( (?:changed: Brightness .+|taken out|moved|changed|added))$/;
const RENAMED = /^(.+?) renamed (.+)$/;

/** splitWords is the engine's words of a step as the thing, what was done to it, and a rename's new name; words that name nothing are all action. */
export function splitWords(text: string): { thing: string; action: string; now: string } {
  const r = RENAMED.exec(text);
  if (r) return { thing: r[1] as string, action: ' renamed ', now: r[2] as string };
  const m = ACTION.exec(text);
  return m ? { thing: m[1] as string, action: m[2] as string, now: '' } : { thing: '', action: text, now: '' };
}

/** The characters a cut name keeps, its ellipsis apart: first every name down to SOME, then, if it must, to KEEP. */
const SOME = 6;
const KEEP = 2;

/** middle is name cut in its middle to keep characters and an ellipsis; whole when it fits in keep. */
export function middle(name: string, keep: number): string {
  if (keep >= name.length) return name;
  return name.slice(0, Math.ceil(keep / 2)) + '…' + name.slice(name.length - Math.floor(keep / 2));
}

/** cutTo is name cut in its middle as little as fits, down to floor characters. */
function cutTo(name: string, fits: (n: string) => boolean, floor: number): string {
  if (name.length <= floor || fits(name)) return name;
  for (let keep = name.length - 1; keep > floor; keep--) if (fits(middle(name, keep))) return middle(name, keep);
  return middle(name, floor);
}

/**
 * fitLabel is a label's words in room px, measured by measure (FX4b, TB3): whole when they fit; else the other show's
 * name cut in its middle, then the thing's; never the verb, what was done, or the mark. What still does not fit is
 * the words with both names at their least (the button's own clip is the last resort).
 */
export function fitLabel(l: UndoLabel, room: number, measure: (s: string) => number): string {
  const fits = (show: string, thing: string, now: string) => measure(labelText(l, show, thing, now)) <= room;
  let show = l.show;
  let thing = l.thing;
  let now = l.now;
  // Two rounds: every name down to SOME characters in order (the other show's, the thing's, a rename's new name),
  // then, only if that does not fit, each further down to KEEP, in the same order.
  for (const floor of [SOME, KEEP]) {
    if (fits(show, thing, now)) break;
    show = cutTo(show, (s) => fits(s, thing, now), floor);
    if (!fits(show, thing, now)) thing = cutTo(thing, (t) => fits(show, t, now), floor);
    if (!fits(show, thing, now)) now = cutTo(now, (n) => fits(show, thing, n), floor);
  }
  return labelText(l, show, thing, now);
}

/**
 * shares is how room px is shared between labels that need needs px whole: each its need when all fit; else a label
 * needing no more than an even share has its need, and the rest goes to the other (FX4b, TB3: the pair's room is used
 * before a name is cut).
 */
export function shares(needs: readonly number[], room: number): number[] {
  const total = needs.reduce((a, b) => a + b, 0);
  if (total <= room || needs.length < 2) return needs.length < 2 ? needs.map(() => room) : [...needs];
  const even = room / needs.length;
  const small = needs.filter((n) => n <= even);
  const left = room - small.reduce((a, b) => a + b, 0);
  const big = needs.length - small.length;
  return needs.map((n) => (n <= even ? n : left / big));
}

export interface UndoControl {
  /** The button's words, and its spoken name. */
  words: string;
  /** The words in their parts, for fitting (FX4b, TB3): labelText(label) === words. */
  label: UndoLabel;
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
  nothingShort: (kind: UndoKind) => `Nothing to ${kind}`,
  here: (kind: UndoKind, text: string) => `${kind === 'undo' ? 'Undo' : 'Redo'}: ${text}`,
  inLead: 'In ',
  inTail: (text: string) => `: ${text}`,
  spokenIn: (kind: UndoKind, name: string, text: string) => `${kind === 'undo' ? 'Undo' : 'Redo'} in ${name}, not the show in view: ${text}`,
  pastSave: (words: string) => `${words}, from before its last save`,
  /** The visible mark of a step from before its show's last save (FX4b, TB3): short, never cut. */
  pastShort: ' · before save',
  inVerb: (kind: UndoKind) => `${kind === 'undo' ? 'Undo' : 'Redo'} in `,
  open: (name: string) => `Open ${name}`,
  /** The line said once an undo or redo has changed a show other than the one in view (the server's words). */
  openIt: 'Open it',
};

export function undoControl(kind: UndoKind, offer: ShowEditOffer | null | undefined, inView: string, rootName: string, nameOf: (show: string) => string, w = UNDO_WORDS): UndoControl {
  if (!offer) {
    // Seen: "Nothing to undo", whole at any width (FX4 review 2: the sweep's cut text); spoken, and on its tip, with
    // the show it is about.
    const nothing = w.nothing(kind, rootName);
    const short = w.nothingShort(kind);
    return { words: short, label: { lead: short, show: '', sep: '', thing: '', action: '', now: '', past: '' }, spoken: nothing, why: nothing, step: null, open: null };
  }
  const here = offer.show === inView;
  const { thing, action, now } = splitWords(offer.text);
  const label: UndoLabel = here ? { lead: w.here(kind, ''), show: '', sep: '', thing, action, now, past: '' } : { lead: w.inVerb(kind), show: offer.name, sep: ': ', thing, action, now, past: '' };
  let spoken = here ? w.here(kind, offer.text) : w.spokenIn(kind, offer.name, offer.text);
  if (offer.saved) {
    label.past = w.pastShort;
    spoken = w.pastSave(spoken);
  }
  const words = labelText(label);
  if (offer.refused) {
    const why = offer.refused.fix ? `${offer.refused.text} ${offer.refused.fix}` : offer.refused.text;
    const open = offer.refused.code === 'contains' && offer.refused.show ? { show: offer.refused.show, words: w.open(nameOf(offer.refused.show)) } : null;
    return { words, label, spoken, why, step: null, open };
  }
  return { words, label, spoken, why: null, step: offer.step, open: null };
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
