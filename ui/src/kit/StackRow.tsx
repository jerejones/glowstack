// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A look's row in the studio's stack (d-studio): its name, a See-through
// tag, its brightness at the right of the first line, and its place under
// it. A long name wraps and the row grows; the percent stays on the first
// line. Pressing it chooses the row (its settings open beside the house),
// which changes no lights. A row with an edit waiting says so in the cool
// color: the value as it will be, and a line under it.
//
// "Where I am" (the chosen row) is a quiet band with a hairline and no
// check, as ListRow's current row is.

import type React from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { defined, demoAttrs, Reasoned, useGated, type Demo, type Gated } from './control.tsx';
import { Tag } from './Notes.tsx';
import styles from './StackRow.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export interface StackRowProps extends Gated {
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
  rowKey?: string;
  /** Someone else changed it: who, for a minute ("Home Assistant · just now"), on its own line under the name. */
  tag?: string | null;
  /** In the stack's order of stops (D3a): reached by the arrows, not by Tab. */
  arrowStop?: boolean;
  /** Its element, for the stack's arrows and its menu's place. */
  buttonRef?: React.Ref<HTMLButtonElement>;
  onPress?: () => void;
  onHover?: (on: boolean) => void;
  demo?: Demo | undefined;
}

export function StackRow({ name, percent, place, sheer = false, editing = false, chosen = false, label, rowKey, tag = null, arrowStop = false, buttonRef, onPress, onHover, demo, ...gate }: StackRowProps) {
  const { isDisabled, reason, report, guard } = useGated(gate);
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard} block>
      {(describedBy) => (
        <AriaButton
          className={cx(styles.row, chosen && styles.chosen)}
          isDisabled={isDisabled}
          aria-label={tag ? `${label}, ${tag}` : label}
          {...(arrowStop ? { excludeFromTabOrder: true } : {})}
          {...(buttonRef ? { ref: buttonRef } : {})}
          {...(rowKey ? { 'data-row': rowKey } : {})}
          {...(chosen ? { 'aria-current': 'true' as const } : {})}
          {...defined({ 'aria-describedby': describedBy, onPress: onPress && report('press', onPress) })}
          {...(onHover ? { onHoverStart: report('hoverStart', () => onHover(true)), onHoverEnd: report('hoverEnd', () => onHover(false)) } : {})}
          {...demoAttrs(demo)}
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
          {editing && <span className={cx(text.m, styles.note)}>This screen only · Enter puts it on the house · Esc drops it</span>}
        </AriaButton>
      )}
    </Reasoned>
  );
}
