// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The show editor's words (the design's "The show editor"; the
// vocabulary is "The words" in the design doc: a show, a cue, an act, the
// house, this screen only).

import { clockText } from './timeline.ts';

export const SHOW_WORDS = {
  shows: 'Shows',
  rehearsing: 'Rehearsing · this screen only',
  fromStreet: 'From the street',
  fromBack: 'From the back',
  streetLabel: 'The show as rehearsed on this screen, from the street.',
  backLabel: 'The show as rehearsed on this screen, from the back.',
  about20: 'These pictures update about 20 times a second; the lights run faster.',
  /** The control at the key's end for the entries its line has no room for, and the note (FX4b review 1, S1). */
  keyMore: (n: number) => `${n} more`,
  /** The same control when only the note is behind it. */
  keyAbout: 'More',
  timeline: 'Timeline',
  timelineLine: 'Across is time. Down is where on the house. Drag a look from Looks onto a row to add a cue.',
  timelineName: 'The show’s timeline',
  skipTimeline: 'Skip past the timeline',
  afterTimeline: 'Past the timeline',
  onRow: (row: string) => `on ${row}`,
  everything: 'Everything',
  act: 'Act',
  addAct: 'Add an act at the playhead',
  looks: 'Looks',
  hideLooks: 'Settings',
  zoomIn: 'Zoom the timeline in',
  zoomOut: 'Zoom the timeline out',
  zoomedIn: 'Zoomed in as far as it goes',
  zoomedOut: 'The whole show is in view',
  /** Where the whole show is not in view, the one press that fits it (FX4b, TB21). */
  fitShow: 'Fit the whole show',
  panelSwitch: 'The side panel',
  noCuesYet: 'No cues yet',
  /** A cue's end, set directly (FX4, T25). */
  endsAt: 'Ends at',
  /** The way back to the show's own panel from a cue's or an act's (T24). */
  backToShow: 'The show',
  zoomWhole: 'The whole show',
  play: 'Play',
  pause: 'Pause',
  stepBack: 'Back an act',
  stepOn: 'On an act',
  loops: 'Loops',
  // The transport's two are this screen's rehearsal's, said in their words; the loop's state in a word (FX4b, TB18, TB19).
  loopsRehearsal: (on: boolean) => `Rehearsal loops: ${on ? 'on' : 'off'}`,
  rehearseAt: (n: number) => `Rehearse at ${n}×`,
  loopsShort: (on: boolean) => `Loops: ${on ? 'on' : 'off'}`,
  rehearsalLabel: 'Rehearsal',
  speed: (n: number) => `${n}× speed`,
  speedShort: (n: number) => `${n}×`,
  speedName: 'The rehearsal’s speed',
  of: (length: number) => (length > 0 ? `of ${clockText(length)}` : 'never ends'),
  playhead: 'Playhead',
  playheadText: (t: number) => clockText(t, true),
  empty: 'Drag a look here to make the first cue.',
  emptyKeys: 'Or open Looks, choose a row, and press Enter on a look.',
  noCues: 'It has no cues yet.',
  putOn: 'Put the show on the house',
  putOnShort: 'Put it on',
  putsOn: (name: string) => `Puts on ${name}, the show you opened.`,
  /** Beside the line that says the opened show is on the house (FX4, T20). */
  takeItOff: 'Take it off',
  /** The show the editor was opened for is not there (review 2, S4): Save and Put on wait. */
  /** The row "The show around" (review 2, S5): the row it is, in the show around; when that show moves on. */
  aroundIn: (row: string, show: string) => `${row}, in ${show}`,
  movesOnAt: (at: string) => `Moves on at ${at}`,
  movesOnLine: 'Where the show around moves on',
  /** A cue's own brightness (WP20b). */
  brightness: 'Brightness',
  cueBrightness: (name: string) => `Brightness of ${name}`,
  rootGone: (name: string) => `${name}, the show you opened, is not in the library any more, so there is nothing here to save or put on. Go back to Looks to open a show.`,
  saveFirst: 'Save it first: the house plays the show as saved.',
  saveFirstNamed: (names: string) => `Save ${names} first: the house plays the show as saved.`,
  movedFirst: 'It was saved elsewhere since these pictures drew it. Look at it again before putting it on.',
  /** Save's button is a command (FX4, T38): "Save Kite fair", "Save Kite fair and Low tide". */
  saves: (names: string) => `Save ${names}`,
  discard: (name: string) => `Throw away the changes to ${name}`,
  /** A saved show with changes here, its own saved name and what throwing them away returns it to (FX4, T2). */
  // What is so first, then what Throw away returns to (FX4b, TB13): never "Saved as" over changes not saved.
  savedAs: (name: string) => `These changes are not saved. Throwing them away puts ${name} back as it was saved.`,
  inShows: (n: number, looks: boolean) => (n === 0 ? (looks ? 'in Looks' : '') : `in ${n} ${n === 1 ? 'show' : 'shows'}${looks ? ', and in Looks' : ''}`),
  aroundTitle: 'The show around',
  copies: "This screen's copies of shows",
  throwAway: 'Throw away',
  giveName: 'Give the new show a name first.',
  /** A typed name with no words (FX4, T3). */
  nameBlank: 'A name needs at least one letter.',
  /** Save waits for this screen's own last change (review 2, M1). */
  waitToSave: 'Your last change is still on its way. Save when it has arrived.',
  newFirst: 'Save it first: the house plays only a saved show.',
  save: 'Save',
  saveNew: 'Save as a new show',
  /** The quiet way to keep a saved show as a new one: it asks for the new name then (T5). */
  saveNewAsk: 'Save as a new show…',
  /** A save that did not go through (T36). */
  saveFailed: 'The save didn\u2019t go through. Your changes are still here, not saved.',
  tryAgain: 'Try again',
  saved: 'Saved',
  notSaved: 'Changes not saved',
  changedElsewhere: 'Saved by another screen since this one opened it',
  /** A saved show taken out of the library (its save undone, T27): what its Save does, the button beside it (review 1, S2). */
  gone: (name: string) => `No longer in Looks: Save ${name} puts it back, as it is here`,
  name: 'Name',
  newName: 'The new show’s name',
  newShow: 'New show',
  notFound: 'There is no show by that name.',
  cue: 'Cue',
  cueIn: (act: string) => `Cue · ${act}`,
  aShow: 'a show',
  /** A typed field's state, under it (review 1, M1). */
  typingNotApplied: 'Not applied yet: Enter or Tab applies it, Escape puts it back',
  applying: 'Applying…',
  newNameNotUsed: 'Not saved yet: Save as a new show uses this name',
  endBeforeStart: (start: string) => `It must end after it starts (${start})`,
  lastsNothing: 'It must last longer than 0',
  /** The key's word for a strip not wired yet, in a rehearsal (d-show). */
  shownAsItWillLook: 'Not wired yet, shown as it will look',
  where: 'Where',
  wholeShow: 'The show’s whole place',
  startsAt: 'Starts at',
  lasts: 'Lasts',
  toEnd: 'to the end',
  fades: 'Fades',
  fadeIn: 'In',
  fadeOut: 'Out',
  seeThrough: 'See-through',
  mixes: 'Mixes with it',
  off: 'Off',
  takeOut: 'Take it out of the show',
  open: 'Open',
  openShow: (name: string) => `Open ${name}`,
  actTitle: 'Act',
  actName: 'Its name',
  takeActOut: 'Take the act out',
  showTitle: 'The show',
  loopsAtEnd: 'At its end',
  /** The show's own two, saved with it, apart from the rehearsal's (FX4b, TB18). */
  savedWithIt: 'saved with the show',
  endLoop: 'Starts again',
  endHold: 'Holds',
  endStop: 'Ends',
  showSpeed: 'Its speed',
  timeHint: 'Minutes and seconds, as 1:05.4. Enter sets it.',
  badTime: 'Write a time as 1:05 or 65.',
  start: (name: string) => `Start of ${name}`,
  end: (name: string) => `End of ${name}`,
  fadeInOf: (name: string) => `Fade in of ${name}`,
  fadeOutOf: (name: string) => `Fade out of ${name}`,
  inside: (name: string) => `Inside ${name}`,
  insideLine: (name: string, where: string) => `What you change here changes ${name} everywhere it is used${where ? `: ${where}` : ''}.`,
  backOut: 'Back out',
  more: 'More shows around this one',
  showsAround: 'The shows around this one',
  unchosen: 'Choose a cue or an act to see its settings.',
  containsThis: 'It contains this show',
  rowFor: 'Add to',
  /** The rows' chips, for their scroll buttons' names (FX4, T42). */
  rows: 'rows',
  layers: 'Its layer',
  layerUp: 'Up a layer',
  layerDown: 'Down a layer',
  onTop: 'It is on top',
  atBottom: 'It is at the bottom',
  backToSettings: 'Back to its settings',
  notConfirmed: "We couldn't confirm it went on. Checking…",
} as const;
