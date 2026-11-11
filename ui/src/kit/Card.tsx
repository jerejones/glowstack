// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A card: a surface with a hairline and a 20 px radius, which holds one
// thing (a look on the house, a health number). A card is not a control:
// what is pressable inside it is its own control. `compact` is the desk's
// 14 px radius card on the state sheet. `chosen` is "where I am" (the
// selected card): a firmer hairline, no check. `pulse` runs the one pulse
// of a card someone else changed (--dur-pulse; off under reduced motion).
// `leaving` collapses a card taken off (--dur-collapse); the screen removes
// it after collapseMs(), which is 0 under reduced motion, so nothing waits
// for a transitionend that never comes.

import type { ReactNode } from 'react';
import styles from './Card.module.css';
import { cx } from '../styles/cx.ts';

export function Card({
  children,
  compact = false,
  chosen = false,
  pulse = false,
  leaving = false,
  label,
  className,
}: {
  children: ReactNode;
  compact?: boolean;
  chosen?: boolean;
  pulse?: boolean;
  leaving?: boolean;
  /** Its name for assistive technology, when it is a region of its own. */
  label?: string | undefined;
  className?: string | undefined;
}) {
  return (
    <div className={cx(styles.card, compact && styles.compact, chosen && styles.chosen, pulse && styles.pulse, leaving && styles.leaving, className)} {...(label ? { role: 'group', 'aria-label': label } : {})}>
      {children}
    </div>
  );
}

/** collapseMs is how long a card takes to collapse here: --dur-collapse as computed, 0 under reduced motion. */
export function collapseMs(): number {
  const v = getComputedStyle(document.documentElement).getPropertyValue('--dur-collapse').trim();
  return v.endsWith('ms') ? parseFloat(v) : parseFloat(v) * 1000 || 0;
}
