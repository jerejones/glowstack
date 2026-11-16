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
//   show.undo      the editor's Undo (Ctrl Z there) and show.redo, its Redo:
//                  the step the server offers for the show the editor was
//                  opened for (decision 35), named with that show.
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

import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useSubjectOf } from '../kit/subject.ts';
import { act, pressAct } from '../api/client.ts';
import type { Outcome, Pressed } from '../api/commands.ts';
import { createSender, type Sender, type Values } from '../api/sender.ts';
import type { Phase } from '../kit/setting.ts';
import type { SendMeta } from '../kit/setting.ts';
import type { Rehearse, ShowActAdd, ShowCueAdd, ShowCueChange, ShowSaveShown, ShowSet, ShowView } from '../api/types.gen.ts';
import { ending, lockedFor } from '../app/lock.ts';
import { abandonEverywhere } from '../kit/press.ts';
import { failure } from '../app/useLive.ts';
import { guarded } from '../studio/tryEdit.ts';
import { createObligations } from './obligations.ts';

// ---- what a first change names ----

/** baseOf is what a change of a view names as its base: the version shown while no copy of it is shown, else "". */
export function baseOf(v: Pick<ShowView, 'version' | 'draft'>): string {
  return v.draft ? '' : v.version;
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

/**
 * atThePress is heard for a press that says its own outcome where it was made (Save, Put on, Take it off: the foot,
 * FX4b TB11): done clears the line as heard does; anything else is said at the press, once, and raises no line.
 */
function atThePress(out: Outcome): Outcome {
  if (out.kind === 'done') heard(out);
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

// ---- this screen's edits on their way (review 2, M1) ----
//
// Save keeps the closure as shown, so it must not get ahead of this screen's own work: an edit sent and not yet
// answered (a key's step, a panel's field, a member added, moved or taken out, an undo), or a drag's released value
// still in its sender (held behind an unanswered step, or not yet sent). Every edit of a show is counted here, of
// whatever show (a show inside included); a sender of edits is idle or not. A drag still held is the press module's
// (pressesWithin), asked at Save's press.

let unanswered = 0;
const editSenders = createObligations<Sender>(); // the screen's: a sender stays while its completed work is unanswered
let unsettledNow = false;
const unsettledListeners = new Set<() => void>();
function editsMoved(): void {
  const now = unanswered > 0 || editSenders.unsettled();
  if (now === unsettledNow) return;
  unsettledNow = now;
  for (const fn of unsettledListeners) fn();
}
/** How many edits this screen has sent: a line said after one (an undo elsewhere) goes with the next. */
let sentCount = 0;
const sentListeners = new Set<() => void>();
/** useEditsSent is that count, as a render reads it. */
export function useEditsSent(): number {
  return useSyncExternalStore(
    (fn) => {
      sentListeners.add(fn);
      return () => sentListeners.delete(fn);
    },
    () => sentCount,
  );
}
/** edit counts a sent edit until its answer comes, whatever it is. */
function edit(p: Promise<Outcome>): Promise<Outcome> {
  sentCount++;
  for (const fn of sentListeners) fn();
  unanswered++;
  editsMoved();
  return p.finally(() => {
    unanswered--;
    editsMoved();
  });
}
/** editsUnsettled says, now, whether an edit of this screen is unanswered or waits in a sender. */
export function editsUnsettled(): boolean {
  editsMoved();
  return unsettledNow;
}
/**
 * editsSettled resolves once no edit of this screen is on its way (at once when none is): Ctrl S waits for it after
 * committing a typed field, so Save's gate finds the field's edit answered (FX4, review 1, M1).
 */
export function editsSettled(): Promise<void> {
  if (!editsUnsettled()) return Promise.resolve();
  return new Promise((done) => {
    const check = () => {
      if (editsUnsettled()) return;
      unsettledListeners.delete(check);
      done();
    };
    unsettledListeners.add(check);
  });
}

/** useEditsUnsettled is editsUnsettled as a render reads it. */
export function useEditsUnsettled(): boolean {
  return useSyncExternalStore(
    (fn) => {
      unsettledListeners.add(fn);
      return () => unsettledListeners.delete(fn);
    },
    () => unsettledNow,
  );
}

// ---- the presses: each one completed command, named from its subject ----
//
// Decision 31 and K2: a command names what it changes from the subject open
// around the control that sends it, never from a prop read at the press.
// The editor opens `root` (the show it was opened for), `show` (the show in
// view), and inside the timeline and the panel `cue` and `act` (kit/subject.ts;
// tools/subjects.ts lists each site). Each hook below asks for its subject and
// its commands use that subject's id. `base` is not a destination: it is the
// version the screen shows (decision 32's first change), given by the caller.

const NOTHING: Promise<Outcome> = Promise.resolve({ kind: 'refused', code: 'locked', text: '' });

/** The presses of the show in view (its subject, `show`); base: the version shown while no copy is shown, else "". */
export function useShowPresses(base: string) {
  const subject = useSubjectOf(['show'], 'useShowPresses');
  const show = subject.id;
  return useMemo(() => {
    const on = base ? { show, base } : { show };
    return {
      /** A look pressed in Looks (Enter or a click): a new cue at the playhead on the chosen row. */
      addCue(args: Omit<ShowCueAdd, 'show' | 'base'>): Promise<Outcome> {
        if (locked()) return NOTHING;
        abandonEverywhere(); // a change of the timeline's members ends every press first (decision 31)
        return edit(act('show.cue.add', { ...on, ...args }).outcome).then(heard);
      },
      /**
       * A look dropped on a row: the browser's own drag from Looks (decision 29's addendum: its drop is one completed
       * action, with no steps to retire). A drag ended any other way (Escape, a drop outside every row, the link
       * lost) sends nothing: the timeline takes no drop then.
       */
      dropLook(args: Omit<ShowCueAdd, 'show' | 'base'>): Promise<Outcome> {
        if (locked()) return NOTHING;
        abandonEverywhere();
        return edit(act('show.cue.add', { ...on, ...args }).outcome).then(heard);
      },
      /** Delete on a cue (the keyboard's, from the focused cue's key). */
      removeCue(cue: string): Promise<Outcome> {
        if (locked()) return NOTHING;
        abandonEverywhere();
        return edit(act('show.cue.remove', { ...on, cue }).outcome).then(heard);
      },
      /** "+ Act": a new act at the playhead. */
      addAct(args: Omit<ShowActAdd, 'show' | 'base'>): Promise<Outcome> {
        if (locked()) return NOTHING;
        abandonEverywhere();
        return edit(act('show.act.add', { ...args, ...on }).outcome).then(heard);
      },
      /** One of the show's own settings, in its panel. */
      setShow(change: Omit<ShowSet, 'show' | 'base'>): Promise<Outcome> {
        if (locked()) return NOTHING;
        return edit(act('show.set', { ...change, ...on }).outcome).then(heard);
      },
      /** "Throw away the changes": an end of this session's work on the show, held as one; a step of the undo. */
      discard(expect: string): Promise<Outcome> {
        if (locked()) return NOTHING;
        abandonEverywhere();
        return ending(act('show.discard', { show, expect }).outcome).then(heard);
      },
      /** A press of the transport: play, pause, step by act, loop, the rehearsal's speed, of the show in view. */
      transport(change: Omit<Rehearse, 'show'>): Promise<Outcome> {
        if (locked()) return NOTHING;
        return act('rehearse', { show, ...change }).outcome.then(heard);
      },
    };
  }, [show, base]);
}

/** The presses of one cue of the show in view (its subjects, `show` and `cue`): the panel's fields, its layer, Take it out. */
export function useCuePresses(base: string) {
  const subject = useSubjectOf(['show'], 'useCuePresses');
  const part = useSubjectOf(['cue'], 'useCuePresses');
  const show = subject.id;
  const cue = part.id;
  return useMemo(() => {
    const on = base ? { show, base } : { show };
    return {
      /** One completed change of the cue: a field of the panel, or a key's step. */
      change(change: Omit<ShowCueChange, 'show' | 'base' | 'cue'>): Promise<Outcome> {
        if (locked()) return NOTHING;
        return edit(act('show.cue.change', { ...on, cue, ...change }).outcome).then(heard);
      },
      /** A layer up or down: it goes under before, or on top (""). */
      move(before: string): Promise<Outcome> {
        if (locked()) return NOTHING;
        abandonEverywhere(); // a reorder of the timeline's members ends every press first (decision 31)
        return edit(act('show.cue.move', { ...on, cue, before }).outcome).then(heard);
      },
      /** The panel's "Take it out of the show". */
      remove(): Promise<Outcome> {
        if (locked()) return NOTHING;
        abandonEverywhere();
        return edit(act('show.cue.remove', { ...on, cue }).outcome).then(heard);
      },
    };
  }, [show, cue, base]);
}

/** The presses of one act of the show in view (its subjects, `show` and `act`). */
export function useActPresses(base: string) {
  const subject = useSubjectOf(['show'], 'useActPresses');
  const part = useSubjectOf(['act'], 'useActPresses');
  const show = subject.id;
  const actKey = part.id;
  return useMemo(() => {
    const on = base ? { show, base } : { show };
    return {
      /** One completed change of the act: its name, its start, its length. */
      change(change: { name?: string; at?: number; for?: number }): Promise<Outcome> {
        if (locked()) return NOTHING;
        return edit(act('show.act.change', { ...on, act: actKey, ...change }).outcome).then(heard);
      },
      /** "Take the act out". */
      remove(): Promise<Outcome> {
        if (locked()) return NOTHING;
        abandonEverywhere();
        return edit(act('show.act.remove', { ...on, act: actKey }).outcome).then(heard);
      },
    };
  }, [show, actKey, base]);
}

/** The presses of the show the editor was opened for (its subject, `root`): Save of its closure, and Put on. */
export function useRootPresses() {
  const subject = useSubjectOf(['root'], 'useRootPresses');
  const show = subject.id;
  return useMemo(
    () => ({
      /**
       * Save (expect: every changed show in the root's closure, as shown) or, with a name, Save as a new show. It
       * changes no light. Refused `changed` as a whole: nothing kept, every change still there.
       */
      save(expect: ShowSaveShown[], name?: string): Promise<Outcome> {
        if (locked()) return NOTHING;
        return act('show.save', name ? { show, expect, name } : { show, expect }).outcome.then(atThePress);
      },
      /** "Put the show on the house": the root, at the saved version shown. The only press here that reaches the house. */
      putOn(expect: string): Promise<Outcome> {
        return act('show.put_on', { show, expect }).outcome.then(atThePress);
      },
      /**
       * "Take it off": the house's take-off of the look that plays this show (FX4, T20), as the studio's is, on the
       * house's undo list. look is that look's id, as the house shows it (onhouse.ts).
       */
      takeOff(look: string): Promise<Outcome> {
        return act('look.take_off', { look }).outcome;
      },
    }),
    [show],
  );
}

/**
 * undoStep is the editor's Undo (and its Ctrl Z) on decision 35: the step the server offers for the show the editor
 * was opened for (within), named by its id, as the offer was when the press went down. The server undoes exactly
 * that step or refuses (changed, contains, too_many).
 */
export function undoStep(within: string, step: string): Promise<Outcome> {
  if (locked()) return NOTHING;
  abandonEverywhere(); // an undo can put back or take out cues and acts
  return edit(act('show.undo', { within, step }).outcome).then(heard);
}

/** redoStep is the editor's Redo (FX4, T34): the step the server offers to put back for within, by its id. */
export function redoStep(within: string, step: string): Promise<Outcome> {
  if (locked()) return NOTHING;
  abandonEverywhere();
  return edit(act('show.redo', { within, step }).outcome).then(heard);
}

// ---- the drags: the one sender, a hook per subject ----

/** guard is a drag's sender, asking the lock before each value (studio/tryEdit.ts's guarded). */
function guard(s: Sender): Sender {
  return guarded(s, { locked: () => lockedFor(), refused: (_k, why) => say(why), sending: () => void queueMicrotask(editsMoved) });
}

/** heardOf passes an outcome on to the line, as a sender's outcome. */
const heardOf = (_k: string, _v: Values, out: Outcome) => {
  heard(out);
  editsMoved();
  queueMicrotask(editsMoved); // the sender takes the answer in after this: idle then, or sending what waited
};

/** movedOf: a step withdrawn unposted (api/sender.ts, WP21 review 1, M2) is no outcome to say, but the sender moved. */
const movedOf = () => {
  editsMoved();
  queueMicrotask(editsMoved);
};

/** useOwn keeps one sender for the instance's life (its one subject), and leaves it at layout cleanup. */
function useOwn(make: () => Sender, edits = true): Sender {
  const ref = useRef<Sender | null>(null);
  ref.current ??= make();
  const s = ref.current;
  useLayoutEffect(() => {
    if (edits) editSenders.add(s);
    return () => {
      s.leave(); // its unfinished gesture retired; what it completed still goes, and is still waited for
      if (edits) editSenders.left(s);
      editsMoved();
    };
  }, [s, edits]);
  return s;
}

/** useCueSender: a cue's times as a drag's end (each drag of it one show.cue.change), for the cue of its subject. */
export function useCueSender(base: string): Sender {
  const subject = useSubjectOf(['show'], 'useCueSender');
  const part = useSubjectOf(['cue'], 'useCueSender');
  const show = subject.id;
  const cue = part.id;
  return useOwn(() =>
    guard(
      createSender(
        (v: Values): Pressed => pressAct('show.cue.change', { show, ...(base ? { base } : {}), cue, at: v.at as number, for: v.for as number, fade_in: v.fade_in as number, fade_out: v.fade_out as number, place: v.place as string }),
        { outcome: heardOf, withdrawn: movedOf },
      ),
    ),
  );
}

/**
 * GroupedSender is a sender whose values may carry their adjustment (decision 36; kit/adjustment.ts): a stepped
 * control's visit, its keys and taps, is one group, and the value's command carries it, so the show's undo joins them
 * into one step (FX4 review 1, N1). A value keeps the group it was given when it entered the queue.
 */
export interface GroupedSender extends Sender {
  set(values: Values, phase: Phase, meta?: SendMeta): void;
}

function grouped(make: (groupOf: WeakMap<Values, string>) => Sender): GroupedSender {
  const groupOf = new WeakMap<Values, string>();
  const s = make(groupOf);
  return {
    set(values, phase, meta) {
      if (meta) groupOf.set(values, meta.group);
      s.set(values, phase);
    },
    leave: () => s.leave(),
    idle: () => s.idle(),
  };
}

/** The options of a value's command: its adjustment's group, when it has one. */
const groupOpts = (groupOf: WeakMap<Values, string>, v: Values) => {
  const group = groupOf.get(v);
  return group ? { group } : undefined;
};

/** useCueSettingsSender: a cue's pattern settings from its panel's controls, each gesture's end one show.cue.change. */
export function useCueSettingsSender(base: string): GroupedSender {
  const subject = useSubjectOf(['show'], 'useCueSettingsSender');
  const part = useSubjectOf(['cue'], 'useCueSettingsSender');
  const show = subject.id;
  const cue = part.id;
  return useOwn(() => grouped((g) => guard(createSender((v: Values): Pressed => pressAct('show.cue.change', { show, ...(base ? { base } : {}), cue, settings: v }, groupOpts(g, v)), { outcome: heardOf, withdrawn: movedOf }))));
}

/** useCueBrightnessSender: a cue's own brightness from its panel's strip (WP20b), each gesture's end one show.cue.change, for the cue of its subject; a visit's keys and taps one group (N1). */
export function useCueBrightnessSender(base: string): GroupedSender {
  const subject = useSubjectOf(['show'], 'useCueBrightnessSender');
  const part = useSubjectOf(['cue'], 'useCueBrightnessSender');
  const show = subject.id;
  const cue = part.id;
  return useOwn(() => grouped((g) => guard(createSender((v: Values): Pressed => pressAct('show.cue.change', { show, ...(base ? { base } : {}), cue, brightness: v.brightness as number }, groupOpts(g, v)), { outcome: heardOf, withdrawn: movedOf }))));
}

/** useActSender: an act's times as a drag's end, for the act of its subject. */
export function useActSender(base: string): Sender {
  const subject = useSubjectOf(['show'], 'useActSender');
  const part = useSubjectOf(['act'], 'useActSender');
  const show = subject.id;
  const actKey = part.id;
  return useOwn(() => guard(createSender((v: Values): Pressed => pressAct('show.act.change', { show, ...(base ? { base } : {}), act: actKey, at: v.at as number, for: v.for as number }), { outcome: heardOf, withdrawn: movedOf })));
}

/** useScrubSender: the playhead's moments to the rehearsal of the show of its subject, paced, the newest winning, the end once. */
export function useScrubSender(): Sender {
  const subject = useSubjectOf(['show'], 'useScrubSender');
  const show = subject.id;
  return useOwn(() => guard(createSender((v: Values): Pressed => pressAct('rehearse', { show, at: v.at as number }), { outcome: heardOf, withdrawn: movedOf })), false);
}
