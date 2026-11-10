// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The icon family (the design's "Icons"): a 24 px grid, a 1.75 px stroke,
// round ends, drawn in the color of the words beside it. The shapes are
// glowstack-ui-design's ui.js. The shells need only these few; the
// controls kit (F6) adds the rest of the set and the travel pictograms.
//
// An icon is decoration beside a word, so it is hidden from assistive
// technology; a control that is only an icon has a label of its own.

import styles from './Icon.module.css';
import { cx } from '../styles/cx.ts';

const PATHS = {
  home: 'M3 11l9-7 9 7v8a1.5 1.5 0 0 1-1.5 1.5H15v-6H9v6H4.5A1.5 1.5 0 0 1 3 19z',
  looks: 'M11 3.5l1.9 5.1 5.1 1.9-5.1 1.9L11 17.5l-1.9-5.1L4 10.5l5.1-1.9z M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z',
  down: 'M6 9l6 6 6-6',
  left: 'M15 18l-6-6 6-6',
  screens: 'M3 4.5h11.5a1.5 1.5 0 0 1 1.5 1.5v6.5a1.5 1.5 0 0 1-1.5 1.5H4.5A1.5 1.5 0 0 1 3 12.5z M16.5 9h3a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-3a1.5 1.5 0 0 1-1.5-1.5v-8A1.5 1.5 0 0 1 16.5 9z M7 18.5h5',
  // an open ring: trying again (the reconnecting line)
  retry: 'M20.5 12a8.5 8.5 0 1 1-2.5-6',
} as const;

export type IconName = keyof typeof PATHS;

/** Sizes in px: 22 is the family's own, 18 small (in a small button or a line of text), 26 large. */
export function Icon({ name, size = 22, className }: { name: IconName; size?: 18 | 22 | 26; className?: string | undefined }) {
  const cls = cx(styles.icon, size === 18 && styles.s, size === 26 && styles.l, className);
  return (
    <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} />
    </svg>
  );
}
