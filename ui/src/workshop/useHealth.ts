// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The health topic for a Workshop screen: watched while the screen is
// open (api/topics.ts), with every list present (health.ts, solid), and
// the time its ages are counted to. The topic changes about once a second
// while it is watched; while the link is lost nothing arrives, so the
// clock ticks on its own every 15 s and the ages of the last known figures
// stay true.

import { useEffect, useMemo, useState } from 'react';
import { useWorkshopTopic } from '../api/useTopic.ts';
import { solid, type Health } from './health.ts';

export function useHealth(): { health: Health | null; now: number } {
  const wire = useWorkshopTopic('health');
  const health = useMemo(() => (wire ? solid(wire) : null), [wire]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 15000);
    return () => clearInterval(t);
  }, []);
  // A new topic or a tick: the time now.
  const now = useMemo(() => Date.now(), [wire, tick]);
  return { health, now };
}
