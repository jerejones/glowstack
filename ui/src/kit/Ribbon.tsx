// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A ribbon: a still picture of a look, made of dots in its colors (ui.css's
// .rib), for a row, a favorite or a band's dot. A moving thumbnail drawn
// from the look's sprite is a screen's (plan 3.4: thumbnails are a 2-D
// canvas); this is its still form and its loading form. Disabled or stale,
// it loses its color (the picture treatment F1b.7 made tokens).
// It is a picture beside words, so it is hidden from assistive technology.

import { cssColor } from '../styles/color.ts';
import { vars } from '../styles/vars.ts';
import styles from './Ribbon.module.css';
import { cx } from '../styles/cx.ts';

/** A color as three channels, 0 to 255. */
export type RGB = readonly [number, number, number];

/** lookGradient is the paint of a picture of a look (a ribbon, a brightness strip), built from data with cssColor(). */
export function lookGradient(colors: readonly RGB[]): string {
  if (colors.length === 1) {
    const c = cssColor(...(colors[0] as RGB));
    return `linear-gradient(${c}, ${c})`;
  }
  return `linear-gradient(90deg, ${colors.map((c) => cssColor(...c)).join(', ')})`;
}

/** `fill`: the ribbon is as wide as its line (the color sheet's strip), not `width`. */
export function Ribbon({ colors, width = 48, height = 30, off = false, round = false, fill = false }: { colors: readonly RGB[]; width?: number; height?: number; off?: boolean; round?: boolean; fill?: boolean }) {
  return (
    <span
      className={cx(styles.ribbon, off && styles.off, round && styles.round, fill && styles.fill)}
      aria-hidden="true"
      style={vars({ '--w': `${width}px`, '--hgt': `${height}px`, '--look': lookGradient(colors) })}
    />
  );
}
