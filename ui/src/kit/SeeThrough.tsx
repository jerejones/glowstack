// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The See-through list (seeThrough.ts says the rules): the five rows, and
// under them, for every choice but Off, one slider named "This look" that
// sets how strongly this look is applied, 5% to 100% (the engine's
// opacity).
//
// The row chosen is the person's while the house agrees with it: dragging
// "Mixes with it" to 100% leaves that row chosen, so the chosen row never
// moves under the finger. A blend changed elsewhere while it is open, or a
// choice the house refused, moves the row to what the house has, and the
// amount then writes that blend (reconcile; review 1, M5).

import { useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react';
import { ChoiceList } from './ChoiceList.tsx';
import { Slider } from './Slider.tsx';
import { amount, choose, LEAST, reconcile, rowOf, ROWS, type Reading, type Row, type Written } from './seeThrough.ts';
import type { Demo, Gated } from './control.tsx';
import { derive, type Setting } from './setting.ts';
import styles from './SeeThrough.module.css';

export interface SeeThroughProps extends Gated {
  blend: string;
  opacity: number;
  reading: Reading;
  /** What it feeds (setting.ts): a choice is one completed change; the slider's press changes it as it moves and ends once. */
  setting?: Setting<{ blend: string; opacity: number }> | undefined;
  label?: string;
  demo?: { id: string; state: Demo } | undefined;
}

export function SeeThrough({ blend, opacity, reading, setting, label = 'See-through', demo, ...gate }: SeeThroughProps) {
  const [chosen, setChosen] = useState<Row>(() => rowOf(blend, opacity, reading));
  // The row is the person's while the house agrees with it; when the house
  // has another blend (another screen, or this choice refused) it is the
  // house's (reconcile; review 1, M5).
  const row = reconcile(chosen, blend, opacity, reading);
  useEffect(() => {
    if (row !== chosen) setChosen(row);
  }, [row, chosen]);
  const pct = Math.round(Math.max(LEAST, Math.min(1, opacity)) * 100);
  // The slider's setting: its percent, written as the row chosen now (the slider is drawn only for one that is not off).
  const rowNow = useRef(row);
  useLayoutEffect(() => {
    rowNow.current = row;
  });
  const amountOf = useMemo(() => (setting ? derive<{ blend: string; opacity: number }, number>(setting, (v) => amount(rowNow.current as Exclude<Row, 'off'>, v / 100)) : undefined), [setting]);
  return (
    <div className={styles.list}>
      <ChoiceList
        label={label}
        rows={ROWS}
        value={row}
        demo={demo}
        onChange={(id) => {
          const to = id as Row;
          const w = choose(row, opacity, to);
          setChosen(to);
          setting?.complete(w);
        }}
        {...gate}
      />
      {row !== 'off' && (
        <Slider
          label="This look"
          valueText={`${pct}%`}
          spoken={`${pct} percent`}
          value={pct}
          min={LEAST * 100}
          max={100}
          setting={amountOf}
          {...gate}
        />
      )}
    </div>
  );
}
