// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Where a setting is made, under the owner's steps that name it (FX6a,
// WT7): a quieter line headed "Where this is set", with the files' and
// fields' names, for the person who has to make it. Health's Power, its
// condition lists and the Power view say it the same way.

import { WHERE_SET } from './health.ts';
import styles from './WhereSet.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export function WhereSet({ children, className }: { children: string; className?: string | undefined }) {
  return (
    <div className={cx(styles.where, className)} data-where>
      <p className={cx(text.cap, styles.head)}>{WHERE_SET}</p>
      <p className={cx(text.m, styles.words)}>{children}</p>
    </div>
  );
}
