// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What this screen deleted, and which paths it has seen saved (FX5a, WR6).
// An address whose path is not saved has three causes, and the page says
// the one that is true, from what this screen itself did: this screen
// deleted it; another screen did (this screen saw it saved); or no saved
// path is at the address (this screen never saw one there). The store lives
// as long as the page does: it is this screen's, never another's.
//
// A delete is this screen's from its press (review 1, M1): while it is sent
// and unanswered, the list may already show the path gone, and the page says
// this screen deleted it. Its answer, a refusal and the list's publication
// may come in either order: a refusal takes the press back, and a path seen
// saved again (an Undo, here or anywhere) has no provenance left.

/** Why the path an address names is not saved. */
export type GoneWhy = 'here' | 'elsewhere' | 'never';

/** goneWhy decides which of the three it is: deleted here (sent or answered) wins; then seen saved here (so deleted elsewhere); else never. */
export function goneWhy(deletedHere: boolean, seenSaved: boolean): GoneWhy {
  if (deletedHere) return 'here';
  return seenSaved ? 'elsewhere' : 'never';
}

/** Where Undo is, named for the owner (the top bar at a desk, where Travel paths is). */
export const UNDO_WHERE = 'Undo, at the top of the page, brings it back.';

/** What is said of a delete made here whose answer has not come: Undo is offered once it has. */
export const UNDO_WAITS = 'Glowstack is still answering; then Undo, at the top of the page, brings it back.';

/**
 * goneSays is what the panel for a path that is not saved says, by why (WR6): its heading, the line that says what
 * happened, and where Undo is (null when no Undo of this screen's or another's brings a path back). With a move of the
 * path this screen has not saved, the move's offer follows (review 1, M4), and the heading is the move's name. A
 * delete made here and not yet answered (sent) says so, never another screen (review 1, M1).
 */
export function goneSays(why: GoneWhy, name: string | null, moved: boolean, sent = false): { title: string; line: string; undo: string | null } {
  switch (why) {
    case 'here':
      return { title: name ?? 'Deleted', line: `You deleted ${name ?? 'this path'} on this screen.`, undo: moved ? null : sent ? UNDO_WAITS : UNDO_WHERE };
    case 'elsewhere':
      return { title: name ?? 'Deleted', line: 'This path was deleted on another screen.', undo: moved ? null : 'Undo on the screen that deleted it brings it back.' };
    case 'never':
      return { title: name ?? 'Not saved', line: moved ? 'This path was deleted on another screen.' : 'No saved path is at this address.', undo: null };
  }
}

/**
 * afterDelete is where the page goes once a delete made here is answered (WR6; review 1, M1): the path after it in the
 * list, else the one before it, else the empty list with its way to make a path, never the deleted address.
 */
export function afterDelete(ids: readonly string[], id: string): { to: string | null; address: string } {
  const at = ids.indexOf(id);
  const to = at < 0 ? null : (ids[at + 1] ?? ids[at - 1] ?? null);
  return { to, address: to ? `workshop/travel?path=${encodeURIComponent(to)}` : 'workshop/travel' };
}

/** deletedWords is the line above the panel (or the empty list) after a delete made here: which path, and where Undo is. */
export function deletedWords(name: string): string {
  return `${name} deleted. ${UNDO_WHERE}`;
}

/** The last delete made here and answered: the path, its name, the path the page moved to (null: the list is empty), and the list as it was once the delete showed (null until then). */
export interface LastDelete {
  id: string;
  name: string;
  to: string | null;
  after: string | null;
}

/** idsOf is the paths of a published list, as the page writes it ("id version", a line each). */
const idsOf = (list: string) => list.split('\n').filter(Boolean).map((row) => row.split(' ')[0]!);

let listeners: (() => void)[] = [];
const sent = new Map<string, string>(); // pressed here, unanswered: id to name
const here = new Map<string, string>(); // answered done here, and not seen saved since: id to name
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
  /** press records a delete this screen has sent: from now it is this screen's, whatever comes first. */
  press(id: string, name: string): void {
    sent.set(id, name);
    tell();
  },
  /** answer settles a press: done, it is deleted here and the page moves to `to`; refused, the press is taken back. */
  answer(id: string, done: boolean, to: string | null): void {
    const name = sent.get(id);
    sent.delete(id);
    if (done && name !== undefined) {
      here.set(id, name);
      last = { id, name, to, after: null };
    }
    tell();
  },
  /** saw records the paths this screen sees saved: a path seen saved again has no provenance left (review 1, M1). */
  saw(ids: readonly string[]): void {
    let changed = false;
    for (const id of ids) {
      seen.add(id);
      if (here.delete(id)) changed = true;
    }
    if (changed) tell();
  },
  why(id: string): GoneWhy {
    return goneWhy(sent.has(id) || here.has(id), seen.has(id));
  },
  /** sent says whether this screen's delete of the path is still unanswered. */
  sent(id: string): boolean {
    return sent.has(id);
  },
  name(id: string): string | null {
    return sent.get(id) ?? here.get(id) ?? null;
  },
  last(): LastDelete | null {
    return last;
  },
  /**
   * settle reads the list as published: once the last delete shows, its line stays until the next change to the
   * list, which ends it ('ended'), or brings the path back ('back'). Before it shows, nothing is settled ('kept').
   */
  settle(list: string): 'kept' | 'back' | 'ended' {
    if (!last) return 'ended';
    const ids = idsOf(list);
    if (last.after === null) {
      if (ids.includes(last.id)) return 'kept';
      last = { ...last, after: list };
      tell();
      return 'kept';
    }
    if (list === last.after) return 'kept';
    const back = ids.includes(last.id);
    last = null;
    tell();
    return back ? 'back' : 'ended';
  },
  /** reset is for tests. */
  reset(): void {
    sent.clear();
    here.clear();
    seen.clear();
    last = null;
    tell();
  },
};
