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
  /** Waiting for what it asked (a button's `busy`): inert, with no reason line (the button shows it). */
  busy?: boolean | undefined;
  /** Shown but not changeable: inert. */
  readOnly?: boolean | undefined;
}

/** A function that wraps a control's callback so it reports only with a live permit (useGated). */
export type Report = <A extends unknown[]>(fn: ((...a: A) => void) | undefined) => (...a: A) => void;

/**
 * inert is the one test of whether a control may act now: disabled for a
 * reason (the lost link included), busy, or read-only. The guard issues no
 * permit while it holds and voids every permit when it starts to hold, and
 * writes it as data-inert, where the walks read it (kitwalk.mjs).
 */
export function inert({ why, busy, readOnly }: { why: string | null; busy?: boolean | undefined; readOnly?: boolean | undefined }): boolean {
  return why !== null || !!busy || !!readOnly;
}

/**
 * The guard's handlers, spread on the element around a control (Reasoned
 * takes them as `guard`). React capture handlers, so they see every event
 * inside the control, a menu's items in their portal included, before the
 * control does. `data-gated` marks a control the lights gate disables;
 * `data-inert`, one that may not act now.
 */
export interface GuardProps {
  onPointerDownCapture: () => void;
  onClickCapture: (e: { nativeEvent: MouseEvent; preventDefault: () => void; stopPropagation: () => void }) => void;
  onSubmitCapture: (e: { preventDefault: () => void; stopPropagation: () => void }) => void;
  'data-guard': '';
  'data-gated'?: '';
  'data-inert'?: '';
}

// ---------------------------------------------------------------------------
// Gestures, as the document sees them (F6 review 6).
//
// A gesture is one pointer's press, from its pointerdown to its lift; one
// key, from its keydown (repeats included) to its keyup; focus entering a
// text field; or an activation with no pointer or key behind it (assistive
// technology). Each has a number, in the order gestures started. Listeners
// on the document, in the capture phase, see every event before any
// control's do, and record which gesture it belongs to:
//
//   - a pointer event: that pointer's gesture;
//   - a key event: that key's gesture;
//   - a click: the gesture that produced it. A pointer's click (detail 1 or
//     more) is that pointer's (its pointerId); a click with no pointer
//     behind it (detail 0) is the activation of the key that makes one, an
//     Enter going down or a Space coming up, when that was the last key
//     event; otherwise it has no origin. A library's synthetic click (React
//     Aria's fallback) follows the last pointer;
//   - a form submit, and every report made while an event is handled: the
//     gesture of that event.
//
// So a click, the submit it causes and the reports it makes are judged by
// the gesture that produced them, never by a later one. A Shift pressed while
// a refused finger is held is a gesture of its own, and authorizes nothing
// that finger does.

interface Gesture {
  readonly n: number;
  readonly kind: 'pointer' | 'key' | 'focus' | 'none';
}

let started = 0;
const pointers = new Map<number, Gesture>(); // each pointer's latest gesture
const pressed = new Set<Gesture>(); // pointer gestures not yet lifted
const keys = new Map<string, Gesture>(); // each key's latest gesture
let lastPointer: Gesture | null = null;
let lastKey: { g: Gesture; key: string; up: boolean } | null = null;
let current: Gesture | null = null; // the gesture of the event being handled, or the last one
let listening = false;

const begin = (kind: Gesture['kind']): Gesture => ({ n: ++started, kind });

function clickOrigin(e: MouseEvent): Gesture {
  if (!e.isTrusted) return lastPointer ?? begin('none');
  if (e.detail > 0) return pointers.get((e as PointerEvent).pointerId) ?? lastPointer ?? begin('none');
  if (lastKey && ((lastKey.key === 'Enter' && !lastKey.up) || (lastKey.key === ' ' && lastKey.up))) return lastKey.g;
  return begin('none');
}

function listen() {
  if (listening || typeof document === 'undefined') return;
  listening = true;
  const capture = { capture: true };
  document.addEventListener('pointerdown', (e) => {
    const g = begin('pointer');
    pointers.set(e.pointerId, g);
    pressed.add(g);
    lastPointer = current = g;
    lastKey = null;
  }, capture);
  document.addEventListener('pointermove', (e) => {
    const g = pointers.get(e.pointerId);
    if (g && pressed.has(g)) lastPointer = current = g;
  }, capture);
  const lifted = (e: PointerEvent) => {
    const g = pointers.get(e.pointerId);
    if (!g) return;
    pressed.delete(g);
    lastPointer = current = g;
  };
  document.addEventListener('pointerup', lifted, capture);
  document.addEventListener('pointercancel', lifted, capture);
  document.addEventListener('keydown', (e) => {
    let g = keys.get(e.key);
    if (!e.repeat || !g) keys.set(e.key, (g = begin('key')));
    current = g;
    lastKey = { g, key: e.key, up: false };
  }, capture);
  document.addEventListener('keyup', (e) => {
    const g = keys.get(e.key) ?? begin('key');
    current = g;
    lastKey = { g, key: e.key, up: true };
  }, capture);
  document.addEventListener('focusin', (e) => {
    const t = e.target;
    if (t instanceof HTMLTextAreaElement || (t instanceof HTMLInputElement && t.type !== 'range')) current = begin('focus');
  }, capture);
  document.addEventListener('click', (e) => {
    current = clickOrigin(e);
  }, capture);
}

/** What one control knows of the gestures it has seen. */
interface Seen {
  inert: boolean;
  /** The last gesture started before the control became able to act: none up to it has a permit. */
  since: number;
  /** Pointer gestures that went down on this control. */
  mine: WeakSet<Gesture>;
  /** Those still pressed, maybe. */
  held: Set<Gesture>;
  /** A pointer gesture on it was refused, or voided, since its last accepted action. */
  refused: boolean;
}

/**
 * permitted says whether gesture g holds a permit on this control now: it
 * is able to act, and g started on it after it last became able (so it has
 * been able ever since). A pointer's gesture must also have gone down on
 * it. A gesture with no origin (assistive activation) is new: it gets a
 * permit unless a pointer gesture on the control is still held, or one was
 * refused since its last accepted action.
 */
function permitted(g: Gesture | null, c: Seen): boolean {
  if (!g || c.inert) return false;
  if (g.kind === 'none') {
    for (const p of c.held) if (!pressed.has(p)) c.held.delete(p);
    return !c.refused && c.held.size === 0;
  }
  return g.n > c.since && (g.kind !== 'pointer' || c.mine.has(g));
}

/**
 * useGated says whether a control is disabled now and the reason to show,
 * and gives the control its guard (F6 reviews 2 to 6).
 *
 * **An action needs a permit from its own gesture.** A gesture that starts
 * while the control is able to act (not inert) has a permit on it; one that
 * starts while it is inert has none, and nothing that gesture produces is
 * accepted. The moment the control becomes inert, every permit is void, and
 * stays so when it becomes able again: a new gesture is needed.
 *
 * - `report(fn)` is the one way a control reports a change (onChange,
 *   onChangeEnd, onPress, onAction, onApply). It calls fn only if the
 *   gesture of the event being handled has a permit.
 * - `take()` gives a report bound to the gesture of the event being handled
 *   now, for what that gesture causes later (a held stepper's repeats).
 * - **A click** (the native one, a form's implicit one, or a library's
 *   synthetic one) is judged by the gesture that produced it, and stopped
 *   before the control or the browser's default (a form submit) sees it
 *   unless that gesture has a permit.
 * - **A form submit** inside the control is judged the same way.
 *
 * A control inside that stays usable while this one is inert (a typed
 * number's Cancel) is marked `data-stays-live`, and its clicks are its own.
 * There are no timers and no "is it disabled now?" checks.
 */
export function useGated({ disabled, changesLights, reasonElsewhere, busy, readOnly }: Gated): { isDisabled: boolean; inert: boolean; reason: string | null; why: string | null; report: Report; take: () => Report; guard: GuardProps } {
  listen();
  const lights = useLights();
  const why = disabled || (changesLights && !lights.live ? lights.reason : null) || null;
  const off = inert({ why, busy, readOnly });
  const seen = useRef<Seen | null>(null);
  if (!seen.current) seen.current = { inert: off, since: started, mine: new WeakSet(), held: new Set(), refused: false };
  const c = seen.current;
  if (off && !c.inert) {
    // Inert now: every permit is void, and a pointer still held on it was refused.
    for (const p of c.held) if (!pressed.has(p)) c.held.delete(p);
    if (c.held.size) c.refused = true;
  }
  if (!off && c.inert) c.since = started; // able again: only gestures from now on
  c.inert = off;
  const judge = useCallback((g: Gesture | null) => {
    const s = seen.current as Seen;
    if (!permitted(g, s)) return false;
    s.refused = false;
    return true;
  }, []);
  const guard = useMemo<GuardProps>(() => ({
    'data-guard': '',
    onPointerDownCapture: () => {
      const s = seen.current as Seen;
      const g = current;
      if (g?.kind !== 'pointer') return;
      s.mine.add(g);
      s.held.add(g);
      if (!permitted(g, s)) s.refused = true;
    },
    onClickCapture: (e) => {
      const t = e.nativeEvent.target;
      // A control that stays usable while this one is inert (a typed number's Cancel) is its own.
      if (t instanceof Element && t.closest('[data-stays-live]')) return;
      const g = current;
      if (judge(g)) return;
      if (g?.kind === 'pointer') (seen.current as Seen).refused = true;
      e.preventDefault(); // not the control's, nor the browser's default (a form submit)
      e.stopPropagation();
    },
    onSubmitCapture: (e) => {
      if (judge(current)) return;
      e.preventDefault();
      e.stopPropagation();
    },
  }), [judge]);
  const report = useCallback<Report>((fn) => (...a) => {
    if (judge(current)) fn?.(...a);
  }, [judge]);
  const take = useCallback((): Report => {
    const g = current;
    return (fn) => (...a) => {
      if (judge(g)) fn?.(...a);
    };
  }, [judge]);
  return {
    isDisabled: why !== null,
    inert: off,
    reason: reasonElsewhere ? null : why,
    why,
    report,
    take,
    guard: { ...guard, ...(changesLights ? { 'data-gated': '' as const } : {}), ...(off ? { 'data-inert': '' as const } : {}) },
  };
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
