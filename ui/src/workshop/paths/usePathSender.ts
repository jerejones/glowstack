// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Travel paths page's one sender: a handle turned on the house is this
// screen's moved path, travel.draft, set whole and paced like any drag. The
// first change makes the draft on the server; nothing is opened or closed.
// The chosen panel is keyed by its path, so another path is another sender.

import { useLayoutEffect, useReducer, useState } from 'react';
import { pressAct } from '../../api/client.ts';
import { createSender, type Phase, type Values } from '../../api/drag.ts';
import { pathWords } from './pathWords.ts';
import { pathMoves } from './moves.ts';

export interface PathSet {
  /** A handle's change: the moved path, set whole. */
  move: (values: Values, phase: Phase) => void;
  /** Nothing of this screen's moves in flight or waiting: Save may be pressed. */
  idle: boolean;
  /** The last move's refusal, with what to do, or null. */
  said: string | null;
}

export function usePathSender(travel: string): PathSet {
  // Each answer redraws the page, so Save's gate reads the sender as it is.
  const [, bump] = useReducer((x: number) => x + 1, 0);
  const [said, setSaid] = useState<string | null>(null);
  const [sender] = useState(() =>
    createSender(
      (values: Values) => {
        // Each move is counted by its path until it is answered, outside this hook (moves.ts): its answer may come
        // after the path is deleted elsewhere and this sender has gone.
        const p = pressAct('travel.draft', { travel, def: (values.mapping ?? {}) as Record<string, unknown>, version: String(values.version ?? '') });
        return {
          id: p.id,
          fire: () => {
            const sent = p.fire();
            pathMoves.sent(travel, sent.outcome);
            return sent;
          },
        };
      },
      {
        outcome: (_k, _v, out) => {
          setSaid(pathWords('handle', out, { saved: '' }));
          bump();
        },
      },
    ),
  );
  // The page goes: what of a drag was not sent is retired.
  useLayoutEffect(() => () => sender.leave(), [sender]);
  const move = (values: Values, phase: Phase) => {
    sender.set(values, phase);
    bump();
  };
  return { move, idle: sender.idle(), said };
}
