// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A ribbon: a still picture of a look, made of dots in its colors (ui.css's
// .rib), for a row, a favorite or a band's dot. A moving thumbnail drawn
// from the look's sprite is a screen's (plan 3.4: thumbnails are a 2-D
// canvas); this is its still form and its loading form. Disabled or stale,
// it loses its color (the picture treatment F1b.7 made tokens).
// It is a picture beside words, so it is hidden from assistive technology.

import { lookGradient, type RGB } from './BrightnessStrip.tsx';
import { vars } from '../styles/vars.ts';
import styles from './Ribbon.module.css';
import { cx } from '../styles/cx.ts';

export function Ribbon({ colors, width = 48, height = 30, off = false, round = false }: { colors: readonly RGB[]; width?: number; height?: number; off?: boolean; round?: boolean }) {
  return (
    <span
      className={cx(styles.ribbon, off && styles.off, round && styles.round)}
      aria-hidden="true"
      style={vars({ '--w': `${width}px`, '--hgt': `${height}px`, '--look': lookGradient(colors) })}
    />
  );
}
