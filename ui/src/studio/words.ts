// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The words only the studio says, with every word the try-on's screens
// share (app/tryWords.ts): the studio loads only at a desk, so its words
// load with it. A word the phone says too belongs in app/tryWords.ts or
// ../words.ts.

import { WORDS as TRY } from '../app/tryWords.ts';
import { humanize } from '../kit/labels.ts';
import { count } from '../words.ts';

export const WORDS = {
  ...TRY,
  allN: (n: number) => `All ${n}`,
  looksFor: (place: string) => `Looks for ${place}`,
  onTheHouseNow: 'On the house now',
  /** A look on the house that a newer look covers everywhere (S38, the design's words). */
  onHidden: (under: string) => (under ? `On, hidden under ${under}` : 'On, hidden'),
  clickToTry: 'Click a look to try it on',
  /** The studio's left column's button (FX10): what a press does. */
  hideLeft: 'Hide the left panel',
  showLeft: 'Show the left panel',
  clickToAdd: 'Click a look to try it on with the rest',
  /** The cool label on the house, and the heading of the try-on's rows. */
  tryingOnHere: 'Trying on · this screen only',
  holdToSeeShort: "Hold to see what's on now",
  space: 'Space',
  enter: 'Enter',
  discard: 'Discard',
  discardWhy: 'Drop what is tried on here. Nothing on the house changes.',
  /** The stack. */
  onTheHouseCount: (n: number) => `On the house · ${n} ${n === 1 ? 'look' : 'looks'}`,
  /** The stack's title and its line (FX2b, SB23): what is on, how many, and which shows on most of the house. */
  onTheHouse: 'On the house',
  onHouseLine: (n: number, most: string | null) => `${n} ${n === 1 ? 'look' : 'looks'} on${most ? ` · ${most} shows on more than half of the house's places` : ''}. Newest on top; each column is one place.`,
  namesKeys: '← → along the places · Enter chooses one · ↓ to the looks’ rows, then ↑ ↓ between them',
  stackLine: 'Newest on top. Each column is one place. A place shows the top look that covers it.',
  theStack: 'The stack',
  /** The stack's heading while trying on (S9; stack.ts tryLine): the place, and what is on there now, by name. */
  tryLine: {
    overAll: (name: string) => `${name} will go on top of everything and cover it.`,
    over: (name: string, place: string, under: readonly string[]) =>
      `${name} will go on ${place}, on top of ${under.length > 2 ? `${under[0]} and ${under.length - 1} more` : under.join(' and ')} there.`,
    alone: (name: string, place: string) => `${name} will go on ${place}, where nothing else is on.`,
    change: (names: string) => `${names} will change in its place.`,
  },
  onTheHouseNowCap: 'On the house now',
  houseShows: 'The house shows',
  afterPutOn: 'After you put it on',
  nothingOnStack: 'Nothing is on the house. Click a look to try it on.',
  stackKey: 'Key to the stack',
  /** The key's "N more" on the title's one row (T-main): its spoken name, which says what it opens. */
  stackKeyAll: (n: number) => `The whole key: ${count(n)} more ${n === 1 ? 'mark' : 'marks'}`,
  keyCovered: 'Covered by a newer look',
  /** A look below its full level (SB28): its own mark, told from covered by its form. */
  keyLevel: 'Below full: the bar is its level',
  /** The panel's Brightness while a value waits (SB24), beside the number it marks. */
  waitingWord: 'Waiting',
  /** The row under Brightness that brings the panel's Travels into view (SB8). */
  toTravels: 'Travels: aim it on the house',
  /** The way to Travels on the lead's line beside the why (FX2b-room, (i)): its word; toTravels is its name and tip. */
  travelsShort: 'Travels',
  /** The settings' three groups, one open at a time (FX2d, SC2): the row that names them, and each group's name. */
  settingsGroups: 'Settings',
  groupOwn: 'Look',
  groupTravels: 'Travels',
  groupEvery: 'Every look',
  /** The panel's Take off (FX2b review 1, M1): named for the look, and that it acts at once. */
  takeOffLook: (name: string) => `Take off ${name}`,
  takeOffNow: 'The house changes now: it is not tried on first.',
  /** On a tie in the bar (SB16): what Tab takes. */
  tabTakes: (name: string) => (name ? `takes ${name}` : 'takes the highlighted one'),
  /** By the pointer over a strip of the picture (SB30): what a click there chooses. */
  clickChooses: (place: string) => `Click: ${place}`,
  /** With Shift down over a strip (FX7): what Shift and a click there does to what is chosen. */
  shiftAdds: (place: string) => `Shift-click: add ${place}`,
  shiftTakesOut: (place: string) => `Shift-click: take out ${place}`,
  shiftNothing: 'Shift-click: no change here',
  /** What is chosen, said to a screen reader after each choice (FX7, I). */
  chosenIs: (place: string) => `Chosen: ${place}`,
  nothingChosen: 'Nothing chosen',
  /** Under the Dimmers popover's title (SB41). */
  dimmersNow: 'They change the house as you move them',
  labelToTravels: (said: string) => `${said}: its Travels`,
  keyNotWired: 'Not wired yet, stays dark',
  keyDimmed: 'Dimmed to 0%, dark',
  keyTrying: 'Trying on',
  keyGap: 'Not on this place',
  seeThrough: 'See-through',
  morePlaces: (n: number, side: 'before' | 'after') => `${n} more ${n === 1 ? 'place' : 'places'} to the ${side === 'after' ? 'right' : 'left'}`,
  moreN: (n: number) => `${n} more`,
  /** The pill while a row is chosen (FX2d's column, point 3): how many places are past it, and how many hold the look. */
  moreMine: (n: number, on: number) => `${count(n)} more · this look on ${count(on)}`,
  morePlacesMine: (n: number, look: string, on: number) => `${count(n)} more places to the right, ${count(on)} of them with ${look}: show the nearest`,
  /** The looks out of sight in the stack's rows, counted at the edge they left (FX2d, SC3): a press brings the next. */
  rowsAbove: (n: number) => `${count(n)} newer above`,
  rowsBelow: (n: number) => `${count(n)} more below`,
  rowsAboveSay: (n: number) => `Show ${n === 1 ? 'the newer look' : `the ${count(n)} newer looks`} above`,
  rowsBelowSay: (n: number) => `Show ${n === 1 ? 'the look' : `the ${count(n)} looks`} below`,
  columnsOf: 'Places',
  editWaiting: 'This screen only · Enter puts it on the house · Esc drops it',
  /** Working a row (D3a). */
  leftEnd: (name: string) => `Left end of ${name}`,
  rightEnd: (name: string) => `Right end of ${name}`,
  /** What dragging an end does, on its handle (S28). */
  dragEnd: 'Drag, or ← →, to change where it is',
  menuFor: (name: string) => `Menu for ${name}`,
  dimmersTitle: 'Dimmers',
  /** The light path at a desk (D3b). */
  whyTitle: 'Why is it dark?',
  lightTitle: 'A light',
  whyGone: 'It ended or was taken off, so there is nothing to explain. The stack shows what is on now.',
  whyFailed: "The light path couldn't be read. It will be read again when the house changes.",
  why: 'Why?',
  whyDark: 'Why is it dark?',
  whyOf: (name: string) => `Why is ${name} dark?`,
  placeSays: (place: string, words: string) => `${place}: ${words.charAt(0).toLowerCase()}${words.slice(1)}`,
  rowNotWired: 'Its places are not wired yet, so it stays dark.',
  /** A row whose look shows in part (S-F1): what stops some of its lights, and what that leaves. */
  rowPartDark: (why: string, known: boolean) => (known ? `${why}, so part of it stays dark.` : `${why}, so what part of it shows is not known.`),
  tookOff: (name: string) => `${name} is off the house.`,
  /** The settings panel. */
  settingsOf: (name: string) => `Settings of ${name}`,
  backToSettings: 'Back to the settings',
  brightness: 'Brightness',
  untilOff: 'Until I take it off',
  changeHere: (name: string) => `Change ${name}`,
  notOnHouseYet: 'Not on the house yet',
  chooseOn: 'Choose where',
  chooseFor: 'Choose for how long',
  lookGone: 'That look is no longer on the house. It may have ended, or been taken off.',
  triedFirst: 'Changes here are tried on this screen first. Put on sends them to the house.',
  /** The foot's one line while nothing waits (FX2d, SC6): for a look that is on, beside its Take off. */
  triedFirstTakeOff: 'Changes are tried here first.',
  triedFirstShort: 'Changes are tried here first.',
  /** Beside Take off, on its line (M1's words, short): it is not tried on first. */
  takeOffAtOnce: 'At once',
  notPutOn: 'Nothing was put on: your last change had not reached Glowstack. Press again when it has.',
  raiseSets: 'Raising sets:',
  /** The key on the house while trying on. */
  shownAsItWillLook: 'Not wired yet, shown as it will look',
  /** The command bar (D4). */
  barLabel: 'Type what you want',
  barHint: 'Type what you want: porch white for 10 min',
  ctrlK: 'Ctrl K',
  esc: 'Esc',
  barPanel: 'The command bar',
  barReads: 'The bar reads',
  barEmpty: 'A look, a place, a time and a level, in any order. Or start with “take off”, “dim” or “undo”: “dim house to 40%”.',
  barList: 'Names that fit',
  startingWith: (kind: 'Looks' | 'Places', typed: string, n: number) => `${kind} starting with “${typed}” · ${n}`,
  completes: 'completes',
  onTopOfMany: (first: string, more: number, place: string) => `Goes on top of ${first} and ${more} more on ${place}.`,
  removeBarLook: (name: string) => `Remove ${name}, from the command bar`,
  barShowing: 'Showing it on this screen first.',
  barNotShown: "We couldn't confirm this screen is showing that. Type on, or press Escape.",
  barUnconfirmed: "We couldn't confirm that went through. The house and the stack show what is on now.",
  choose: 'choose',
  quickLine: 'A quick light, on top of everything',
  aGroup: 'A group',
  aZone: 'A zone',
  lightsN: (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'light' : 'lights'}`,
  /** Walking the strips on the house (D5). */
  /** Walking the strips (S39): a strip is read by the nearest named place that holds it, never its own file name. */
  /** Walking the strips: the nearest named place the strip is in, and what Enter on it would choose (FX7: the strip, then wider). */
  walkOn: (place: string, chooses: string) => `On a strip of ${place} · Enter chooses ${chooses} · Esc stops`,
  walkStart: 'Arrow keys walk the strips',
  /** A show's row in Looks, and the footer's New show (WP20). */
  editShow: (show: string) => `Open ${show} in the show editor`,
  /** The visible word of the button that opens a show in the editor (FX4, T13). */
  edit: 'Edit',
  newShow: 'New show',
  /** The travel handles on the house (D6). */
  handleStart: 'Where the path starts',
  handleTurn: 'Which way it sweeps: drag its head around to turn it',
  /** An upright sweep's grip, its value (SB3): which way it runs; a drag across the ground lays it across. */
  sweepsDown: 'Down the house; drag it out across the ground to sweep across',
  sweepsUp: 'Up the house; drag it out across the ground to sweep across',
  /** The up-and-down switch's name: what it sets, never a direction (SB27). */
  sweepWay: 'Up or down the house',
  handlePin: 'Where it spreads from',
  /** A handle off the picture: its marker at the edge (S49). */
  offPicture: (handle: string) => `${handle}: off the picture. Show it`,
  handleMiddle: 'What it goes around',
  down: 'Down',
  up: 'Up',
  startsAt: (node: string) => (node ? `Starts at ${humanize(node)}` : 'Starts nowhere yet'),
  heading: (deg: number) => `Heading ${deg}°, counter-clockwise from the plan's x`,
  headingShort: (deg: number) => `Heading ${deg}°`,
  atNode: (node: string) => `At ${humanize(node)}`,
  atPoint: (x: number, y: number) => `At ${x.toFixed(1)} m, ${y.toFixed(1)} m`,
  /** A pin's spoken value (SB42): the nearest named place, and how far from it in the home unit. */
  atPlace: (place: string) => `At ${place}`,
  nearPlace: (place: string, far: string) => `Near ${place}, ${far} away`,
  notPlaced: 'Not placed on the house',
  /** The panel's travel (D6). */
  travels: 'Travels',
  /** A travel moved by hand (an inline mapping), said once (S40); where it is, under it (S2). */
  /** What Put on sends, beside it (S5, S7; studio/sends.ts). */
  /** Put on's question when its list is not wholly in view (M2). */
  sendsAskTitle: 'Put all of this on the house?',
  /** Its Put on, held until the list has been seen to its end (B2). */
  sendsAskScroll: 'Go to the end of the list first',
  sendsAskList: 'What Put on sends',
  sends: {
    head: (n: number) => (n === 1 ? 'Put on sends this:' : `Put on sends these ${n}:`),
    change: (name: string, place: string) => `Change ${name} on ${place}`,
    put: (name: string, place: string) => `${name} on ${place}`,
    time: (words: string) => ` · ${words}`,
  },
  /** The panel's time, typed (S18, S30). */
  typeATime: 'Or type a length or an end time',
  typeATimeHint: '45 min, 2 h, until 10pm',
  typeATimeFirst: 'Type a length, like 45 min, or an end time, like until 10pm.',
  useTime: (words: string | null) => (words ? `Stay on ${words}` : 'Use this time'),
  addALook: 'Add a look',
  findPlace: 'Find a place',
  noPlaceFits: (q: string) => `No place is called “${q}”.`,
  tieWhy: (name: string | null) => (name ? `Choose one: Tab takes the highlighted ${name}, or ↑ ↓ moves the highlight.` : 'Choose one: Tab takes the highlighted name.'),
  manageLooks: 'Manage looks',
  manageLine: 'Each look’s menu (•••) renames it, duplicates it, makes it a favorite or deletes it.',
  movedByHand: 'Moved by hand',
  /** Waits that are not this screen's change (S4: every wait says for what, and none is left that cannot end). */
  waitForPicture: 'Wait for the house to be drawn.',
  noPitch: "This look's settings can't be shown here: Glowstack can't tell how far apart its lights are.",
  movedScreenOnly: 'This screen only · Put on the house sends it',
  movedOnHouse: 'On the house now',
  /** Before the travel's name on its token: what the token chooses (S40). */
  follows: 'Follows',
  /** Saved from a look on the house: the travel is kept, the look keeps its own copy (decision 17). */
  savedKeepsCopy: (name: string, look: string) => `Saved as ${name}. ${look} keeps its own copy on the house: choose ${name} under Travels to follow the saved one.`,
  saveTravel: 'Save this travel',
  saveTravelAs: 'Name for this travel',
  savingTravel: 'Saving…',
  savedTravel: (name: string) => `Saved as ${name}`,
  travelNamePlaceholder: 'Rain from the ridge',
  routeAdd: 'Click strips on the house in order to add them to the route.',
  routeDropLast: 'Take the last strip off',
  routeShort: 'A route keeps at least one strip',
  travelGone: (name: string) => `${name}, deleted`,
  travelGoneWhy: 'The travel this look names was deleted, so it travels each strip by itself. Choose another travel to aim it.',
  noHandle: (kind: string) =>
    kind === 'plan'
      ? 'This travel runs across the plan’s drawing in its own order, so there is nothing to aim on the house.'
      : kind === 'index'
        ? 'This travel follows the wiring’s order, so there is nothing to aim on the house.'
        : 'Each strip travels by itself, so there is nothing to aim on the house.',
  placeOwn: "The place's own",
  cancel: 'Cancel',
  routeAddStrip: 'Add a strip',
  houseKeysDesk: 'Arrow keys walk the strips. Enter chooses the strip, and again a wider place; Shift Enter adds it to what is chosen or takes it out; Escape widens. Ctrl and an arrow turn and tilt the picture, Shift and an arrow move it, plus and minus zoom, 0 puts it back.',
} as const;
