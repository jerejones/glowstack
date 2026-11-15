// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// One adjustment is one visit to a stepped control (decision 36, K2e): the
// identity the screen sends as a command's `group`, so the server joins a
// visit's keys and taps into one undo step (the server joins by group only).
//
//   - Who makes one: only the kit's stepped-value code (useAdjustment, in a
//     slider's and a strip's keys, a dial's keys (arrows, Page, Home), a stepper's plus and minus,
//     tapped or held, and a stepper's typed value), on the control instance.
//     A source rule holds it (tools/style.ts, adjustmentProblems).
//   - It begins at the control's first stepped value, and is sent with that
//     command and each later one. Nothing is sent when it begins or ends. A
//     pause of any length ends nothing, and neither does a release: ten taps
//     on a plus are one step, and so are a hold, a release and another hold.
//   - What ends it (it is forgotten): the instance unmounting (its panel or
//     sheet closing); focus leaving the control's root; a pointer going down
//     outside the root; a drag or a tap the press accepts as changing it
//     (press.ts, gives: never a touch the browser takes for its scroll; a
//     drag keeps its own group);
//     a key on it that is not one of its step keys; any other command this
//     screen sends that does not carry it (another control, an undo, a redo:
//     noteCommand); a state message saying another source changed what the
//     control shows (decision 34's owner, never a compared value); the page
//     hidden or the window losing focus ('window'); the link lost.
//   - A command carries the identity it had when its value entered the queue
//     (api/live.ts keeps it with the value).
//
// A cell written by events, never by a render: no part of decision 34's
// committed record, and no lifetime outlives the instance (28, 31). Pure, so
// node --test runs it (adjustment.test.ts) as a table of every way it ends.

/** Why an adjustment ended. */
export type AdjustmentEnd = 'unmount' | 'focus' | 'pointer' | 'drag' | 'key' | 'command' | 'foreign' | 'hidden' | 'window' | 'link';

export interface Adjustment {
  /** The identity now, or null when none is open. */
  readonly id: string | null;
  /** Why the last one ended, or null (tests, and the report's table). */
  readonly ended: AdjustmentEnd | null;
  /** A stepped value: the identity it is sent with, made now if none is open. */
  step(): string;
  /** It ends (forgotten; nothing is sent). */
  end(why: AdjustmentEnd): void;
  /**
   * A command this screen pressed, with its group: one that does not carry this identity ends it. One carrying an
   * identity this cell made before (its last value of an ended adjustment, fired after a new one began) is its own
   * and ends nothing.
   */
  pressed(group: string | undefined): void;
  /** Told when one opens (true) and when it ends (false): the binding's listeners live only while one is open. */
  onOpen(fn: (open: boolean) => void): () => void;
}

/** The step keys of a slider and a strip: the arrows, Page Up and Down, Home and End (a dial gives no End; one ends nothing). */
export function isStepKey(e: { key: string }): boolean {
  return /^(Arrow(Up|Down|Left|Right)|Page(Up|Down)|Home|End)$/.test(e.key);
}

/** The adjustments open on this screen, which a command pressed is told of (noteCommand). */
export interface Adjustments {
  readonly open: Set<Adjustment>;
}

const SCREEN: Adjustments = { open: new Set() };

/**
 * noteCommand: a command this screen pressed (api/commands.ts, at each press), with its group. Every open
 * adjustment it does not carry ends: another control's, an undo, a redo. Called, not subscribed to: nothing here
 * reads what a command did, or when it was answered.
 */
export function noteCommand(group: string | undefined, on: Adjustments = SCREEN): void {
  for (const a of [...on.open]) a.pressed(group);
}

/** createAdjustment makes a control instance's cell; newId makes an identity (randomID). */
export function createAdjustment(newId: () => string, on: Adjustments = SCREEN): Adjustment {
  let id: string | null = null;
  let ended: AdjustmentEnd | null = null;
  // The identities this cell made (the last few): a value of an ended one may still be waiting in the sender.
  const made: string[] = [];
  const told = new Set<(open: boolean) => void>();
  const self: Adjustment = {
    get id() {
      return id;
    },
    get ended() {
      return ended;
    },
    step() {
      if (id !== null) return id;
      id = newId();
      made.push(id);
      if (made.length > 8) made.shift();
      ended = null;
      on.open.add(self);
      for (const fn of [...told]) fn(true);
      return id;
    },
    end(why) {
      if (id === null) return;
      id = null;
      ended = why;
      on.open.delete(self);
      for (const fn of [...told]) fn(false);
    },
    pressed(group) {
      if (id !== null && group !== id && !(group !== undefined && made.includes(group))) self.end('command');
    },
    onOpen(fn) {
      told.add(fn);
      return () => told.delete(fn);
    },
  };
  return self;
}
