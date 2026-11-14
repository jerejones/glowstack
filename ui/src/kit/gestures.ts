// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The guard's rules (F6 reviews 2 to 7), with no DOM and no React:
// control.tsx feeds them the document's events and a control's own, and
// gestures.test.ts drives them through every sequence of events (F6.11).
//
// A gesture is one pointer's press, from its pointerdown to its lift; one
// key, from its keydown (repeats included) to its keyup; focus entering a
// text field; or an activation with no pointer or key behind it (assistive
// technology). Each has a number, in the order gestures started. The
// document's listeners, in the capture phase, see every event before any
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
//     ended on that control last, or drops it;
//   - a form submit, and every report made while an event is handled: the
//     gesture of that event.
//
// So a click, the submit it causes and the reports it makes are judged by
// the gesture that produced them, never by a later one, on this control or
// elsewhere.
//
// **Whether a gesture may act is decided when it starts, for that gesture
// only, and never revised upward.** A gesture that starts while the control
// is able to act (not inert), on a part that does not look unavailable, has
// a permit on it; one that starts otherwise has none, for its whole life,
// whatever the control becomes before it ends. The moment the control
// becomes inert, every permit is void, and stays so when it becomes able
// again: a new gesture is needed. There are no timers and no "is it
// disabled now?" checks.
//
// **A pointer's gesture is the one owner of its candidate, from its
// pointerdown** (decision 27's addendum; WP7 review 3 and WP8 review 3,
// M1). A control's adapter (the range's grip, the pointer drag, the card's
// swipe, Eyes up's surface) may keep a pointer's id, where it went down and
// whether it has been recognized yet, but everything it reports goes
// through the guard (useGated's report or take), which judges it against
// this gesture on every report. So whatever ends the gesture ends the
// candidate, before it was recognized as much as after: the window blurred
// (every pointer gesture still pressed), the system cancelled that pointer,
// the control inert or the link lost (draw), the control gone (it reports
// nothing). Each voids the gesture's permit in the same task, for the rest
// of its life: no move, lift or tap of that pointer reports anything, until
// a new pointerdown starts a new gesture. listenTo is the one wiring of the
// page's events to them (control.tsx), which the probes use too.

/**
 * inert is the one test of whether a control may act now: disabled for a
 * reason (the lost link included), busy, or read-only. The guard issues no
 * permit while it holds and voids every permit when it starts to hold, and
 * writes it as data-inert.
 */
export function inert({ why, busy, readOnly }: { why: string | null; busy?: boolean | undefined; readOnly?: boolean | undefined }): boolean {
  return why !== null || !!busy || !!readOnly;
}

/**
 * reasonOff is why a control is disabled now, or null: its own reason
 * (disabled), else, for a control that changes the lights, the lost
 * link's while the lights are not live.
 */
export function reasonOff(disabled: string | null | undefined, changesLights: boolean | undefined, lights: { live: boolean; reason: string | null }): string | null {
  return disabled || (changesLights && !lights.live ? lights.reason : null) || null;
}

export interface Gesture {
  readonly n: number;
  readonly kind: 'pointer' | 'key' | 'focus' | 'none' | 'unmatched';
  /** A pointer's main button (a mouse's left, a finger, a pen's tip): only its press can click. */
  readonly primary?: boolean;
}

/** A click not yet matched to its pointer sequence: no permit, until a control matches it. */
export const UNMATCHED: Gesture = { n: Infinity, kind: 'unmatched' };

/** What one control knows of the gestures it has seen. */
export interface Seen {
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

/** Gestures is the document's record of gestures, and the judging of them by each control. */
export interface Gestures {
  /** The gesture of the event being handled, or the last one. */
  readonly current: Gesture | null;
  // The document's events, in the capture phase.
  pointerDown(pointerId: number, button: number): void;
  pointerMove(pointerId: number): void;
  pointerLift(pointerId: number): void;
  keyDown(key: string, repeat: boolean): void;
  keyUp(key: string): void;
  /** Focus entered a text field. */
  focusText(): void;
  click(trusted: boolean, detail: number): void;
  // A control's.
  /** seen starts a control's record: inert or not as it is first drawn. */
  seen(inert: boolean): Seen;
  /** draw notes a control's inertness each time it is drawn. */
  draw(c: Seen, inert: boolean): void;
  /**
   * holds says whether pointer id's gesture is c's candidate still alive: it went down on c with a permit,
   * is still pressed (or is lifting: its lift is the event being handled), and nothing has ended it (a
   * blur, a system cancel, c inert). An adapter asks it on every pointer event; a pointer it does not
   * hold is not its own, or is over (it changes nothing).
   */
  holds(pointerId: number, c: Seen): boolean;
  /** permitted says whether g holds a permit on c now (it changes nothing). */
  permitted(g: Gesture | null, c: Seen): boolean;
  /** judge is permitted, and when it is, the refusals since the last accepted action are forgotten. */
  judge(g: Gesture | null, c: Seen): boolean;
  /** downOn: the current pointer gesture went down inside c, on a part that looked unavailable or not. */
  downOn(c: Seen, onUnavailablePart: boolean): void;
  /** upOn: the current pointer gesture lifted inside c. */
  upOn(c: Seen): void;
  /** pointerCancel: the system cancelled a pointer (the document's pointercancel): its gesture is void for good. */
  pointerCancel(pointerId: number): void;
  /** blur: the window lost focus: every pointer gesture still pressed is void for good. */
  blur(): void;
  /** cancelOn: the current pointer gesture was cancelled inside c (the browser took it for a scroll). */
  cancelOn(c: Seen): void;
  /** clickOn says whether a click landing in c is let through (else it is stopped before the control and the browser's default). */
  clickOn(c: Seen): boolean;
}

/** createGestures starts a document's record of gestures. control.tsx holds one for the page. */
export function createGestures(): Gestures {
  let started = 0;
  const pointers = new Map<number, Gesture>(); // each pointer's latest gesture
  const pressed = new Set<Gesture>(); // pointer gestures not yet lifted
  const voided = new WeakSet<Gesture>(); // pointer gestures a blur or a system cancel ended: no permit, ever
  const keys = new Map<string, Gesture>(); // each key's latest gesture
  let lastKey: { g: Gesture; key: string; up: boolean } | null = null;
  let current: Gesture | null = null;

  const begin = (kind: Gesture['kind'], primary?: boolean): Gesture => ({ n: ++started, kind, ...(primary === undefined ? {} : { primary }) });

  /**
   * permitted: decided when the gesture starts and never revised upward.
   * The control must have been able to act from before g started until now
   * (g started after it last became able, and it is able now), and a
   * pointer's gesture must have gone down on it, on a part that did not
   * look unavailable. A gesture with no origin (assistive activation) is
   * new: it gets a permit unless a pointer gesture on the control is still
   * held, or one was refused since its last accepted action.
   */
  const permitted = (g: Gesture | null, c: Seen): boolean => {
    if (!g || c.inert || g.kind === 'unmatched' || voided.has(g)) return false;
    if (g.kind === 'none') {
      for (const p of c.held) if (!pressed.has(p)) c.held.delete(p);
      return !c.refused && c.held.size === 0;
    }
    return g.n > c.since && (g.kind !== 'pointer' || (c.mine.has(g) && !c.barred.has(g)));
  };
  const judge = (g: Gesture | null, c: Seen): boolean => {
    if (!permitted(g, c)) return false;
    c.refused = false;
    return true;
  };

  return {
    get current() {
      return current;
    },
    pointerDown(pointerId, button) {
      const g = begin('pointer', button === 0);
      pointers.set(pointerId, g);
      pressed.add(g);
      current = g;
      lastKey = null;
    },
    pointerMove(pointerId) {
      const g = pointers.get(pointerId);
      if (g && pressed.has(g)) current = g;
    },
    pointerLift(pointerId) {
      const g = pointers.get(pointerId);
      if (!g) return;
      pressed.delete(g);
      current = g;
    },
    pointerCancel(pointerId) {
      const g = pointers.get(pointerId);
      if (!g) return;
      voided.add(g);
      pressed.delete(g);
      current = g;
    },
    blur() {
      for (const g of pressed) voided.add(g);
    },
    keyDown(key, repeat) {
      let g = keys.get(key);
      if (!repeat || !g) keys.set(key, (g = begin('key')));
      current = g;
      lastKey = { g, key, up: false };
    },
    keyUp(key) {
      const g = keys.get(key) ?? begin('key');
      current = g;
      lastKey = { g, key, up: true };
    },
    focusText() {
      current = begin('focus');
    },
    click(trusted, detail) {
      if (trusted && detail === 0) {
        const k = lastKey;
        current = k && ((k.key === 'Enter' && !k.up) || (k.key === ' ' && k.up)) ? k.g : begin('none');
      } else current = UNMATCHED; // a pointer's, or a script's: the control it lands on matches it
    },
    seen(inert) {
      return { inert, since: started, mine: new WeakSet(), barred: new WeakSet(), held: new Set(), ended: null, spent: new WeakSet(), refused: false };
    },
    draw(c, inert) {
      if (inert && !c.inert) {
        // Inert now: every permit is void, and a pointer still held on it was refused.
        for (const p of c.held) if (!pressed.has(p)) c.held.delete(p);
        if (c.held.size) c.refused = true;
      }
      if (!inert && c.inert) c.since = started; // able again: only gestures from now on
      c.inert = inert;
    },
    holds(pointerId, c) {
      const g = pointers.get(pointerId);
      return !!g && (pressed.has(g) || g === current) && permitted(g, c);
    },
    permitted,
    judge,
    downOn(c, onUnavailablePart) {
      const g = current;
      if (g?.kind !== 'pointer') return;
      c.mine.add(g);
      c.held.add(g);
      // Begun on a part that looks unavailable (a stepper's minus at its least): refused for its whole life.
      if (onUnavailablePart) c.barred.add(g);
      if (!permitted(g, c)) c.refused = true;
    },
    upOn(c) {
      const g = current;
      if (g?.kind === 'pointer' && g.primary && c.mine.has(g)) c.ended = g;
    },
    cancelOn(c) {
      const g = current;
      if (g?.kind !== 'pointer' || !c.mine.has(g)) return;
      c.ended = g;
      c.spent.add(g); // cancelled: it clicks nothing
    },
    clickOn(c) {
      // An outer guard may have matched the click already (current is its pointer): this one matches it on its own.
      if (current?.kind === 'unmatched' || current?.kind === 'pointer') {
        // A pointer's click, or a script's or library's: the sequence that ended here last, once.
        const g = c.ended;
        if (g && !c.spent.has(g) && judge(g, c)) {
          c.spent.add(g);
          current = g;
          return true;
        }
        if (g) c.refused = true;
        current = UNMATCHED;
        return false;
      }
      return judge(current, c);
    },
  };
}

/** What listenTo hears: the document (its pointer, key, focus and click events, in the capture phase) and the window (blur). */
export interface PageEvents {
  doc: EventTarget;
  win: EventTarget;
}

/** The fields of the page's events listenTo reads (a PointerEvent's, a KeyboardEvent's, a MouseEvent's). */
type Fields = Partial<{ pointerId: number; button: number; key: string; repeat: boolean; detail: number }>;

/**
 * listenTo feeds a page's events to g: the one wiring (control.tsx, for the page; the probes, with plain
 * EventTargets). The window's blur is heard here, from the first pointerdown on, whatever any control
 * has recognized: it is what ends a pointer's gesture when nothing else does. textField says whether a
 * focusin's target is a text field. It returns the way to stop listening.
 */
export function listenTo(g: Gestures, { doc, win }: PageEvents, textField: (t: EventTarget | null) => boolean = () => false): () => void {
  const capture = { capture: true };
  const f = (e: Event) => e as Event & Fields;
  const down = (e: Event) => g.pointerDown(f(e).pointerId ?? 0, f(e).button ?? 0);
  const move = (e: Event) => g.pointerMove(f(e).pointerId ?? 0);
  const lift = (e: Event) => g.pointerLift(f(e).pointerId ?? 0);
  const cancel = (e: Event) => g.pointerCancel(f(e).pointerId ?? 0);
  const keyDown = (e: Event) => g.keyDown(f(e).key ?? '', f(e).repeat ?? false);
  const keyUp = (e: Event) => g.keyUp(f(e).key ?? '');
  const focusIn = (e: Event) => {
    if (textField(e.target)) g.focusText();
  };
  const click = (e: Event) => g.click(e.isTrusted, f(e).detail ?? 0);
  const blur = () => g.blur();
  doc.addEventListener('pointerdown', down, capture);
  doc.addEventListener('pointermove', move, capture);
  doc.addEventListener('pointerup', lift, capture);
  doc.addEventListener('pointercancel', cancel, capture);
  doc.addEventListener('keydown', keyDown, capture);
  doc.addEventListener('keyup', keyUp, capture);
  doc.addEventListener('focusin', focusIn, capture);
  doc.addEventListener('click', click, capture);
  win.addEventListener('blur', blur);
  return () => {
    doc.removeEventListener('pointerdown', down, capture);
    doc.removeEventListener('pointermove', move, capture);
    doc.removeEventListener('pointerup', lift, capture);
    doc.removeEventListener('pointercancel', cancel, capture);
    doc.removeEventListener('keydown', keyDown, capture);
    doc.removeEventListener('keyup', keyUp, capture);
    doc.removeEventListener('focusin', focusIn, capture);
    doc.removeEventListener('click', click, capture);
    win.removeEventListener('blur', blur);
  };
}
