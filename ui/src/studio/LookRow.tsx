// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A look's row in the stack (d-studio): its name, a See-through tag, its
// brightness at the right of the first line, and its place under it. A
// long name wraps and the row grows; the percent stays on the first line.
// Pressing it chooses the row (its settings open beside the house), which
// changes no lights.
//
// It is the studio's own, from the kit's StackRow (FX2b, SB2): the line
// that says an edit is this screen's only is not in the button, where it
// came before the row's third line (its strip, its menu button, its
// handles); the stack draws it under that line, as the design orders them.
//
// "Where I am" (the chosen row) is a quiet band with a hairline and no
// check, as ListRow's current row is.

import type React from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { defined, Reasoned, useGated, type Gated } from '../kit/control.tsx';
import { Tag } from '../kit/Notes.tsx';
import styles from './LookRow.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export interface LookRowProps extends Gated {
  name: string;
  percent: number;
  place: string;
  sheer?: boolean;
  /** An edit of it is waiting: its value and place are as they will be. */
  editing?: boolean;
  chosen?: boolean;
  /** The spoken name: the look, its brightness and its place. */
  label: string;
  /** The row's key, for the stack and the tests (data-row). */
  rowKey: string;
  /** Someone else changed it: who, for a minute, on its own line under the name. */
  tag?: string | null;
  /** In the stack's order of stops (D3a): reached by the arrows, not by Tab. */
  arrowStop?: boolean;
  /** Its element, for the stack's arrows and its menu's place. */
  buttonRef?: React.Ref<HTMLButtonElement>;
  onPress?: () => void;
  onHover?: (on: boolean) => void;
}

export function LookRow({ name, percent, place, sheer = false, editing = false, chosen = false, label, rowKey, tag = null, arrowStop = false, buttonRef, onPress, onHover, ...gate }: LookRowProps) {
  const { isDisabled, reason, report, guard } = useGated(gate);
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard} block>
      {(describedBy) => (
        <AriaButton
          className={cx(styles.row, chosen && styles.chosen)}
          isDisabled={isDisabled}
          aria-label={tag ? `${label}, ${tag}` : label}
          data-row={rowKey}
          {...(arrowStop ? { excludeFromTabOrder: true } : {})}
          {...(buttonRef ? { ref: buttonRef } : {})}
          {...(chosen ? { 'aria-current': 'true' as const } : {})}
          {...defined({ 'aria-describedby': describedBy, onPress: onPress && report('press', onPress) })}
          {...(onHover ? { onHoverStart: report('hoverStart', () => onHover(true)), onHoverEnd: report('hoverEnd', () => onHover(false)) } : {})}
        >
          <span className={styles.line1}>
            <span className={cx(text.m, styles.name)}>
              {name}
              {sheer && (
                <>
                  {' '}
                  <Tag>See-through</Tag>
                </>
              )}
            </span>
            <span className={cx(text.m, styles.pct, editing && styles.cool)}>{percent}%</span>
          </span>
          {tag && (
            <span className={styles.tagLine} data-tag>
              <Tag>{tag}</Tag>
            </span>
          )}
          <span className={cx(text.m, styles.place, editing && styles.cool)}>{place}</span>
        </AriaButton>
      )}
    </Reasoned>
  );
}
