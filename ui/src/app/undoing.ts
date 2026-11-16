// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The house's Undo and Redo at a desk, as rules (FX11): there is no control,
// only the keys (Ctrl Z; Ctrl Shift Z and Ctrl Y) and one line in the top
// bar that says what a key did (studio/StepLine.tsx). A key names the step
// the screen offers (decision 19), so the server undoes exactly it or
// refuses; when someone else changed what the step covers, the server asks
// first ("needs_confirm") and the question names the same step. A key that
// can do nothing says so: nothing to undo, nothing to redo, or a restart
// that took this screen's steps. The line stays until this screen's undo
// list next changes (lineStands), then goes.

import { NOT_SENT, type Outcome } from '../api/commands.ts';
import type { UndoState } from '../api/client.ts';
import { WORDS } from './tryWords.ts';

/** The words of one of the two keys: Undo, and Redo (decision 33), which asks first and is refused as Undo is, in its own words. */
export interface StepWords {
  /** The command a key sends. */
  command: 'undo' | 'redo';
  done: (what: string) => string;
  anyway: string;
  unconfirmed: string;
  /** What the key says when there is nothing for it. */
  none: string;
  /** The server's refusal that says the same. */
  nothing: string;
  /** What it says when the step named was no longer the newest when it arrived. */
  changed: string;
  /** The question's title when someone else changed it since. */
  askTitle: string;
}

export const UNDO_WORDS: StepWords = { command: 'undo', done: WORDS.undone, anyway: WORDS.undoAnyway, unconfirmed: WORDS.undoUnconfirmed, none: WORDS.nothingToUndo, nothing: 'nothing_to_undo', changed: WORDS.undoChanged, askTitle: WORDS.undoAskTitle };
export const REDO_WORDS: StepWords = { command: 'redo', done: WORDS.redone, anyway: WORDS.redoAnyway, unconfirmed: WORDS.redoUnconfirmed, none: WORDS.nothingToRedo, nothing: 'nothing_to_redo', changed: WORDS.redoChanged, askTitle: WORDS.redoAskTitle };

/** The step a key would name now, with its words in full (the line's once it is done), or null for none. */
export function offered(w: StepWords, u: UndoState): { step: string; full: string } | null {
  if (w.command === 'redo') return u.redo ? { step: u.redo.step, full: u.redo.full } : null;
  return u.step && u.label ? { step: u.step, full: u.full ?? u.label } : null;
}

/**
 * keyPress is what a key does now: send the step offered, or say why it cannot (the link's reason; a restart that
 * took the steps; nothing to undo or redo). Nothing at all while an earlier key's answer, or its question, is
 * still open: that one is said when it comes.
 */
export function keyPress(w: StepWords, u: UndoState, link: { live: boolean; reason: string | null }, busy: boolean): { send: string; full: string } | { say: string } | null {
  if (busy) return null;
  if (!link.live) return { say: link.reason ?? (NOT_SENT.kind === 'refused' ? NOT_SENT.text : '') };
  const o = offered(w, u);
  if (o) return { send: o.step, full: o.full };
  if (w.command === 'undo' && u.restarted) return { say: WORDS.restartedUndo };
  return { say: w.none };
}

/** undoCommand is what a key sends: the step offered at the key, confirmed or not; nothing when there is no step to name. */
export function undoCommand(step: string | null, confirm: boolean): { args: { step: string }; opts: { confirm?: true } } | null {
  if (!step) return null;
  return { args: { step }, opts: confirm ? { confirm: true } : {} };
}

/**
 * doneWords is what a done key says it did, in the label's full form (E-words): an undo, the step it took back as
 * the screen offered it at the key; a redo, the step the reply puts on the undo list, which is said as what the redo
 * did (F5a.12b), so an inexact redo says the values it applied, not the original command's. Where the reply has
 * none, what was offered.
 */
export function doneWords(w: StepWords, out: Outcome, pressed: string): string {
  if (w.command === 'redo' && out.kind === 'done' && out.reply.undo_full) return out.reply.undo_full;
  return pressed;
}

/** A question the server asked: its words, its confirm button's, and the step it is about. */
export interface Ask {
  text: string;
  fix: string;
  step: string;
}

/** answered is what an answer to the undo (or redo) of step leaves: the line's words, or the server's question. `pressed` is the step's words in full. */
export function answered(step: string, out: Outcome, pressed: string, w: StepWords = UNDO_WORDS): { say: string } | { ask: Ask } {
  if (out.kind === 'refused' && out.code === 'needs_confirm') return { ask: { text: out.text, fix: out.fix ?? w.anyway, step } };
  if (out.kind === 'refused' && out.code === 'changed') return { say: w.changed };
  if (out.kind === 'refused' && out.code === w.nothing) return { say: w.none };
  if (out.kind === 'refused') return { say: out.fix ? `${out.text} ${out.fix}` : out.text };
  if (out.kind === 'unconfirmed') return { say: w.unconfirmed };
  if (out.kind === 'restarted') return { say: WORDS.restartedUndo };
  return { say: w.done(doneWords(w, out, pressed)) };
}

/**
 * offerOf is this screen's undo list as the line knows it: its newest step and its newest redo entry, with their
 * words, and whether a restart took them. A line is said against one, and stands while it is the same (lineStands).
 */
export function offerOf(u: UndoState): string {
  return [u.step ?? '', u.full ?? '', u.redo?.step ?? '', u.redo?.full ?? '', u.restarted ? 'r' : ''].join('\n');
}

/**
 * offerOfReply is the list as a done command's reply says it left it, in offerOf's form (useUndo's fallbacks): the
 * action's own boundary. A line said for that action stands only while the screen's list is this one, so an answer
 * that arrives after this screen has changed again (its own next change already shown) says nothing (FX11 review 1, M1).
 */
export function offerOfReply(r: { undo: string | null; undo_step: string | null; undo_label?: string; undo_full?: string; redo?: string; redo_step?: string; redo_label?: string; redo_full?: string }): string {
  const label = r.undo === null ? null : (r.undo_label ?? r.undo);
  const full = label === null ? null : (r.undo_full ?? label);
  const redoLabel = r.redo_label ?? r.redo ?? null;
  const redo = r.redo_step && redoLabel ? { step: r.redo_step, full: r.redo_full ?? redoLabel } : null;
  return [r.undo_step ?? '', full ?? '', redo?.step ?? '', redo?.full ?? '', ''].join('\n');
}

/**
 * lineStands says whether a line said against the list `at` still stands with the list `now`: until this screen's
 * next change, which puts a new step on its list (or joins its newest and changes its words) and empties its redo
 * list. Another screen's change leaves this screen's list as it was, and the line with it.
 */
export function lineStands(at: string, now: string): boolean {
  return at === now;
}

/**
 * fitLabel shortens a line to `budget` characters, if it is longer, by cutting the middle of the names it holds (the
 * looks' and places' it is given in `names`), never the words between them: "Undone: Slow amber…the rain on Lantern
 * walk…cedar hedges changed: Brightness 70%" (FX1b, P4; E-words: a label has no fixed bound). The longest name shown
 * is cut first, a character at a time, so a look's name shortens to a place's length before the place is cut at
 * all. Each keeps at least 8 characters; a line whose names cannot shrink enough is shortened as far as they go, and
 * its box's own ellipsis does the rest.
 */
export function fitLabel(text: string, names: readonly string[], budget: number): string {
  if (text.length <= budget) return text;
  // Each name's first place in the text, longest names first, none overlapping one already taken.
  const found: { at: number; name: string; keep: number }[] = [];
  for (const name of [...new Set(names)].filter((n) => n.length > 8).sort((a, b) => b.length - a.length)) {
    const at = text.indexOf(name);
    if (at < 0 || found.some((f) => at < f.at + f.name.length && f.at < at + name.length)) continue;
    found.push({ at, name, keep: name.length });
  }
  // A cut name is shown as its kept characters and one "…".
  const shown = (f: { name: string; keep: number }) => (f.keep < f.name.length ? f.keep + 1 : f.keep);
  let over = text.length - budget;
  while (over > 0) {
    const longest = found.filter((f) => f.keep > 8).sort((a, b) => shown(b) - shown(a))[0];
    if (!longest) break;
    const before = shown(longest);
    longest.keep -= longest.keep === longest.name.length ? 2 : 1;
    over -= before - shown(longest);
  }
  let out = text;
  for (const f of [...found].sort((a, b) => b.at - a.at)) {
    if (f.keep >= f.name.length) continue;
    const head = Math.ceil(f.keep / 2);
    const short = `${f.name.slice(0, head).trimEnd()}…${f.name.slice(f.name.length - (f.keep - head)).trimStart()}`;
    out = out.slice(0, f.at) + short + out.slice(f.at + f.name.length);
  }
  return out;
}
