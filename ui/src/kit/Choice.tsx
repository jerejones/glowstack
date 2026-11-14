// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// One of a few (up to four): segmented buttons in a pill. Chosen is a fill
// with a check; every segment keeps an empty slot for the check, so labels
// do not jump when the choice moves, and segments take their widths from
// their words. Beyond four, a ChoiceList.
//
// They are real buttons in React Aria's ToggleButtonGroup with one
// selection: a radio group to assistive technology, the arrows move between
// segments and Space or Enter chooses. Focus and chosen show at once: the
// fill and check stay, and the warm ring goes 3 px around the segment.

import type { Key } from 'react-aria-components';
import { ToggleButton, ToggleButtonGroup } from 'react-aria-components';
import { Icon } from './Icon.tsx';
import { defined, demoAttrs, Reasoned, useGated, type Demo, type Gated } from './control.tsx';
import styles from './Choice.module.css';
import { cx } from '../styles/cx.ts';

export interface Option<K extends string = string> {
  id: K;
  label: string;
}

export interface ChoiceProps<K extends string> extends Gated {
  /** The group's spoken name ("Quick light, for"). */
  label: string;
  options: readonly Option<K>[];
  value: K;
  onChange?: (value: K) => void;
  /** Draws a state on the chosen segment (/kit only). */
  demo?: Demo | undefined;
  /** Equal widths, where the segments are units of one value (3 m · 10 ft · 180 lights). */
  equal?: boolean;
}

export function Choice<K extends string>({ label, options, value, onChange, demo, equal = false, ...gate }: ChoiceProps<K>) {
  const { isDisabled, reason, report, guard } = useGated(gate);
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard} block>
      {(describedBy) => (
        <ToggleButtonGroup
          className={cx(styles.group, equal && styles.equal, options.length === 4 && styles.four)}
          aria-label={label}
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={[value]}
          isDisabled={isDisabled}
          // Reported in the render: a choice runs the handler committed at its event, with the option it pressed (committed.ts).
          onSelectionChange={report('change', (keys: Set<Key>) => {
            const [k] = keys;
            if (k !== undefined) onChange?.(String(k) as K);
          })}
          {...defined({ 'aria-describedby': describedBy })}
        >
          {options.map((o) => (
            <ToggleButton key={o.id} id={o.id} className={cx(styles.seg)} {...defined({ 'aria-describedby': isDisabled ? describedBy : undefined })} {...demoAttrs(o.id === value ? demo : undefined)}>
              <span className={cx(styles.slot)} aria-hidden="true">
                {o.id === value && <Icon name="check" size={14} />}
              </span>
              <span className={cx(styles.words)}>{o.label}</span>
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      )}
    </Reasoned>
  );
}
