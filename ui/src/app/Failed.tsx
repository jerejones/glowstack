// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { newestFailed, publish, subscribeFailed } from './failed.ts';
import text from '../styles/type.module.css';
import styles from './Failed.module.css';
import { cx } from '../styles/cx.ts';

/**
 * Failed is a control's line for a change that did not take (FX1c, PT20): drawn where it is, and published to the
 * phone's dock (FailDock), which shows it in view and announces it; this line is not announced again.
 */
export function Failed({ children, className }: { children: string | null | undefined | false; className?: string | undefined }) {
  const id = useRef<symbol | null>(null);
  useEffect(() => {
    id.current ??= Symbol('failed');
    const mine = id.current;
    publish(mine, children || null);
    return () => publish(mine, null);
  }, [children]);
  if (!children) return null;
  return <p className={cx(text.m, className)}>{children}</p>;
}

/** FailDock is the phone's one place for a change that did not take: the newest, in view above the tab bar, announced. */
export function FailDock() {
  const words = useSyncExternalStore(subscribeFailed, newestFailed);
  return (
    <div className={cx(styles.dock)} data-fail-dock>
      {/* An alert only while it has words: announced as they are put in, and no empty alert on every screen. */}
      {words && (
        <p className={cx(text.m, styles.words)} role="alert">
          {words}
        </p>
      )}
    </div>
  );
}
