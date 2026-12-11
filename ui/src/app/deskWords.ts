// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The words only the studio says, with every word the try-on's screens
// share (app/tryWords.ts): the studio loads only at a desk, so its words
// load with it. A word the phone says too belongs in app/tryWords.ts or
// ../words.ts.

import { HANDLE_WORDS } from '../app/handles.ts';
import { WORDS as TRY } from '../app/tryWords.ts';

export const WORDS = {
  ...TRY,
  ...HANDLE_WORDS,
  allN: (n: number) => `All ${n}`,
  looksFor: (place: string) => `Looks for ${place}`,
  onTheHouseNow: 'On the house now',
  /** A look on the house that a newer look covers everywhere (S38, the design's words). */
  onHidden: (under: string) => (under ? `On, hidden under ${under}` : 'On, hidden'),
  clickToTry: 'Click a look to try it on',
  clickToAdd: 'Click a look to try it on with the rest',
  /** The cool label on the house, and the heading of the try-on's rows. */
  tryingOnHere: 'Trying on · this screen only',
  /** The stack's title and its line (FX2b, SB23): what is on, how many, and which shows on most of the house. */
  onTheHouse: 'On the house',
  onHouseLine: (n: number, most: string | null) => `${n} ${n === 1 ? 'look' : 'looks'} on${most ? ` · ${most} shows on more than half of the house's places` : ''}. Newest on top; each column is one place.`,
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
  keyCovered: 'Covered by a newer look',
  /** A look below its full level (SB28): its own mark, told from covered by its form. */
  keyLevel: 'Below full: the bar is its level',
  keyNotWired: 'Not wired yet, stays dark',
  keyDimmed: 'Dimmed to 0%, dark',
  keyTrying: 'Trying on',
  keyGap: 'Not on this place',
  morePlaces: (n: number, side: 'before' | 'after') => `${n} more ${n === 1 ? 'place' : 'places'} to the ${side === 'after' ? 'right' : 'left'}`,
  moreN: (n: number) => `${n} more`,
  columnsOf: 'Places',
  why: 'Why?',
  whyDark: 'Why is it dark?',
  whyOf: (name: string) => `Why is ${name} dark?`,
  rowNotWired: 'Its places are not wired yet, so it stays dark.',
  /** A row whose look shows in part (S-F1): what stops some of its lights, and what that leaves. */
  rowPartDark: (why: string, known: boolean) => (known ? `${why}, so part of it stays dark.` : `${why}, so what part of it shows is not known.`),
  /** A show's row in Looks, and the footer's New show (WP20). */
  editShow: (show: string) => `Open ${show} in the show editor`,
  /** The visible word of the button that opens a show in the editor (FX4, T13). */
  edit: 'Edit',
  newShow: 'New show',
  manageLooks: 'Manage looks',
  manageLine: 'Each look’s menu (•••) renames it, duplicates it, makes it a favorite or deletes it.',
} as const;
