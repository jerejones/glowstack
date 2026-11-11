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
import { demoAttrs, type Demo } from '../kit/control.tsx';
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
        <Tab key={t.id} to={t.to} label={t.label} icon={t.icon} current={current === t.id} />
      ))}
    </nav>
  );
}

/** One tab. /kit draws its states with `demo`; `dot` says something behind it needs you. */
export function Tab({ to, label, icon, current, dot = false, demo }: { to: string; label: string; icon: IconName; current: boolean; dot?: boolean; demo?: Demo | undefined }) {
  return (
    <Link to={to} className={cx(styles.tab)} current={current} {...demoAttrs(demo)}>
      <span className={styles.iconBox}>
        <Icon name={icon} />
        {dot && <span className={styles.dot} aria-hidden="true" />}
      </span>
      <span className={styles.label}>{label}</span>
    </Link>
  );
}
