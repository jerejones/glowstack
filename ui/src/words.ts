// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The vocabulary and the shared sentences (the design's "The words"). A
// sentence more than one screen says lives here, so every screen says it
// the same way. "Zone", "area" and "run" appear only in the Workshop.

import type { Shell } from './app/routes.ts';

/** clock writes a time of day the way the design does: "9:38 pm", in this screen's time zone. */
export function clock(ms: number): string {
  const d = new Date(ms);
  const h = d.getHours();
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

export const WORDS = {
  product: 'Glowstack',

  /** The main landmarks and the skip link. */
  tabs: 'Tabs',
  skip: 'Skip to the screen',
  close: 'Close',
  home: 'Glowstack: the studio',
  theHouse: 'The house',

  /** A screen a later slice builds. */
  notBuilt: 'This screen is still being built.',
  notLoaded: "This screen couldn't be loaded while Glowstack wasn't answering. Reload the page once it answers again.",

  /** The bar while the screen cannot reach Glowstack, and why controls that change the lights are off. */
  reconnecting: 'Reconnecting to Glowstack…',
  /** A screen open across a restart (the build's decisions, section 11; api/commands.ts, Restart). */
  restartedUndo: "Glowstack restarted. Undo can't take back changes made before that.",
  restartedPending: "Glowstack restarted before it answered. This is what's on now.",
  nothingToUndo: 'Nothing to undo',
  undo: 'Undo',
  adjust: (look: string) => `Adjust ${look}`,
  reconnectingWhy: (shell: Shell) => `Nothing can be changed from this ${shell === 'phone' ? 'phone' : 'screen'} until it is back.`,
  connecting: 'Connecting to Glowstack…',
  /** "This is how the house looked at 9:38 pm.": what a stale screen shows. */
  lookedAt: (ms: number) => `This is how the house looked at ${clock(ms)}.`,

  /** "A desk job": a page the phone does not do. */
  deskJob: 'This is done at a desk.',
  backToTonight: 'Back to Tonight',

  /** Not found: an unknown path, or an id that no longer exists. */
  goTo: (shell: Shell) => (shell === 'phone' ? 'Go to Tonight' : 'Go to the studio'),
  noPage: 'There’s no page here',
  noPageWhy: (path: string) => `Glowstack has no page at “/${path}”. The link may be from an older version.`,
  noPlace: 'There’s no such place',
  noPlaceWhy: (id: string) => `“${id}” isn’t a place on this house. It may have been renamed or removed since the link was made.`,
  noStrip: 'There’s no such strip',
  noStripWhy: (id: string) => `“${id}” isn’t a strip on this house. It may have been renamed or removed since the link was made.`,
  noView: 'There’s no such view',
  noViewWhy: (id: string) => `The Workshop has no view called “${id}”.`,

  /** Tonight (phone/Tonight.tsx). */
  tonight: 'Tonight',
  topFirst: 'On the house, newest on top',
  houseDark: 'The house is dark',
  nothingOn: 'Nothing is on. Pick a look to try it on.',
  dimmersPill: (level: string) => `Dimmers · ${level}`,
  putOnChip: 'Put on',
  seeAllLooks: 'See all looks',
  chooseFavorites: 'Choose favorites',
  tryOnLook: (name: string) => `Try on ${name}`,
  /** A card that cannot show (phone/Tonight.tsx; the design's "Why is it dark?"). */
  notShowing: (why: string) => `Not showing: ${why}`,
  notWiredYet: 'not wired yet',
  why: 'Why?',
  whyDark: (name: string) => `Why is ${name} dark?`,
  whyTitle: 'Why is it dark?',
  takeOff: 'Take off',
  takeOffUnconfirmed: "We couldn't confirm it came off. The house shows what is on now.",
  /** Looks (phone/Looks.tsx). */
  looks: 'Looks',
  favorite: 'a favorite',
  aShow: 'A show',
  travels: (name: string) => `Travels by ${name}`,
  rawPattern: 'A raw pattern, at its defaults',
  forPlace: (place: string) => `for ${place}`,
  clearFor: (place: string) => `Looks for ${place}: show looks for anywhere`,
  searchLooks: 'Search looks',
  clearSearch: 'Clear the search',
  clearTheSearch: 'Clear the search',
  showLooks: 'Show',
  noneHere: 'Nothing here yet',
  noneHereWhy: 'None of the looks are under this chip.',
  orBuild: 'Or start from a raw pattern in',
  buildYourOwn: 'Build your own',
  /** Trying on (phone/TryOn.tsx). */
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
  puttingOn: 'Putting on…',
  checking: 'Checking…',
  tryAgain: 'Try again',
  moreWaysToPutOn: 'More ways to put it on',
  putOnTop: 'Put on top',
  putOnTopSays: 'What is on stays, underneath it.',
  putOnOnly: 'Put on, and take everything else off',
  putOnOnlySays: 'Undo puts everything back.',
  waitForIt: 'Wait for the house to answer.',
  waitForChange: 'Wait for your last change to reach Glowstack.',
  notChanged: (why: string) => `That wasn't changed. ${why}`,
  editUnconfirmed: "We couldn't confirm that change. The sentence shows what Glowstack has said; Put on puts on only what it shows.",
  couldNotConfirm: (name: string) => `We couldn't confirm ${name} went on.`,
  checkingKept: 'Checking… Your try-on is still here.',
  didNotGoOn: (name: string) => `${name} did not go on.`,
  tryAgainWhy: 'Your try-on is still here. Try again puts it on once.',
  raiseUnconfirmed: "We couldn't confirm the dimmer went up. The dimmers show what is set now.",
  tryOnLostNamed: (name: string) => `Your try-on of ${name} was lost: Glowstack restarted, or another tab took this screen over.`,
  dismiss: 'Dismiss',
  tryOnNotStarted: "We couldn't confirm the try-on started. Pick the look again.",
  nothingTriedOn: 'Nothing is being tried on',
  nothingTriedOnWhy: 'Pick a look to see it on this screen before it goes on the house.',
  tryingOnBar: (name: string) => `Trying on ${name}`,
  tryingOnBarPut: 'Put on',

  /** The list of places (phone/PlacePicker.tsx). */
  places: 'Places',
  showingHere: 'What is on here, top first',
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
  changedNow: 'That changed. Here is what it is now.',
  undoUnconfirmed: "We couldn't confirm the undo. Undo says what it would take back now.",

  /** The picture of the house (app/HouseStage.tsx). */
  house: 'The house',
  houseLabel: 'The house, drawn from its lights.',
  houseKeys: 'Arrow keys turn it, Shift and an arrow move it, plus and minus zoom, 0 puts it back.',
  houseAsOf: (ms: number) => `As it looked at ${clock(ms)}.`,
  houseLoading: 'Drawing the house…',
  needsWebGL: 'The picture of the house needs WebGL, which this browser has turned off. Its places are listed here instead.',
  noPositions: 'This site’s lights have no positions, so there’s no picture of the house. Its places are listed here instead.',
  houseFailed: 'The picture of the house couldn’t be loaded. Its places are listed here instead.',
  resetView: 'Reset view',
  key: 'Key',
  lights: (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'light' : 'lights'}`,
  /** The key under the house: one line per state a strip shows. */
  keys: {
    lit: 'Lit',
    off: 'Off',
    tried_on: 'Not wired yet, tried on',
    not_wired: 'Not wired yet',
    repair: 'Needs repair',
    replace: 'To be replaced',
    unanswered: 'Not answering',
  },
} as const;
