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

import { createContext, useCallback, useContext, useId, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { useLights } from '../app/LightsGate.tsx';
import styles from './control.module.css';
import { cx } from '../styles/cx.ts';
import { createGestures, inert, listenTo, reasonOff, type Gesture, type KeyDownEvent, type Seen } from './gestures.ts';
import { createPressRecord, type PressRecord } from './committed.ts';
import { useSubjectPath } from './subject.ts';
import { listenHeld } from './heldKey.ts';
import { createPresses, type ClaimSpec, type Presses } from './press.ts';
import { store } from '../api/store.ts';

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

/**
 * A function that wraps a control's callback so it reports only with a live permit (useGated). report(name, fn), in
 * the control's render, names the handler; the wrapper runs, for a press, the handler of that name shown when the
 * press went down (committed.ts).
 */
export type Report = {
  <A extends unknown[]>(name: string, fn: ((...a: A) => void) | undefined): (...a: A) => void;
  /** With an offer: the handler is given the offer kept at the press's down, whatever the event carries. */
  <O>(name: string, fn: ((offer: O) => void) | undefined, offer: O): (...a: unknown[]) => void;
};
/** A report bound to one gesture for what it causes later (take: a held stepper's repeats): it runs fn as given. */
export type Taken = <A extends unknown[]>(fn: ((...a: A) => void) | undefined) => (...a: A) => void;

/** inert is the one test of whether a control may act now (gestures.ts). */
export { inert };

/**
 * The guard's handlers, spread on the element around a control (Reasoned
 * takes them as `guard`). React capture handlers, so they see every event
 * inside the control, a menu's items in their portal included, before the
 * control does. `data-gated` marks a control the lights gate disables;
 * `data-inert`, one that may not act now.
 */
export interface GuardProps {
  onPointerDownCapture: (e: { target: EventTarget; currentTarget?: EventTarget; stopPropagation?: () => void }) => void;
  onKeyDownCapture: (e: { repeat: boolean }) => void;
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
 * (data-pending) or read-only.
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
// Gestures, as the document sees them (F6 reviews 6 and 7): the rules are
// gestures.ts's, one record for the page; here the document's events are
// fed to it, in the capture phase, before any control sees them.

const gestures = createGestures();
let listening = false;
/** The page's one owner of every pointer (press.ts, decision 29): made with the guard, before any control takes input. */
let presses: Presses | null = null;

function listen() {
  if (listening || typeof document === 'undefined') return;
  listening = true;
  // A held key belongs to what it went down on, on every shell (heldKey.ts, listenHeld): first, so a repeat that may
  // not act is stopped before the guard's own listeners, a control or the browser's default see it.
  listenHeld(document, () => document.activeElement);
  listenTo(gestures, { doc: document, win: window }, (t) => t instanceof HTMLTextAreaElement || (t instanceof HTMLInputElement && t.type !== 'range'));
  const owner = createPresses({ doc: document, win: window });
  presses = owner;
  // The link lost ends every press and every value held, at its source: the store's own transition calls
  // it before it tells any subscriber (store.ts's onLinkDown, one slot, called ahead of the subscribers
  // whatever subscribed first).
  store.onLinkDown(() => owner.abandonAll());
}

/** What a control claims a press with (press.ts's ClaimSpec): the element defaults to the one the pointer went down on. */
export type Claim = <S, C>(e: { pointerId: number; currentTarget: EventTarget | null; preventDefault(): void }, spec: ClaimSpec<S, C>) => boolean;

/**
 * useGated says whether a control is disabled now and the reason to show,
 * and gives the control its guard (F6 reviews 2 to 7). Whether a gesture
 * may act is decided when it starts, for that gesture only, and never
 * revised upward (gestures.ts). A pointer's gesture is a press (press.ts,
 * decision 29): `claim` takes it, with this control's permit, for the
 * control's adapter and the settings it feeds; the press ends when the
 * control goes inert or away.
 *
 * - `report(name, fn, offer?)` is the one way a control reports a change
 *   (onChange, onChangeEnd, onPress, onAction, onApply), made in the
 *   control's render, once per name. Its wrapper runs, at each event of a
 *   press, the handler of that name committed then, if the instance is still
 *   mounted, the gesture has a permit, and the name was offered at the down;
 *   an offer kept at the down is what the handler is given (committed.ts,
 *   decision 34).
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
 */
export function useGated({ disabled, changesLights, reasonElsewhere, busy, readOnly }: Gated): {
  isDisabled: boolean;
  inert: boolean;
  reason: string | null;
  why: string | null;
  report: Report;
  /** Runs a reported name for a key's own down, from that down's handler, given its event (K2f): see keyed below. */
  keyed: (e: KeyedEvent, name: string, ...a: unknown[]) => boolean;
  take: () => Taken;
  /** Claim the press of this pointerdown for an adapter and the settings it feeds (press.ts): it needs this control's permit. */
  claim: Claim;
  /** A touchmove on the control's element: delivered to its live press. */
  touched: () => void;
  /** A timer of the control's live press, stopped when it ends (a held stepper's): its stop, or null. */
  timer: (fn: () => void, ms: number) => (() => void) | null;
  guard: GuardProps;
} {
  listen();
  const lights = useLights();
  const why = reasonOff(disabled, changesLights, lights);
  const off = inert({ why, busy, readOnly });
  const seen = useRef<Seen | null>(null);
  seen.current ??= gestures.seen(off);
  // An instance has one subject for its whole life (decision 31), which the press record rests on (decision 34).
  const subject = useSubjectPath();
  const firstSubject = useRef(subject);
  if (firstSubject.current !== subject) throw new Error(`useGated: an instance's subject changed (${firstSubject.current || 'none'} to ${subject || 'none'}): key it by its subject (decision 31)`);
  // The press record (committed.ts, decision 34): this render's own record of what it reports, published whole at
  // its commit with the control's permission (gestures.draw), so what is drawn pressable and what is permitted come
  // from one commit. A render React abandons publishes nothing.
  const recordRef = useRef<PressRecord<Gesture> | null>(null);
  recordRef.current ??= createPressRecord<Gesture>();
  const record = recordRef.current;
  const mine = record.render();
  useLayoutEffect(() => {
    gestures.draw(seen.current as Seen, off);
    record.commit(mine);
  });
  useLayoutEffect(() => () => record.unmount(), [record]);
  const guard = useMemo<GuardProps>(() => ({
    'data-guard': '',
    onPointerDownCapture: (e) => {
      const part = e.target instanceof Element ? e.target.closest(PART) : null;
      gestures.downOn(seen.current as Seen, !!part && looksUnavailable(part));
      if (gestures.current) record.down(gestures.current);
      // Inert, on a button: the down was recorded (and refused) above, and goes no further. Every button in the kit is
      // React Aria's (its Button or ToggleButton, under every wrapper: Button, IconButton, Switch, Chip, a choice, a
      // stepper's parts…), whose usePress marks itself pressed on any pointer down, even a disabled one; a disabled
      // button takes no click to undo that (and a busy one's is the guard's to stop), so the first fresh press once the
      // control could act again was taken as the end of that old one and did nothing (FX2 review 3, R3-B2). Once here,
      // for every wrapper, so a new one needs nothing of its own (FX2 review 4, R4-N1: Button alone had it, by an
      // opt-in). Only the Button's swallowed first press is shown (its kit cell fails with this stop off); the IconButton,
      // Chip and Switch cells pass with it on and off, so they are regression checks, not evidence that this stop fixed
      // their first press (FX2 review 4, R4-N1; K2e review 1, N2). A part that stays live inside it (data-stays-live) is
      // its own.
      const t = e.target instanceof Element ? e.target : null;
      const own = e.currentTarget instanceof Element ? e.currentTarget : null;
      const button = t?.closest('button');
      const live = t?.closest('[data-stays-live]');
      if ((seen.current as Seen).inert && button && own?.contains(button) && !(live && own.contains(live))) e.stopPropagation?.();
    },
    // A key's first down on the control: the names and offers committed now are what its press may run.
    onKeyDownCapture: (e) => {
      if (!e.repeat && gestures.current) record.down(gestures.current);
    },
    onPointerUpCapture: () => gestures.upOn(seen.current as Seen),
    onPointerCancelCapture: () => gestures.cancelOn(seen.current as Seen),
    onClickCapture: (e) => {
      const t = e.nativeEvent.target;
      // A control inside this one that stays usable while it is inert (a typed number's Cancel) is its
      // own: its guard, inside the mark, judges it.
      const live = t instanceof Element ? t.closest('[data-stays-live]') : null;
      if (live && e.currentTarget instanceof Element && e.currentTarget.contains(live)) return;
      if (gestures.clickOn(seen.current as Seen)) return;
      e.preventDefault(); // not the control's, nor the browser's default (a form submit)
      e.stopPropagation();
    },
    onSubmitCapture: (e) => {
      if (gestures.judge(gestures.current, seen.current as Seen)) return;
      e.preventDefault();
      e.stopPropagation();
    },
  }), []);
  // This render's report: it writes this render's record only; its wrapper runs, at the event, the handler of its
  // name committed then (committed.ts: run). An offer is the action's absolute value as drawn (a switch's next
  // state): the handler is given the one kept at the press's down.
  const report = ((name: string, fn: ((...a: unknown[]) => void) | undefined, ...offer: [] | [unknown]) => {
    if (fn) mine.handlers.set(name, fn as never);
    if (offer.length) mine.offers.set(name, offer[0]);
    return (...a: unknown[]) => {
      const g = gestures.current;
      record.run(g, gestures.judge(g, seen.current as Seen), name, a);
    };
  }) as Report;
  // The control's press ends when the control goes inert or away. A prop that makes it inert (disabled,
  // busy, a question open) is a render's: the guard voids the press's permit at that render's commit (draw,
  // above, decision 34), and this ends the press there too.
  useLayoutEffect(() => {
    if (off) presses?.abandonOn(seen.current as Seen);
  }, [off]);
  useLayoutEffect(() => () => presses?.abandonOn(seen.current as Seen), []);
  // The press holds the guard's permit itself (the gesture of this pointerdown, on this control), asked
  // whenever it acts: the commit that draws the control inert voids it.
  const claim = useCallback<Claim>((e, spec) => {
    const g = gestures.current;
    const c = seen.current as Seen;
    return !!presses && presses.claim(e.pointerId, c, () => gestures.permitted(g, c), { ...spec, el: spec.el ?? (e.currentTarget as Element | null) }, e);
  }, []);
  const touched = useCallback(() => presses?.touchmove(seen.current as Seen), []);
  const timer = useCallback((fn: () => void, ms: number) => presses?.timer(seen.current as Seen, fn, ms) ?? null, []);
  // K2f: a report run for a key's own down, from that down's handler (the kit's Menu: Enter or Space on a line),
  // given the event. The rule is here, not in its caller's care (K2f review 1, N1): the event is a person's first down
  // of its key, being dispatched now (gestures.keyFor), on a target inside the element whose handler runs. Its
  // gesture is that key's, as the document recorded its down, not whatever a listener's click left current; the names
  // and offers committed at that down are kept for it, and its permit is judged as any gesture's.
  const keyed = useCallback((e: KeyedEvent, name: string, ...a: unknown[]): boolean => {
    const t = e.target;
    if (!(e.currentTarget instanceof Element) || !(t instanceof Node) || !e.currentTarget.contains(t)) return false;
    const g = gestures.keyFor(e.nativeEvent);
    if (!g) return false;
    record.down(g);
    return record.run(g, gestures.judge(g, seen.current as Seen), name, a);
  }, [record]);
  const take = useCallback((): Taken => {
    const g = gestures.current;
    return (fn) => (...a) => {
      if (gestures.judge(g, seen.current as Seen)) fn?.(...a);
    };
  }, []);
  return {
    isDisabled: why !== null,
    inert: off,
    reason: reasonElsewhere ? null : why,
    why,
    report,
    keyed,
    take,
    claim,
    touched,
    timer,
    guard: { ...guard, ...(changesLights ? { 'data-gated': '' as const } : {}), ...(off ? { 'data-inert': '' as const } : {}) },
  };
}

/** What keyed reads of a key's down, as React hands it to a handler. */
export interface KeyedEvent {
  target: EventTarget | null;
  currentTarget: EventTarget | null;
  nativeEvent: KeyDownEvent;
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

/**
 * ShareReason gives the controls inside it the reason line id (one drawn elsewhere on the screen, by Reasoned's
 * lineId), so a control disabled for that reason and saying so elsewhere (reasonElsewhere) is described by it: the
 * try-on's top bar and foot, under the line the sentences draw for the lock (K2b, item 8).
 */
export function ShareReason({ id, children }: { id: string | undefined; children: ReactNode }) {
  return <SharedReason.Provider value={id}>{children}</SharedReason.Provider>;
}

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
  lineId,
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
  /** The id its line is drawn with, when controls elsewhere share it (ShareReason). */
  lineId?: string | undefined;
  children: (describedBy: string | undefined) => ReactNode;
}) {
  const own = useId();
  const id = lineId ?? own;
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
