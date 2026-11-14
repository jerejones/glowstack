// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Everything the show editor sends, command by command. Only one of them
// reaches the house: show.put_on, "Put the show on the house", which names
// the saved show's version the screen showed (decision 19). Everything else
// changes this screen's draft show or its rehearsal clock, which the server
// keeps for this session alone and draws in this screen's own frames
// (slice E9a): nothing of it reaches the lights or the house's stack.
//
//   show.open      a press: "Open … here" (or "Start a new show"). It
//                  replaces the screen's draft, so it is an end of private
//                  work, held as one (app/lock.ts, ending()); a draft with
//                  changes not kept is replaced only when the press names
//                  it (replace), which only the press that says so does.
//   show.close     a press: "Put the show away", an end, held as one.
//   show.cue.add   a look dropped on a row, or chosen in Looks with Enter:
//                  a cue at that moment, on that row's place.
//   show.cue.change  a cue's times by a drag (the one sender, its end only,
//                  so one drag is one step of the draft's undo), by a key
//                  (a completed change), or a field of the panel.
//   show.cue.remove  Delete on the cue, or the panel's "Take it out".
//   show.act.add, show.act.change, show.act.remove   the same, for acts.
//   show.set       the show's own settings (its name, loop, hold, speed).
//   show.undo      the editor's Undo (Ctrl Z there): names the draft's
//                  version shown.
//   show.save      Save, or Save as a new show: names the version shown,
//                  and changes no light.
//   rehearse       the transport (play, pause, step, loop, speed) and the
//                  playhead's scrub (the one sender, paced, its end once).
//   show.put_on    the warm button.
//
// Every change of the draft asks the lock first (app/lock.ts): while an end
// of this screen's private work is unanswered (a show.open replacing the
// draft, a show.close, or the studio's try-on ends), nothing is sent, so an
// end and a later change are never both on their way.

import { useSyncExternalStore } from 'react';
import { act, pressAct } from '../api/client.ts';
import type { Outcome, Pressed } from '../api/commands.ts';
import { createSender, type Sender, type Values } from '../api/sender.ts';
import type { Rehearse, ShowActAdd, ShowCueAdd, ShowCueChange, ShowDraft, ShowSet } from '../api/types.gen.ts';
import { ending, lockedFor } from '../app/lock.ts';
import { abandonEverywhere } from '../kit/press.ts';
import { failure } from '../app/useLive.ts';
import { guarded } from '../studio/tryEdit.ts';

// ---- which show a command is about ----

/**
 * ShowRef is the show a command is about, as the screen has it: its id (the subject every instance is keyed by,
 * decision 31; "new" for the session's new show) and how today's engine names it on the wire (the draft's life,
 * WP19). named() is the one place a command names its show: when the engine names shows by id (decision 32, WP19b),
 * it is the one line that changes.
 */
export interface ShowRef {
  show: string;
  draft: string;
}

/** refOf is the ShowRef of the draft the screen shows. */
export function refOf(d: Pick<ShowDraft, 'draft' | 'show'>): ShowRef {
  return { show: d.show || 'new', draft: d.draft };
}

/** named is the field that names a command's show. */
function named(r: ShowRef): { draft: string } {
  return { draft: r.draft };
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
/** heard says an outcome: nothing when it was done, else what went wrong, in words. */
function heard(out: Outcome): Outcome {
  say(out.kind === 'done' ? null : failure(out));
  return out;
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

/** openShow is "Open … here": the screen's draft becomes a copy of the saved show (replace names a draft with changes not kept). */
export function openShow(show: string, replace?: string): Promise<Outcome> {
  if (locked()) return NOTHING;
  return ending(act('show.open', replace ? { show, replace } : { show }).outcome).then(heard);
}

/** startNewShow is "Start a new show here": the screen's draft becomes an empty show. */
export function startNewShow(name: string, replace?: string): Promise<Outcome> {
  if (locked()) return NOTHING;
  return ending(act('show.open', replace ? { name, replace } : { name }).outcome).then(heard);
}

/** closeShow is "Put the show away": the draft goes, changes not kept and all. */
export function closeShow(ref: ShowRef): Promise<Outcome> {
  if (locked()) return NOTHING;
  return ending(act('show.close', named(ref)).outcome).then(heard);
}

/** addCue is a look pressed in Looks (Enter or a click): a new cue in the draft, at the playhead on the chosen row. */
export function addCue(ref: ShowRef, args: Omit<ShowCueAdd, 'draft'>): Promise<Outcome> {
  if (locked()) return NOTHING;
  abandonEverywhere(); // a change of the timeline's members ends every press first (decision 31)
  return act('show.cue.add', { ...named(ref), ...args }).outcome.then(heard);
}

/**
 * dropLook is a look dropped on a row: the browser's own drag from Looks, as the studio's drop onto the house is
 * (decision 29's addendum: its drop is one completed action, and it has no steps to retire). A drag ended any other
 * way (Escape, a drop outside every row, the link lost) sends nothing: the timeline takes no drop then.
 */
export function dropLook(ref: ShowRef, args: Omit<ShowCueAdd, 'draft'>): Promise<Outcome> {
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
export function changeCue(ref: ShowRef, cue: string, change: Omit<ShowCueChange, 'draft' | 'cue'>): Promise<Outcome> {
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
export function addAct(ref: ShowRef, args: Omit<ShowActAdd, 'draft'>): Promise<Outcome> {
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
export function setShow(ref: ShowRef, change: Omit<ShowSet, 'draft'>): Promise<Outcome> {
  if (locked()) return NOTHING;
  return act('show.set', { ...named(ref), ...change }).outcome.then(heard);
}

/** undoShow is the editor's Undo: the draft's newest change taken back, naming the version shown. */
export function undoShow(expect: string): Promise<Outcome> {
  if (locked()) return NOTHING;
  abandonEverywhere(); // an undo can put back or take out cues and acts
  return act('show.undo', { expect }).outcome.then(heard);
}

/** saveShow is Save (over the show it was opened from) or, with a name, Save as a new show. */
export function saveShow(expect: string, name?: string): Promise<Outcome> {
  if (locked()) return NOTHING;
  return act('show.save', name ? { expect, name } : { expect }).outcome.then(heard);
}

/** transport is a press of the transport: play, pause, step by act, loop, the rehearsal's speed. */
export function transport(ref: ShowRef, change: Omit<Rehearse, 'draft'>): Promise<Outcome> {
  if (locked()) return NOTHING;
  return act('rehearse', { ...named(ref), ...change }).outcome.then(heard);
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
  return guard(createSender((v: Values): Pressed => pressAct('rehearse', { ...named(ref), at: v.at as number }), { outcome: heardOf }));
}
