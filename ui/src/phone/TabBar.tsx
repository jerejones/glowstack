// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The phone's tab bar, in thumb reach: Tonight and Looks, and the
// Workshop's while this phone shows the owner's tools (This phone; ?tools=
// off hides it): app/device.ts's tabsFor says which. A tab is never disabled:
// moving between pages changes no lights, so the bar stays live while
// reconnecting. The current tab is "where I am": brighter words and a
// heavier icon, no check.

import { Link } from '../app/Link.tsx';
import { Icon, type IconName } from '../kit/Icon.tsx';
import { demoAttrs, type Demo } from '../kit/control.tsx';
import { WORDS } from '../words.ts';
import { tabsFor, useDevice, type TabId } from '../app/device.ts';
import styles from './TabBar.module.css';
import { cx } from '../styles/cx.ts';
import { useRef } from 'react';
import { usePinnedHeight } from './pinned.ts';

const TABS: Readonly<Record<TabId, { to: string; label: string; icon: IconName }>> = {
  tonight: { to: '', label: 'Tonight', icon: 'home' },
  looks: { to: 'looks', label: 'Looks', icon: 'looks' },
  workshop: { to: 'workshop', label: 'Workshop', icon: 'wrench' },
};

export function TabBar({ current }: { current: TabId | undefined }) {
  const device = useDevice();
  // Its height, measured, is what the bands pinned above it stand on (pinned.ts).
  const ref = useRef<HTMLElement>(null);
  usePinnedHeight(ref, '--tabs-h');
  return (
    <nav ref={ref} className={styles.bar} aria-label={WORDS.tabs} data-tabs>
      {tabsFor(device).map((id) => ({ id, ...TABS[id] })).map((t) => (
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
