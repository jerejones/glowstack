// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The lines under the presses of Travel paths (FX6c, WT4 and WT31): what is known of each save, kept by where its line
// is drawn (its place: "row:<id>", "panel:<id>", "rename:<id>", "gone:<id>"), not in the control, so a row or a panel
// drawn again reads it again. What is known is api/known.ts's (followSave): an answer; for none, checking, then found
// saved or not known. What a line says is pathWords', drawn with the path's name as Glowstack has it then.
//
// A line goes (WT31): when the same save is done, when any other save on the page is done, or when the path it speaks
// of is no longer the one shown (shown). Each place's newest save: an older one's answer arriving after it says
// nothing. Nothing here sends anything by itself; Try again is the press it was given.

import { followSave } from '../../api/client.ts';
import type { Sent } from '../../api/commands.ts';
import type { Known } from '../../api/known.ts';
import { settled, type PathAction } from './pathWords.ts';

export interface PathLine {
  /** The path the save was about. */
  path: string;
  /** Its name at the press, for the words if the list no longer holds it. */
  name: string;
  action: PathAction;
  known: Known;
  /** What was typed, for its words (a rename's name, a new path's). */
  typed?: string | undefined;
  /** For a press with no form: the same press again. */
  retry?: (() => void) | undefined;
}

const lines = new Map<string, PathLine>();
const listeners = new Set<() => void>();
const newest = new Map<string, number>();
let count = 0;
let doneCount = 0;

function told() {
  for (const fn of listeners) fn();
}

/** What a save's follower is told when it ends: done (answered done, or its write found), or what is known instead. */
export type Ended = (k: Known, done: boolean) => void;

export const pathLines = {
  /**
   * follow follows a sent save whose line is drawn at place: being checked while there is no answer, then its line, or
   * none when it was done. Done, every line on the page goes. ended is told once, when what is known is settled.
   */
  follow(place: string, line: Omit<PathLine, 'known'>, sent: Sent, ended?: Ended): void {
    const mine = ++count;
    newest.set(place, mine);
    lines.delete(place);
    told();
    followSave(sent, (k) => {
      const latest = newest.get(place) === mine;
      const done = k.kind === 'done' || k.kind === 'saved';
      if (done) {
        doneCount += 1;
        lines.clear();
        told();
      } else if (latest) {
        lines.set(place, { ...line, known: k });
        told();
      }
      if (settled(k)) ended?.(k, done);
    });
  },
  get: (place: string): PathLine | null => lines.get(place) ?? null,
  /** shown: the page now shows this path (or none): every line about another goes. */
  shown(path: string | null): void {
    let changed = false;
    for (const [place, l] of lines) {
      if (l.path !== path && settled(l.known)) {
        lines.delete(place);
        changed = true;
      }
    }
    if (changed) told();
  },
  /** clear lets one place's line go (its form cancelled, a question asked again). */
  clear(place: string): void {
    if (lines.delete(place)) told();
  },
  /** How many saves on the page were done: for a read, that a completion was taken. */
  done: () => doneCount,
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};
