// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The place ladder (A place, p-place.png): the places around a strip,
// smallest first, an arrow between each and the next wider one. One rung is
// chosen: a fill with a check. It is one choice among several, so it is a
// ToggleButtonGroup with one selection, and it scrolls sideways in a
// ChipRow when the rungs are wider than the screen.

import { Fragment, useEffect, useRef } from 'react';
import type { Key } from 'react-aria-components';
import { ToggleButton, ToggleButtonGroup } from 'react-aria-components';
import { Icon } from './Icon.tsx';
import { ChipRow } from './Chip.tsx';
import type { Option } from './Choice.tsx';
import { defined, demoAttrs, Guarded, useGated, useSharedReason, type Demo, type Gated } from './control.tsx';
import styles from './Ladder.module.css';
import { cx } from '../styles/cx.ts';


export interface LadderProps extends Gated {
  label: string;
  rungs: readonly Option[];
  value: string;
  onChange?: (id: string) => void;
  demo?: Demo | undefined;
}

export function Ladder({ label, rungs, value, onChange, demo, ...gate }: LadderProps) {
  const { isDisabled, reason, report, guard } = useGated(gate);
  return (
    <ChipRow label={label} reason={reason}>
      <Guarded guard={guard}>
      <Rungs label={label} rungs={rungs} value={value} isDisabled={isDisabled} {...defined({ onChange: onChange && report(onChange), demo })} />
      </Guarded>
    </ChipRow>
  );
}

/** The rungs, inside the ChipRow so they are described by its reason line. */
function Rungs({ label, rungs, value, isDisabled, onChange, demo }: { label: string; rungs: readonly Option[]; value: string; isDisabled: boolean; onChange?: (id: string) => void; demo?: Demo }) {
  const why = useSharedReason();
  // The chosen rung is scrolled into the row's view, clear of its fade.
  const group = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const g = group.current;
    let row = g?.parentElement ?? null;
    while (row && !/auto|scroll/.test(getComputedStyle(row).overflowX)) row = row.parentElement;
    if (!g || !row) return;
    const scroller = row;
    // Sideways only: the page itself never moves for it. Again whenever the row's size settles (fonts, text size).
    const show = () => {
      const rung = g.querySelector<HTMLElement>('[data-selected]');
      if (!rung) return;
      const r = rung.getBoundingClientRect();
      const v = scroller.getBoundingClientRect();
      const fade = 48; // the row's fade at its right edge (ChipRow)
      if (r.left < v.left) scroller.scrollLeft -= v.left - r.left;
      else if (r.right > v.right - fade) scroller.scrollLeft += Math.min(r.right - (v.right - fade), r.left - v.left);
    };
    show();
    const ro = new ResizeObserver(show);
    ro.observe(scroller);
    ro.observe(g);
    return () => ro.disconnect();
  }, [value]);
  return (
      <ToggleButtonGroup
        ref={group}
        className={cx(styles.ladder)}
        aria-label={label}
        selectionMode="single"
        disallowEmptySelection
        selectedKeys={[value]}
        isDisabled={isDisabled}
        onSelectionChange={(keys: Set<Key>) => {
          const [k] = keys;
          if (k !== undefined) onChange?.(String(k));
        }}
        {...defined({ 'aria-describedby': isDisabled ? why : undefined })}
      >
        {rungs.map((r, i) => (
          <Fragment key={r.id}>
            {i > 0 && <Icon name="right" size={18} className={cx(styles.arrow)} />}
            <ToggleButton id={r.id} className={cx(styles.rung)} {...defined({ 'aria-describedby': isDisabled ? why : undefined })} {...demoAttrs(r.id === value ? demo : undefined)}>
              {r.id === value && <Icon name="check" size={14} />}
              <span>{r.label}</span>
            </ToggleButton>
          </Fragment>
        ))}
      </ToggleButtonGroup>
  );
}
