// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The try-on, shrunk: leave the trying-on screen and the try-on stays, as
// a cool bar above the tabs ("Trying on Northern veil · Put on"), the way a music
// app keeps the current song. It is never lost and never applied by
// accident: the bar opens the try-on, where Put on is.

import { useMine } from '../api/mine.ts';
import { Link } from '../app/Link.tsx';
import { pathTo } from '../app/routes.ts';
import { Icon } from '../kit/Icon.tsx';
import { WORDS } from '../words.ts';
import styles from './TryOnBar.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export function TryOnBar() {
  const mine = useMine();
  const looks = mine?.tryon?.looks ?? [];
  const first = looks[0];
  if (!first) return null;
  const name = looks.length > 1 ? `${first.name} and ${looks.length - 1} more` : first.name;
  return (
    <div className={styles.slot}>
      <Link to={pathTo('try')} className={cx(text.b, styles.bar)}>
        <Icon name="eye" size={18} />
        <span className={styles.words}>{WORDS.tryingOnBar(name)}</span>
        <span className={styles.put}>
          {WORDS.tryingOnBarPut}
          <Icon name="right" size={18} />
        </span>
      </Link>
    </div>
  );
}
