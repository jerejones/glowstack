// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The words only the try-on's own screens say (the trying-on screen, the
// list of places, the time sheet, Undo), with every shared word: those
// screens load later, so their words load with them and not with the
// first screen (the first-load budget, F1b). A word another screen says
// belongs in ../words.ts.

import { count, WORDS as SHARED } from '../words.ts';
import { joinNames } from '../app/placeLine.ts';

/**
 * seedAskWords is what a link to try a look says when a try-on with work in
 * it is open (FX1, D3): "This link asks for Ember glow on Porch. You are
 * trying on Tide breath, shown below.", and its two ways on.
 */
export function seedAskWords(look: string, place: string | null, trying: readonly string[]): { line: string; add: string; keep: string } {
  const asked = place ? `${look} on ${place}` : look;
  return {
    line: `This link asks for ${asked}. You are trying on ${joinNames(trying)}, shown below.`,
    add: `Try ${look} with ${trying.length === 1 ? 'it' : 'them'}`,
    keep: trying.length === 1 ? 'Keep it as it is' : 'Keep them as they are',
  };
}

export const WORDS = {
  /** The word on the sentence's own menu, which saves it: told apart from Put on's "…" (FX1, D22). */
  saveWord: 'Save',
  ...SHARED,
  restartedPending: "Glowstack restarted before it answered. This is what's on now.",
  nothingToUndo: 'Nothing to undo',
  nothingToRedo: 'Nothing to redo',
  notOnYet: 'Not on the house yet',
  leaveTryOn: 'Leave, and drop the try-on',
  holdToSee: "Hold to see what's on now",
  whatsOnNow: "What's on now",
  /** Several sentences (P9b), the time of day, and saving a sentence's look (P9a). */
  theSentence: 'What will go on',
  sentenceN: (n: number, name: string) => `Look ${n}: ${name}`,
  lookN: (n: number, of: number) => `Look ${n} of ${of}`,
  moreFor: (name: string) => `More for ${name}`,
  dropSentence: (name: string) => `Take ${name} out of the try-on`,
  goesOnTopOfAbove: (before: readonly string[], place: string) => `Goes on top of ${joinNames(before)} from this try-on, and of what is on ${place}.`,
  tryAnother: 'Try another look with it',
  tryOnFull: (n: number) => `A try-on holds ${count(n)} looks at most.`,
  putAllOn: (n: number) => `Put all ${n} on the house`,
  putAllOnPractice: (n: number) => `Put all ${n} on (practice)`,
  putAllOnNamed: (name: string, names: readonly string[]) => `Put ${count(names.length)} looks on the house: ${names.join(', ')}`,
  putAllOnTop: 'Put them on top',
  putAllOnOnly: 'Put them on, and take everything else off',
  itsSettings: 'Its settings',
  settingsOf: (name: string) => `Its settings, for ${name}: color, speed and the rest, tried on here`,
  untilATime: 'until a time',
  houseClock: "Times here are on the house's clock, not this device's.",
  untilATimeSays: 'Choose the time of day below.',
  untilTimeField: 'Until',
  untilThen: 'Keep it on until this time', // read at the first pass (FX1b, P41)
  chooseATime: 'Choose a time of day first.',
  saveAsLook: 'Save as a look',
  saveAsLookSays: 'Keeps it in Looks. The lights stay as they are.',
  saveChangesTo: (name: string) => `Save the changes to ${name}`,
  saveChangesSays: 'Looks keeps these settings for it. The house keeps what it is wearing.',
  saveWhere: 'It will appear in Looks, with its settings as they are in this try-on.',
  saveChangesWhere: (name: string) => `${name} in Looks takes these settings. Where it is on the house now, it stays as it is until it is put on again.`,
  lookName: 'Name',
  needName: 'Give it a name.',
  save: 'Save',
  saveUnconfirmed: "We couldn't confirm it was saved. Looks shows what is kept.",
  sPut: 'Put',
  sOn: 'on',
  sFor: 'for',
  sAt: 'at',
  rWhat: 'What',
  rWhere: 'Where',
  forHowLong: 'For how long',
  putOnHouse: 'Put on the house',
  putOnPractice: 'Put on (practice)',
  tryAgain: 'Try again',
  moreWaysToPutOn: 'More ways to put it on',
  putOnTop: 'Put on top',
  putOnTopSays: 'What is on stays, underneath it.',
  putOnOnly: 'Put on, and take everything else off',
  /** A phone has no Undo (FX11): it says what goes, not what brings it back. */
  putOnOnlySays: 'Every other look on the house comes off.',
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
  backToTryOn: 'Back to the try-on',
  nothingTriedOnWhy: 'Pick a look to see it on this screen before it goes on the house.',

  places: 'Places',
  putLookOn: (name: string) => `Put ${name} on`,
  choosePlace: 'Choose a place',
  choosePlaceSub: 'Choose a place from the list, or tap the house',
  choosing: 'Choosing…',
  showStrips: (place: string) => `Show the strips of ${place}`,
  hideStrips: (place: string) => `Hide the strips of ${place}`,
  stripsOf: (place: string) => `The strips of ${place}`,
  searchPlaces: 'Search places',
  /** Undo at a desk (FX11): no control; Ctrl Z, then one line that says what it did, "Undone: {what}". */
  undone: (what: string) => `Undone: ${what}`,
  redoAskTitle: 'Someone else changed it since your undo',
  undoAskTitle: 'Someone else changed it since',
  undoAnyway: 'Undo anyway',
  /** A command that named what was on screen, refused because it changed before the press arrived (decision 19). */
  undoUnconfirmed: "We couldn't confirm the undo. Check what is on before you undo again.",
  /** A key's step refused because the newest step changed before it arrived (decision 19): nothing was done. */
  undoChanged: 'That changed just now, so nothing was undone.',
  redoChanged: 'That changed just now, so nothing was redone.',
  /** Redo at a desk (decision 33; FX11): Ctrl Shift Z or Ctrl Y, then "Redone: {what it did}". */
  redone: (what: string) => `Redone: ${what}`,
  redoAnyway: 'Redo anyway',
  redoUnconfirmed: "We couldn't confirm the redo. Check what is on before you redo again.",
  /** The picture of the house (app/HouseStage.tsx). */
} as const;
