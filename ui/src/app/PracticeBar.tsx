// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Practice mode (the design's "States the design has to carry"): when the
// server sends nothing to the real lights, everything is screen-only, so
// the app says so in the kit's cool bar under the header: "Practice mode:
// the real lights are not connected". The phone draws it at the top of its
// column on every screen, and the dashboard card under its first line.

import { useTopic } from '../api/useTopic.ts';
import { Notice } from '../kit/Notes.tsx';
import { WORDS } from '../words.ts';
import styles from './PracticeBar.module.css';

/** PracticeBar is the cool bar while the server is in practice mode, and nothing otherwise. */
export function PracticeBar() {
  const practice = useTopic('server')?.practice ?? false;
  if (!practice) return null;
  return (
    <div className={styles.bar} data-practice>
      <Notice tone="cool">
        <strong>{WORDS.practiceTitle}</strong> {WORDS.practiceWhy}
      </Notice>
    </div>
  );
}
