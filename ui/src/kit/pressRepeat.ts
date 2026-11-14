// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A stepper button's press: a press steps once, and holding it steps
// again and again, faster than tapping ("Holding a button repeats", the
// design's Bands). The rule, with no DOM and no React, on a clock it is
// given (pressRepeat.test.ts holds it); Settings.tsx's usePressRepeat feeds
// it React Aria's press events and the button's own touch events.
//
// A touch is an adjustment or a scroll, decided once (F6 reviews 4 and 5):
//
//   - A finger (or a pen) steps nothing when it lands: it may be the start
//     of a scroll, which the browser decides when the finger moves. If the
//     browser takes it for a scroll, the press ends (React Aria's press end
//     on the pointercancel), and nothing was reported.
//   - A completed tap steps once.
//   - A finger held still for HOLD_MS has claimed the hold. From then on
//     the hold owns the touch until the finger lifts: the button's
//     touchmove is told to prevent the browser's pan for the rest of that
//     touch, even after the finger has left the button and the press has
//     ended, so a claimed hold never becomes a scroll. It steps and repeats
//     every REPEAT_MS while the press lasts.
//
// A mouse cannot scroll the page by pressing, so it steps at once and
// repeats while held. Keys step on each press, and a held key repeats by
// itself.
//
// A pointer's press and its hold are a press like any other (press.ts,
// decision 29): its timer is the press's, so besides its own end it stops
// on every ending the owner knows (WP6 review 3, R3-M3), and nothing more
// steps until a fresh press begins:
//
//   - the window blurred, the system cancelled the pointer, the link lost
//     (the owner ends the press, and its timer, at once);
//   - the control disabled or inert: Undo's question open, a limit reached
//     (the button may never see its press end then);
//   - the control gone (unmounted).
//
// A step of a press after its ending is refused by its permit (the guard
// voids it on the blur and the cancel).
//
// Each tick is a completed step (decision 27, addendum, item 2): a whole
// change the person held the button through and saw, as each repeat of a
// held arrow key on a slider is. It reaches the sender as an end. An
// ending stops the hold and makes nothing new; a tick already made is not
// taken back, and one waiting behind a command in flight is still sent,
// as a key's repeat already made is (api/sender.ts's table, its row for
// press-and-repeat).
//
// Every step reports with the permit of the
// press it belongs to, taken when the press starts (useGated's take): a
// step never borrows a later gesture's permit.

/** How long a finger held still takes to claim the hold; how often a hold repeats after. */
export const HOLD_MS = 450;
export const REPEAT_MS = 80;

export interface RepeatClock {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(t: unknown): void;
}

export interface PressRepeat<P> {
  /** React Aria's press start, by pointer type: 'mouse', 'touch', 'pen', 'keyboard' or 'virtual'. */
  pressStart(pointerType: string): void;
  /** React Aria's press end: lifted, left the button, or cancelled (the browser's scroll). */
  pressEnd(): void;
  /** React Aria's press: a key, or a tap that was not cancelled. */
  press(): void;
  /** A touchmove on the button: whether to prevent the browser's pan (the hold owns the touch). */
  touchMove(): boolean;
  /** touchend or touchcancel on the button: the finger lifted. */
  lifted(): void;
  /** The control became disabled or inert, or went: no more steps until a fresh press. */
  disabled(): void;
  /** Whether a hold owns the touch now (for reading only). */
  readonly claimed: boolean;
  /** The permit of the press under way (for reading only). */
  readonly permit: P | null;
}

/**
 * createPressRepeat makes one button's press rule. step(permit) steps once
 * with the permit of its press; take() takes a new press's permit. clock is
 * the press's own (press.ts's timer, in the page): the endings that come
 * from outside the button (the window blurred, the link lost, the button
 * inert or gone) end the press, and its timer with it.
 */
export function createPressRepeat<P>(step: (permit: P) => void, take: () => P, clock: RepeatClock): PressRepeat<P> {
  let timer: unknown = null;
  let stepped = false;
  let claimed = false;
  let held: P | null = null;
  const go = () => {
    if (held !== null) step(held);
  };
  const stop = () => {
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
  };
  // Any ending but the press's own: no more steps, and the press's permit is void, so nothing of
  // it steps late (a tap's press after the blur); a fresh press begins again.
  const abandon = () => {
    stop();
    held = null;
    stepped = true;
  };
  const hold = (wait: number) => {
    timer = clock.setTimeout(() => {
      claimed = true;
      stepped = true;
      go();
      hold(REPEAT_MS);
    }, wait);
  };
  return {
    pressStart(pointerType) {
      stop();
      claimed = false;
      stepped = false;
      held = take();
      if (pointerType === 'keyboard' || pointerType === 'virtual') return; // keys step on press, and repeat by themselves
      if (pointerType === 'mouse') {
        stepped = true;
        go();
      }
      hold(HOLD_MS);
    },
    pressEnd: stop,
    press() {
      if (!stepped) go();
    },
    touchMove: () => claimed,
    lifted() {
      claimed = false;
    },
    disabled: abandon,
    get claimed() {
      return claimed;
    },
    get permit() {
      return held;
    },
  };
}
