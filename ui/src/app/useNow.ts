// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Canonical reactive server-clock hook: returns the server's estimated time
// of day (api/serverClock.ts), refreshing every `ms` milliseconds while `on`
// is true and immediately whenever a WebSocket pong moves the clock offset.

import { useEffect, useState } from 'react';
import { onServerClock, serverNow } from '../api/serverClock.ts';

export function useNow(ms = 15_000, on = true): number {
  const [now, setNow] = useState(() => serverNow());
  useEffect(() => {
    if (!on) return;
    setNow(serverNow());
    const t = setInterval(() => setNow(serverNow()), ms);
    const off = onServerClock(() => setNow(serverNow()));
    return () => {
      clearInterval(t);
      off();
    };
  }, [ms, on]);
  return now;
}
