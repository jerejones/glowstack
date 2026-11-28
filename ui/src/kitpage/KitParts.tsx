// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The frame /kit draws each control in: a section with its intro, and a
// control in its states, a cell per state.

import { SettingValue, type HeldSetting, type Phase } from '../kit/useSetting.ts';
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

/** What a /kit demo does with each value its control's setting sends: the page's own state, and its counters. */
export interface KitHandlers<T> {
  /** Every value that is not abandoned: the page keeps it (its state). */
  set?: ((v: T) => void) | undefined;
  /** A step of a press (not its end). */
  move?: ((v: T) => void) | undefined;
  /** The end of a press, or a completed change (a key's step, a typed value). */
  end?: ((v: T) => void) | undefined;
  /** A press abandoned: nothing of it is the page's. */
  cancel?: (() => void) | undefined;
}

/**
 * kitSend is a /kit demo's setting's send (setting.ts): each value that reaches the page dispatches
 * 'kit-heard' first, as heard does, so the kit's tests observe what reached the consumer.
 */
export function kitSend<T>(h: KitHandlers<T>) {
  return (v: T, phase: Phase) => {
    if (phase === 'claim') return; // a claim of the key, not a value: nothing reaches the page (it has no sender to bind)
    document.dispatchEvent(new Event('kit-heard'));
    if (phase === 'cancel') return h.cancel?.();
    h.set?.(v);
    if (phase === true) h.end?.(v);
    else h.move?.(v);
  };
}

/** Fed holds a /kit demo control's setting for it (useSetting), as a render prop: value is the page's own. */
export function Fed<T>({ value, children, ...h }: KitHandlers<T> & { value: T; children: (s: HeldSetting<T>) => ReactNode }): ReactNode {
  return (
    <SettingValue server={value} send={kitSend(h)} things={[]}>
      {children}
    </SettingValue>
  );
}
