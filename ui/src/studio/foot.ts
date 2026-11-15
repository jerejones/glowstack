// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the settings panel's foot holds (FX2d, SC6, SC22, N1; the design's foot is Discard and Put on): one table, from
// the facts of the panel's state, so each thing is said once and the foot's height is bounded. Pure: foot.test.ts.

/** The facts the foot is drawn from. */
export interface FootFacts {
  /** How many looks wait to be put on (an edit counts once it exists). */
  waiting: number;
  /** A first change is unanswered (decision 28: it may yet make an edit). */
  pending: boolean;
  /** The panel's look is on the house (a chosen row, or an edit of one): Take off is offered. */
  onHouse: boolean;
  /** Where Put on is: as ever, on its way, checking, not on, refused, or after a restart. */
  put: 'idle' | 'putting' | 'checking' | 'notOn' | 'refused' | 'restarted';
  /** Something holds every change (a Put on unanswered, an end unanswered): Put on says why. */
  held: boolean;
  /** A dimmer at zero would keep what waits dark: the amber line and its one-press raise. */
  dark: boolean;
  /** The panel's look is the command bar's, left behind: its own remove. */
  barLeftover: boolean;
}

/** What the foot holds, top to bottom. */
export interface Foot {
  /** The one line said while nothing waits: a change here is tried on first, and Take off acts at once. */
  note: 'triedFirst' | 'triedFirstTakeOff' | null;
  /** The list of what Put on sends: one line with its label for one thing, a head and a list for more. */
  sends: 'none' | 'one' | 'list';
  /** "Add a look", on the list's line. */
  add: boolean;
  /** What Put on's last press came to, said once above the buttons. */
  notice: 'checking' | 'notOn' | 'refused' | 'restarted' | null;
  /** The amber line and its raise. */
  dark: boolean;
  /** The bar's look left behind: its own remove. */
  barLeftover: boolean;
  /** "Take off {look}", gray, on its own line above the buttons, never between them. */
  takeOff: boolean;
  /** The buttons: Discard (with its Esc cap where Escape drops what waits) and Put on. */
  discard: boolean;
  putOn: boolean;
  /** Put on drawn, and held: disabled, saying why (another end or a Put on unanswered). */
  putOnHeld: boolean;
}

/** footOf is the table. */
export function footOf(f: FootFacts): Foot {
  const waiting = f.waiting > 0;
  const notice = f.put === 'checking' || f.put === 'notOn' || f.put === 'refused' || f.put === 'restarted' ? f.put : null;
  return {
    note: waiting || f.pending ? null : f.onHouse ? 'triedFirstTakeOff' : 'triedFirst',
    sends: !waiting ? 'none' : f.waiting === 1 ? 'one' : 'list',
    add: waiting,
    notice: waiting ? notice : null,
    dark: waiting && f.dark,
    barLeftover: waiting && f.barLeftover,
    takeOff: f.onHouse,
    discard: waiting || f.pending,
    putOn: waiting,
    putOnHeld: waiting && f.held,
  };
}
