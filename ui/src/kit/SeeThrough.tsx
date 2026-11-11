// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The See-through list (seeThrough.ts says the rules): the five rows, and
// under them, for every choice but Off, one slider named "This look" that
// sets how strongly this look is applied, 5% to 100% (the engine's
// opacity).
//
// The row chosen is read once, when the list opens, and from then on is
// the person's: dragging "Mixes with it" to 100% leaves that row chosen,
// so the chosen row never moves under the finger. A change made elsewhere
// while it is open (another screen) moves the amount, not the row.

import { useState } from 'react';
import { ChoiceList } from './ChoiceList.tsx';
import { Slider } from './Slider.tsx';
import { amount, choose, LEAST, rowOf, ROWS, type Reading, type Row, type Written } from './seeThrough.ts';
import type { Demo, Gated } from './control.tsx';
import styles from './SeeThrough.module.css';

export interface SeeThroughProps extends Gated {
  blend: string;
  opacity: number;
  reading: Reading;
  /** A choice is one change (end true); the slider changes as it moves and ends once. */
  onChange?: (w: Written, end: boolean) => void;
  label?: string;
  demo?: { id: string; state: Demo } | undefined;
}

export function SeeThrough({ blend, opacity, reading, onChange, label = 'See-through', demo, ...gate }: SeeThroughProps) {
  const [row, setRow] = useState<Row>(() => rowOf(blend, opacity, reading));
  const pct = Math.round(Math.max(LEAST, Math.min(1, opacity)) * 100);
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
          setRow(to);
          onChange?.(w, true);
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
          onChange={(v) => onChange?.(amount(row, v / 100), false)}
          onChangeEnd={(v) => onChange?.(amount(row, v / 100), true)}
          {...gate}
        />
      )}
    </div>
  );
}
