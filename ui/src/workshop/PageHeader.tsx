// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// One header for every Workshop page at a desk (FX3a, WS52): the design's
// "its name and one line of what it is for across the top". The name, and
// beside it what the page totals where it has one (WS18); under the name,
// on its own line, what the page is for; between them, where a page has
// one, a way among its sibling pages. No eyebrow: the Workshop's pages at
// the left already say where this is. Calibrate, Places and Schedule take
// it in their own packages (FX3b, FX3c).

import type { ReactNode } from 'react';
import { Heading } from '../app/Screens.tsx';
import styles from './PageHeader.module.css';
import text from '../styles/type.module.css';
import read from './Read.module.css';
import { cx } from '../styles/cx.ts';

export function PageHeader({ title, says, figure, nav }: { title: string; says: string; figure?: ReactNode; nav?: ReactNode }) {
  return (
    <header className={styles.header} data-page-header>
      <div className={styles.nameRow}>
        <Heading className={cx(text.d2, styles.title)}>{title}</Heading>
        {figure && <span className={cx(text.b, styles.figure)}>{figure}</span>}
      </div>
      {nav}
      <p className={cx(text.m, read.read, styles.says)}>{says}</p>
    </header>
  );
}
