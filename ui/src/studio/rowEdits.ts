// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The owner of the edits rows open (rowEdit.ts has the table): one per
// screen, outside any component, so a row closed by leaving the studio is
// still owned until its edit's end. Studio.tsx opens and closes rows; the
// panel's sender and its place and time only note each change they send
// (rowWork.ts), which the owner reads as it decides; the panel reads a
// row's phase (useRowEdit) and its Try again (retry). The start and the drop are completed actions, listed in
// tools/senders.ts by these functions' names.

import { useSyncExternalStore } from 'react';
import { act, whenCurrent } from '../api/client.ts';
import type { Outcome } from '../api/commands.ts';
import { store } from '../api/store.ts';
import { step, type Effect, type Event, type Row } from './rowEdit.ts';
import { untouched } from './tryEdit.ts';
import { startedAfresh, whenAnswered, workOf } from './rowWork.ts';

const rows = new Map<string, Row>();
const listeners = new Set<() => void>();

/** editOf is the try-on item that is look's edit in the state now, or null. */
function editOf(look: string): string | null {
  return store.getSnapshot().topics.mine?.tryon?.looks?.find((l) => l.edit === look && !l.gone)?.item ?? null;
}

function dispatch(look: string, e: Event): void {
  // Every event sees this screen's changes as they stand (rowWork.ts): the row's count is the owner's reading.
  const before = rows.get(look) ?? null;
  const w = workOf(look);
  const r0 = before && (before.work !== w.work || (w.kept && !before.kept)) ? { ...before, work: w.work, kept: before.kept || w.kept } : before;
  const { row, effects } = step(r0, e, look);
  if (row) rows.set(look, row);
  else rows.delete(look);
  for (const fn of listeners) fn();
  for (const f of effects) run(look, f);
}

/** The words of a start that did not happen, from its outcome. */
const said = (out: Extract<Outcome, { kind: 'refused' }>) => (out.fix ? `${out.text} ${out.fix}` : out.text);

/** startEdit starts look's edit in this screen's try-on (tryon.start, or tryon.add when something is tried on): a completed action, the row's opening. */
async function startEdit(look: string): Promise<void> {
  startedAfresh(look);
  const since = Date.now();
  const open = (store.getSnapshot().topics.mine?.tryon?.looks?.length ?? 0) > 0;
  const out = open ? await act('tryon.add', { edit: look }).outcome : await act('tryon.start', { edit: look }).outcome;
  if (out.kind === 'done') {
    // Which item it is: the state shows it, at once or soon; or, the state current as of the answer (whenCurrent)
    // shows none (it went meanwhile: put on, dropped, cleared). Whichever comes first.
    dispatch(look, { kind: 'state', item: await shown(look, since) });
  } else if (out.kind === 'refused') dispatch(look, { kind: 'startRefused', text: said(out) });
  else if (out.kind === 'restarted') dispatch(look, { kind: 'startRefused', text: 'Glowstack restarted before it answered. Try again.' });
  else dispatch(look, { kind: 'startUnknown' });
}

/** dropEdit drops look's edit, checked untouched in the state as it is sent: a completed action, the row's end. */
async function dropEdit(look: string, item: string): Promise<void> {
  const it = store.getSnapshot().topics.mine?.tryon?.looks?.find((l) => l.item === item && !l.gone);
  if (!it || !untouched(it)) {
    dispatch(look, { kind: 'dropNotNeeded' });
    return;
  }
  const out = await act('tryon.drop', { item }).outcome;
  // Not sent (not live), or its answer lost: the state will say whether it is still there.
  if (out.kind === 'unconfirmed' || (out.kind === 'refused' && out.code === 'not_live')) dispatch(look, { kind: 'dropUnknown' });
  else dispatch(look, { kind: 'dropDone' });
}

/** shown resolves with look's edit as soon as the state shows it, or with what the state says once current as of since. */
function shown(look: string, since: number): Promise<string | null> {
  return new Promise((ok) => {
    let done = false;
    const finish = (item: string | null) => {
      if (done) return;
      done = true;
      off();
      ok(item);
    };
    const off = store.subscribe(() => {
      const item = editOf(look);
      if (item) finish(item);
    });
    const now = editOf(look);
    if (now) finish(now);
    void whenCurrent(since).then(() => finish(editOf(look)));
  });
}

async function reconcile(look: string): Promise<void> {
  await whenCurrent(Date.now());
  dispatch(look, { kind: 'state', item: editOf(look) });
}

/** awaitWork: the row has ended with this screen's changes in flight; once they are answered, it reads them again. */
async function awaitWork(look: string): Promise<void> {
  await whenAnswered(look);
  const w = workOf(look);
  dispatch(look, { kind: 'work', work: w.work, kept: w.kept });
}

function run(look: string, f: Effect): void {
  if (f.kind === 'start') void startEdit(look);
  else if (f.kind === 'drop') void dropEdit(look, f.item);
  else if (f.kind === 'awaitWork') void awaitWork(look);
  else void reconcile(look);
}

// A started edit the state no longer has (put on, discarded, cleared): gone.
store.subscribe(() => {
  for (const [look, r] of [...rows]) if (r.phase === 'started' && !r.dropping && r.item !== null && editOf(look) === null) dispatch(look, { kind: 'gone' });
});

export const rowEdits = {
  /** A row's panel opened (the lights live, nothing locked). */
  open(look: string): void {
    const it = rows.has(look) ? null : store.getSnapshot().topics.mine?.tryon?.looks?.find((l) => l.edit === look && !l.gone);
    if (it) dispatch(look, { kind: 'adopt', item: it.item, kept: !untouched(it) });
    else dispatch(look, { kind: 'open' });
  },
  /** Its panel closed: closed, Escape, another row, the studio left. */
  close: (look: string) => dispatch(look, { kind: 'close' }),
  /** Try again, after a start that did not happen. */
  retry: (look: string) => dispatch(look, { kind: 'retry' }),
  get: (look: string): Row | null => rows.get(look) ?? null,
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

/** useRowEdit reads look's row (null for none). */
export function useRowEdit(look: string | null): Row | null {
  return useSyncExternalStore(rowEdits.subscribe, () => (look ? rowEdits.get(look) : null));
}
