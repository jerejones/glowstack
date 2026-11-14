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
  done?: { text: string; until: number } | null;
}

/** IDLE is a button with nothing to say: before a press, and the moment one goes. */
export const IDLE: Undoing = { error: null, changed: null, ask: null };

/** How long "Undone: …" is said before the next older step is offered: long enough to read, and to keep a second tap from undoing a second thing. */
export const UNDONE_MS = 4000;

/** undone is what a done undo leaves: its words, until UNDONE_MS from now. */
export function undone(text: string, now: number): Undoing {
  return { ...IDLE, done: { text, until: now + UNDONE_MS } };
}

/** undoneText is "Undone: {what}" while a done undo is still being said at now, else null; a press then does nothing. */
export function undoneText(u: Undoing, now: number): string | null {
  return u.done && now < u.done.until ? WORDS.undone(u.done.text) : null;
}

/** undoCommand is what a press sends: the step shown at the press, confirmed or not; nothing when there is no step to name. */
export function undoCommand(step: string | null, confirm: boolean): { args: { step: string }; opts: { confirm?: true } } | null {
  if (!step) return null;
  return { args: { step }, opts: confirm ? { confirm: true } : {} };
}

/** answered is what an answer to the undo of step leaves on the button; `text` is what the button said it would undo, and now the screen's clock. */
export function answered(step: string, out: Outcome, text = '', now = 0): Undoing {
  if (out.kind === 'refused' && out.code === 'needs_confirm') return { ...IDLE, ask: { text: out.text, fix: out.fix ?? WORDS.undoAnyway, step } };
  if (out.kind === 'refused' && out.code === 'changed') return { ...IDLE, changed: step };
  if (out.kind === 'refused' && out.code !== 'nothing_to_undo' && out.code !== 'nothing_to_redo') return { ...IDLE, error: out.fix ? `${out.text} ${out.fix}` : out.text };
  if (out.kind === 'unconfirmed') return { ...IDLE, error: WORDS.undoUnconfirmed };
  return out.kind === 'done' && text ? undone(text, now) : IDLE;
}

/** undoLine is the line under the button, given the step the screen shows now. */
export function undoLine(u: Undoing, shown: string | null): string | null {
  if (u.changed !== null) return shown !== u.changed ? WORDS.changedNow : WORDS.changed;
  return u.error;
}

/**
 * fitLabel shortens an Undo or Redo label to `budget` characters, if it is
 * longer, by cutting the middle of the longest look name it holds (one of
 * `names`), never the place or the action: "Undo: Put Slow amber…the rain
 * on Far west fence back as it was" (FX1b, P4). A label with no known name,
 * or whose name cannot shrink enough (it keeps at least 8 characters), is
 * shortened only as far as it can and wraps to its row's two lines.
 */
export function fitLabel(text: string, names: readonly string[], budget: number): string {
  if (text.length <= budget) return text;
  const name = [...names].filter((n) => n.length > 8 && text.includes(n)).sort((a, b) => b.length - a.length)[0];
  if (!name) return text;
  const keep = Math.max(8, name.length - (text.length - budget) - 1);
  if (keep >= name.length) return text;
  const head = Math.ceil(keep / 2);
  const short = `${name.slice(0, head).trimEnd()}…${name.slice(name.length - (keep - head)).trimStart()}`;
  return text.replace(name, short);
}
