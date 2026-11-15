// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// This screen's deletes of saved paths that are unanswered now, and the
// refusal of the last one (FX5a review 2, rules 1c and 4). A fact the
// sender has: a delete is here from its sending until its command settles
// in any way (done, refused, unconfirmed, a restart), and then it is gone.
// It keeps no history: what the panel says of who deleted a path is the
// server's (deleted.ts).

import type { Outcome } from '../../api/commands.ts';

let listeners: (() => void)[] = [];
let asked: ReadonlyMap<string, string> = new Map(); // id to the path's name when asked
let refusal: { id: string; text: string } | null = null;
const tell = () => {
  for (const f of listeners) f();
};

export const deleting = {
  subscribe(f: () => void): () => void {
    listeners.push(f);
    return () => {
      listeners = listeners.filter((g) => g !== f);
    };
  },
  /** asked is the unanswered deletes now (id to name); a new object whenever it changes. */
  asked(): ReadonlyMap<string, string> {
    return asked;
  },
  /** refusal is the last refused delete's words, said by the page (not a panel that may have gone), until the next delete. */
  refusal(): { id: string; text: string } | null {
    return refusal;
  },
  /**
   * sent records a delete from its sending, and settles it with its outcome: said (the words of a refusal or of an
   * answer that did not come), or null when done. It resolves to the outcome.
   */
  sent(id: string, name: string, outcome: Promise<Outcome>, said: (out: Outcome) => string | null): Promise<Outcome> {
    asked = new Map(asked).set(id, name);
    refusal = null;
    tell();
    return outcome.then((out) => {
      const m = new Map(asked);
      m.delete(id);
      asked = m;
      // Only a refusal is one: an answer that did not come may be a delete that happened, and the offer says so.
      const why = out.kind === 'refused' ? said(out) : null;
      if (why) refusal = { id, text: why };
      tell();
      return out;
    });
  },
  /** reset is for tests. */
  reset(): void {
    asked = new Map();
    refusal = null;
    tell();
  },
};
