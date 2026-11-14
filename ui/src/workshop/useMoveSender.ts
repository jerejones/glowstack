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
import type { Outcome } from '../api/commands.ts';
import type { Phase } from '../kit/setting.ts';
import { useSubjectOf } from '../kit/subject.ts';

/** The words of an answer that was not done, for the line under the row. */
export function failed(out: Outcome): string | null {
  switch (out.kind) {
    case 'refused':
      return out.fix ? `${out.text} ${out.fix}` : out.text;
    case 'unconfirmed':
      return 'We couldn’t confirm it moved. The list shows what is kept now.';
    case 'restarted':
      return 'Glowstack restarted before it answered. The list shows what is kept now.';
    default:
      return null;
  }
}

/** A move: the row goes before `before` ('' for last), naming the order its kind had as the screen showed it (decision 19). */
export interface Move {
  before: string;
  expect: string[];
}

export type MoveSend = (move: Move | null, phase: Phase) => void;

/** useMoveSender sends the place open here to its new place in its list; said tells the row what went wrong. */
export function useMoveSender(said: (words: string | null) => void): MoveSend {
  const open = useSubjectOf(['place'], 'useMoveSender');
  const [sender] = useState(() =>
    createSender((values: Values) => pressAct('place.move', { place: open.id, before: String(values.before ?? ''), expect: (values.expect as string[]) ?? [] }), {
      outcome: (_key, _values, out) => said(failed(out)),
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
