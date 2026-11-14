// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A chip: a filter that is on or off ("Favorites", "Calm"). Chosen is a
// fill with a check, and the chip grows by the check's width. It is React
// Aria's ToggleButton, so it is pressed or not to assistive technology. A
// chip is 44 px on the phone and 32 at a desk.
//
// ChipRow is the one row of chips that scrolls sideways (standing
// difference 6): where there is more, the row fades at that edge and the
// last chip is cut mid-chip, so it looks like it goes on; at a desk an
// arrow at each end that has more scrolls by most of a row. Tab reaches
// every chip, and the browser scrolls the focused one into view. The fade
// is a mask on the row, so it dims only the cut chip at the edge.

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ToggleButton } from 'react-aria-components';
import { Icon } from './Icon.tsx';
import { IconButton } from './IconButton.tsx';
import { defined, demoAttrs, Guarded, Reasoned, useGated, useSharedReason, type Demo, type Gated } from './control.tsx';
import { vars } from '../styles/vars.ts';
import styles from './Chip.module.css';
import { cx } from '../styles/cx.ts';
import { reducedMotion } from '../styles/motion.ts';
import { moreOf, stepOf } from './chipRow.ts';

export interface ChipProps extends Gated {
  children: ReactNode;
  chosen: boolean;
  onChange?: (chosen: boolean) => void;
  /** The spoken name, when the words shown are short for it (a day's letter). */
  label?: string | undefined;
  demo?: Demo | undefined;
}

/** A chip draws no reason of its own: it is always in a ChipRow, whose one line says why and describes it. */
/** Its offer is the state it shows it will go to (committed.ts, decision 34): a press does that. */
export function Chip({ children, chosen, onChange, label, demo, ...gate }: ChipProps) {
  const { isDisabled, report, guard } = useGated(gate);
  const why = useSharedReason();
  return (
    <Guarded guard={guard}>
    <ToggleButton className={cx(styles.chip)} isSelected={chosen} isDisabled={isDisabled} {...defined({ onChange: onChange && report('change', onChange, !chosen), 'aria-label': label, 'aria-describedby': isDisabled ? why : undefined })} {...demoAttrs(demo)}>
      {chosen && <Icon name="check" size={14} />}
      <span>{children}</span>
    </ToggleButton>
    </Guarded>
  );
}

/**
 * ChipRow lays chips out in one line that scrolls sideways. `reason`
 * draws one line under the whole row: a disabled row always says why,
 * since a pressed chip and a disabled one look alike without it.
 */
export function ChipRow({ label, reason, children }: { label: string; reason?: string | null | undefined; children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const { left, right } = moreOf({ at: el.scrollLeft, shown: el.clientWidth, whole: el.scrollWidth });
    // An arrow goes once its end is reached. One that has focus first hands it to the chip at that end, so
    // focus never falls to the page (WP4 review 3, S1: a toolbar's Tab exit focuses its last chip, which
    // scrolls the row to its end, and Tab then lands on More, which that scroll removes).
    const a = document.activeElement;
    if (a instanceof HTMLElement && wrap.current?.contains(a) && !el.contains(a)) {
      const isLeft = !!(a.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
      if ((isLeft && !left) || (!isLeft && !right)) endChip(el, isLeft ? 'first' : 'last')?.focus();
    }
    setMore((m) => (m.left === left && m.right === right ? m : { left, right }));
  }, []);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(el);
    for (const c of el.children) sizes.observe(c);
    return () => sizes.disconnect();
  }, [measure]);
  const step = (dir: 1 | -1) => {
    const el = scroller.current;
    if (el) el.scrollBy({ left: stepOf(el.clientWidth, dir), behavior: reducedMotion() ? 'auto' : 'smooth' });
  };
  return (
    <Reasoned reason={reason ?? null} block>
      {(describedBy) => (
        <div ref={wrap} className={cx(styles.rowWrap)}>
          {more.left && <IconButton icon="left" label={`Earlier ${label.toLowerCase()}`} className={cx(styles.arrow)} onPress={() => step(-1)} />}
          <div
            ref={scroller}
            className={cx(styles.row)}
            role="group"
            aria-label={label}
            {...defined({ 'aria-describedby': describedBy })}
            onScroll={measure}
            style={vars({ '--fade-l': more.left ? '44px' : '0px', '--fade-r': more.right ? '44px' : '0px' })}
          >
            {children}
          </div>
          {more.right && <IconButton icon="right" label={`More ${label.toLowerCase()}`} className={cx(styles.arrow)} onPress={() => step(1)} />}
        </div>
      )}
    </Reasoned>
  );
}

/** endChip is the first or last chip of a row that can take focus. */
function endChip(row: HTMLElement, end: 'first' | 'last'): HTMLElement | null {
  const chips = [...row.querySelectorAll<HTMLElement>('button, [role="radio"], [tabindex]')].filter((c) => !c.hasAttribute('disabled'));
  return (end === 'first' ? chips[0] : chips.at(-1)) ?? null;
}
