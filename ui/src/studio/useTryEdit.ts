// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The settings panel's changes. At a desk an edit is tried on first (the
// design's "A drag is an edit, and at a desk an edit is tried on first"):
//
//   - The panel's look is either a look being tried on (a try-on item) or
//     a look that is on (a chosen row). Opening the panel on a look that is
//     on starts its edit in this screen's try-on (startEdit: tryon.start,
//     or tryon.add when something is already being tried on), a completed
//     action, before any change (decision 27; WP6's note for v2-wp8: a
//     setting's queue never starts it). Until a change is made the edit is
//     untouched (tryEdit.ts) and the studio shows the row as it was; let
//     go, the row's untouched edit is dropped (dropEdit). Nothing reaches
//     the house until Put on.
//   - Every setting's change is tryon.change of that item, through the one
//     sender (api/sender.ts; tryEdit.ts guards it): a drag paced, its end
//     sent once, an abandoned gesture's unsent steps retired, the panel's
//     leaving retiring what was not sent. The place and the time are one
//     press each (changeEdit).
//   - Each command is tracked with the try-on's other changes
//     (app/edits.ts), so Put on waits until every one is answered and
//     then names the try-on's version as shown (decision 19). While a Put
//     on is unanswered nothing is sent (app/lock.ts): the change is the
//     gesture's cancel, and the control says why.
//   - It holds no copy of the values: a control shows its own gesture's
//     value while it lasts and the server's otherwise (kit/useHeldValue).
//     A change that was not done leaves its line at the control.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { act, pressAct } from '../api/client.ts';
import type { Outcome } from '../api/commands.ts';
import { createSender, type Values } from '../api/sender.ts';
import { store } from '../api/store.ts';
import type { HouseLook, TryOnLook } from '../api/types.gen.ts';
import { says, track } from '../app/edits.ts';
import { useLights } from '../app/LightsGate.tsx';
import { lockedFor, useLock } from '../app/lock.ts';
import { forget } from '../app/putting.ts';
import { WORDS } from '../app/tryWords.ts';
import type { Phase } from '../kit/gesture.ts';
import { guarded, STARTING } from './tryEdit.ts';

/** The look the panel shows: being tried on, or on the house (its edit not started yet). */
export type Subject = { kind: 'item'; item: TryOnLook } | { kind: 'house'; look: HouseLook };

/** A change of the place or the time: one press. */
export interface Change {
  place?: { targets: string[]; except: string[] };
  lifetime?: { for?: string; until?: string };
}

/** itemFor is the try-on item that is the subject now, as the store holds it, or null when none is. */
function itemFor(lookID: string | null, item: string | null): string | null {
  const looks = store.getSnapshot().topics.mine?.tryon?.looks ?? [];
  if (item && looks.some((l) => l.item === item)) return item;
  if (lookID) return looks.find((l) => l.edit === lookID && !l.gone)?.item ?? null;
  return null;
}

/** startEdit starts the edit of a look that is on, in this screen's try-on: a completed action as the panel opens on its row, never a control's change. */
export function startEdit(lookID: string): Promise<Outcome> {
  const open = (store.getSnapshot().topics.mine?.tryon?.looks?.length ?? 0) > 0;
  if (open) return track('settings', act('tryon.add', { edit: lookID }).outcome);
  return track('settings', act('tryon.start', { edit: lookID }).outcome);
}

/** dropEdit drops the untouched edit of a row let go (tryEdit.ts, untouched): a completed action, the row's own, never a control's. */
export function dropEdit(item: string): void {
  void act('tryon.drop', { item }).outcome;
}

/** changeEdit sets the try-on item's place or time: one press, a choice in the panel's list. */
function changeEdit(item: string, c: Change): Promise<Outcome> {
  return track('settings', act('tryon.change', { item, ...c }).outcome);
}

/** Lines: the line under a control whose change was not done, by what it was for ("blend+opacity", "brightness", "place", "time"). */
export interface Lines {
  errors: Record<string, string>;
  /** Sets a key's line, or clears it (null). */
  line(key: string, text: string | null): void;
}

/** useLines holds the panel's lines, written by its sender and by its presses alike. */
export function useLines(): Lines {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const line = useCallback(
    (key: string, text: string | null) =>
      setErrors((e) => {
        const { [key]: _, ...rest } = e;
        return text ? { ...rest, [key]: text } : rest;
      }),
    [],
  );
  return { errors, line };
}

const subjectIDs = (subject: Subject | null) => ({
  lookID: subject?.kind === 'house' ? subject.look.id : subject?.kind === 'item' ? (subject.item.edit ?? null) : null,
  item: subject?.kind === 'item' ? subject.item.item : null,
});

/**
 * useEditSender is the panel's controls' one path (decision 27): every
 * setting's change is tryon.change of the panel's item, through the one
 * sender, guarded (tryEdit.ts). A gesture reaches this and nothing else.
 */
export function useEditSender(subject: Subject | null, line: Lines['line']): (values: Values, phase: Phase) => void {
  const { lookID, item } = subjectIDs(subject);
  // One sender for the panel's subject (a new subject, a new sender).
  const sender = useMemo(
    () =>
      guarded(
        createSender(
          (values: Values) => {
            const p = pressAct('tryon.change', { item: itemFor(lookID, item) ?? '', settings: values });
            // Tracked with the try-on's other changes, so Put on waits for its answer (app/edits.ts).
            return { id: p.id, fire: () => { const s = p.fire(); return { id: s.id, outcome: track('settings', s.outcome) }; } };
          },
          { outcome: (key, _values, out) => line(key, says(out)) },
        ),
        {
          item: () => itemFor(lookID, item),
          locked: () => lockedFor(),
          refused: (key, why) => line(key, why === STARTING ? why : WORDS.notChanged(why)),
          sending: () => forget(),
        },
      ),
    [lookID ?? item, line],
  );
  // The panel goes, or its subject changes: what of a gesture was not sent is retired; an end let go of still goes.
  useEffect(() => () => sender.leave(), [sender]);
  return sender.set;
}

/** shownOf is what the panel shows of its subject: the server's values and brightness (the try-on item's, or the look's on the house). */
export function shownOf(subject: Subject): { values: Record<string, unknown>; brightness: number } {
  return subject.kind === 'item' ? { values: subject.item.values ?? {}, brightness: subject.item.brightness } : { values: subject.look.values ?? {}, brightness: subject.look.brightness };
}

export interface TryEdit {
  /** The place or the time: one change, at once. */
  change(c: Change, key: 'place' | 'time'): void;
  /** The edit of the look that is on is on its way: its controls wait (their reason). */
  starting: string | null;
}

/** useTryEdit is the panel's subject's presses: its edit's start as the panel opens on a look that is on, and its place and time. */
export function useTryEdit(subject: Subject | null, line: Lines['line']): TryEdit {
  const { lookID, item } = subjectIDs(subject);
  const lights = useLights();
  const lock = useLock();

  // The edit's start: as the panel opens on a look that is on, once for it, when a change could be sent.
  const started = useRef<string | null>(null);
  const needsStart = subject?.kind === 'house' ? subject.look.id : null;
  useEffect(() => {
    if (needsStart === null) {
      started.current = null;
      return;
    }
    if (started.current === needsStart || !lights.live || lock !== null) return;
    started.current = needsStart;
    void startEdit(needsStart).then((out) => line('settings', says(out)));
  }, [needsStart, lights.live, lock, line]);

  const change = (c: Change, key: 'place' | 'time') => {
    const why = lockedFor();
    if (why) return line(key, WORDS.notChanged(why));
    const it = itemFor(lookID, item);
    if (!it) return line(key, STARTING);
    forget();
    void changeEdit(it, c).then((out) => line(key, says(out)));
  };

  return { change, starting: subject?.kind === 'house' ? STARTING : null };
}
