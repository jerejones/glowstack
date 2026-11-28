// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The keys of the studio: one table of key by where the keyboard is
// (plan 3.4, "Keys on the desktop"; decisions.md, section 4). Every key
// that means something screen-wide goes through keyFor and nothing else;
// studio/useKeys.ts is the one dispatcher that reads it. Pure, so node
// --test runs it (keys.test.ts), and the end-to-end tests drive the same
// cells with real key events (the desk case in e2e/tryon.test.mjs).
//
// D2 creates it with Enter, Ctrl Enter, Ctrl Z, Escape and Space held.
// D4 adds the command bar's row and Ctrl K; D5 the house's walk (the
// arrows, Enter choosing, Escape widening), Delete, and the audit: TABLE
// is written out cell by cell, and a row or key without every cell is a
// type error and fails keys.test.ts. D3a (WP9) adds the stack's stops
// (its place names, a look's row, the chosen row, a bar's handle) and the
// menu key; the show slices' cue add their rows the same way. FX7 adds Shift Enter (on the walked strip, a Shift click:
// added to what is chosen, or taken out). Where this table differs from the design doc's prose, the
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
//   5. Delete takes a look off only from that look's own row, and only
//      once it is chosen (the keyboard on the chosen row): Up or Down
//      moves the keyboard to another row without choosing it, and Delete
//      there does nothing. Every other cell leaves Delete to the focused
//      control.
//   6. Escape never changes the house: it closes the innermost thing, one
//      step a press. Undo follows the keyboard (a text field's own undo
//      there) and never falls through from an empty local history; Redo
//      (Ctrl Shift Z, Ctrl Y) is wherever Undo is, and the field's own
//      where Ctrl Z is.

/** Where the keyboard is. */
export type Where =
  | 'text' //   a text or number field: its keys are its own
  | 'bar' //    the command bar (D4): a text field whose Enter, Ctrl Enter, arrows and Escape are the bar's own
  | 'barPanel' // a button in the command bar's panel (its button, the raise): the bar is still open around it
  | 'button' // a button, link, switch, chip, tile, swatch, a look in Looks (Space and Enter press it)
  | 'value' //  a slider, a brightness strip, a dial: Left and Right are its own
  | 'house' //  the picture of the house
  | 'view' //   the picture of the house in a Workshop view (W2b): it chooses what to show and changes nothing
  | 'calibrate' // the picture of the house on Calibrate's page at a desk (W8): its arrows move the mark
  | 'menu' //   inside an open menu, list, popover or dialog
  | 'names' //  a place's or a zone's name over the stack's columns (D3a): the stack's one Tab stop
  | 'row' //    a look's row in the stack, not chosen (D3a)
  | 'chosenRow' // the chosen row of the stack (D3a): its look's own row
  | 'handle' // a handle at an end of the chosen row's bar (D3a): Left and Right are its own
  | 'none'; //  on no control (the page, a heading)

/**
 * The keys the studio gives a meaning to. Any other key is a control's own. Arrow is any plain arrow key; ShiftArrow one
 * with Shift. Redo is Ctrl Shift Z or Ctrl Y: the design's keys name none for it, so it has the platform's two.
 */
export type Key = 'Enter' | 'CtrlEnter' | 'ShiftEnter' | 'CtrlZ' | 'Redo' | 'Escape' | 'Space' | 'SpaceUp' | 'CtrlK' | 'Delete' | 'Arrow' | 'ShiftArrow' | 'CtrlArrow' | 'Menu';

/** What a key does. */
export type Action =
  | 'native' //   nothing here: the focused control or the browser does what it does
  | 'putOn' //    put on what is waiting (the warm button's press)
  | 'notNow' //   a press of Put on's key while it cannot be pressed: nothing is done, and nothing kept for later
  | 'undo' //     the house's Undo: this screen's newest step
  | 'redo' //     the house's Redo: this screen's newest redo entry (decision 33), wherever Ctrl Z is Undo
  | 'discard' //  drop what is waiting (nothing reached the house)
  | 'closeSub' // the panel's open setting goes back to the list of settings
  | 'unchoose' // the chosen row lets go
  | 'holdStart' // show what is on now, while held
  | 'holdEnd' // back to the try-on
  | 'openBar' //  the caret to the command bar, its words chosen (D4)
  | 'closeBar' // the command bar closes, the keyboard back where it was (D4); nothing else is dropped
  | 'walk' //     on the house, the keyboard moves to the next strip that way (D5)
  | 'turn' //     on the house, the picture turns (Left, Right) or tilts (Up, Down): what plain arrows do on the phone (review 1, S2)
  | 'choose' //   on the house, the strip the keyboard is on: a plain click on it (FX7: the strip, then each wider rung)
  | 'add' //      on the house, the strip the keyboard is on: a Shift click on it (FX7: added to what is chosen, or taken out)
  | 'widen' //    the chosen place one rung wider; past Everything, none (D5); a set of several, none (FX7)
  | 'endWalk' // the keyboard leaves the strip it was walking (D5)
  | 'stackArrow' // in the stack (D3a): Left and Right along the names, Up and Down between them and the rows, Left and Right in the chosen row move the chosen place
  | 'takeOff' //  the chosen row's look comes off the house (Delete on its own row; one step for Undo)
  | 'rowMenu' // the row the keyboard is on is chosen and its menu opens, about the chosen place (the menu key, Shift F10)
  | 'keep' //   in a view, the strip the keyboard is on is kept: its card stays on it (W2b). It never widens
  | 'nudge'; //  on Calibrate's picture while it lights, the mark moves one light that way (W8): Left and Down toward light 1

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
  /** On the house, the keyboard is on a strip (it has walked to one). */
  walking: boolean;
  /** A place is chosen (Looks for it; on the house, lit). */
  place: boolean;
}

/**
 * putOnReady is the one rule for Put on: its key (keyFor), its button
 * (enabled) and its Enter cap (enterHint) all ask it. Something is waiting,
 * Put on can be pressed, and no change to it is unanswered.
 */
export function putOnReady(c: Pick<Context, 'waiting' | 'canPutOn' | 'pending'>): boolean {
  return c.waiting && c.canPutOn && !c.pending;
}

/** A cell: an action, or the rule that picks one from what the screen holds. */
type Cell = Action | ((c: Context) => Action);

// The rules several cells share.

/** Put on's key where it has no other job: put on what is waiting, only while Put on can be pressed (rule 3, M1). */
const putOnKey: Cell = (c) => (!c.waiting ? 'native' : putOnReady(c) ? 'putOn' : 'notNow');
/** Escape at the screen: the innermost thing first, one step a press (rule 6). */
const escape: Cell = (c) => (c.holding ? 'holdEnd' : c.sub ? 'closeSub' : c.waiting ? 'discard' : c.chosen ? 'unchoose' : c.place ? 'widen' : c.walking ? 'endWalk' : 'native');
/** Space held, from where it does that (rule 4): only while something is waiting to compare with. */
const hold: Cell = (c) => (c.waiting ? (c.holding ? 'native' : 'holdStart') : 'native');
/** Letting go of a held Space ends the hold wherever the keyboard went. */
const release: Cell = (c) => (c.holding ? 'holdEnd' : 'native');

/**
 * TABLE is key by where the keyboard is: every cell states its result. A
 * cell left out is a type error here and a failing test (keys.test.ts,
 * "no empty cell"), so a row or column a later slice adds (D3a's stack
 * stops, the show editor's cue) must say what every key does there.
 */
export const TABLE: Record<Where, Record<Key, Cell>> = {
  // Rule 1: a field's keys are its own, but for Escape (it cancels itself), Ctrl K and Ctrl Enter.
  text: { Enter: 'native', CtrlEnter: putOnKey, ShiftEnter: 'native', CtrlZ: 'native', Redo: 'native', Escape: 'native', Space: 'native', SpaceUp: release, CtrlK: 'openBar', Delete: 'native', Arrow: 'native', ShiftArrow: 'native', CtrlArrow: 'native', Menu: 'native' },
  // The command bar is a field (rule 1). Enter and Ctrl Enter do what its button says, Escape closes it,
  // Up and Down move its list's highlight: all its own. Ctrl K chooses its words.
  bar: { Enter: 'native', CtrlEnter: 'native', ShiftEnter: 'native', CtrlZ: 'native', Redo: 'native', Escape: 'native', Space: 'native', SpaceUp: release, CtrlK: 'openBar', Delete: 'native', Arrow: 'native', ShiftArrow: 'native', CtrlArrow: 'native', Menu: 'native' },
  // A button in the bar's panel (review 1, M4): Enter and Space press it (rule 2); Escape closes the bar around it, the
  // innermost thing, and gives the keyboard back to where it was; Ctrl K goes back to the field. Ctrl Z and Ctrl Enter
  // do nothing while the bar is open around it: the house is the bar's to change, through its button.
  barPanel: { Enter: 'native', CtrlEnter: 'native', ShiftEnter: 'native', CtrlZ: 'native', Redo: 'native', Escape: 'closeBar', Space: 'native', SpaceUp: release, CtrlK: 'openBar', Delete: 'native', Arrow: 'native', ShiftArrow: 'native', CtrlArrow: 'native', Menu: 'native' },
  // Rule 2: a button's Enter and Space press it, a look in Looks included (Space tries it on, as Enter does).
  // Delete takes nothing off here (rule 5: only from a look's own row).
  button: { Enter: 'native', CtrlEnter: putOnKey, ShiftEnter: 'native', CtrlZ: 'undo', Redo: 'redo', Escape: escape, Space: 'native', SpaceUp: release, CtrlK: 'openBar', Delete: 'native', Arrow: 'native', ShiftArrow: 'native', CtrlArrow: 'native', Menu: 'native' },
  // A slider's arrows step it, and Shift and an arrow a brightness strip a tenth (its own, kit/range.ts's shiftStep: the
  // chosen row's strip at a desk, D3a); Enter has no other job there, so it is Put on's (after a drag the keyboard is there).
  value: { Enter: putOnKey, CtrlEnter: putOnKey, ShiftEnter: 'native', CtrlZ: 'undo', Redo: 'redo', Escape: escape, Space: 'native', SpaceUp: release, CtrlK: 'openBar', Delete: 'native', Arrow: 'native', ShiftArrow: 'native', CtrlArrow: 'native', Menu: 'native' },
  // The house (D5): arrows walk the strips; Enter on the strip the keyboard is on is a plain click on it (FX7: the strip
  // alone, then each wider rung), else it is Put on's; Shift Enter there is a Shift click (adds the strip to what is
  // chosen, or takes it out); Escape, after what is waiting, widens the chosen place a rung, and lets go of a set. Shift and an arrow, plus, minus and 0 are the picture's own.
  house: { Enter: (c) => (c.walking ? 'choose' : (putOnKey as (c: Context) => Action)(c)), CtrlEnter: putOnKey, ShiftEnter: (c) => (c.walking ? 'add' : 'native'), CtrlZ: 'undo', Redo: 'redo', Escape: escape, Space: hold, SpaceUp: release, CtrlK: 'openBar', Delete: 'native', Arrow: 'walk', ShiftArrow: 'native', CtrlArrow: 'turn', Menu: 'native' },
  // The house in a view (W2b, the review's N2): a view changes no light, so no key here reaches the house.
  // The arrows walk the strips, and the strip the keyboard is on counts as pointed at (its card shows it);
  // Enter keeps it, and never widens to its place or zone as the studio's choosing key does; Escape lets
  // go of the kept strip, then leaves the walk, one step a press. Ctrl Z is the page's own (nothing here
  // to undo; it never falls through to the house), Ctrl K has no bar to open, Space holds nothing.
  view: {
    Enter: (c) => (c.walking ? 'keep' : 'native'), CtrlEnter: 'native', ShiftEnter: 'native', CtrlZ: 'native', Redo: 'native',
    Escape: (c) => (c.chosen ? 'unchoose' : c.walking ? 'endWalk' : 'native'),
    Space: 'native', SpaceUp: release, CtrlK: 'native', Delete: 'native', Arrow: 'walk', ShiftArrow: 'native', CtrlArrow: 'turn', Menu: 'native',
  },
  // The house on Calibrate's page at a desk (W8). While Calibrate lights, Left and Right (and Down and Up) move the
  // mark one light, as the pad's one-light buttons do and through the same sender: the picture's spoken name says the
  // keys move the mark on the real house, and a key held repeats on the point it went down on only (decision 31,
  // keys). Idle, they do nothing (nothing lights before Start). Enter, Space and Escape are not the page's: "It's on
  // the corner" is a button of its own, pressed by its own keys (rule 2), and Escape changes nothing (rule 6). Ctrl Z
  // is this screen's own Undo, never the session's (the panel's Undo is a button that says what it takes back).
  // Ctrl and an arrow turn the picture. (Its dispatcher, workshop/calibrate/useCalKeys.ts, says `walking` while
  // Calibrate lights: the mark is the thing the keyboard walks.)
  calibrate: {
    Enter: 'native', CtrlEnter: 'native', ShiftEnter: 'native', CtrlZ: 'native', Redo: 'native', Escape: 'native', Space: 'native', SpaceUp: release, CtrlK: 'native', Delete: 'native',
    Arrow: (c) => (c.walking ? 'nudge' : 'native'), ShiftArrow: 'native', CtrlArrow: 'turn', Menu: 'native',
  },
  // An open menu, list, popover or dialog is the innermost thing: every key is its own, Ctrl K and Ctrl Enter
  // too, and Space and Enter choose its item; Delete does nothing (D5, by platform habit).
  menu: { Enter: 'native', CtrlEnter: 'native', ShiftEnter: 'native', CtrlZ: 'native', Redo: 'native', Escape: 'native', Space: 'native', SpaceUp: release, CtrlK: 'native', Delete: 'native', Arrow: 'native', ShiftArrow: 'native', CtrlArrow: 'native', Menu: 'native' },
  // The stack's place names (D3a): one Tab stop, the arrows its own way along it and down to the rows. Enter and
  // Space press the name (rule 2: it chooses that place); Delete and the menu key do nothing on a name.
  names: { Enter: 'native', CtrlEnter: putOnKey, ShiftEnter: 'native', CtrlZ: 'undo', Redo: 'redo', Escape: escape, Space: 'native', SpaceUp: release, CtrlK: 'openBar', Delete: 'native', Arrow: 'stackArrow', ShiftArrow: 'native', CtrlArrow: 'native', Menu: 'native' },
  // A look's row, the keyboard on it and the row not chosen: Enter and Space choose it (its button's own); Up and
  // Down move along the rows; Left and Right do nothing; Delete does nothing (rule 5: not chosen); the menu key
  // chooses it and opens its menu.
  row: { Enter: 'native', CtrlEnter: putOnKey, ShiftEnter: 'native', CtrlZ: 'undo', Redo: 'redo', Escape: escape, Space: 'native', SpaceUp: release, CtrlK: 'openBar', Delete: 'native', Arrow: 'stackArrow', ShiftArrow: 'native', CtrlArrow: 'native', Menu: 'rowMenu' },
  // The chosen row, the keyboard on it: Delete takes its look off (rule 5: its own row); Left and Right move the
  // chosen place along its bar; the menu key opens its menu.
  chosenRow: { Enter: 'native', CtrlEnter: putOnKey, ShiftEnter: 'native', CtrlZ: 'undo', Redo: 'redo', Escape: escape, Space: 'native', SpaceUp: release, CtrlK: 'openBar', Delete: 'takeOff', Arrow: 'stackArrow', ShiftArrow: 'native', CtrlArrow: 'native', Menu: 'rowMenu' },
  // A handle of the chosen row's bar: Left and Right move its end a column (its own); Enter has no other job there,
  // so it is Put on's, as on a slider; the menu key opens the row's menu.
  handle: { Enter: putOnKey, CtrlEnter: putOnKey, ShiftEnter: 'native', CtrlZ: 'undo', Redo: 'redo', Escape: escape, Space: 'native', SpaceUp: release, CtrlK: 'openBar', Delete: 'native', Arrow: 'native', ShiftArrow: 'native', CtrlArrow: 'native', Menu: 'rowMenu' },
  // On no control.
  none: { Enter: putOnKey, CtrlEnter: putOnKey, ShiftEnter: 'native', CtrlZ: 'undo', Redo: 'redo', Escape: escape, Space: hold, SpaceUp: release, CtrlK: 'openBar', Delete: 'native', Arrow: 'native', ShiftArrow: 'native', CtrlArrow: 'native', Menu: 'native' },
};

/** keyFor is the table: what a key does from where. */
export function keyFor(key: Key, where: Where, c: Context): Action {
  const cell = TABLE[where][key];
  return typeof cell === 'function' ? cell(c) : cell;
}

/** holdHint says whether the hold chip shows its Space key cap: only where Space held does that (rule 4). */
export function holdHint(where: Where, c: Context): boolean {
  return keyFor('Space', where, c) === 'holdStart' || (c.holding && (where === 'house' || where === 'none'));
}

/** enterHint says whether Put on's button shows its Enter cap: only where Enter presses it. */
export function enterHint(where: Where, c: Context): boolean {
  return keyFor('Enter', where, c) === 'putOn';
}

/** escapeHint says whether Discard shows its Esc cap (FX2d, SC22): only where Escape drops what waits, as Discard does. */
export function escapeHint(where: Where, c: Context): boolean {
  return keyFor('Escape', where, c) === 'discard';
}

/** The places the keyboard can be and the keys, every one: the table's rows and columns, for its tests and its audit. */
export const WHERES: readonly Where[] = ['text', 'bar', 'barPanel', 'button', 'value', 'house', 'view', 'calibrate', 'menu', 'names', 'row', 'chosenRow', 'handle', 'none'];
export const KEYS: readonly Key[] = ['Enter', 'CtrlEnter', 'ShiftEnter', 'CtrlZ', 'Redo', 'Escape', 'Space', 'SpaceUp', 'CtrlK', 'Delete', 'Arrow', 'ShiftArrow', 'CtrlArrow', 'Menu'];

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
  /** It is the picture of the house in a Workshop view. */
  view?: boolean;
  /** It is the picture of the house on Calibrate's page. */
  calibrate?: boolean;
  /** It is inside an open menu, list box, popover or dialog. */
  inMenu?: boolean;
  /** It is the command bar's field. */
  bar?: boolean;
  /** It is inside the command bar's panel. */
  barPanel?: boolean;
  /** Which of the stack's stops it is (D3a). */
  stack?: 'names' | 'row' | 'chosenRow' | 'handle' | undefined;
}

const TEXT_TYPES = new Set(['text', 'search', 'number', 'email', 'url', 'tel', 'password', 'time', '']);
const BUTTON_ROLES = new Set(['button', 'link', 'switch', 'checkbox', 'radio', 'tab', 'option', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'gridcell', 'row']);

/** whereOf names where the keyboard is from the focused element's facts; null facts are no control. */
export function whereOf(f: FocusFacts | null): Where {
  if (!f) return 'none';
  if (f.inMenu) return 'menu';
  if (f.bar) return 'bar';
  if (f.barPanel) return 'barPanel';
  if (f.stack) return f.stack;
  if (f.contentEditable || f.tag === 'textarea' || f.tag === 'select') return 'text';
  if (f.tag === 'input') {
    const t = (f.type ?? '').toLowerCase();
    if (t === 'range') return 'value';
    if (TEXT_TYPES.has(t)) return 'text';
    return 'button';
  }
  if (f.house) return f.view ? 'view' : f.calibrate ? 'calibrate' : 'house';
  if (f.role === 'slider') return 'value';
  if (f.role === 'textbox' || f.role === 'searchbox' || f.role === 'combobox') return 'text';
  if (f.tag === 'button' || f.tag === 'a' || (f.role && BUTTON_ROLES.has(f.role))) return 'button';
  return 'none';
}

// ---------------------------------------------------------------------------
// The show editor's column (T1, T2a, T2b; plan 3.4, M2 review 3, S9). The
// same keys, where the keyboard can be in the editor, and what each does
// there. Its screen is not the studio's, so its context and its actions are
// its own; show/useShowKeys.ts is its one dispatcher. The six rules hold
// here as they do in the studio (keys.test.ts, cell by cell), and more
// strictly for the house:
//
//   - Nothing is ever waiting in the show editor: no key puts anything on
//     the house. Enter and Ctrl Enter never do; the one way the show
//     reaches the house is "Put the show on the house", by its own Enter or
//     Space or a click (rule 2), and no action below can reach it.
//   - Space with the keyboard on the timeline, the playhead, a handle, the
//     house or on nothing plays and pauses the rehearsal, which is this
//     screen's alone. On a button or a cue it presses it (rule 2).
//   - Ctrl Z is the editor's undo (show.undo, the draft's own list) and
//     never falls through to the house's, even with nothing to undo. The
//     editor has no redo, and the house's Redo is not on its screen:
//     Ctrl Shift Z and Ctrl Y are the field's or the browser's.
//   - Delete takes out the chosen cue only with the keyboard on that cue;
//     Left and Right move it, only there. On a handle or an act they move
//     that; on the playhead they seek.
//   - Escape lets go of the chosen cue or act, then backs out of a show
//     inside a show; it never changes the house or the show.

/** Where the keyboard is in the show editor. */
export type ShowWhere =
  | 'text' //     a text or number field: its keys are its own
  | 'button' //   a button, link, switch, a look in Looks
  | 'value' //    a slider of the panel's
  | 'menu' //     an open menu, list, popover or dialog
  | 'house' //    one of the two pictures of the house
  | 'timeline' // the timeline itself: its rows, its ruler, between cues
  | 'cue' //      a cue
  | 'handle' //   an end or a slope of the chosen cue, or an end of the chosen act
  | 'act' //      an act, along the top
  | 'playhead' // the playhead
  | 'none'; //    on no control

/** What a key does in the show editor. None of these reaches the house. */
export type ShowAction =
  | 'native' //   the focused control or the browser has it
  | 'quiet' //    nothing at all, and the browser's own meaning is held back (Ctrl Enter: nothing is waiting here)
  | 'play' //     play or pause the rehearsal (this screen only)
  | 'undo' //     the editor's undo: the step offered for the show it was opened for (show.undo), as its button
  | 'redo' //     the editor's redo, wherever its undo is (FX4, review 1, M2): the step offered to put back (show.redo)
  | 'unchoose' // the chosen cue or act lets go
  | 'backOut' //  out of a show inside a show, to the show around it
  | 'remove' //   the cue the keyboard is on is taken out of the show (the draft)
  | 'nudge' //    the cue, handle or act the keyboard is on moves (Left, Right)
  | 'seek' //     the playhead moves (Left, Right)
  | 'open'; //    the chosen cue, a show inside the show, opens

/** What the editor holds that changes what a key does. */
export interface ShowContext {
  /** A cue or an act is chosen (its settings in the panel). */
  chosen: boolean;
  /** The keyboard is on the chosen cue, and it is a show inside the show. */
  showCue: boolean;
  /** The editor is inside a show inside a show. */
  inner: boolean;
  /** The keyboard is in a field with typing in it, not yet applied (FX4, T24). */
  typing?: boolean;
}

type ShowCell = ShowAction | ((c: ShowContext) => ShowAction);

/** Escape in the editor: the chosen thing first, then out of a show inside a show (rule 6). */
const showEscape: ShowCell = (c) => (c.chosen ? 'unchoose' : c.inner ? 'backOut' : 'native');
/** Escape in a text field of the editor (FX4, T24): the field's own while typing is in it (it puts back the value), then the chosen thing. */
const showEscapeText: ShowCell = (c) => (c.typing ? 'native' : showEscape(c));

/** SHOW_TABLE is key by where the keyboard is in the editor: every cell states its result (keys.test.ts, "no empty cell"). */
export const SHOW_TABLE: Record<ShowWhere, Record<Key, ShowCell>> = {
  text: { Enter: 'native', CtrlEnter: 'quiet', ShiftEnter: 'native', CtrlZ: 'native', Redo: 'native', Escape: showEscapeText, Space: 'native', SpaceUp: 'native', CtrlK: 'native', Delete: 'native', Arrow: 'native', CtrlArrow: 'native', ShiftArrow: 'native', Menu: 'native' },
  button: { Enter: 'native', CtrlEnter: 'quiet', ShiftEnter: 'native', CtrlZ: 'undo', Redo: 'redo', Escape: showEscape, Space: 'native', SpaceUp: 'native', CtrlK: 'native', Delete: 'native', Arrow: 'native', CtrlArrow: 'native', ShiftArrow: 'native', Menu: 'native' },
  value: { Enter: 'native', CtrlEnter: 'quiet', ShiftEnter: 'native', CtrlZ: 'undo', Redo: 'redo', Escape: showEscape, Space: 'native', SpaceUp: 'native', CtrlK: 'native', Delete: 'native', Arrow: 'native', CtrlArrow: 'native', ShiftArrow: 'native', Menu: 'native' },
  menu: { Enter: 'native', CtrlEnter: 'quiet', ShiftEnter: 'native', CtrlZ: 'native', Redo: 'native', Escape: 'native', Space: 'native', SpaceUp: 'native', CtrlK: 'native', Delete: 'native', Arrow: 'native', CtrlArrow: 'native', ShiftArrow: 'native', Menu: 'native' },
  house: { Enter: 'native', CtrlEnter: 'quiet', ShiftEnter: 'native', CtrlZ: 'undo', Redo: 'redo', Escape: showEscape, Space: 'play', SpaceUp: 'native', CtrlK: 'native', Delete: 'native', Arrow: 'native', CtrlArrow: 'native', ShiftArrow: 'native', Menu: 'native' },
  timeline: { Enter: 'native', CtrlEnter: 'quiet', ShiftEnter: 'native', CtrlZ: 'undo', Redo: 'redo', Escape: showEscape, Space: 'play', SpaceUp: 'native', CtrlK: 'native', Delete: 'native', Arrow: 'native', CtrlArrow: 'native', ShiftArrow: 'native', Menu: 'native' },
  // A cue is a button: Enter and Space choose it (rule 2), and Enter on the chosen show inside the show opens it. Its
  // arrows move it: Left and Right in time, Up and Down to the row above or below, Alt with Up or Down a layer.
  cue: { Enter: (c) => (c.chosen && c.showCue ? 'open' : 'native'), CtrlEnter: 'quiet', ShiftEnter: 'native', CtrlZ: 'undo', Redo: 'redo', Escape: showEscape, Space: 'native', SpaceUp: 'native', CtrlK: 'native', Delete: 'remove', Arrow: 'nudge', CtrlArrow: 'native', ShiftArrow: 'native', Menu: 'native' },
  handle: { Enter: 'native', CtrlEnter: 'quiet', ShiftEnter: 'native', CtrlZ: 'undo', Redo: 'redo', Escape: showEscape, Space: 'play', SpaceUp: 'native', CtrlK: 'native', Delete: 'native', Arrow: 'nudge', CtrlArrow: 'native', ShiftArrow: 'native', Menu: 'native' },
  // An act is a button too: Enter and Space choose it; its arrows move it.
  act: { Enter: 'native', CtrlEnter: 'quiet', ShiftEnter: 'native', CtrlZ: 'undo', Redo: 'redo', Escape: showEscape, Space: 'native', SpaceUp: 'native', CtrlK: 'native', Delete: 'native', Arrow: 'nudge', CtrlArrow: 'native', ShiftArrow: 'native', Menu: 'native' },
  playhead: { Enter: 'native', CtrlEnter: 'quiet', ShiftEnter: 'native', CtrlZ: 'undo', Redo: 'redo', Escape: showEscape, Space: 'play', SpaceUp: 'native', CtrlK: 'native', Delete: 'native', Arrow: 'seek', CtrlArrow: 'native', ShiftArrow: 'native', Menu: 'native' },
  none: { Enter: 'native', CtrlEnter: 'quiet', ShiftEnter: 'native', CtrlZ: 'undo', Redo: 'redo', Escape: showEscape, Space: 'play', SpaceUp: 'native', CtrlK: 'native', Delete: 'native', Arrow: 'native', CtrlArrow: 'native', ShiftArrow: 'native', Menu: 'native' },
};

export const SHOW_WHERES: readonly ShowWhere[] = ['text', 'button', 'value', 'menu', 'house', 'timeline', 'cue', 'handle', 'act', 'playhead', 'none'];

/** showKeyFor is the editor's table: what a key does from where. */
export function showKeyFor(key: Key, where: ShowWhere, c: ShowContext): ShowAction {
  const cell = SHOW_TABLE[where][key];
  return typeof cell === 'function' ? cell(c) : cell;
}

/** What the editor's dispatcher reads of the focused element, beyond the studio's facts: the part of the timeline it is. */
export interface ShowFacts extends FocusFacts {
  /** data-show-part on it: cue, handle, act, playhead or timeline. */
  part?: string | null | undefined;
}

/** showWhereOf names where the keyboard is in the editor. */
export function showWhereOf(f: ShowFacts | null): ShowWhere {
  if (!f) return 'none';
  if (f.inMenu) return 'menu';
  switch (f.part) {
    case 'cue':
    case 'handle':
    case 'act':
    case 'playhead':
    case 'timeline':
      return f.part;
  }
  const w = whereOf(f);
  if (w === 'bar' || w === 'barPanel') return 'text';
  // The studio's stack is not in the editor; were one of its stops focused, it is a button here (WP9's places).
  if (w === 'names' || w === 'row' || w === 'chosenRow' || w === 'handle') return 'button';
  // The editor's pictures are never a Workshop view nor Calibrate's; a house is a house.
  if (w === 'view' || w === 'calibrate') return 'house';
  return w;
}
