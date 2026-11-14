// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Tonight's Undo (UndoButton.tsx), as rules: what a press sends, what each
// answer leaves on the button, and what its line says. The press names the
// step the button's words describe (decision 19), so the server undoes
// exactly it or refuses with "changed"; then the line says "That
// changed." at once, and "Here is what it is now" only once the screen
// shows another step, never over the step pressed. When someone else
// changed what the step covers, the server asks first ("needs_confirm"),
// and the confirmation names the same step.

import type { Outcome } from '../api/commands.ts';
import { WORDS } from './tryWords.ts';

/** What the button holds between presses: the last answer's line, a "changed" refusal's step, a question. */
export interface Undoing {
  error: string | null;
  /** The step a "changed" refusal named: its words wait for another step to arrive. */
  changed: string | null;
  /** The server asks first: its words, its button's, and the step it is about. */
  ask: { text: string; fix: string; step: string } | null;
  /** An undo just done: what it took back, said until `until` (the screen's clock, ms) before the next is offered (FX1, D14). */
  done?: { text: string; short?: string; until: number } | null;
}

/** IDLE is a button with nothing to say: before a press, and the moment one goes. */
export const IDLE: Undoing = { error: null, changed: null, ask: null };

/** How long "Undone: …" is said before the next older step is offered: long enough to read, and to keep a second tap from undoing a second thing. */
export const UNDONE_MS = 4000;

/** undone is what a done undo leaves: its words, until UNDONE_MS from now. */
export function undone(text: string, now: number, short?: string): Undoing {
  return { ...IDLE, done: { text, ...(short && short !== text ? { short } : {}), until: now + UNDONE_MS } };
}

/**
 * The words of one of the two buttons: Undo, and the desk's Redo (decision 33), which asks first, is refused and is
 * said done as Undo is, in its own words.
 */
export interface StepWords {
  /** The command a press sends. */
  command: 'undo' | 'redo';
  what: (what: string) => string;
  done: (what: string) => string;
  anyway: string;
  unconfirmed: string;
  /** The refusal that says there is nothing left: the button goes away, so it says nothing. */
  nothing: string;
}

export const UNDO_WORDS: StepWords = { command: 'undo', what: WORDS.undoWhat, done: WORDS.undone, anyway: WORDS.undoAnyway, unconfirmed: WORDS.undoUnconfirmed, nothing: 'nothing_to_undo' };
export const REDO_WORDS: StepWords = { command: 'redo', what: WORDS.redoWhat, done: WORDS.redone, anyway: WORDS.redoAnyway, unconfirmed: WORDS.redoUnconfirmed, nothing: 'nothing_to_redo' };

/** undoneText is "Undone: {what}" (or "Redone: …") while a done press is still being said at now, else null; a press then does nothing. */
export function undoneText(u: Undoing, now: number, w: StepWords = UNDO_WORDS): string | null {
  return u.done && now < u.done.until ? w.done(u.done.text) : null;
}

/** undoneShort is undoneText's shorter form (the label without where), or null when there is none (FX1b: the phone's row). */
export function undoneShort(u: Undoing, now: number, w: StepWords = UNDO_WORDS): string | null {
  return u.done?.short && now < u.done.until ? w.done(u.done.short) : null;
}

/**
 * doneWords is what a done press says it did, in the label's full form (E-words): an undo, the step it took back
 * as the button showed it at the press; a redo, the step the reply puts on the undo list, which is said as what the
 * redo did (F5a.12b), so an inexact redo says the values it applied, not the original command's. Where the reply
 * has none, what the button said.
 */
export function doneWords(w: StepWords, out: Outcome, pressed: string): string {
  if (w.command === 'redo' && out.kind === 'done' && out.reply.undo_full) return out.reply.undo_full;
  return pressed;
}

/** undoCommand is what a press sends: the step shown at the press, confirmed or not; nothing when there is no step to name. */
export function undoCommand(step: string | null, confirm: boolean): { args: { step: string }; opts: { confirm?: true } } | null {
  if (!step) return null;
  return { args: { step }, opts: confirm ? { confirm: true } : {} };
}

/** answered is what an answer to the undo (or redo) of step leaves on the button; `text` is what it is said to have done (doneWords), and now the screen's clock. */
/** short, when given, is the same words without where: the phone's row says it when the full form cannot fit (FX1b). */
export function answered(step: string, out: Outcome, text = '', now = 0, w: StepWords = UNDO_WORDS, short?: string): Undoing {
  if (out.kind === 'refused' && out.code === 'needs_confirm') return { ...IDLE, ask: { text: out.text, fix: out.fix ?? w.anyway, step } };
  if (out.kind === 'refused' && out.code === 'changed') return { ...IDLE, changed: step };
  if (out.kind === 'refused' && out.code !== w.nothing) return { ...IDLE, error: out.fix ? `${out.text} ${out.fix}` : out.text };
  if (out.kind === 'unconfirmed') return { ...IDLE, error: w.unconfirmed };
  return out.kind === 'done' && text ? undone(text, now, short) : IDLE;
}

/** undoLine is the line under the button, given the step the screen shows now. */
export function undoLine(u: Undoing, shown: string | null): string | null {
  if (u.changed !== null) return shown !== u.changed ? WORDS.changedNow : WORDS.changed;
  return u.error;
}

/**
 * fitLabel shortens an Undo, Undone or Redo label to `budget` characters,
 * if it is longer, by cutting the middle of the names it holds (the
 * looks' and places' it is given in `names`), never the words between
 * them: "Undone: Slow amber…the rain on Lantern walk…cedar hedges changed:
 * Brightness 70%" (FX1b, P4; E-words: a label has no fixed bound). The
 * longest name shown is cut first, a character at a time, so a look's
 * name shortens to a place's length before the place is cut at all. Each
 * keeps at least 8 characters; a label whose names cannot shrink enough
 * is shortened as far as they go, and wraps.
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
