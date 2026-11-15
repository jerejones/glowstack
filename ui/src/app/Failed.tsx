// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { createContext, useContext, useEffect, useId, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { newestFailed, publish, subscribeFailed } from './failed.ts';
import text from '../styles/type.module.css';
import styles from './Failed.module.css';
import { cx } from '../styles/cx.ts';
import { useHeld } from './pressHold.ts';

/** The surface a control is drawn in, whose dock says its failures (the phone's screen, or a sheet over it); null: none. */
const Surface = createContext<string | null>(null);

/**
 * Failed is a control's line for a change that did not take (FX1c, PT20; review 1, M3): said once, in the surface the
 * person is using. In a surface with a dock (FailSurface: the phone's screen, each sheet), drawn where it is and
 * published to that dock, which shows it in view and announces it. With none (a desk), this line is the announcement.
 */
export function Failed({ children, className }: { children: string | null | undefined | false; className?: string | undefined }) {
  const surface = useContext(Surface);
  const id = useRef<symbol | null>(null);
  useEffect(() => {
    if (surface === null) return;
    id.current ??= Symbol('failed');
    const mine = id.current;
    publish(surface, mine, children || null);
    return () => publish(surface, mine, null);
  }, [children, surface]);
  // Its line where the control is, too, arrives at the lift while a pointer is down (R2-M2).
  const shown = useHeld(children || null);
  if (!shown) return null;
  return (
    <p className={cx(text.m, className)} {...(surface === null ? { role: 'alert' } : {})}>
      {shown}
    </p>
  );
}

/**
 * FailSurface is a surface with its own dock: what is drawn in it says its failures there, and the dock is drawn at its
 * end, in view (sticky) and announced. The phone's screen is one; each sheet over it is another, inside the sheet's
 * own top layer, so what a sheet's control could not do is never covered by the sheet or out of a reader's reach.
 */
export function FailSurface({ children, sheet = false }: { children: ReactNode; sheet?: boolean }) {
  const name = useId();
  return (
    <Surface.Provider value={name}>
      {children}
      <FailDock surface={name} sheet={sheet} />
    </Surface.Provider>
  );
}

/** FailDock is a surface's one place for a change that did not take: the newest, in view, announced. */
function FailDock({ surface, sheet }: { surface: string; sheet: boolean }) {
  // A failure surface appearing covers what is under it: while a pointer is down it waits for the lift (FX1c, review
  // 2, R2-M2; app/pressHold.ts).
  const words = useHeld(useSyncExternalStore(subscribeFailed, () => newestFailed(surface)));
  return (
    <div className={cx(styles.dock, sheet && styles.inSheet)} data-fail-dock={sheet ? 'sheet' : 'screen'}>
      {/* An alert only while it has words: announced as they are put in, and no empty alert on every screen. */}
      {words && (
        <p className={cx(text.m, styles.words)} role="alert">
          {words}
        </p>
      )}
    </div>
  );
}
