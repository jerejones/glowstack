// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The vocabulary and the shared sentences (the design's "The words"). A
// sentence more than one screen says lives here, so every screen says it
// the same way. "Zone", "area" and "run" appear only in the Workshop.

import type { Shell } from './app/routes.ts';

/** count writes a count of things the one way every screen does: "18,640" (FX1, D13; the server's is claim.Count). */
export function count(n: number): string {
  return n.toLocaleString('en-US');
}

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
  undo: 'Undo',
  thisPhone: 'This phone',
  /** Where This phone is: Tonight's header, at its top (phone/Tonight.tsx). Every sentence that says where it is reads this (FX1b, WS47). */
  thisPhoneWhere: 'at the top of Tonight',
  /** Said on Tonight once owner tools are hidden here (FX1b, WS48), with Undo. */
  toolsHidden: (where: string) => `Owner tools are hidden on this phone. This phone, ${where}, brings them back.`,
  tryFirstLook: (look: string) => `Try changes to ${look} on this screen first`,
  brightnessOf: (name: string) => `Brightness of ${name}`,
  adjust: (look: string) => `Adjust ${look}`,
  reconnectingWhy: (shell: Shell) => `Nothing can be changed from this ${shell === 'phone' ? 'phone' : 'screen'} until it is back.`,
  connecting: 'Connecting to Glowstack…',
  /** Output to the real lights is switched off: everything is this screen's. */
  practice: 'Practice mode: the real lights are not connected',
  /** "This is how the house looked at 9:38 pm.": what a stale screen shows. */
  lookedAt: (ms: number) => `This is how the house looked at ${clock(ms)}.`,
  /** "A desk job": a page the phone does not do. */

  deskJob: 'This is done at a desk.',
  notAtDesk: 'This view is not built at the desk yet.',
  notAtDeskOnPhone: 'This view is not built at the desk yet. A phone has it now.',
  /** /device at a desk (FX1b, WS22): the setting is a phone's; a desk always has the Workshop. */
  deviceAtDesk: 'Owner tools are a setting of a phone: there, This phone hides or shows the Workshop for that phone only. At a desk the Workshop is always here.',
  backToStudio: 'Back to the studio',
  backToTonight: 'Back to Tonight',
  backToWorkshop: 'Back to the Workshop',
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
  noTile: 'There’s no such part of Health',
  noTileWhy: (id: string) => `Health has Controllers, Frames, Power and Strips, and nothing called “${id}”.`,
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
  /** The filter chips, for their scroll buttons' names (FX4, T42). */
  filters: 'filters',
  noneHere: 'Nothing here yet',
  noLooksYet: 'No looks are kept yet',
  noLooksYetWhy: 'Looks is where every look is kept, to try on and put on the house. Start from a pattern: Build your own.',
  noneHereWhy: 'None of the looks are under this chip.',
  orBuild: 'Or start from a raw pattern in',
  buildYourOwn: 'Build your own',
  /** Trying on (phone/TryOn.tsx). */
  puttingOn: 'Putting on…',
  checking: 'Checking…',
  raiseUnconfirmed: "We couldn't confirm the dimmer went up. The dimmers show what is set now.",
  tryOnLostNamed: (name: string) => `Your try-on of ${name} was lost: Glowstack restarted, or another tab took this screen over.`,
  dismiss: 'Dismiss',
  tryingOnBar: (name: string) => `Trying on ${name}`,
  tryingOnBarPut: 'Put on',
  /** The list of places (phone/PlacePicker.tsx). */
  places: 'Places',
  showingHere: 'What is on here, top first',
  changed: 'That changed.',
  changedNow: 'That changed. Here is what it is now.',

  house: 'The house',
  houseLabel: 'The house, drawn from its lights.',
  houseKeys: 'Arrow keys turn it, Shift and an arrow move it, plus and minus zoom, 0 puts it back.',
  houseAsOf: (ms: number) => `As it looked at ${clock(ms)}.`,
  houseLoading: 'Drawing the house…',
  needsWebGL: 'The picture of the house needs WebGL, which this browser has turned off. Its places are listed here instead.',
  noPositions: 'This site’s lights have no positions, so there’s no picture of the house. Its places are listed here instead.',
  houseFailed: 'The picture of the house couldn’t be loaded. Its places are listed here instead.',
  /** The house's load not answered in time (HS): said in the house's own place, with Try again. */
  houseSlow: 'The picture of the house is taking too long to load. Its places are listed here instead.',
  houseSlowBare: 'The picture of the house is taking too long to load.',
  houseFailedBare: 'The picture of the house couldn’t be loaded.',
  /** The house drawn, but this device would make no room to draw its lights (FX12 review 1, M2): said in its place. */
  houseNoLights: 'This device can’t draw the house’s lights, so there’s no picture of them. Its places are listed here instead.',
  houseNoLightsBare: 'This device can’t draw the house’s lights.',
  houseTryAgain: 'Try again',
  /** A Try again on its way (HS review 1, M2): the button busy, these words said. */
  houseTrying: 'Trying again…',
  /** The picture drawn after it was slow, failed or asked again (HS review 1, M2): said, not shown. */
  houseBack: 'The picture of the house has loaded.',
  /** A screen waiting for the site document (HS review 1, M1): not answered in time, or failed, with Try again. */
  siteSlow: 'This screen is taking too long to load.',
  siteFailed: 'This screen couldn’t be loaded.',
  siteBack: 'This screen has loaded.',
  resetView: 'Reset view',
  key: 'Key',
  /** The one-line key's control for what does not fit (FX1c, M4), and its spoken name. */
  keyMore: (n: number) => `${count(n)} more`,
  keyAll: (n: number) => `The whole key: ${count(n)} more marks`,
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
