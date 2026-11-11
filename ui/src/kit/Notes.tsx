// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Words the kit draws that are not controls.
//
//   Tag          a status on its own line under a name: "Changed here",
//                "On the house" (warm), "Trying on" (cool), "Needs you"
//                (amber). A chip is a control; a tag is not.
//   ContextLine  where a screen's changes go, said once at its top: warm,
//                "Changes show on the house as you make them", or cool,
//                "Trying on · this screen only".
//   Notice       a line with an icon that says what is going on and, where
//                there is one, what to do: `bad` is the red line (a command
//                failed, the connection is lost), `warn` the amber note
//                (the power supply is holding the lights back), `cool` the
//                practice bar. An action may sit at its end.

import type { ReactNode } from 'react';
import { useTopic } from '../api/useTopic.ts';
import { Icon, type IconName } from './Icon.tsx';
import styles from './Notes.module.css';
import { cx } from '../styles/cx.ts';

export function Tag({ tone = 'plain', children }: { tone?: 'plain' | 'real' | 'cool' | 'warn'; children: ReactNode }) {
  return <span className={cx(styles.tag, styles[tone])}>{children}</span>;
}

/**
 * ContextLine says at the top of a screen where its changes go: warm, "on
 * the house as you make them"; cool, "this screen only" (a try-on). In
 * practice mode nothing reaches the real lights, so the warm line is cool
 * and says so.
 */
export function ContextLine({ cool = false }: { cool?: boolean }) {
  const practice = useTopic('server')?.practice ?? false;
  if (practice && !cool) {
    return (
      <p className={cx(styles.context, styles.coolLine)} data-practice>
        <Icon name="eye" size={18} />
        Practice mode · changes show on this screen only
      </p>
    );
  }
  return cool ? (
    <p className={cx(styles.context, styles.coolLine)}>
      <Icon name="eye" size={18} />
      Trying on · this screen only
    </p>
  ) : (
    <p className={cx(styles.context)}>
      <span className={cx(styles.dot)} aria-hidden="true" />
      Changes show on the house as you make them
    </p>
  );
}

const NOTICE_ICON: Record<'bad' | 'warn' | 'cool', IconName> = { bad: 'alert', warn: 'bolt', cool: 'eye' };

export function Notice({ tone, icon, action, live = false, children }: { tone: 'bad' | 'warn' | 'cool'; icon?: IconName; action?: ReactNode; live?: boolean; children: ReactNode }) {
  return (
    <div className={cx(styles.notice, styles[`n_${tone}`])} {...(live ? { role: tone === 'bad' ? 'alert' : 'status' } : {})}>
      <Icon name={icon ?? NOTICE_ICON[tone]} className={cx(styles.noticeIcon)} />
      <p className={cx(styles.noticeWords)}>{children}</p>
      {action && <span className={cx(styles.action)}>{action}</span>}
    </div>
  );
}
