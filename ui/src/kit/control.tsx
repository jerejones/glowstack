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
  onPointerDownCapture: (e: { target: EventTarget }) => void;
  onPointerUpCapture: () => void;
  onPointerCancelCapture: () => void;
  onClickCapture: (e: { nativeEvent: MouseEvent; currentTarget: EventTarget; preventDefault: () => void; stopPropagation: () => void }) => void;
  onSubmitCapture: (e: { preventDefault: () => void; stopPropagation: () => void }) => void;
  'data-guard': '';
  'data-gated'?: '';
  'data-inert'?: '';
}

/**
 * The parts a press can land on (the sweep's selector for a control), and
 * whether one looks unavailable: natively disabled, aria-disabled, waiting
 * (data-pending) or read-only. The walks use the same test (kitwalk.mjs).
 */
const PART = 'button, input, select, textarea, summary, [role=button], [role=tab], [role=switch], [role=slider], [role=checkbox], [role=radio], [role=menuitem], [role=option], [role=link], [tabindex]';
function looksUnavailable(e: Element): boolean {
  return (
    (e as HTMLButtonElement).disabled === true ||
    e.getAttribute('aria-disabled') === 'true' ||
    e.hasAttribute('data-pending') ||
    e.getAttribute('aria-readonly') === 'true' ||
    (e as HTMLInputElement).readOnly === true
  );
}

// ---------------------------------------------------------------------------
// Gestures, as the document sees them (F6 reviews 6 and 7).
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
//   - a click with no pointer behind it, trusted (detail 0): the activation
//     of the key that makes one, an Enter going down or a Space coming up,
//     when that was the last key event; otherwise it has no origin;
//   - a pointer's click (detail 1 or more), and any click a script or a
//     library makes (React Aria's fallback after a press): no gesture yet.
//     The control it lands on matches it to the one pointer sequence that
//     ended on that control last (useGated), or drops it;
//   - a form submit, and every report made while an event is handled: the
//     gesture of that event.
//
// So a click, the submit it causes and the reports it makes are judged by
// the gesture that produced them, never by a later one, on this control or
// elsewhere.

interface Gesture {
  readonly n: number;
  readonly kind: 'pointer' | 'key' | 'focus' | 'none' | 'unmatched';
  /** A pointer's main button (a mouse's left, a finger, a pen's tip): only its press can click. */
  readonly primary?: boolean;
}

let started = 0;
const pointers = new Map<number, Gesture>(); // each pointer's latest gesture
const pressed = new Set<Gesture>(); // pointer gestures not yet lifted
const keys = new Map<string, Gesture>(); // each key's latest gesture
let lastKey: { g: Gesture; key: string; up: boolean } | null = null;
let current: Gesture | null = null; // the gesture of the event being handled, or the last one
let listening = false;

const begin = (kind: Gesture['kind'], primary?: boolean): Gesture => ({ n: ++started, kind, ...(primary === undefined ? {} : { primary }) });
/** A click not yet matched to its pointer sequence: no permit, until a control matches it. */
const UNMATCHED: Gesture = { n: Infinity, kind: 'unmatched' };

function listen() {
  if (listening || typeof document === 'undefined') return;
  listening = true;
  const capture = { capture: true };
  document.addEventListener('pointerdown', (e) => {
    const g = begin('pointer', e.button === 0);
    pointers.set(e.pointerId, g);
    pressed.add(g);
    current = g;
    lastKey = null;
  }, capture);
  document.addEventListener('pointermove', (e) => {
    const g = pointers.get(e.pointerId);
    if (g && pressed.has(g)) current = g;
  }, capture);
  const lifted = (e: PointerEvent) => {
    const g = pointers.get(e.pointerId);
    if (!g) return;
    pressed.delete(g);
    current = g;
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
    if (e.isTrusted && e.detail === 0) {
      const k = lastKey;
      current = k && ((k.key === 'Enter' && !k.up) || (k.key === ' ' && k.up)) ? k.g : begin('none');
    } else current = UNMATCHED; // a pointer's, or a script's: the control it lands on matches it
  }, capture);
}

/** What one control knows of the gestures it has seen. */
interface Seen {
  inert: boolean;
  /** The last gesture started before the control became able to act: none up to it has a permit. */
  since: number;
  /** Pointer gestures that went down on this control. */
  mine: WeakSet<Gesture>;
  /** Those that went down on a part that looked unavailable: refused for their whole life. */
  barred: WeakSet<Gesture>;
  /** Those still pressed, maybe. */
  held: Set<Gesture>;
  /** The pointer sequence that ended on this control last, with its main button: the only one a click can belong to. */
  ended: Gesture | null;
  /** Pointer sequences whose click has been accepted, or that ended in a cancel: no further click is theirs. */
  spent: WeakSet<Gesture>;
  /** A pointer gesture on it was refused, or voided, since its last accepted action. */
  refused: boolean;
}

/**
 * permitted says whether gesture g holds a permit on this control now. It
 * is decided when the gesture starts and never revised upward: the control
 * must have been able to act from before g started until now (g started
 * after it last became able, and it is able now), and a pointer's gesture
 * must have gone down on it, on a part that did not look unavailable. A
 * gesture with no origin (assistive activation) is new: it gets a permit
 * unless a pointer gesture on the control is still held, or one was
 * refused since its last accepted action.
 */
function permitted(g: Gesture | null, c: Seen): boolean {
  if (!g || c.inert || g.kind === 'unmatched') return false;
  if (g.kind === 'none') {
    for (const p of c.held) if (!pressed.has(p)) c.held.delete(p);
    return !c.refused && c.held.size === 0;
  }
  return g.n > c.since && (g.kind !== 'pointer' || (c.mine.has(g) && !c.barred.has(g)));
}

/**
 * useGated says whether a control is disabled now and the reason to show,
 * and gives the control its guard (F6 reviews 2 to 7).
 *
 * **Whether a gesture may act is decided when it starts, for that gesture
 * only, and never revised upward.** A gesture that starts while the
 * control is able to act (not inert), on a part that does not look
 * unavailable, has a permit on it; one that starts otherwise has none, for
 * its whole life, whatever the control becomes before it ends. The moment
 * the control becomes inert, every permit is void, and stays so when it
 * becomes able again: a new gesture is needed.
 *
 * - `report(fn)` is the one way a control reports a change (onChange,
 *   onChangeEnd, onPress, onAction, onApply). It calls fn only if the
 *   gesture of the event being handled has a permit.
 * - `take()` gives a report bound to the gesture of the event being handled
 *   now, for what that gesture causes later (a held stepper's repeats).
 * - **A click** made by a pointer, or by a script or library (React Aria's
 *   fallback after a press), is matched to the one pointer sequence that
 *   ended on this control last. It is accepted only if that sequence was
 *   its main button's, had a permit, and has had no click accepted yet; a
 *   newer pointer, here or elsewhere, lends it nothing. Otherwise it is
 *   stopped before the control or the browser's default (a form submit)
 *   sees it. A click a key makes is that key's.
 * - **A form submit** inside the control is judged by the same gesture.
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
  if (!seen.current) seen.current = { inert: off, since: started, mine: new WeakSet(), barred: new WeakSet(), held: new Set(), ended: null, spent: new WeakSet(), refused: false };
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
    onPointerDownCapture: (e) => {
      const s = seen.current as Seen;
      const g = current;
      if (g?.kind !== 'pointer') return;
      s.mine.add(g);
      s.held.add(g);
      // Begun on a part that looks unavailable (a stepper's minus at its least): refused for its whole life.
      const part = e.target instanceof Element ? e.target.closest(PART) : null;
      if (part && looksUnavailable(part)) s.barred.add(g);
      if (!permitted(g, s)) s.refused = true;
    },
    onPointerUpCapture: () => {
      const s = seen.current as Seen;
      const g = current;
      if (g?.kind === 'pointer' && g.primary && s.mine.has(g)) s.ended = g;
    },
    onPointerCancelCapture: () => {
      const s = seen.current as Seen;
      const g = current;
      if (g?.kind !== 'pointer' || !s.mine.has(g)) return;
      s.ended = g;
      s.spent.add(g); // cancelled: it clicks nothing
    },
    onClickCapture: (e) => {
      const s = seen.current as Seen;
      const t = e.nativeEvent.target;
      // A control inside this one that stays usable while it is inert (a typed number's Cancel) is its
      // own: its guard, inside the mark, judges it.
      const live = t instanceof Element ? t.closest('[data-stays-live]') : null;
      if (live && e.currentTarget instanceof Element && e.currentTarget.contains(live)) return;
      // An outer guard may have matched the click already (current is its pointer): this one matches it on its own.
      if (current?.kind === 'unmatched' || current?.kind === 'pointer') {
        // A pointer's click, or a script's or library's: the sequence that ended here last, once.
        const g = s.ended;
        if (g && !s.spent.has(g) && judge(g)) {
          s.spent.add(g);
          current = g;
          return;
        }
        if (g) s.refused = true;
        current = UNMATCHED;
      } else if (judge(current)) return;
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
