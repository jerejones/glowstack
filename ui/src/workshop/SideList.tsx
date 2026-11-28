// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Workshop's side navigation list, shared by every Workshop desk page.
// Kept out of WorkshopPage.tsx so the lazy-loaded desk pages do not form a
// circular dependency back to their router.

import type { ReactNode } from 'react';
import { Link } from '../app/Link.tsx';
import { VIEWS } from '../app/routes.ts';
import { Icon, type IconName } from '../kit/Icon.tsx';
import { cx } from '../styles/cx.ts';
import text from '../styles/type.module.css';
import styles from './Desk.module.css';
import { useHealth } from './useHealth.ts';
import { lastView } from './views/remember.ts';

/** The pages that are built, in the Workshop's order. Views opens on the view last used on this device. */
const PAGES: readonly { name: string; to: () => string; icon: IconName; routes: readonly string[] }[] = [
  { name: 'Health', to: () => 'workshop', icon: 'pulse', routes: ['workshop', 'health'] },
  { name: 'Calibrate', to: () => 'workshop/calibrate', icon: 'ruler', routes: ['calibrate', 'calibrate-strips', 'calibrate-problem', 'calibrate-menu'] },
  { name: 'Views', to: () => `workshop/views/${lastView(VIEWS)}`, icon: 'view', routes: ['view'] },
  { name: 'Places', to: () => 'workshop/places', icon: 'places', routes: ['places'] },
  { name: 'Travel paths', to: () => 'workshop/travel', icon: 'travel-route', routes: ['travel'] },
  { name: 'Schedule', to: () => 'workshop/schedule', icon: 'cal', routes: ['schedule'] },
];

/** The Workshop's pages at the left, the current one marked; Health carries how many things need you. */
export function SideList({ current, below }: { current: string; below?: ReactNode }) {
  const { health } = useHealth();
  const needs = health?.needs.length ?? 0;
  return (
    <nav className={styles.side} aria-label="The Workshop’s pages">
      <ul className={styles.pages}>
        {PAGES.map((p) => {
          const here = p.routes.includes(current);
          return (
            <li key={p.name}>
              <Link to={p.to()} className={cx(text.b, styles.page)} current={here}>
                <Icon name={p.icon} size={18} />
                <span className={styles.pageName}>{p.name}</span>
                {p.name === 'Health' && needs > 0 && (
                  <span className={cx(text.m, styles.count)} aria-label={`${needs} need you`}>
                    {needs}
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
      {below}
    </nav>
  );
}
