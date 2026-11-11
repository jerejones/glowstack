// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Practice mode (the design's "States the design has to carry"): when the
// server sends nothing to the real lights, everything is screen-only, so
// the app says so in the cool bar under the header: "Practice mode: the
// real lights are not connected". The phone draws it at the top of its
// column on every screen, and the dashboard card under its first line.
// It is the kit's cool notice in its look, drawn here with nothing of the
// kit's, so the phone's first load carries only these few lines.

import { useTopic } from '../api/useTopic.ts';
import { Icon } from '../kit/Icon.tsx';
import styles from './PracticeBar.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

/** PracticeBar is the cool bar while the server is in practice mode, and nothing otherwise. */
export function PracticeBar() {
  const practice = useTopic('server')?.practice ?? false;
  if (!practice) return null;
  return (
    <div className={styles.bar} data-practice>
      <p className={cx(text.b, styles.notice)}>
        <Icon name="eye" size={22} />
        <span>
          <strong>Practice mode:</strong> the real lights are not connected
        </span>
      </p>
    </div>
  );
}
