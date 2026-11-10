// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The phone's tab bar, in thumb reach: Tonight and Looks. The Workshop's
// tab arrives with its first screen (slice W1). A tab is never disabled:
// moving between pages changes no lights, so the bar stays live while
// reconnecting. The current tab is "where I am": brighter words and a
// heavier icon, no check.

import { Link } from '../app/Link.tsx';
import { Icon, type IconName } from '../kit/Icon.tsx';
import { WORDS } from '../words.ts';
import styles from './TabBar.module.css';
import { cx } from '../styles/cx.ts';

const TABS: readonly { id: 'tonight' | 'looks'; to: string; label: string; icon: IconName }[] = [
  { id: 'tonight', to: '', label: 'Tonight', icon: 'home' },
  { id: 'looks', to: 'looks', label: 'Looks', icon: 'looks' },
];

export function TabBar({ current }: { current: 'tonight' | 'looks' | undefined }) {
  return (
    <nav className={styles.bar} aria-label={WORDS.tabs}>
      {TABS.map((t) => (
        <Link key={t.id} to={t.to} className={cx(styles.tab)} current={current === t.id}>
          <Icon name={t.icon} />
          <span className={styles.label}>{t.label}</span>
        </Link>
      ))}
    </nav>
  );
}
