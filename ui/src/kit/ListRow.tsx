// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A row in a list that opens something (a look in Looks, a tool, a
// setting's own sheet): a picture, its name, a second line, then its value
// and an arrow at the right. It is a link through the app's router when it
// goes to a page (`to`), a button otherwise (`onPress`).
//
// "Where I am" (the row whose thing is open beside the list) is a firmer
// surface with a hairline and no check: never the warm ring, never a fill
// with a check. A row has no surface when it rests, so disabled it gains
// none: its words step to the disabled color and its picture loses color.

import type { ReactNode } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { Link } from '../app/Link.tsx';
import { Icon } from './Icon.tsx';
import { defined, demoAttrs, Reasoned, useGated, type Demo, type Gated } from './control.tsx';
import styles from './ListRow.module.css';
import { cx } from '../styles/cx.ts';

export interface ListRowProps extends Gated {
  name: string;
  sub?: string | undefined;
  /** At the left: a ribbon, an icon. */
  picture?: ReactNode;
  /** At the right, before the arrow: the setting's value in words. */
  value?: string | undefined;
  /** The arrow at the right: it opens something. */
  arrow?: boolean;
  /** Where I am. */
  current?: boolean;
  to?: string | undefined;
  onPress?: () => void;
  demo?: Demo | undefined;
  /** 'compact' (K-dense): 40 px tall at a desk (--h-row-sm), growing with its words; a phone's row is as always. */
  density?: 'regular' | 'compact' | undefined;
}

export function ListRow({ name, sub, picture, value, arrow = true, current = false, to, onPress, demo, density, ...gate }: ListRowProps) {
  const { isDisabled, reason, report, guard } = useGated(gate);
  const body = (
    <>
      {picture && <span className={cx(styles.picture)}>{picture}</span>}
      <span className={cx(styles.words)}>
        <span className={cx(styles.name)}>{name}</span>
        {sub && <span className={cx(styles.sub)}>{sub}</span>}
      </span>
      {value && <span className={cx(styles.value)}>{value}</span>}
      {arrow && <Icon name="right" size={18} className={cx(styles.arrow)} />}
    </>
  );
  const cls = cx(styles.row, current && styles.current, density === 'compact' && styles.compact);
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard} block>
      {(describedBy) =>
        to !== undefined && !isDisabled ? (
          <Link to={to} className={cls} current={current} {...defined({ 'aria-describedby': describedBy })} {...demoAttrs(demo)}>
            {body}
          </Link>
        ) : (
          <AriaButton className={cls} isDisabled={isDisabled} {...defined({ 'aria-describedby': describedBy, onPress: onPress && report('press', onPress) })} {...(current ? { 'aria-current': 'true' as const } : {})} {...demoAttrs(demo)}>
            {body}
          </AriaButton>
        )
      }
    </Reasoned>
  );
}
