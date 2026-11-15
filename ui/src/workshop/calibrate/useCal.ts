// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What every Calibrate screen reads: the calibration topic (watched while
// one is open), whether the server is in practice mode, and a clock for the
// last minute's line. Opening one sends nothing.

import { useEffect, useState } from 'react';
import { useTopic, useWorkshopTopic } from '../../api/useTopic.ts';
import { serverNow } from '../../api/serverClock.ts';
import type { Session } from './cal.ts';
import { shown, useBack, useWaiting } from './readback.ts';
import { useSeenLit } from './visit.ts';

/**
 * useCal is the session to show (the topic's, or a read of the server's while it is newer: readback.ts, FX3b review
 * 2, M1), practice mode, and waiting: some save's outcome is not known, so what acts on the session as it was waits.
 */
export function useCal(): { s: Session | null; practice: boolean; waiting: boolean } {
  const t = useWorkshopTopic('calibration');
  const b = useBack();
  const waiting = useWaiting();
  const s = shown(t?.session ?? null, b);
  useSeenLit(!!s?.lighting); // this arrival saw the house lit (visit.ts; FX5b, WR3)
  return { s, practice: t?.practice ?? false, waiting };
}

/** useNow is the server's clock, read once a second while `on` (the last minute's countdown); a picture of time only, it sends nothing. */
export function useNow(on: boolean): number {
  const [now, setNow] = useState(() => serverNow());
  useEffect(() => {
    if (!on) return;
    setNow(serverNow());
    const t = setInterval(() => setNow(serverNow()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/** useLooksOn is whether any look is on the house (the house topic), for what Calibrate says is lit (WP21, F1); null until it is known. */
export function useLooksOn(): boolean | null {
  const house = useTopic('house');
  return house ? (house.looks ?? []).length > 0 : null;
}
