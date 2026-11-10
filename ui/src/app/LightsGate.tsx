// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// LightsGate: while this screen is not connected to Glowstack, every
// control that would change the lights is disabled, never queued, so a
// change is never sent late (the design's "Lost connection"). The region
// inside takes the stale treatment: its text steps down one level, since
// what it shows is the last known state. Moving between pages changes no
// lights, so the tab bar, links and Back stay live.
//
// A control that changes the lights reads useLights() and, when `live` is
// false, renders disabled with `reason` beneath it. Nothing else decides.
//
// ConnectionBar is the one bar that says so: "Reconnecting to Glowstack…"
// in the red line style, in a live region that is always on the page so a
// screen reader hears it arrive.

import { createContext, useContext, type ReactNode } from 'react';
import { useConnection } from '../api/connection.ts';
import type { Shell } from './routes.ts';
import { Icon } from '../kit/Icon.tsx';
import { WORDS } from '../words.ts';
import styles from './LightsGate.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export interface Lights {
  /** Whether a control may change the lights now. */
  live: boolean;
  /** Why not, for the line under a disabled control. */
  reason: string | null;
}

const Gate = createContext<Lights>({ live: false, reason: WORDS.connecting });

/** useLights says whether a control that changes the lights may be used now. */
export function useLights(): Lights {
  return useContext(Gate);
}

export function LightsGate({ shell, children }: { shell: Shell; children: ReactNode }) {
  const c = useConnection();
  const value: Lights =
    c.state === 'open'
      ? { live: true, reason: null }
      : { live: false, reason: c.state === 'lost' ? `${WORDS.reconnecting} ${WORDS.reconnectingWhy(shell)}` : WORDS.connecting };
  return (
    <Gate.Provider value={value}>
      <div className={styles.gate} data-stale={c.state === 'lost' || undefined}>
        {children}
      </div>
    </Gate.Provider>
  );
}

export function ConnectionBar({ shell }: { shell: Shell }) {
  const c = useConnection();
  return (
    <div className={styles.slot} data-shell={shell} role="status">
      {c.state === 'lost' && (
        <p className={cx(text.b, styles.bar)}>
          <Icon name="retry" className={cx(styles.spin)} />
          <span>
            <strong>{WORDS.reconnecting}</strong> {WORDS.reconnectingWhy(shell)}
          </span>
        </p>
      )}
    </div>
  );
}
