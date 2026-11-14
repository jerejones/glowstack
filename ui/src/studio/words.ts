// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The words only the studio says, with every word the try-on's screens
// share (app/tryWords.ts): the studio loads only at a desk, so its words
// load with it. A word the phone says too belongs in app/tryWords.ts or
// ../words.ts.

import { WORDS as TRY } from '../app/tryWords.ts';

export const WORDS = {
  ...TRY,
  allN: (n: number) => `All ${n}`,
  looksFor: (place: string) => `Looks for ${place}`,
  onTheHouseNow: 'On the house now',
  clickToTry: 'Click a look to try it on',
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
  stackLine: 'Newest on top. Each column is one place. A place shows the top look that covers it.',
  theStack: 'The stack',
  willGoOnTop: (name: string) => `${name} will go on top of everything and cover it.`,
  willChange: (name: string) => `${name} will change in its place.`,
  onTheHouseNowCap: 'On the house now',
  houseShows: 'The house shows',
  afterPutOn: 'After you put it on',
  nothingOnStack: 'Nothing is on the house. Click a look to try it on.',
  stackKey: 'Key to the stack',
  keyCovered: 'Covered by a newer look',
  keyNotWired: 'Not wired yet, stays dark',
  keyTrying: 'Trying on',
  keyGap: 'Not on this place',
  seeThrough: 'See-through',
  morePlaces: (n: number, side: 'before' | 'after') => `${n} more ${n === 1 ? 'place' : 'places'} to the ${side === 'after' ? 'right' : 'left'}`,
  moreN: (n: number) => `${n} more`,
  rowSays: (name: string, percent: number, place: string, sheer: boolean) => `${name}, ${percent}%, on ${place}${sheer ? ', see-through' : ''}`,
  columnsOf: 'Places',
  editWaiting: 'This screen only · Enter puts it on the house · Esc drops it',
  dimmersLevel: (level: string) => `Dimmers · ${level}`,
  /** Working a row (D3a). */
  leftEnd: (name: string) => `Left end of ${name}`,
  rightEnd: (name: string) => `Right end of ${name}`,
  menuFor: (name: string) => `Menu for ${name}`,
  dimmersTitle: 'Dimmers',
  /** The light path at a desk (D3b). */
  whyTitle: 'Why is it dark?',
  whyGone: 'It ended or was taken off, so there is nothing to explain. The stack shows what is on now.',
  whyFailed: "The light path couldn't be read. It will be read again when the house changes.",
  why: 'Why?',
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
  withTryOn: (names: string) => `With ${names}, which you are trying on: Enter puts them all on.`,
  quickLine: 'A quick light, on top of everything',
  aGroup: 'A group',
  aZone: 'A zone',
  lightsN: (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'light' : 'lights'}`,
  /** Walking the strips on the house (D5). */
  walkOn: (strip: string) => `On ${strip} · Enter chooses it · Esc stops`,
  walkStart: 'Arrow keys walk the strips',
  houseKeysDesk: 'Arrow keys walk the strips, Enter chooses a strip’s place, Escape widens it. Ctrl and an arrow turn and tilt the picture, Shift and an arrow move it, plus and minus zoom, 0 puts it back.',
} as const;
