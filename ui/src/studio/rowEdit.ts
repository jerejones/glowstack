// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The edit a row opens (review 3 of WP8, M2, S1, S2): one owner, from the
// row's opening to the edit's end. Opening the settings panel on a look
// that is on starts its edit in this screen's try-on (decision 27: a
// completed action, never a setting's queue). The owner holds, per look:
// its start (sent, answered or not), this screen's changes to it (in
// flight, answered), whether its panel is open, and its drop. Pure, so
// node --test runs it as the table below (rowEdit.test.ts); rowEdits.ts
// runs its effects against the server and the store.
//
// The rule it keeps: an edit is dropped only when it is in fact untouched,
// once everything this screen did to it is answered: its panel closed, its
// start answered with the edit, no change of this screen's in flight, none
// done or of unknown outcome, and the server's state saying it sets
// nothing (checked as the drop is sent). A change that went, or may have,
// keeps the edit: it is the person's, and it waits to be put on. A start
// or a drop whose outcome is unknown is never sent again: the state, once
// current (client.ts, whenCurrent), says what happened.
//
// The table. Phase: opening (start sent, unanswered), checking (start's
// answer lost: the state will say), started (the edit is there), refused
// (no edit: the start said why). "settle" is: open, nothing; opening or
// checking, wait; refused, forget; started with work in flight, wait;
// started with a change done or unknown (kept), forget (the edit stays);
// (with changes in flight it awaits their answers, then reads the count again);
// started otherwise, drop it.
//
//  event                 opening              checking             started               refused
//  --------------------  -------------------  -------------------  --------------------  ------------------
//  open (row chosen)     open                 open                 open                  open (shows why)
//   (no row: opening, start; the state already has its edit: adopt, started, kept unless untouched)
//  close (close, Escape, closed: settle       closed: settle       closed: settle        forget
//   another row, the     (waits for the       (waits for the       (drops only an
//   studio left)         start's answer)      state)               untouched edit)
//  start done + state    started; settle      started; settle      -                     -
//   shows the edit
//  start refused         refused (its words); -                    -                     -
//   (incl. not live,     closed: forget
//   restarted)
//  start unknown (lost)  checking: reconcile  -                    -                     -
//  state, current        -                    the edit: started,   -                     -
//                                             settle; none:
//                                             refused (did not
//                                             start)
//  retry (Try again)     -                    -                    -                     opening: start
//  work (the owner reads  -                   -                    its count and kept;   -
//   this screen's                                                  settle (in flight and
//   changes: rowWork)                                              closed: await them,
//                                                                  then read again)
//  gone (the state has   -                    -                    open: opening, start  -
//   no edit: put on,                                               again; closed: forget
//   discarded, cleared)
//  drop done             -                    -                    forget; open: start   -
//                                                                  again
//  drop unknown (lost,   -                    -                    reconcile, then       -
//   not live)                                                      settle again
//  drop not needed (the  -                    -                    forget                -
//   state: it sets
//   something, or gone)

export type Phase = 'opening' | 'checking' | 'started' | 'refused';

export interface Row {
  look: string;
  phase: Phase;
  /** Its panel is open. */
  open: boolean;
  /** The edit's try-on item, once the state shows it. */
  item: string | null;
  /** This screen's changes to it in flight. */
  work: number;
  /** A change of this screen's was done, or may have been: the edit is the person's. */
  kept: boolean;
  /** A drop is on its way. */
  dropping: boolean;
  /** Its owner is waiting for this screen's changes to it to be answered. */
  awaiting: boolean;
  /** Why it did not start (refused), for its panel. */
  error: string | null;
}

export type Event =
  | { kind: 'open' }
  /** Opened on a look whose edit the state already has (kept from before, or added another way): no start; kept unless untouched. */
  | { kind: 'adopt'; item: string; kept: boolean }
  | { kind: 'close' }
  | { kind: 'retry' }
  | { kind: 'startRefused'; text: string }
  | { kind: 'startUnknown' }
  /** The state, current: the edit's item, or null for none. */
  | { kind: 'state'; item: string | null }
  /** This screen's changes to it, as noted (rowWork.ts) when the owner looks: in flight, and kept (one done or unknown). */
  | { kind: 'work'; work: number; kept: boolean }
  | { kind: 'gone' }
  | { kind: 'dropDone' }
  | { kind: 'dropUnknown' }
  | { kind: 'dropNotNeeded' };

export type Effect = { kind: 'start' } | { kind: 'reconcile' } | { kind: 'drop'; item: string } | { kind: 'awaitWork' };

/** The words for a start the state says did not happen. */
export const NOT_STARTED = "This look couldn't be made ready to change.";

const fresh = (look: string): Row => ({ look, phase: 'opening', open: true, item: null, work: 0, kept: false, dropping: false, awaiting: false, error: null });

/** settle: what a row whose panel is closed does now (the table's "settle"). */
function settle(r: Row): { row: Row | null; effects: Effect[] } {
  if (r.open || r.dropping) return { row: r, effects: [] };
  switch (r.phase) {
    case 'opening':
    case 'checking':
      return { row: r, effects: [] };
    case 'refused':
      return { row: null, effects: [] };
    case 'started':
      if (r.work > 0) return r.awaiting ? { row: r, effects: [] } : { row: { ...r, awaiting: true }, effects: [{ kind: 'awaitWork' }] };
      if (r.kept || r.item === null) return { row: null, effects: [] };
      return { row: { ...r, dropping: true }, effects: [{ kind: 'drop', item: r.item }] };
  }
}

/** step is the table: a look's row (null: none) after an event, and what to do. */
export function step(r: Row | null, e: Event, look: string): { row: Row | null; effects: Effect[] } {
  if (r === null) {
    // Only an opening makes a row; anything else about a look with none is past.
    if (e.kind === 'adopt') return { row: { ...fresh(look), phase: 'started', item: e.item, kept: e.kept }, effects: [] };
    return e.kind === 'open' ? { row: fresh(look), effects: [{ kind: 'start' }] } : { row: null, effects: [] };
  }
  switch (e.kind) {
    case 'open':
    case 'adopt':
      return { row: { ...r, open: true }, effects: [] };
    case 'close':
      return settle({ ...r, open: false });
    case 'retry':
      return r.phase === 'refused' && r.open ? { row: { ...r, phase: 'opening', error: null }, effects: [{ kind: 'start' }] } : { row: r, effects: [] };
    case 'startRefused':
      if (r.phase !== 'opening') return { row: r, effects: [] };
      return r.open ? { row: { ...r, phase: 'refused', error: e.text }, effects: [] } : { row: null, effects: [] };
    case 'startUnknown':
      return r.phase === 'opening' ? { row: { ...r, phase: 'checking' }, effects: [{ kind: 'reconcile' }] } : { row: r, effects: [] };
    case 'state':
      if (r.phase === 'opening' || r.phase === 'checking') {
        if (e.item !== null) return settle({ ...r, phase: 'started', item: e.item });
        return r.open ? { row: { ...r, phase: 'refused', error: NOT_STARTED }, effects: [] } : { row: null, effects: [] };
      }
      if (r.phase === 'started' && !r.dropping) {
        if (e.item === null) return step(r, { kind: 'gone' }, look);
        return settle({ ...r, item: e.item });
      }
      return { row: r, effects: [] };
    case 'work':
      // The owner's own look at the count: as the row ends, and once what was in flight is answered.
      return settle({ ...r, work: e.work, kept: r.kept || e.kept, awaiting: false });
    case 'gone':
      if (r.phase !== 'started' || r.dropping) return { row: r, effects: [] };
      return r.open ? { row: fresh(look), effects: [{ kind: 'start' }] } : { row: null, effects: [] };
    case 'dropDone':
      return r.open ? { row: fresh(look), effects: [{ kind: 'start' }] } : { row: null, effects: [] };
    case 'dropUnknown':
      return { row: { ...r, dropping: false }, effects: [{ kind: 'reconcile' }] };
    case 'dropNotNeeded':
      return r.open ? { row: { ...r, dropping: false, kept: true }, effects: [] } : { row: null, effects: [] };
  }
}
