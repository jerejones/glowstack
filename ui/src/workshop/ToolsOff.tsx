// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Owner tools are off on this phone (W1; lifted from Calibrate's gate,
// FX3a, WS33): a household phone does not reach the Workshop, by its tab or
// by any address. The phone shell puts this in place of every Workshop
// route's screen (the Workshop's home, Health's details, the views,
// Calibrate and its sheets), so nothing under it mounts: no topic is
// watched and no control can send. This phone's settings bring the tools
// back, deliberately. The three desk-job pages keep their own screen.

import { Link } from '../app/Link.tsx';
import { Heading } from '../app/Screens.tsx';
import styles from './ToolsOff.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export function ToolsOff({ title }: { title: string }) {
  return (
    <div className={styles.screen} data-tools-off data-calibrate="tools-off">
      <Heading className={cx(text.d2, styles.title)}>{title}</Heading>
      <p className={cx(text.b, styles.says)}>Owner tools are off on this phone, so the Workshop is not here. To use it, turn on owner tools in This phone’s settings.</p>
      <Link to="device" className={cx(text.b, styles.link)}>
        This phone
      </Link>
    </div>
  );
}
