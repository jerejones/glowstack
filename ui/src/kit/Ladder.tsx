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
import { startFor } from './chipRow.ts';
import type { Option } from './Choice.tsx';
import { defined, demoAttrs, Guarded, useGated, useSharedReason, type Demo, type Gated } from './control.tsx';
import styles from './Ladder.module.css';
import { cx } from '../styles/cx.ts';


export interface LadderProps extends Gated {
  label: string;
  rungs: readonly Option[];
  value: string;
  onChange?: (id: string) => void;
  /** Bring the chosen rung into the row's view (a place's screen, WP4's P5.2). */
  showChosen?: boolean;
  demo?: Demo | undefined;
}

export function Ladder({ label, rungs, value, onChange, showChosen = false, demo, ...gate }: LadderProps) {
  const { isDisabled, reason, report, guard } = useGated(gate);
  return (
    <ChipRow label={label} reason={reason}>
      <Guarded guard={guard}>
      <Rungs label={label} rungs={rungs} value={value} isDisabled={isDisabled} showChosen={showChosen} {...defined({ onChange: onChange && report('change', onChange), demo })} />
      </Guarded>
    </ChipRow>
  );
}

/** The rungs, inside the ChipRow so they are described by its reason line. */
function Rungs({ label, rungs, value, isDisabled, showChosen, onChange, demo }: { label: string; rungs: readonly Option[]; value: string; isDisabled: boolean; showChosen: boolean; onChange?: (id: string) => void; demo?: Demo }) {
  const why = useSharedReason();
  // With showChosen, the chosen rung is scrolled into the row's view, clear of its fade: when it changes,
  // and when the rungs' own size changes (the fonts arriving, the text size). Not when the row's size
  // changes (its arrows come and go with its scroll, ChipRow), and never while focus is in the row. Only
  // where asked (a place's screen): on /kit's demo ladders, scrolled so when they mount, /kit's Tab walk
  // fell to the page at one of them (WP4, the merge of 2026-11-13; the cause is not found).
  const group = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const g = group.current;
    let row = g?.parentElement ?? null;
    while (row && !/auto|scroll/.test(getComputedStyle(row).overflowX)) row = row.parentElement;
    if (!showChosen || !g || !row) return;
    const scroller = row;
    // Sideways only: the page itself never moves for it.
    const show = () => {
      if (scroller.parentElement?.contains(document.activeElement)) return;
      const all = [...g.querySelectorAll<HTMLElement>('button')];
      const chosen = all.findIndex((x) => x.hasAttribute('data-selected'));
      if (chosen < 0) return;
      const fade = 48; // the row's fade at its right edge (ChipRow)
      // Each chip's start and end in the row's own coordinates: the row lands on a chip's start (FX1, D26).
      const v = scroller.getBoundingClientRect();
      const chips = all.map((x) => {
        const r = x.getBoundingClientRect();
        return { start: r.left - v.left + scroller.scrollLeft, end: r.right - v.left + scroller.scrollLeft };
      });
      scroller.scrollLeft = startFor(chips, chosen, scroller.clientWidth, fade);
    };
    show();
    const rungs = new ResizeObserver(show);
    rungs.observe(g);
    return () => rungs.disconnect();
  }, [value, showChosen]);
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
