// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The keys of the studio: one table of key by where the keyboard is
// (plan 3.4, "Keys on the desktop"; decisions.md, section 4). Every key
// that means something screen-wide goes through keyFor and nothing else;
// studio/useKeys.ts is the one dispatcher that reads it. Pure, so node
// --test runs it (keys.test.ts), and the end-to-end tests drive the same
// cells with real key events (e2e/studio-keys.test.mjs).
//
// D2 creates it with Enter, Ctrl Enter, Ctrl Z, Escape and Space held.
// D3a, D4 and the show slices add their rows and columns; D5 audits it for
// empty cells. Where this table differs from the design doc's prose, the
// table rules.
//
// The six rules it keeps (tested in keys.test.ts, cell by cell):
//
//   1. In a text field every key except Escape, Ctrl K and Ctrl Enter is
//      the field's and never reaches the house.
//   2. A focused control's own action wins: Space and Enter on a button do
//      what the button says and nothing else.
//   3. The house changes only through an enabled control whose words say
//      so, or a resolved command shown in full: never because a try-on is
//      waiting. (Enter puts on what is waiting only where the key has no
//      other job, and Put on's own button says what it does.) A key, the
//      button and its Enter cap ask one rule whether Put on can be pressed
//      now (putOnReady): a press while it cannot does nothing, now or later
//      (review 1, M1: no press is kept for when a change is answered).
//   4. A key hint is shown only while the key does that from where the
//      keyboard is. Space held shows what is on now only with the
//      keyboard on the house or on no control (holdHint says when).
//   5. Delete takes a look off only from that look's own row (D3a's
//      column; no cell here acts on Delete).
//   6. Escape never changes the house: it closes the innermost thing, one
//      step a press. Undo follows the keyboard (a text field's own undo
//      there) and never falls through from an empty local history.

/** Where the keyboard is. */
export type Where =
  | 'text' //   a text or number field: its keys are its own
  | 'button' // a button, link, switch, chip, tile, swatch, a look in Looks
  | 'value' //  a slider, a brightness strip, a dial: Left and Right are its own
  | 'house' //  the picture of the house
  | 'menu' //   inside an open menu, list, popover or dialog
  | 'none'; //  on no control (the page, a heading)

/** The keys the studio gives a meaning to. Any other key is a control's own. */
export type Key = 'Enter' | 'CtrlEnter' | 'CtrlZ' | 'Escape' | 'Space' | 'SpaceUp';

/** What a key does. */
export type Action =
  | 'native' //   nothing here: the focused control or the browser does what it does
  | 'putOn' //    put on what is waiting (the warm button's press)
  | 'notNow' //   a press of Put on's key while it cannot be pressed: nothing is done, and nothing kept for later
  | 'undo' //     the house's Undo: this screen's newest step
  | 'discard' //  drop what is waiting (nothing reached the house)
  | 'closeSub' // the panel's open setting goes back to the list of settings
  | 'unchoose' // the chosen row lets go
  | 'holdStart' // show what is on now, while held
  | 'holdEnd'; // back to the try-on

/** What the screen holds that changes what a key does. */
export interface Context {
  /** A try-on or an edit is waiting (the cool frame is up). */
  waiting: boolean;
  /** Put on could be pressed if no change were unanswered: the lights live, no lock, not putting or checking. */
  canPutOn: boolean;
  /** A change to what is waiting is unanswered: Put on waits for it, and so do its keys. */
  pending: boolean;
  /** The settings panel has one setting open (a palette, a color). */
  sub: boolean;
  /** A row of the stack is chosen (its settings in the panel). */
  chosen: boolean;
  /** Space is held and the house shows what is on now. */
  holding: boolean;
}

/**
 * putOnReady is the one rule for Put on: its key (keyFor), its button
 * (enabled) and its Enter cap (enterHint) all ask it. Something is waiting,
 * Put on can be pressed, and no change to it is unanswered.
 */
export function putOnReady(c: Pick<Context, 'waiting' | 'canPutOn' | 'pending'>): boolean {
  return c.waiting && c.canPutOn && !c.pending;
}

/**
 * keyFor is the table: what key does from where. A cell returns 'native'
 * whenever the focused thing has its own meaning for the key.
 */
export function keyFor(key: Key, where: Where, c: Context): Action {
  switch (key) {
    case 'Enter':
      // A control's own Enter wins (rule 2); in a field or a menu it is theirs (rule 1).
      // Elsewhere it has no other job, so it puts on what is waiting: the
      // warm button's press, and only while that button can be pressed.
      // Not ready (a change unanswered, busy, locked): nothing, and nothing kept for later (rule 3).
      if (where === 'value' || where === 'house' || where === 'none') return !c.waiting ? 'native' : putOnReady(c) ? 'putOn' : 'notNow';
      return 'native';
    case 'CtrlEnter':
      // From anywhere but an open menu or dialog, which is the innermost thing.
      if (where === 'menu') return 'native';
      return !c.waiting ? 'native' : putOnReady(c) ? 'putOn' : 'notNow';
    case 'CtrlZ':
      // In a field it takes back typing (rule 6: undo follows the keyboard). The house's Undo is the
      // house's newest step, not the try-on's: a change to the try-on unanswered does not hold it (the
      // Undo button's own rules do, undoing.ts).
      if (where === 'text' || where === 'menu') return 'native';
      return 'undo';
    case 'Escape':
      // The innermost thing, one step a press (rule 6). A menu, a dialog
      // and a field close or cancel themselves.
      if (where === 'menu' || where === 'text') return 'native';
      if (c.holding) return 'holdEnd';
      if (c.sub) return 'closeSub';
      if (c.waiting) return 'discard';
      if (c.chosen) return 'unchoose';
      return 'native';
    case 'Space':
      // Held, it shows what is on now: only from the house or no control
      // (rule 4), and only while something is waiting to compare with.
      if ((where === 'house' || where === 'none') && c.waiting) return c.holding ? 'native' : 'holdStart';
      return 'native';
    case 'SpaceUp':
      return c.holding ? 'holdEnd' : 'native';
  }
}

/** holdHint says whether the hold chip shows its Space key cap: only where Space held does that (rule 4). */
export function holdHint(where: Where, c: Context): boolean {
  return keyFor('Space', where, c) === 'holdStart' || (c.holding && (where === 'house' || where === 'none'));
}

/** enterHint says whether Put on's button shows its Enter cap: only where Enter presses it. */
export function enterHint(where: Where, c: Context): boolean {
  return keyFor('Enter', where, c) === 'putOn';
}

/** The places the keyboard can be and the keys, every one: the table's rows and columns, for its tests and its audit. */
export const WHERES: readonly Where[] = ['text', 'button', 'value', 'house', 'menu', 'none'];
export const KEYS: readonly Key[] = ['Enter', 'CtrlEnter', 'CtrlZ', 'Escape', 'Space', 'SpaceUp'];

/** The thing a DOM element is, for the dispatcher: what keyFor calls where. */
export interface FocusFacts {
  /** The element's tag, lower case. */
  tag: string;
  /** Its type, for an input. */
  type?: string | undefined;
  role?: string | null | undefined;
  contentEditable?: boolean;
  /** It is the picture of the house. */
  house?: boolean;
  /** It is inside an open menu, list box, popover or dialog. */
  inMenu?: boolean;
}

const TEXT_TYPES = new Set(['text', 'search', 'number', 'email', 'url', 'tel', 'password', 'time', '']);
const BUTTON_ROLES = new Set(['button', 'link', 'switch', 'checkbox', 'radio', 'tab', 'option', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'gridcell', 'row']);

/** whereOf names where the keyboard is from the focused element's facts; null facts are no control. */
export function whereOf(f: FocusFacts | null): Where {
  if (!f) return 'none';
  if (f.inMenu) return 'menu';
  if (f.contentEditable || f.tag === 'textarea' || f.tag === 'select') return 'text';
  if (f.tag === 'input') {
    const t = (f.type ?? '').toLowerCase();
    if (t === 'range') return 'value';
    if (TEXT_TYPES.has(t)) return 'text';
    return 'button';
  }
  if (f.house) return 'house';
  if (f.role === 'slider') return 'value';
  if (f.role === 'textbox' || f.role === 'searchbox' || f.role === 'combobox') return 'text';
  if (f.tag === 'button' || f.tag === 'a' || (f.role && BUTTON_ROLES.has(f.role))) return 'button';
  return 'none';
}
