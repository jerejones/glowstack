// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What this screen deleted, and which paths it has seen saved (FX5a, WR6).
// An address whose path is not saved has three causes, and the page says
// the one that is true, from what this screen itself did: this screen
// deleted it; another screen did (this screen saw it saved); or no saved
// path is at the address (this screen never saw one there). The store lives
// as long as the page does: it is this screen's, never another's.

/** Why the path an address names is not saved. */
export type GoneWhy = 'here' | 'elsewhere' | 'never';

/** goneWhy decides which of the three it is: deleted here wins; then seen saved here (so deleted elsewhere); else never. */
export function goneWhy(deletedHere: boolean, seenSaved: boolean): GoneWhy {
  if (deletedHere) return 'here';
  return seenSaved ? 'elsewhere' : 'never';
}

/** Where Undo is, named for the owner (the top bar at a desk, where Travel paths is). */
export const UNDO_WHERE = 'Undo, at the top of the page, brings it back.';

/**
 * goneSays is what the panel for a path that is not saved says, by why (WR6): its heading, the line that says what
 * happened, and where Undo is (null when no Undo of this screen's or another's brings a path back). With a move of the
 * path this screen has not saved, the move's offer follows (review 1, M4), and the heading is the move's name.
 */
export function goneSays(why: GoneWhy, name: string | null, moved: boolean): { title: string; line: string; undo: string | null } {
  switch (why) {
    case 'here':
      return { title: name ?? 'Deleted', line: `You deleted ${name ?? 'this path'} on this screen.`, undo: moved ? null : UNDO_WHERE };
    case 'elsewhere':
      return { title: name ?? 'Deleted', line: 'This path was deleted on another screen.', undo: moved ? null : 'Undo on the screen that deleted it brings it back.' };
    case 'never':
      return { title: name ?? 'Not saved', line: moved ? 'This path was deleted on another screen.' : 'No saved path is at this address.', undo: null };
  }
}

/** deletedWords is the line above the panel after a delete made here: which path, and where Undo is. */
export function deletedWords(name: string): string {
  return `${name} deleted. ${UNDO_WHERE}`;
}

/** The last delete made here: the path, its name, the path the page moved to, and the list as it was after (null until read). */
export interface LastDelete {
  id: string;
  name: string;
  to: string | null;
  after: string | null;
}

let listeners: (() => void)[] = [];
const here = new Map<string, string>();
const seen = new Set<string>();
let last: LastDelete | null = null;
const tell = () => {
  for (const f of listeners) f();
};

/** deleted is the page's store of what this screen deleted and saw. */
export const deleted = {
  subscribe(f: () => void): () => void {
    listeners.push(f);
    return () => {
      listeners = listeners.filter((g) => g !== f);
    };
  },
  /** note records a delete this screen made, done, and the path the page moves to. */
  note(id: string, name: string, to: string | null): void {
    here.set(id, name);
    last = { id, name, to, after: null };
    tell();
  },
  /** saw records paths this screen saw saved. */
  saw(ids: readonly string[]): void {
    for (const id of ids) seen.add(id);
  },
  why(id: string): GoneWhy {
    return goneWhy(here.has(id), seen.has(id));
  },
  name(id: string): string | null {
    return here.get(id) ?? null;
  },
  last(): LastDelete | null {
    return last;
  },
  /** settle keeps the list as it was once the delete shows, and ends the line at the next change to it. */
  settle(list: string): 'kept' | 'back' | 'ended' {
    if (!last) return 'ended';
    if (last.after === null) {
      last = { ...last, after: list };
      tell();
      return 'kept';
    }
    if (list === last.after) return 'kept';
    const back = list.split('\n').some((row) => row.split(' ')[0] === last!.id);
    if (back) here.delete(last.id);
    last = null;
    tell();
    return back ? 'back' : 'ended';
  },
  /** reset is for tests. */
  reset(): void {
    here.clear();
    seen.clear();
    last = null;
    tell();
  },
};
