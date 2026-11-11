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

import { useSyncExternalStore, type ReactNode } from 'react';
import type { MORE_SHAPES } from './iconShapes.ts';
import styles from './Icon.module.css';
import { cx } from '../styles/cx.ts';

/**
 * The icons Tonight's first paint draws, and the small common ones; the
 * rest of the family is in iconShapes.tsx, loaded with the first screen
 * that is not Tonight (plan 3.4, "Lazy loading": loadIcons, which the
 * phone's later() and the desktop's lazy loaders wait for).
 */
const SHAPES = {
  home: <path d="M3 11l9-7 9 7v8a1.5 1.5 0 0 1-1.5 1.5H15v-6H9v6H4.5A1.5 1.5 0 0 1 3 19z" />,
  looks: <path d="M11 3.5l1.9 5.1 5.1 1.9-5.1 1.9L11 17.5l-1.9-5.1L4 10.5l5.1-1.9z M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" />,
  x: <path d="M18 6L6 18M6 6l12 12" />,
  right: <path d="M9 18l6-6-6-6" />,
  down: <path d="M6 9l6 6 6-6" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M2.5 12h2M19.5 12h2M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  alert: <path d="M10.3 4.2L2.3 18a2 2 0 0 0 1.7 3h16a2 2 0 0 0 1.7-3l-8-13.8a2 2 0 0 0-3.4 0z M12 9.5v4M12 17h.01" />,
  eye: (
    <>
      <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  more: (
    <>
      <circle cx="5.5" cy="12" r="1.2" />
      <circle cx="12" cy="12" r="1.2" />
      <circle cx="18.5" cy="12" r="1.2" />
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
  retry: <path d="M20.5 12a8.5 8.5 0 1 1-2.5-6" />,

  // The six travel pictograms.
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof SHAPES | keyof typeof MORE_SHAPES;

let more: Readonly<Record<string, string>> | null = null;
let loading: Promise<void> | null = null;
const told = new Set<() => void>();
const subscribe = (fn: () => void) => {
  told.add(fn);
  return () => told.delete(fn);
};

/** loadIcons fetches the rest of the family once; an icon drawn before it is in is drawn when it arrives. */
export function loadIcons(): Promise<void> {
  loading ??= import('./iconShapes.ts').then(
    (m) => {
      more = m.MORE_SHAPES;
      for (const fn of told) fn();
    },
    (err: unknown) => {
      loading = null; // asked again later, it tries again
      throw err;
    },
  );
  return loading;
}

/** The six ways a pattern travels (kit/travels.ts). */
export { TRAVELS } from './travels.ts';

/**
 * Sizes in px: 22 is the family's own, 18 small (in a small button or a
 * line of text), 26 large. 14 is the one exception, for the check of a
 * chosen chip, segment, rung, tile or swatch (--icon-xs), drawn heavier.
 */
export function Icon({ name, size = 22, filled = false, className }: { name: IconName; size?: 14 | 18 | 22 | 26; filled?: boolean; className?: string | undefined }) {
  const rest = useSyncExternalStore(subscribe, () => more);
  const own = (SHAPES as Readonly<Record<string, ReactNode>>)[name];
  const markup = own === undefined ? rest?.[name] : undefined;
  if (own === undefined && markup === undefined) void loadIcons().catch(() => undefined);
  const cls = cx(styles.icon, size === 14 && styles.xs, size === 18 && styles.s, size === 26 && styles.l, filled && styles.filled, className);
  return (
    // The rest of the family is markup (iconShapes.tsx): constants of this repo, drawn into the svg.
    <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" focusable="false" {...(markup === undefined ? {} : { dangerouslySetInnerHTML: { __html: markup } })}>
      {markup === undefined ? own : null}
    </svg>
  );
}
