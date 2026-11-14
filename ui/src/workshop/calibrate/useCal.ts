// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What every Calibrate screen reads: the calibration topic (watched while
// one is open), whether the server is in practice mode, and a clock for the
// last minute's line. Opening one sends nothing: it watches the topic and
// says, in the socket's watch, that this screen shows Calibrate (the server
// holds a lit session for it, and stops it when the last such screen
// leaves; api/calibrating.ts).

import { useEffect, useState } from 'react';
import { useCalibrating, useWorkshopTopic } from '../../api/useTopic.ts';
import { serverNow } from '../../api/serverClock.ts';
import type { Session } from './cal.ts';

export function useCal(): { s: Session | null; practice: boolean } {
  useCalibrating();
  const t = useWorkshopTopic('calibration');
  return { s: t?.session ?? null, practice: t?.practice ?? false };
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
