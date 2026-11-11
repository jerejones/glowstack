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

import { createContext, useCallback, useContext, useId, useMemo, useRef, type ReactNode } from 'react';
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

/** A function that wraps a control's callback so it reports only with a live permit (useGated). */
export type Report = <A extends unknown[]>(fn: ((...a: A) => void) | undefined) => (...a: A) => void;

/**
 * The guard's handlers, spread on the element around a control (Reasoned
 * takes them as `guard`). React capture handlers, so they see every event
 * inside the control, a menu's items in their portal included, before the
 * control does. `data-gated` marks a control the lights gate disables.
 */
export interface GuardProps {
  onPointerDownCapture: () => void;
  onKeyDownCapture: () => void;
  onFocusCapture: (e: { target: EventTarget }) => void;
  onClickCapture: (e: { nativeEvent: MouseEvent; preventDefault: () => void; stopPropagation: () => void }) => void;
  onSubmitCapture: (e: { preventDefault: () => void; stopPropagation: () => void }) => void;
  'data-gated'?: '';
}

/**
 * useGated says whether a control is disabled now and the reason to show,
 * and gives the control its guard (F6 reviews 2 to 5).
 *
 * **An action needs a permit from its own gesture.** A gesture starts on
 * the control with a pointer going down, a key going down, or focus
 * entering a text field. If the control is enabled then, the gesture gets
 * a permit; if it is disabled, the gesture is poisoned. The moment the
 * control becomes disabled, every outstanding permit is void: a generation
 * number goes up in the render that disables it.
 *
 * - `report(fn)` is the one way a control reports a change (onChange,
 *   onChangeEnd, onPress, onAction, onApply, a held stepper's repeat).
 *   It calls fn only while the latest gesture's permit is live.
 * - **A click** (the native one, a form's implicit one, or a library's
 *   synthetic one, such as React Aria's delayed fallback click) belongs to
 *   the pointer sequence before it. It goes through only with that
 *   sequence's live permit, and is otherwise stopped before the control or
 *   the browser's default (a form submit) sees it. A trusted click with no
 *   pointer behind it (detail 0: a key, or assistive technology
 *   activating the control) is a gesture of its own, and gets its permit
 *   at that event.
 * - **A form submit** inside the control needs a live permit.
 *
 * A control inside that stays usable while this one is disabled (a typed
 * number's Cancel) is marked `data-stays-live`, and its clicks are its own.
 *
 * A poisoned pointer sequence poisons whatever follows from it until a new
 * gesture starts. There are no timers and no "is it disabled now?" checks:
 * an action is judged by where its gesture began, and by whether the
 * control has been disabled since.
 */
export function useGated({ disabled, changesLights, reasonElsewhere }: Gated): { isDisabled: boolean; reason: string | null; why: string | null; report: Report; guard: GuardProps } {
  const lights = useLights();
  const why = disabled || (changesLights && !lights.live ? lights.reason : null) || null;
  const off = why !== null;
  const g = useRef({ gen: 0, was: false, permit: null as number | null, poisoned: false, off });
  // The moment the control becomes disabled, every permit it gave is void.
  if (off && !g.current.was) g.current.gen++;
  g.current.was = off;
  g.current.off = off;
  const guard = useMemo<GuardProps>(() => {
    const start = () => {
      const s = g.current;
      s.permit = s.off ? null : s.gen;
      s.poisoned = s.off;
    };
    const live = () => g.current.permit !== null && g.current.permit === g.current.gen;
    return {
      onPointerDownCapture: start,
      onKeyDownCapture: start,
      onFocusCapture: (e) => {
        const t = e.target;
        if (t instanceof HTMLTextAreaElement || (t instanceof HTMLInputElement && t.type !== 'range')) start();
      },
      onClickCapture: (e) => {
        const ev = e.nativeEvent;
        // A control that stays usable while this one is disabled (a typed number's Cancel) is its own.
        if (ev.target instanceof Element && ev.target.closest('[data-stays-live]')) return;
        if (ev.isTrusted && ev.detail === 0) {
          start(); // a key's or assistive technology's activation: a gesture of its own
          if (live()) return;
        } else if (live()) return;
        e.preventDefault(); // not the control's, nor the browser's default (a form submit)
        e.stopPropagation();
      },
      onSubmitCapture: (e) => {
        if (live()) return;
        e.preventDefault();
        e.stopPropagation();
      },
    };
  }, []);
  const report = useCallback<Report>(
    (fn) =>
      (...a) => {
        const s = g.current;
        if (s.permit === null || s.permit !== s.gen) return;
        fn?.(...a);
      },
    [],
  );
  return { isDisabled: off, reason: reasonElsewhere ? null : why, why, report, guard: changesLights ? { ...guard, 'data-gated': '' } : guard };
}

/** Guarded is the guard's element for a control with no Reasoned of its own: it takes no room. */
export function Guarded({ guard, children }: { guard: GuardProps; children: ReactNode }) {
  return (
    <span className={styles.reasoned} {...guard}>
      {children}
    </span>
  );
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
  guard,
  className,
  children,
}: {
  reason: string | null;
  error?: string | null | undefined;
  /** The control fills its line (a full-width button, a slider). */
  block?: boolean | undefined;
  /** The control is disabled: with no line of its own, it is described by its group's (useSharedReason). */
  disabled?: boolean | undefined;
  /** The control's guard (useGated), on this element. */
  guard?: GuardProps | undefined;
  className?: string | undefined;
  children: (describedBy: string | undefined) => ReactNode;
}) {
  const id = useId();
  const shared = useSharedReason();
  const line = error || reason;
  return (
    <span className={cx(styles.reasoned, line && styles.withLine, block && styles.block, className)} {...guard}>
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
