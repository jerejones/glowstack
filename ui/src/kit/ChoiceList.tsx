// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A row you choose: one of several, as a list (more than four choices, and
// any list a thing is chosen from: See-through, a palette, a place). Each
// row has its name and one line saying what it does; the chosen one is
// filled with a check, and every row keeps the check's slot so the names
// line up. A row may end in something of its own (`end`), drawn after its
// words.
//
// The rows are buttons in a ToggleButtonGroup with one selection, stacked:
// a radio group to assistive technology, the arrows move between rows.
// Chosen and focused show at once.

import type { ReactNode } from 'react';
import type { Key } from 'react-aria-components';
import { ToggleButton, ToggleButtonGroup } from 'react-aria-components';
import { Icon } from './Icon.tsx';
import { defined, demoAttrs, Reasoned, useGated, type Demo, type Gated } from './control.tsx';
import styles from './ChoiceList.module.css';
import { cx } from '../styles/cx.ts';

export interface Row {
  id: string;
  name: string;
  /** What it does, in one line. */
  says?: string | undefined;
  /** Drawn before the words: a palette's strip, a place's mark. */
  start?: ReactNode;
}

export interface ChoiceListProps extends Gated {
  label: string;
  rows: readonly Row[];
  value: string;
  onChange?: (id: string) => void;
  /** Draws a state on one row (/kit only). */
  demo?: { id: string; state: Demo } | undefined;
}

export function ChoiceList({ label, rows, value, onChange, demo, ...gate }: ChoiceListProps) {
  const { isDisabled, reason, report, guard } = useGated(gate);
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard} block>
      {(describedBy) => (
        <ToggleButtonGroup
          className={cx(styles.list)}
          aria-label={label}
          orientation="vertical"
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={[value]}
          isDisabled={isDisabled}
          // Reported in the render: a choice runs the handler committed at its event, with the option it pressed (committed.ts).
          onSelectionChange={report('change', (keys: Set<Key>) => {
            const [k] = keys;
            if (k !== undefined) onChange?.(String(k));
          })}
          {...defined({ 'aria-describedby': describedBy })}
        >
          {rows.map((r) => (
            <ToggleButton key={r.id} id={r.id} className={cx(styles.row)} {...defined({ 'aria-describedby': isDisabled ? describedBy : undefined })} {...demoAttrs(demo?.id === r.id ? demo.state : undefined)}>
              <span className={cx(styles.slot)} aria-hidden="true">
                {r.id === value && <Icon name="check" size={18} />}
              </span>
              {r.start}
              <span className={cx(styles.words)}>
                <span className={cx(styles.name)}>{r.name}</span>
                {r.says && <span className={cx(styles.says)}>{r.says}</span>}
              </span>
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      )}
    </Reasoned>
  );
}
