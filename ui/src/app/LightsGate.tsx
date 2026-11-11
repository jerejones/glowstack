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
// screen reader hears it arrive. It says how the house looked only to a
// screen that has had the house, and when the server is serving as many
// screens as it can, it says so in the server's words.

import { createContext, useContext, type ReactNode } from 'react';
import { useLink } from '../api/connection.ts';
import type { Shell } from './routes.ts';
import { Icon } from '../kit/Icon.tsx';
import { WORDS } from '../words.ts';
import styles from './LightsGate.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export interface Lights {
  /** Whether a control may change the lights now. */
  live: boolean;
  /** Whether what the screen shows is the last known state (the connection is lost). */
  stale: boolean;
  /** Why not, for the line under a disabled control. */
  reason: string | null;
}

// No default: a control that asks outside the gate is a mistake, and says so.
const Gate = createContext<Lights | null>(null);

/** useLights says whether a control that changes the lights may be used now. It throws outside LightsGate. */
export function useLights(): Lights {
  const lights = useContext(Gate);
  if (!lights) throw new Error('useLights() outside LightsGate: route content must be drawn inside a GateRegion');
  return lights;
}

/**
 * LightsGate holds the answer for the whole app: App.tsx puts it around
 * both shells and the routes with none, so nothing a route draws, a sheet
 * included, can be outside it.
 */
export function LightsGate({ shell, children }: { shell: Shell; children: ReactNode }) {
  const link = useLink();
  const value: Lights =
    link.kind === 'open'
      ? { live: true, stale: false, reason: null }
      : { live: false, stale: link.kind === 'lost', reason: link.kind === 'lost' ? `${WORDS.reconnecting} ${link.tooMany ?? WORDS.reconnectingWhy(shell)}` : WORDS.connecting };
  return <Gate.Provider value={value}>{children}</Gate.Provider>;
}

/**
 * LostHere draws what is inside it as the gate draws it while the
 * connection is lost, when `lost`; otherwise as the gate says. Only /kit
 * uses it: its walks cut the gate for the kit's controls at once, where a
 * real lost link takes a round trip to notice and another to restore
 * (kit.test.mjs proves the real one disables a control). What a control
 * reads is the same either way: useLights().
 */
export function LostHere({ lost, children }: { lost: boolean; children: ReactNode }) {
  const lights = useLights();
  const value: Lights = lost ? { live: false, stale: true, reason: `${WORDS.reconnecting} ${WORDS.reconnectingWhy('phone')}` } : lights;
  return <Gate.Provider value={value}>{children}</Gate.Provider>;
}

/**
 * GateRegion wraps a route's content (a screen's <main>, a sheet's panel)
 * and gives it the stale treatment while the connection is lost. It reads
 * the gate, so it cannot be drawn outside one, and it marks itself
 * (data-gate, data-live) so the end-to-end test can find every route's
 * content inside a gate.
 */
export function GateRegion({ children }: { children: ReactNode }) {
  const lights = useLights();
  return (
    <div className={styles.gate} data-gate data-live={lights.live} data-stale={lights.stale || undefined}>
      {children}
    </div>
  );
}

/**
 * ConnectionBar says "Reconnecting…" while the connection is lost: in the
 * phone's column and at the top of an open sheet, under the desktop's top
 * bar. It stays in view as the screen scrolls.
 */
export function ConnectionBar({ shell }: { shell: Shell }) {
  const link = useLink();
  return (
    <div className={styles.slot} data-shell={shell} role="status">
      {link.kind === 'lost' && (
        <p className={cx(text.b, styles.bar)}>
          <Icon name="retry" className={cx(styles.spin)} />
          <span>
            <strong>{WORDS.reconnecting}</strong> {link.seen && link.since !== null && `${WORDS.lookedAt(link.since)} `}
            {link.tooMany ?? WORDS.reconnectingWhy(shell)}
          </span>
        </p>
      )}
    </div>
  );
}
