// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A row of the Places tree moved (slice W6a): its grip's drag, which goes
// only on release, and its menu's Move up and Move down, each a completed
// change, on the one sender (decision 27). Its destination is the place
// open here (decision 31): the row's subject, never a prop. What it sends
// is place.move {place, before, expect}: the row goes before the row shown
// at its landing, or last, naming its kind's order as shown (decision 19). It changes the places overlay and no light.
//
// The tree's lists are written whole (decision 31's addendum, item 3): the
// rows are inside WholeList, so a reorder by another hand while a drag is
// live ends the drag and redraws the list from the server; nothing is sent
// by ending it.

import { useLayoutEffect, useState } from 'react';
import { pressAct } from '../api/client.ts';
import { createSender, type Values } from '../api/sender.ts';
import { answerSave } from './answerSave.ts';
import type { Phase } from '../kit/setting.ts';
import { useSubjectOf } from '../kit/subject.ts';


/** A move: the row goes before `before` ('' for last), naming the order its kind had as the screen showed it (decision 19). */
export interface Move {
  before: string;
  expect: string[];
}

export type MoveSend = (move: Move | null, phase: Phase) => void;

/** useMoveSender sends the place open here to its new place in its list; what it says is kept by key (answerSave.ts). */
export function useMoveSender(key: string, token: string): MoveSend {
  const open = useSubjectOf(['place'], 'useMoveSender');
  const [sender] = useState(() =>
    // Each move, once fired, is answered as every save here is (answerSave, review 1, M4): an unconfirmed one is
    // checked against the server's account, never sent again.
    createSender((values: Values) => {
      const p = pressAct('place.move', { place: open.id, before: String(values.before ?? ''), expect: (values.expect as string[]) ?? [] });
      let followed = false;
      return {
        id: p.id,
        fire: () => {
          const sent = p.fire();
          if (!followed) answerSave(key, 'move', sent, token);
          followed = true;
          return sent;
        },
      };
    }),
  );
  // The row goes (another subject is another row): what was not sent is retired; a drop let go of still goes.
  useLayoutEffect(() => () => sender.leave(), [sender]);
  // One shape of values for every phase, so a claim, a cancel and the move it ends name the same key.
  const [send] = useState<MoveSend>(() => (move: Move | null, phase: Phase) => {
    if (move === null && typeof phase === 'boolean') return; // no landing: nothing to send
    sender.set({ before: move?.before ?? '', expect: move?.expect ?? [] }, phase);
  });
  return send;
}
