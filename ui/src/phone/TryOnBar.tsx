// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The try-on, shrunk: leave the trying-on screen and the try-on stays, as
// a cool bar above the tabs ("Trying on Northern veil · Put on"), the way a music
// app keeps the current song. It is never lost and never applied by
// accident: the bar opens the try-on, where Put on is. While it is going
// on (left with Back), the bar says "Putting on…" or "Checking…". A try-on lost
// with the session (a restart) is said here, by name, until dismissed.

import { useLostTryOn, useMine } from '../api/mine.ts';
import { usePutting, useShownTryOn } from './putting.ts';
import { tryOnName } from './tryName.ts';
import { IconButton } from '../kit/IconButton.tsx';
import type { Link as AppLink } from '../app/Link.tsx';
import { pathTo } from '../app/routes.ts';
import { Icon } from '../kit/Icon.tsx';
import { WORDS } from '../words.ts';
import styles from './TryOnBar.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

/**
 * TryOnBar loads after the first paint (phone/PhoneShell.tsx). The app's
 * Link comes from the shell: imported here, the bundler would move Link
 * (and more with it) out of the first load into chunks of their own, and
 * the first load would grow by more than this module weighs.
 */
export function TryOnBar({ Link }: { Link: typeof AppLink }) {
  const lost = useLostTryOn();
  const put = usePutting();
  const looks = useShownTryOn()?.looks ?? [];
  const first = looks[0];
  if (!first && lost.name) {
    return (
      <div className={styles.slot} role="status">
        <p className={cx(text.b, styles.lost)}>
          <Icon name="alert" size={18} />
          <span className={styles.words}>{WORDS.tryOnLostNamed(lost.name)}</span>
          <IconButton icon="x" label={WORDS.dismiss} onPress={lost.dismiss} />
        </p>
      </div>
    );
  }
  if (!first) return null;
  const name = tryOnName(looks);
  const end = put.kind === 'putting' ? WORDS.puttingOn : put.kind === 'checking' ? WORDS.checking : WORDS.tryingOnBarPut;
  return (
    <div className={styles.slot}>
      <Link to={pathTo('try')} className={cx(text.b, styles.bar)}>
        <Icon name="eye" size={18} />
        <span className={styles.words}>{WORDS.tryingOnBar(name)}</span>
        <span className={styles.put}>
          {end}
          <Icon name="right" size={18} />
        </span>
      </Link>
    </div>
  );
}
