// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A look's row in the stack (d-studio): its name, a See-through tag, its
// brightness at the right of the first line, and its place under it. A
// long name wraps and the row grows; the percent stays on the first line.
// Pressing it chooses the row (its settings open beside the house), which
// changes no lights.
//
// It is the studio's own, from the kit's StackRow. FX2b, SB2: the line that
// says an edit is this screen's only is not in the button, where it came
// before the row's third line; the stack draws it under that line. SB4: what
// a row with an edit waiting says is the studio's (rowWords.ts): the value on
// the house in the ordinary color, the value waiting in the cool one, each
// worded, and the row itself marked as a try-on.
//
// "Where I am" (the chosen row) is a quiet band with a hairline and no
// check, as ListRow's current row is.

import type React from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { defined, Reasoned, useGated, type Gated } from '../kit/control.tsx';
import { Tag } from '../kit/Notes.tsx';
import type { RowWords } from './rowWords.ts';
import styles from './LookRow.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export interface LookRowProps extends Gated {
  name: string;
  words: RowWords;
  /** "· 9 min left", when it takes itself off: after the place, in the place's color. */
  until?: string | null;
  sheer?: boolean;
  chosen?: boolean;
  rowKey: string;
  /** Someone else changed it: who, for a minute, on its own line under the name. */
  tag?: string | null;
  /** In the stack's order of stops (D3a): reached by the arrows, not by Tab. */
  arrowStop?: boolean;
  buttonRef?: React.Ref<HTMLButtonElement>;
  onPress?: () => void;
  onHover?: (on: boolean) => void;
  /** Room held at its last line's end for the stack's folded "Why?" (FX2d, SC3), so the two never overlap. */
  endRoom?: boolean;
}

export function LookRow({ name, words, until = null, sheer = false, chosen = false, rowKey, tag = null, arrowStop = false, buttonRef, onPress, onHover, endRoom = false, ...gate }: LookRowProps) {
  const { isDisabled, reason, report, guard } = useGated(gate);
  const last = words.lines.length - 1;
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard} block>
      {(describedBy) => (
        <AriaButton
          className={cx(styles.row, chosen && styles.chosen, words.trying && styles.trying)}
          isDisabled={isDisabled}
          aria-label={tag ? `${words.label}, ${tag}` : words.label}
          data-row={rowKey}
          {...(words.trying ? { 'data-row-trying': '' } : {})}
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
            {words.percent !== null && <span className={cx(text.m, styles.pct)} data-row-pct>{words.percent}</span>}
          </span>
          {tag && (
            <span className={styles.tagLine} data-tag>
              <Tag>{tag}</Tag>
            </span>
          )}
          {words.lines.map((l, li) => (
            <span key={li} className={cx(text.m, styles.place, endRoom && li === last && styles.endRoom)} data-row-words-line={li}>
              {l.parts.map((p, pi) => (
                <span key={pi} className={cx(p.tone === 'cool' && styles.cool, p.held && styles.held, p.room !== undefined && styles.room)} {...(p.held ? { 'aria-hidden': 'true' as const, 'data-held': '' } : p.tone === 'cool' ? { 'data-waiting': '' } : {})}>
                  {/* The widest value it can take, unseen, holding the box's width (review 1, M2): it wraps as one piece, the
                      same before a value waits and after. */}
                  {p.room !== undefined && (
                    <span className={styles.roomSizer} aria-hidden="true">
                      {p.room}
                    </span>
                  )}
                  {p.room !== undefined ? <span className={styles.roomText}>{p.text}</span> : p.text}
                </span>
              ))}
              {until && li === last && ` · ${until}`}
            </span>
          ))}
        </AriaButton>
      )}
    </Reasoned>
  );
}
