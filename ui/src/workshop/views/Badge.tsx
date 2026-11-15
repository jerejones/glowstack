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
 * StateSample is a state's mark in the key: the badge as the house draws it in that state (FX6a, WT25: "the key names
 * the marks that are on the screen"), the first such controller's number and color; with none in that state on the
 * house, "1" in the quiet gray of a mark. Not a boxed "#" (FX5a, WR32) nor an empty square (milestone 3).
 */
export function StateSample({ state, of }: { state: State | null; of?: { number: number; color: number } | undefined }) {
  return of ? (
    <span className={cx(styles.badge, styles.sampleOf)} data-color={of.color} data-badge={badgeOf(state)} aria-hidden="true">
      {of.number}
    </span>
  ) : (
    <span className={cx(styles.badge, styles.sample)} data-badge={badgeOf(state)} aria-hidden="true">
      1
    </span>
  );
}
