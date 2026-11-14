// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The words only the try-on's own screens say (the trying-on screen, the
// list of places, the time sheet, Undo), with every shared word: those
// screens load later, so their words load with them and not with the
// first screen (the first-load budget, F1b). A word another screen says
// belongs in ../words.ts.

import { WORDS as SHARED } from '../words.ts';

export const WORDS = {
  ...SHARED,
  restartedPending: "Glowstack restarted before it answered. This is what's on now.",
  nothingToUndo: 'Nothing to undo',
  notOnYet: 'Not on the house yet',
  leaveTryOn: 'Leave, and drop the try-on',
  holdToSee: "Hold to see what's on now",
  whatsOnNow: "What's on now",
  sPut: 'Put',
  sOn: 'on',
  sFor: 'for',
  sAt: 'at',
  brightnessOf: (name: string) => `Brightness of ${name}`,
  forHowLong: 'For how long',
  putOnHouse: 'Put on the house',
  putOnPractice: 'Put on (practice)',
  tryAgain: 'Try again',
  moreWaysToPutOn: 'More ways to put it on',
  putOnTop: 'Put on top',
  putOnTopSays: 'What is on stays, underneath it.',
  putOnOnly: 'Put on, and take everything else off',
  putOnOnlySays: 'Undo puts everything back.',
  waitForIt: 'Wait for the house to answer.',
  waitForEnd: "Wait a moment: this screen's try-on is being started or discarded.",
  waitForChange: 'Wait for your last change to reach Glowstack.',
  notChanged: (why: string) => `That wasn't changed. ${why}`,
  editUnconfirmed: "We couldn't confirm that change. The sentence shows what Glowstack has said; Put on puts on only what it shows.",
  couldNotConfirm: (name: string) => `We couldn't confirm ${name} went on.`,
  checkingKept: 'Checking… Your try-on is still here.',
  didNotGoOn: (name: string) => `${name} did not go on.`,
  tryAgainWhy: 'Your try-on is still here. Try again puts it on once.',
  tryOnNotStarted: "We couldn't confirm the try-on started. Pick the look again.",
  nothingTriedOn: 'Nothing is being tried on',
  tryOnGone: 'That look is no longer being tried on here.',
  nothingTriedOnWhy: 'Pick a look to see it on this screen before it goes on the house.',

  places: 'Places',
  putLookOn: (name: string) => `Put ${name} on`,
  choosePlace: 'Choose a place',
  choosePlaceSub: 'Choose a place from the list',
  choosing: 'Choosing…',
  showStrips: (place: string) => `Show the strips of ${place}`,
  hideStrips: (place: string) => `Hide the strips of ${place}`,
  stripsOf: (place: string) => `The strips of ${place}`,
  searchPlaces: 'Search places',
  /** Undo (the build's plan, P3b): the kit's quiet button, "Undo: {what}". */

  undoWhat: (what: string) => `Undo: ${what}`,
  undoAskTitle: 'Someone else changed it since',
  undoAnyway: 'Undo anyway',
  /** A command that named what was on screen, refused because it changed before the press arrived (decision 19). */
  undoUnconfirmed: "We couldn't confirm the undo. Check what is on before you undo again.",
  /** The picture of the house (app/HouseStage.tsx). */
} as const;
