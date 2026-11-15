// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the editor's status region says of a change to the timeline made from
// the keyboard (FX4b, TB22): a cue moved, added, taken out, or put back by Undo
// or Redo; the cue, its start and its row. Said once for a step, so once for a
// held key's repeats (the editor says it when no key is held). Pure, so node
// --test runs it as a table (said.test.ts).

import { clockText } from './timeline.ts';

/** A cue where it is: its key, its name, its start and its row's name. */
export interface CueSpot {
  key: string;
  name: string;
  at: number;
  row: string;
}

export type Change = { kind: 'added' | 'moved'; cue: CueSpot } | { kind: 'removed'; cue: CueSpot };

/** changesOf is what changed between two drawings of the cues: added, taken out, moved (start or row). */
export function changesOf(before: readonly CueSpot[], after: readonly CueSpot[]): Change[] {
  const was = new Map(before.map((c) => [c.key, c]));
  const now = new Map(after.map((c) => [c.key, c]));
  const out: Change[] = [];
  for (const c of after) {
    const b = was.get(c.key);
    if (!b) out.push({ kind: 'added', cue: c });
    else if (Math.abs(b.at - c.at) > 0.01 || b.row !== c.row) out.push({ kind: 'moved', cue: c });
  }
  for (const c of before) if (!now.has(c.key)) out.push({ kind: 'removed', cue: c });
  return out;
}

export const SAID_WORDS = {
  added: (name: string, at: string, row: string) => `${name} added at ${at}, on ${row}.`,
  moved: (name: string, at: string, row: string) => `${name} moved to ${at}, on ${row}.`,
  removed: (name: string, at: string, row: string) => `${name} taken out, from ${at} on ${row}.`,
  undone: 'Undone: ',
  redone: 'Redone: ',
  more: (n: number) => ` And ${n} more ${n === 1 ? 'change' : 'changes'}.`,
};

/** saidOf is the words for a step's changes, made by a key (by), or by Undo or Redo: the first change, and how many more. */
export function saidOf(changes: readonly Change[], by: 'key' | 'undo' | 'redo', w = SAID_WORDS): string {
  const first = changes[0];
  if (!first) return '';
  const at = clockText(first.cue.at, first.cue.at % 1 !== 0);
  const what = first.kind === 'removed' ? w.removed(first.cue.name, at, first.cue.row) : first.kind === 'added' ? w.added(first.cue.name, at, first.cue.row) : w.moved(first.cue.name, at, first.cue.row);
  const lead = by === 'undo' ? w.undone : by === 'redo' ? w.redone : '';
  return lead + what + (changes.length > 1 ? w.more(changes.length - 1) : '');
}
