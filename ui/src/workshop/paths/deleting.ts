// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// This screen's deletes of saved paths that are unanswered now, and the
// refusal of one attempt (FX5a reviews 2 and 3, rules 1c and 4). A fact
// the sender has: each delete is its own request, from its sending until
// its command settles in any way (done, refused, unconfirmed, a restart),
// and its completion settles only its own request, never a later delete of
// the same path. It keeps no history: what the panel says of who deleted a
// path is the server's (deleted.ts).
//
// A refusal is the refusal of one attempt. It is kept only if that attempt
// is still the newest for its path, the path has not been saved again since
// it was sent, and the list lacks the path when it is refused; it is
// retired by the next delete of the path or by the path seen saved.

import type { Outcome } from '../../api/commands.ts';
import { registerTravelDeletes } from '../../app/houseDiag.ts';

/** One delete this screen sent and has no answer to yet. */
interface Request {
  n: number;
  id: string;
  name: string;
  /** The list, read since it was sent, lacked the path (gone), then had it again (back). */
  gone: boolean;
  back: boolean;
}

let listeners: (() => void)[] = [];
let next = 0;
let open: readonly Request[] = [];
const newest = new Map<string, number>(); // the newest request sent for each path: which attempt a refusal may be
let present: ReadonlySet<string> | null = null; // the list as last read, never more
let asked: ReadonlyMap<string, string> = new Map(); // id to name, of the newest unanswered request for each path
let refusal: { n: number; id: string; text: string } | null = null;
let decided = 0; // completions that have decided where the page goes: what a browser read waits on
const tell = () => {
  const m = new Map<string, string>();
  for (const r of open) m.set(r.id, r.name);
  asked = m;
  for (const f of listeners) f();
};

export const deleting = {
  subscribe(f: () => void): () => void {
    listeners.push(f);
    return () => {
      listeners = listeners.filter((g) => g !== f);
    };
  },
  /** asked is the paths with a delete from this screen unanswered now (id to name); a new object whenever it changes. */
  asked(): ReadonlyMap<string, string> {
    return asked;
  },
  /** refusal is the refusal of this screen's last attempt to delete a path, while it stands; the page says it. */
  refusal(): { id: string; text: string } | null {
    return refusal;
  },
  /** saw takes the list of saved paths as now published: a request's path gone and back, and a refusal retired. */
  saw(ids: readonly string[]): void {
    present = new Set(ids);
    let changed = false;
    open = open.map((r) => {
      if (!present!.has(r.id) && !r.gone) {
        changed = true;
        return { ...r, gone: true };
      }
      if (present!.has(r.id) && r.gone && !r.back) {
        changed = true;
        return { ...r, back: true };
      }
      return r;
    });
    if (refusal && present.has(refusal.id)) {
      refusal = null;
      changed = true;
    }
    if (changed) tell();
  },
  /**
   * sent records one delete from its sending and settles it, and only it, with its outcome. said is the words of an
   * outcome; a refusal is kept as above. It resolves to the outcome.
   */
  sent(id: string, name: string, outcome: Promise<Outcome>, said: (out: Outcome) => string | null): Promise<Outcome> {
    const n = ++next;
    newest.set(id, n);
    open = [...open, { n, id, name, gone: false, back: false }];
    if (refusal?.id === id) refusal = null;
    tell();
    return outcome.then((out) => {
      const r = open.find((x) => x.n === n);
      open = open.filter((x) => x.n !== n);
      // Only a refusal is one: an answer that did not come may be a delete that happened, and the offer says so.
      const why = out.kind === 'refused' ? said(out) : null;
      if (why && r && newest.get(id) === n && !r.back && present !== null && !present.has(id)) refusal = { n, id, text: why };
      tell();
      return out;
    });
  },
  /** decided is how many completions have decided where the page goes, moved or not (window.glowstack's read). */
  decided(): number {
    return decided;
  },
  /** decide is told by a completion once it has decided. */
  decide(): void {
    decided++;
  },
  /** reset is for tests. */
  reset(): void {
    next = 0;
    open = [];
    newest.clear();
    present = null;
    refusal = null;
    tell();
  },
};

registerTravelDeletes(() => deleting.decided());
