// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Travel paths page's one sender (decision 27): a handle turned on the
// house is this screen's moved path, travel.draft, set whole and paced
// like any drag. Its destination is the path open on the page, from its
// subject (decision 31): another path is another instance. The first
// change makes the draft on the server; nothing is opened or closed
// (decision 28). While an end of this screen's private work is unanswered
// (a Discard, a Save that ends the move, a Put on, a clear), a change is
// not sent, and says why (decision 28's addendum; app/lock.ts).

import { useLayoutEffect, useReducer, useState } from 'react';
import { pressAct } from '../../api/client.ts';
import type { Outcome } from '../../api/commands.ts';
import { createSender, type Values } from '../../api/sender.ts';
import { lockedFor } from '../../app/lock.ts';
import type { Phase } from '../../kit/useSetting.ts';
import { useSubjectOf } from '../../kit/subject.ts';
import { guarded } from '../../studio/tryEdit.ts';
import { pathWords } from './pathWords.ts';
import { pathMoves } from './moves.ts';

/** The sender as a render reads it: a new object each render, so nothing is written to a kept one during render (decision 34; K2d review 1, S2). */
export interface PathSet {
  /** A handle's change: the moved path, set whole. */
  move: (values: Values, phase: Phase) => void;
  /** Nothing of this screen's moves held, in flight or waiting: Save may be pressed (saveTravelHeld). */
  idle(): boolean;
  /** The last move's refusal, with what to do, or null. */
  said: string | null;
}

export function usePathSender(): PathSet {
  const open = useSubjectOf(['travel'], 'usePathSender');
  // Each answer redraws the page, so Save's gate reads the sender as it is.
  const [, bump] = useReducer((x: number) => x + 1, 0);
  const [said, setSaid] = useState<string | null>(null);
  const [sender] = useState(() =>
    guarded(
      createSender(
        (values: Values) => {
          // Each move is counted by its path until it is answered, outside this hook (moves.ts): its answer may come
          // after the path is deleted elsewhere and this sender has gone (review 2, R2-M1).
          const p = pressAct('travel.draft', { travel: open.id, def: (values.mapping ?? {}) as Record<string, unknown>, version: String(values.version ?? '') });
          return {
            id: p.id,
            fire: () => {
              const sent = p.fire();
              pathMoves.sent(open.id, sent.outcome);
              return sent;
            },
          };
        },
        {
          outcome: (_k, _v, out: Outcome) => {
            // A move of the handle in pathWords' words (FX6c, WT4): never "this shows what is saved".
            setSaid(pathWords('handle', out, { saved: '' }));
            bump();
          },
        },
      ),
      {
        locked: () => lockedFor(),
        refused: (_k, why) => setSaid(`Not moved: ${why}`),
        sending: () => setSaid(null),
      },
    ),
  );
  // The page goes, or another path is open: what of a drag was not sent is retired (decision 29, at commit).
  useLayoutEffect(() => () => sender.leave(), [sender]);
  const [move] = useState(() => (values: Values, phase: Phase) => {
    sender.set(values, phase);
    bump();
  });
  const [idle] = useState(() => () => sender.idle());
  return { move, idle, said };
}
