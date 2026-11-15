// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A controller's badge in the Wiring view: its number in its color, filled
// while it lights strips, an outline while it answers and is idle, a
// dashed outline while it is powered off or not answering. Shape and
// number, not the color alone, tell controllers and their states apart.

import type { State } from '../health.ts';
import { badgeOf } from './wiring.ts';
import styles from './Views.module.css';
import { cx } from '../../styles/cx.ts';

export function Badge({ number, color, state, className }: { number: number; color: number; state: State | null; className?: string | undefined }) {
  return (
    <span className={cx(styles.badge, className)} data-color={color} data-badge={badgeOf(state)} aria-hidden="true">
      {number}
    </span>
  );
}

/**
 * StateSample is a state's mark in the key: the badge it keys, at the badge's own shape and size, with "#" for the
 * controller's number and no controller's color (review 2, S2), so it is seen as a controller's badge in that state and
 * not as an empty box (FX5a, WR32).
 */
export function StateSample({ state }: { state: State | null }) {
  return (
    <span className={cx(styles.badge, styles.sample)} data-badge={badgeOf(state)} aria-hidden="true">
      #
    </span>
  );
}
