// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Everything the show editor sends, command by command (decision 32). Only
// one of them reaches the house: show.put_on, "Put the show on the house",
// which names the saved show's version the screen showed (decision 19).
// Everything else changes this session's changes to a show (its draft,
// which the first change makes), its one undo list, the library (Save), or
// its rehearsal slot, none of which reaches the lights or the house.
// Nothing is sent when the editor opens or closes: looking sends nothing.
//
//   show.set, show.cue.*, show.act.*   a change of the show in view; each
//                  names the show, and while the screen shows no draft of
//                  it, the base it showed (the first change makes the
//                  draft, and is refused `changed` if the library moved).
//                  A cue's drag sends its end only (one step of the undo);
//                  a key's step and a panel's field are one change each.
//   show.undo      the editor's Undo (Ctrl Z there): its one list, across
//                  every show, naming the list's version shown.
//   show.discard   "Throw away the changes" of the show in view: an end of
//                  private work, held as one (app/lock.ts, ending()),
//                  naming the view's version; a step of the editor's undo.
//   show.save      Save (every changed show in the opened show's closure,
//                  each with the version and the saved revision shown) or
//                  Save as a new show (with a name); changes no light.
//   rehearse       the transport and the playhead's scrub (the one sender,
//                  paced, its end once), of the show in view.
//   show.put_on    the warm button: the opened show, at the saved version
//                  shown.
//
// Every change asks the lock first (app/lock.ts): while an end of this
// screen's private work is unanswered (a discard, or the studio's try-on
// ends), nothing is sent, so an end and a later change are never both on
// their way. A press that adds, takes out, moves or undoes members of the
// timeline ends every press first (decision 31).

import { useSyncExternalStore } from 'react';
import { act, pressAct } from '../api/client.ts';
import type { Outcome, Pressed } from '../api/commands.ts';
import { createSender, type Sender, type Values } from '../api/sender.ts';
import type { Rehearse, ShowActAdd, ShowCueAdd, ShowCueChange, ShowSaveShown, ShowSet, ShowView } from '../api/types.gen.ts';
import { ending, lockedFor } from '../app/lock.ts';
import { abandonEverywhere } from '../kit/press.ts';
import { failure } from '../app/useLive.ts';
import { guarded } from '../studio/tryEdit.ts';

// ---- which show a command is about ----

/**
 * ShowRef is the show a command is about, as the screen shows it: its id (the subject everything is keyed by,
 * decision 31; ":new" for the session's new show) and, while the screen shows no draft of it, the base it shows
 * (the view's version, which the first change names; the engine does not read it once there is a draft).
 */
export interface ShowRef {
  show: string;
  base: string;
}

/** refOf is the ShowRef of the view shown. */
export function refOf(v: Pick<ShowView, 'show' | 'version' | 'draft'>): ShowRef {
  return { show: v.show, base: v.draft ? '' : v.version };
}

/** named is the one place a command names its show. */
function named(r: ShowRef): { show: string; base?: string } {
  return r.base ? { show: r.show, base: r.base } : { show: r.show };
}

// ---- what the editor says about its last answer ----

let said: string | null = null;
const sayers = new Set<() => void>();
/** say keeps the line the editor shows under its header: a refusal, or nothing. */
function say(line: string | null): void {
  if (line === said) return;
  said = line;
  for (const fn of sayers) fn();
}
/** The last refusal's code ("too_many": the editor then lists this screen's copies, each with its Throw away). */
let saidCode: string | null = null;
/** heard says an outcome: nothing when it was done, else what went wrong, in words. */
function heard(out: Outcome): Outcome {
  saidCode = out.kind === 'refused' ? out.code : null;
  say(out.kind === 'done' ? null : failure(out));
  return out;
}

/** useShowCapped says whether the last refusal was the cap of copies a screen holds (too_many). */
export function useShowCapped(): boolean {
  return useSyncExternalStore(
    (fn) => {
      sayers.add(fn);
      return () => sayers.delete(fn);
    },
    () => said !== null && saidCode === 'too_many',
  );
}
/** refusedNow says why nothing could be sent now (the lock). */
function locked(): boolean {
  const why = lockedFor();
  if (why) say(why);
  return why !== null;
}

/** useShowLine is the editor's line: the last refusal, or null. */
export function useShowLine(): string | null {
  return useSyncExternalStore(
    (fn) => {
      sayers.add(fn);
      return () => sayers.delete(fn);
    },
    () => said,
  );
}
/** clearShowLine forgets the line (the person moved on). */
export function clearShowLine(): void {
  say(null);
}

// ---- the presses: each one completed command ----

const NOTHING: Promise<Outcome> = Promise.resolve({ kind: 'refused', code: 'locked', text: '' });

/** discardShow is "Throw away the changes" of one show: an end of this session's work on it, held as one; a step of the undo. */
export function discardShow(show: string, expect: string): Promise<Outcome> {
  if (locked()) return NOTHING;
  abandonEverywhere();
  return ending(act('show.discard', { show, expect }).outcome).then(heard);
}

/** addCue is a look pressed in Looks (Enter or a click): a new cue in the draft, at the playhead on the chosen row. */
export function addCue(ref: ShowRef, args: Omit<ShowCueAdd, 'show' | 'base'>): Promise<Outcome> {
  if (locked()) return NOTHING;
  abandonEverywhere(); // a change of the timeline's members ends every press first (decision 31)
  return act('show.cue.add', { ...named(ref), ...args }).outcome.then(heard);
}

/**
 * dropLook is a look dropped on a row: the browser's own drag from Looks, as the studio's drop onto the house is
 * (decision 29's addendum: its drop is one completed action, and it has no steps to retire). A drag ended any other
 * way (Escape, a drop outside every row, the link lost) sends nothing: the timeline takes no drop then.
 */
export function dropLook(ref: ShowRef, args: Omit<ShowCueAdd, 'show' | 'base'>): Promise<Outcome> {
  if (locked()) return NOTHING;
  abandonEverywhere();
  return act('show.cue.add', { ...named(ref), ...args }).outcome.then(heard);
}

/** removeCue is Delete on a cue, or the panel's "Take it out of the show". */
export function removeCue(ref: ShowRef, cue: string): Promise<Outcome> {
  if (locked()) return NOTHING;
  abandonEverywhere();
  return act('show.cue.remove', { ...named(ref), cue }).outcome.then(heard);
}

/** changeCue is one completed change of a cue: a field of the panel, or a key's step. */
export function changeCue(ref: ShowRef, cue: string, change: Omit<ShowCueChange, 'show' | 'base' | 'cue'>): Promise<Outcome> {
  if (locked()) return NOTHING;
  return act('show.cue.change', { ...named(ref), cue, ...change }).outcome.then(heard);
}

/** moveCue is a cue moved a layer up or down (Alt and Up or Down on it, or the panel's buttons): it goes under before, or on top (""). */
export function moveCue(ref: ShowRef, cue: string, before: string): Promise<Outcome> {
  if (locked()) return NOTHING;
  abandonEverywhere(); // a reorder of the timeline's members ends every press first (decision 31)
  return act('show.cue.move', { ...named(ref), cue, before }).outcome.then(heard);
}

/** addAct is "+ Act": a new act at the playhead. */
export function addAct(ref: ShowRef, args: Omit<ShowActAdd, 'show' | 'base'>): Promise<Outcome> {
  if (locked()) return NOTHING;
  abandonEverywhere();
  return act('show.act.add', { ...named(ref), ...args }).outcome.then(heard);
}

/** changeAct is one completed change of an act: its name, or a key's step. */
export function changeAct(ref: ShowRef, actKey: string, change: { name?: string; at?: number; for?: number }): Promise<Outcome> {
  if (locked()) return NOTHING;
  return act('show.act.change', { ...named(ref), act: actKey, ...change }).outcome.then(heard);
}

/** removeAct is the act panel's "Take the act out". */
export function removeAct(ref: ShowRef, actKey: string): Promise<Outcome> {
  if (locked()) return NOTHING;
  abandonEverywhere();
  return act('show.act.remove', { ...named(ref), act: actKey }).outcome.then(heard);
}

/** setShow is one of the show's own settings changed in its panel. */
export function setShow(ref: ShowRef, change: Omit<ShowSet, 'show' | 'base'>): Promise<Outcome> {
  if (locked()) return NOTHING;
  return act('show.set', { ...named(ref), ...change }).outcome.then(heard);
}

/** undoShow is the editor's Undo: the newest step of its one list, across every show, naming the list's version shown. */
export function undoShow(expect: string): Promise<Outcome> {
  if (locked()) return NOTHING;
  abandonEverywhere(); // an undo can put back or take out cues and acts
  return act('show.undo', { expect }).outcome.then(heard);
}

/**
 * saveShow is Save (show: the opened show; expect: every changed show in its closure, as shown) or, with a name,
 * Save as a new show. It changes no light. Refused `changed` as a whole: nothing kept, every change still there.
 */
export function saveShow(show: string, expect: ShowSaveShown[], name?: string): Promise<Outcome> {
  if (locked()) return NOTHING;
  return act('show.save', name ? { show, expect, name } : { show, expect }).outcome.then(heard);
}

/** transport is a press of the transport: play, pause, step by act, loop, the rehearsal's speed. */
export function transport(show: string, change: Omit<Rehearse, 'show'>): Promise<Outcome> {
  if (locked()) return NOTHING;
  return act('rehearse', { show, ...change }).outcome.then(heard);
}

/** putShowOn is "Put the show on the house": the saved show, at the version the screen showed. The only press here that reaches the house. */
export function putShowOn(show: string, expect: string): Promise<Outcome> {
  return act('show.put_on', { show, expect }).outcome.then(heard);
}

// ---- the drags: the one sender ----

/** guard is a drag's sender, asking the lock before each value (studio/tryEdit.ts's guarded). */
function guard(s: Sender): Sender {
  return guarded(s, { locked: () => lockedFor(), refused: (_k, why) => say(why), sending: () => undefined });
}

/** heardOf passes an outcome on to the line, as a sender's outcome. */
const heardOf = (_k: string, _v: Values, out: Outcome) => void heard(out);

/** cueSender sends a cue's times as a drag's end, for the draft named (each drag of it one show.cue.change). */
export function cueSender(ref: ShowRef, cue: string): Sender {
  return guard(
    createSender(
      (v: Values): Pressed => pressAct('show.cue.change', { ...named(ref), cue, at: v.at as number, for: v.for as number, fade_in: v.fade_in as number, fade_out: v.fade_out as number, place: v.place as string }),
      { outcome: heardOf },
    ),
  );
}

/** cueSettingsSender sends a cue's pattern settings from its panel's controls: each gesture's end, one show.cue.change. */
export function cueSettingsSender(ref: ShowRef, cue: string): Sender {
  return guard(createSender((v: Values): Pressed => pressAct('show.cue.change', { ...named(ref), cue, settings: v }), { outcome: heardOf }));
}

/** actSender sends an act's times as a drag's end. */
export function actSender(ref: ShowRef, actKey: string): Sender {
  return guard(createSender((v: Values): Pressed => pressAct('show.act.change', { ...named(ref), act: actKey, at: v.at as number, for: v.for as number }), { outcome: heardOf }));
}

/** scrubSender sends the playhead's moments to the rehearsal clock, paced, the newest winning, the end once. */
export function scrubSender(ref: ShowRef): Sender {
  return guard(createSender((v: Values): Pressed => pressAct('rehearse', { show: ref.show, at: v.at as number }), { outcome: heardOf }));
}
