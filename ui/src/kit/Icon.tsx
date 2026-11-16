// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The icon family (the design's "Icons"): a 24 px grid, a 1.75 px stroke,
// round ends, drawn in the color of the words beside it. The shapes are
// glowstack-ui-design's ui.js, every one of them, and the six travel
// pictograms: each way a pattern travels has its own, used wherever travel
// is mentioned (TRAVELS below gives each its word).
//
// An icon is decoration beside a word, so it is hidden from assistive
// technology; a control that is only an icon has a label of its own.

import type { ReactNode } from 'react';
import styles from './Icon.module.css';
import { cx } from '../styles/cx.ts';

const SHAPES = {
  home: <path d="M3 11l9-7 9 7v8a1.5 1.5 0 0 1-1.5 1.5H15v-6H9v6H4.5A1.5 1.5 0 0 1 3 19z" />,
  looks: <path d="M11 3.5l1.9 5.1 5.1 1.9-5.1 1.9L11 17.5l-1.9-5.1L4 10.5l5.1-1.9z M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" />,
  wrench: <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />,
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="M20.5 20.5L16 16" />
    </>
  ),
  undo: <path d="M8.5 14L4 9.5 8.5 5 M4 9.5h10.5a5.5 5.5 0 0 1 0 11H11" />,
  /** Redo (decision 33): Undo's arrow, mirrored. */
  redo: <path d="M15.5 14L20 9.5 15.5 5 M20 9.5H9.5a5.5 5.5 0 0 0 0 11H13" />,
  x: <path d="M18 6L6 18M6 6l12 12" />,
  /** Rename (FX2, S58): a pencil, never the sliders that mean settings. */
  pencil: <path d="M4 20h4L19 9l-4-4L4 16z M14 6l4 4" />,
  /** Delete (FX2, S58): a bin, never the X that closes. */
  bin: <path d="M4.5 7h15 M9.5 7V4.5h5V7 M6.5 7l1 13h9l1-13 M10 11v5.5M14 11v5.5" />,
  check: <path d="M20 6.5L9.5 17 4 11.5" />,
  right: <path d="M9 18l6-6-6-6" />,
  left: <path d="M15 18l-6-6 6-6" />,
  down: <path d="M6 9l6 6 6-6" />,
  up: <path d="M6 15l6-6 6 6" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M2.5 12h2M19.5 12h2M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
    </>
  ),
  moon: <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  star: <path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  alert: <path d="M10.3 4.2L2.3 18a2 2 0 0 0 1.7 3h16a2 2 0 0 0 1.7-3l-8-13.8a2 2 0 0 0-3.4 0z M12 9.5v4M12 17h.01" />,
  play: <path d="M7 4.5l12 7.5-12 7.5z" />,
  pause: <path d="M8 5v14M16 5v14" />,
  prev: <path d="M18 5.5L8 12l10 6.5zM6 5v14" />,
  next: <path d="M6 5.5L16 12 6 18.5zM18 5v14" />,
  loop: <path d="M17 2.5l3.5 3.5L17 9.5 M3.5 11V9a3 3 0 0 1 3-3h14M7 21.5L3.5 18 7 14.5 M20.5 13v2a3 3 0 0 1-3 3h-14" />,
  /** A show's timeline (HS2, for FX4b's TB4: the Looks panel's Edit beside a show): two cues on a track, and the playhead. */
  timeline: (
    <>
      <path d="M3 19h18" />
      <rect x="3.5" y="10.5" width="6.5" height="5" rx="1.25" />
      <rect x="14" y="10.5" width="6.5" height="5" rx="1.25" />
      <path d="M12 7.5v14M10 3.5h4v2.5L12 8l-2-2z" />
    </>
  ),
  panel: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
    </>
  ),
  layers: <path d="M12 3l9 4.5-9 4.5-9-4.5z M3 12l9 4.5 9-4.5M3 16.5L12 21l9-4.5" />,
  eye: (
    <>
      <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  sliders: (
    <>
      <path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1" />
      <circle cx="15" cy="6" r="2" />
      <circle cx="9" cy="12" r="2" />
      <circle cx="17" cy="18" r="2" />
    </>
  ),
  pin: (
    <>
      <path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" />
      <circle cx="12" cy="10" r="2.5" />
    </>
  ),
  bolt: <path d="M13 2.5L4.5 14H11l-1 7.5L18.5 10H12z" />,
  chip: (
    <>
      <rect x="6" y="6" width="12" height="12" rx="2" />
      <path d="M9.5 2.5V6M14.5 2.5V6M9.5 18v3.5M14.5 18v3.5M2.5 9.5H6M2.5 14.5H6M18 9.5h3.5M18 14.5h3.5" />
    </>
  ),
  pulse: <path d="M2.5 12h4l3-7.5 5 15 3-7.5h4" />,
  ruler: <path d="M3 16.5L16.5 3l4.5 4.5L7.5 21z M7.5 12l2 2M10.5 9l2 2M13.5 6l2 2" />,
  more: (
    <>
      <circle cx="5.5" cy="12" r="1.2" />
      <circle cx="12" cy="12" r="1.2" />
      <circle cx="18.5" cy="12" r="1.2" />
    </>
  ),
  arrowup: <path d="M12 19.5V5M5.5 11.5L12 5l6.5 6.5" />,
  strip: (
    <>
      <path d="M3 12h18" />
      <circle cx="6" cy="12" r="1.6" />
      <circle cx="12" cy="12" r="1.6" />
      <circle cx="18" cy="12" r="1.6" />
    </>
  ),
  stripgap: (
    <>
      <path d="M3 12h5M16 12h5" />
      <circle cx="5.5" cy="12" r="1.6" />
      <circle cx="18.5" cy="12" r="1.6" />
      <path d="M10 9l4 6M14 9l-4 6" />
    </>
  ),
  // WR24 (kit/marks.ts): a gap between strips, and strips with no controller yet. The dot-cross-dot above is a light
  // that is out, and only that.
  /** A gap between two strips: two strips' ends, each closed by a bar, facing an empty space. */
  gap: (
    <>
      <path d="M2.5 12H8M16 12h5.5M8 8.5v7M16 8.5v7" />
      <circle cx="4.5" cy="12" r="1.6" />
      <circle cx="19.5" cy="12" r="1.6" />
    </>
  ),
  /** No controller yet: a strip whose lead ends in a plug with nothing to go in. */
  unwired: (
    <>
      <path d="M2.5 15.5H12" />
      <circle cx="4.5" cy="15.5" r="1.6" />
      <circle cx="10.5" cy="15.5" r="1.6" />
      <path d="M12 15.5h2.5a2.5 2.5 0 0 0 2.5-2.5V11 M14.5 11h5V8h-5z M16 8V5M18 8V5" />
    </>
  ),
  dimmer: <path d="M4 18.5h16 M4 18.5L20 6v12.5" />,
  view: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5v17M3.5 12h17" />
    </>
  ),
  places: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
    </>
  ),
  cal: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </>
  ),
  hand: <path d="M8 11V5.5a1.5 1.5 0 0 1 3 0V10M11 10V4.5a1.5 1.5 0 0 1 3 0V10M14 10V6a1.5 1.5 0 0 1 3 0v8a6.5 6.5 0 0 1-6.5 6.5c-2.5 0-4-1-5.5-3.5l-2-3.5a1.4 1.4 0 0 1 2.4-1.4L8 14" />,
  save: <path d="M6 3.5h12a1 1 0 0 1 1 1V21l-7-4-7 4V4.5a1 1 0 0 1 1-1z" />,
  wifi: (
    <>
      <path d="M2.5 9a14 14 0 0 1 19 0M6 12.5a9 9 0 0 1 12 0M9.5 16a4 4 0 0 1 5 0" />
      <circle cx="12" cy="19.5" r=".6" />
    </>
  ),
  screens: (
    <>
      <rect x="3" y="4.5" width="13" height="9.5" rx="1.5" />
      <rect x="15" y="9" width="6" height="11" rx="1.5" />
      <path d="M7 18.5h5" />
    </>
  ),
  history: <path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8.5 M3.5 4v4.5H8M12 7.5V12l3 2" />,
  shuffle: <path d="M3 7h3.2a4 4 0 0 1 3.4 1.9l4.8 6.2A4 4 0 0 0 17.8 17H21 M3 17h3.2a4 4 0 0 0 3.4-1.9M14.4 8.9A4 4 0 0 1 17.8 7H21 M18.5 4.5L21 7l-2.5 2.5M18.5 14.5L21 17l-2.5 2.5" />,
  ext: <path d="M9 7h8v8M17 7L7 17" />,
  // an open ring: trying again (the reconnecting line)
  retry: <path d="M20.5 12a8.5 8.5 0 1 1-2.5-6" />,

  // The six travel pictograms.
  'travel-roofline': <path d="M2.5 15l6-7 4.5 5 4-4.5 4.5 5 M18.5 13.5h3v-3" />,
  'travel-sweep': <path d="M5 5v14M10 5v14M15 5v14 M17 12h5M19.5 9.5L22 12l-2.5 2.5" />,
  'travel-ripple': (
    <>
      <circle cx="12" cy="12" r="1.5" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="12" cy="12" r="9" />
    </>
  ),
  'travel-around': (
    <>
      <path d="M20.5 12a8.5 8.5 0 1 1-3-6.5 M18 2v4h-4" />
      <circle cx="12" cy="12" r="1.2" />
    </>
  ),
  'travel-route': (
    <>
      <circle cx="5" cy="18" r="2" />
      <circle cx="19" cy="6" r="2" />
      <path d="M7 18h4a3 3 0 0 0 3-3V9a3 3 0 0 1 3-3" />
    </>
  ),
  'travel-each': <path d="M4 7h13M4 12h13M4 17h13 M15 5l2 2-2 2M15 10l2 2-2 2M15 15l2 2-2 2" />,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof SHAPES;

/** ICON_NAMES lists the family, in the order ui.js gives it, for /kit. */
export const ICON_NAMES = Object.keys(SHAPES) as IconName[];

/** The six ways a pattern travels (kit/travels.ts, pure, for the screens' tested modules). */
export { TRAVELS } from './travels.ts';

/** One meaning, one mark (kit/marks.ts, WR24): a light that is out, a gap between strips, no controller yet. */
export { MARKS } from './marks.ts';

/**
 * Sizes in px: 22 is the family's own, 18 small (in a small button or a
 * line of text), 26 large. 14 is the one exception, for the check of a
 * chosen chip, segment, rung, tile or swatch (--icon-xs), drawn heavier.
 */
export function Icon({ name, size = 22, filled = false, className }: { name: IconName; size?: 14 | 18 | 22 | 26; filled?: boolean; className?: string | undefined }) {
  const cls = cx(styles.icon, size === 14 && styles.xs, size === 18 && styles.s, size === 26 && styles.l, filled && styles.filled, className);
  return (
    <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {SHAPES[name]}
    </svg>
  );
}
