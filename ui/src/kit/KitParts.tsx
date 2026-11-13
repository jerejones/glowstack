// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The frame /kit draws each control in: a section with its intro, and a
// control in its states, a cell per state.

import type { ReactNode } from 'react';
import s from './KitPage.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export const STATE = {
  rest: 'Resting',
  hover: 'Pointer over it',
  pressed: 'Pressed',
  focus: 'Keyboard focus',
  disabled: 'Disabled',
  loading: 'Loading or error',
  last: 'Last known',
} as const;

interface Cell {
  state: keyof typeof STATE;
  /** A line under the control that is not its own reason or error. */
  note?: string;
  children: ReactNode;
}

/** One control in its states. `wide`: a control made of several (a grid of tiles, a stepper, a length) gets cells wide enough for its own layout. */
export function States({ name, sub, cells, wide = false }: { name: string; sub?: string; cells: Cell[]; wide?: boolean }) {
  return (
    <div className={s.states}>
      <div className={s.rowHead}>
        <h3 className={s.name}>{name}</h3>
        {sub && <p className={text.m}>{sub}</p>}
      </div>
      <div className={cx(s.cells, wide && s.wide)}>
        {cells.map((c, i) => (
          <div key={i} className={s.cell}>
            <p className={cx(text.cap, s.stateName)}>{STATE[c.state]}</p>
            <div className={s.sample}>{c.children}</div>
            {c.note && <p className={text.m}>{c.note}</p>}
          </div>
        ))}
      </div>
    </div>
  );
}

export function Section({ id, title, intro, children }: { id: string; title: string; intro?: string; children: ReactNode }) {
  return (
    <section className={s.section} aria-labelledby={id}>
      <h2 id={id} className={text.cap}>
        {title}
      </h2>
      {intro && <p className={cx(text.m, s.intro)}>{intro}</p>}
      {children}
    </section>
  );
}

/**
 * heard wraps every handler this page gives a control: the consumer's own
 * callback. It dispatches 'kit-heard' before calling it, so the kit's
 * tests observe what reached the consumer, outside the kit's guard.
 */
export function heard<A extends unknown[]>(fn: ((...a: A) => void) | undefined) {
  return (...a: A) => {
    document.dispatchEvent(new Event('kit-heard'));
    fn?.(...a);
  };
}
