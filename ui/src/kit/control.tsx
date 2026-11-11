// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What every control in the kit shares.
//
// Disabled is a reason, never a bare flag: a control is disabled by giving
// it `disabled="Nothing is on here"`, and the reason is drawn under it in
// the secondary color and linked to it for assistive technology
// (aria-describedby). A control that changes the lights says so with
// `changesLights`; while this screen has no live connection it is disabled
// with the gate's reason (LightsGate's useLights()), so a change is never
// queued or sent late. A reason given by the screen wins over the gate's.
//
// `demo` draws a state that is otherwise transient (pointer over it,
// pressed, keyboard focus) so /kit can show every state side by side. It
// sets data-demo, which each control's stylesheet reads beside React Aria's
// own data-hovered, data-pressed and data-focus-visible. Screens never pass
// it.

import { createContext, useCallback, useContext, useId, useRef, type ReactNode } from 'react';
import { useLights } from '../app/LightsGate.tsx';
import styles from './control.module.css';
import { cx } from '../styles/cx.ts';

/** A state /kit draws on purpose. */
export type Demo = 'hover' | 'pressed' | 'focus';

/** What a control takes beside its own props. */
export interface Gated {
  /** Disabled, and why: the line drawn under the control. */
  disabled?: string | null | undefined;
  /** It changes the lights: disabled with the gate's reason while the connection is not live. */
  changesLights?: boolean | undefined;
  /** Part of a group whose one line says why (a field and its button): disabled, with no line of its own. */
  reasonElsewhere?: boolean | undefined;
}

/**
 * The event every change a kit control reports dispatches on the document,
 * whether or not a screen listens for it. The kit's tests walk every
 * control on /kit and count these to show that no scroll, and nothing done
 * to a disabled control, ever reports (F6 review 4).
 */
export const REPORTED = 'glowstack-report';

/** A function that wraps a control's callback so it reports only while the control is enabled. */
export type Report = <A extends unknown[]>(fn: ((...a: A) => void) | undefined) => (...a: A) => void;

/**
 * useGated says whether a control is disabled now, the reason to show,
 * and `report`: the one way a kit control reports a change (F6 review 2,
 * M5). Every callback a control calls with a new value (onChange,
 * onChangeEnd, onPress, onApply, a stepper's held repeat, a typed
 * number's Enter) goes through report(fn), which checks, at the moment of
 * the call, whether the control is disabled now, the gate included. So no
 * path (a press, a key, a held button, a drag under way, an editor opened
 * before the link was lost) reports a change while the control may not
 * make one, and nothing refused is kept to be sent later. Each change it
 * lets through also dispatches REPORTED on the document, for tests.
 */
export function useGated({ disabled, changesLights, reasonElsewhere }: Gated): { isDisabled: boolean; reason: string | null; why: string | null; report: Report } {
  const lights = useLights();
  const why = disabled || (changesLights && !lights.live ? lights.reason : null) || null;
  const off = useRef(why !== null);
  off.current = why !== null;
  const report = useCallback<Report>(
    (fn) =>
      (...a) => {
        if (off.current) return;
        document.dispatchEvent(new Event(REPORTED));
        fn?.(...a);
      },
    [],
  );
  return { isDisabled: why !== null, reason: reasonElsewhere ? null : why, why, report };
}

/**
 * The id of a reason line drawn for a whole group (a chip row, a seed's
 * field and its button). A control inside the group that is disabled with
 * no line of its own is described by it, so assistive technology hears why
 * however many controls share one visible line.
 */
const SharedReason = createContext<string | undefined>(undefined);

/** useSharedReason is the id of the reason line drawn for the group around a control, if any. */
export function useSharedReason(): string | undefined {
  return useContext(SharedReason);
}

/**
 * Reasoned draws a control with the line under it: the reason it is
 * disabled, or an error that says what to do (in the red line's color).
 * Without either it draws the control alone, in a wrapper that takes no
 * room of its own (display: contents), so a control keeps its place and
 * its focus when a reason comes and goes.
 */
export function Reasoned({
  reason,
  error,
  block,
  disabled,
  className,
  children,
}: {
  reason: string | null;
  error?: string | null | undefined;
  /** The control fills its line (a full-width button, a slider). */
  block?: boolean | undefined;
  /** The control is disabled: with no line of its own, it is described by its group's (useSharedReason). */
  disabled?: boolean | undefined;
  className?: string | undefined;
  children: (describedBy: string | undefined) => ReactNode;
}) {
  const id = useId();
  const shared = useSharedReason();
  const line = error || reason;
  return (
    <span className={cx(styles.reasoned, line && styles.withLine, block && styles.block, className)}>
      <SharedReason.Provider value={line ? id : shared}>{children(line ? id : disabled ? shared : undefined)}</SharedReason.Provider>
      {line && (
        <span id={id} className={cx(styles.line, error && styles.error)} role={error ? 'alert' : undefined}>
          {line}
        </span>
      )}
    </span>
  );
}

/** demoAttrs gives the data attribute that draws a demo state. */
export function demoAttrs(demo: Demo | undefined): { 'data-demo'?: Demo } {
  return demo ? { 'data-demo': demo } : {};
}

/** defined drops the props whose value is undefined, for components typed with exact optional props. */
export function defined<T extends Record<string, unknown>>(props: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(props)) if (v !== undefined) out[k] = v;
  return out as { [K in keyof T]?: Exclude<T[K], undefined> };
}
