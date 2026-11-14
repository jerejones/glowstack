// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What Put on will send, said beside every place it can be pressed (S5,
// S7): the settings panel's button, the command bar's, Enter and Ctrl
// Enter. Put on names the try-on's version the screen shows (decision 19)
// and puts on everything in it (decision 30, the design's "one Enter puts
// on everything that is waiting"), so the list is written from that same
// try-on and nothing else: whatever the list shows when the key goes down
// is what the version names, and a try-on that changed after it is
// refused "changed".
//
// Each look by name, with its place, and whether it is a change of a look
// already on the house or a look put on; with more than one, the count.
// Pure, so node --test runs it (sends.test.ts).

import type { TryOnLook } from '../api/types.gen.ts';
import { changing } from './tryEdit.ts';

export interface SendRow {
  /** The try-on's item, for a key and to find its row in the stack. */
  item: string;
  /** "Change Cinder walk on North fence" or "Hearth glow on Shed · for 10 minutes". */
  words: string;
  /** The look typed in the command bar (its one slot), as against what was waiting from before. */
  bar: boolean;
}

export interface Sends {
  /** "Put on sends this:" or "Put on sends these 3:". */
  head: string;
  rows: SendRow[];
}

export interface SendsWords {
  head: (n: number) => string;
  change: (name: string, place: string) => string;
  put: (name: string, place: string) => string;
  time: (words: string) => string;
}

/**
 * sends is what Put on sends from the try-on shown: null when nothing waits. place writes a look's place (the one
 * place line), time a look's time when it has one (null: until it is taken off).
 */
export function sends(looks: readonly TryOnLook[] | null | undefined, w: SendsWords, place: (l: TryOnLook) => string, time: (l: TryOnLook) => string | null): Sends | null {
  const list = changing(looks);
  if (list.length === 0) return null;
  return {
    head: w.head(list.length),
    rows: list.map((l) => {
      const where = place(l);
      const t = l.edit ? null : time(l);
      const words = l.edit ? w.change(l.name, where) : w.put(l.name, where);
      return { item: l.item, words: t ? `${words}${w.time(t)}` : words, bar: l.bar === true };
    }),
  };
}
