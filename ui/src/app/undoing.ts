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
}

/** IDLE is a button with nothing to say: before a press, and the moment one goes. */
export const IDLE: Undoing = { error: null, changed: null, ask: null };

/** undoCommand is what a press sends: the step shown at the press, confirmed or not; nothing when there is no step to name. */
export function undoCommand(step: string | null, confirm: boolean): { args: { step: string }; opts: { confirm?: true } } | null {
  if (!step) return null;
  return { args: { step }, opts: confirm ? { confirm: true } : {} };
}

/** answered is what an answer to the undo of step leaves on the button. */
export function answered(step: string, out: Outcome): Undoing {
  if (out.kind === 'refused' && out.code === 'needs_confirm') return { ...IDLE, ask: { text: out.text, fix: out.fix ?? WORDS.undoAnyway, step } };
  if (out.kind === 'refused' && out.code === 'changed') return { ...IDLE, changed: step };
  if (out.kind === 'refused' && out.code !== 'nothing_to_undo') return { ...IDLE, error: out.fix ? `${out.text} ${out.fix}` : out.text };
  if (out.kind === 'unconfirmed') return { ...IDLE, error: WORDS.undoUnconfirmed };
  return IDLE;
}

/** undoLine is the line under the button, given the step the screen shows now. */
export function undoLine(u: Undoing, shown: string | null): string | null {
  if (u.changed !== null) return shown !== u.changed ? WORDS.changedNow : WORDS.changed;
  return u.error;
}
