// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A try-on's brightness, for the phone's sentence and the studio's panel:
// the person's value while its change is unsettled, the server's after.
// One command in flight, the newest value waiting (commands.ts's newest);
// nothing is sent while a Put on is unanswered (lock.ts).

import { useEffect, useRef, useState } from 'react';
import { pressAct } from '../api/client.ts';
import { newest, type Pressed } from '../api/commands.ts';
import type { TryOnLook } from '../api/types.gen.ts';
import { refuse, track } from './edits.ts';
import { lockedFor } from './lock.ts';
import { forget } from './putting.ts';
import { WORDS } from './tryWords.ts';

/** useBrightness is the brightness strip's value and its sender: the person's value while unsettled, the server's after. */
export function useBrightness(look: TryOnLook | null): { value: number; set: (v: number) => void } {
  const item = look?.item;
  const [local, setLocal] = useState<number | null>(null);
  const last = useRef<number | null>(null);
  const sender = useRef<((v: number) => void) | null>(null);
  useEffect(() => {
    sender.current = item
      ? newest(
          (v: number): Pressed => {
            const p = pressAct('tryon.change', { item, settings: { brightness: v / 100 } });
            return {
              id: p.id,
              // The next value waits until this one is resolved, a lost answer by the state.
              fire: () => {
                const s = p.fire();
                return { id: s.id, outcome: track('bright', s.outcome) };
              },
            };
          },
          (v) => {
            // The newest value settled, done or not: the strip shows the server's value again.
            if (v === last.current) {
              last.current = null;
              setLocal(null);
            }
          },
        )
      : null;
    setLocal(null);
    last.current = null;
  }, [item]);
  return {
    value: local ?? Math.round((look?.brightness ?? 1) * 100),
    set: (v) => {
      // The common path: anything else unresolved about the try-on, and nothing is sent.
      const why = lockedFor('bright');
      if (why) {
        refuse('bright', WORDS.notChanged(why));
        return;
      }
      forget();
      last.current = v;
      setLocal(v);
      sender.current?.(v);
    },
  };
}
