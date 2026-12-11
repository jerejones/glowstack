// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The settings panel's changes. At a desk an edit is tried on first (the
// design's "A drag is an edit, and at a desk an edit is tried on first"),
// and the first change makes it (decision 28):
//
//   - The panel's look is either a look being tried on (a try-on item) or
//     a look that is on (a chosen row). Opening or closing a row's panel
//     sends nothing. Every change of a look that is on names the look,
//     tryon.change {edit}, first step and later steps alike: the server
//     makes this screen's edit of it with the change if there is none
//     (appended, replacing nothing), so no change depends on an earlier one
//     having landed, and the client keeps no lifetime of the edit. A new
//     look's changes name its item, as the phone's do.
//   - Every setting's change goes through the one sender (api/drag.ts): a
//     drag paced, its end sent once, an abandoned gesture's unsent steps
//     retired, the panel's leaving retiring what was not sent. The place and
//     the time are one press each (useTryEdit's change). The sender is keyed
//     by the look's id, so the gesture that makes the edit keeps its queue
//     when the edit appears.
//   - It holds no copy of the values: a control shows its own gesture's
//     value while it lasts and the server's otherwise (kit/useDragValue.ts).
//     A change that was not done leaves its line at the control.

import { useCallback, useLayoutEffect, useState } from 'react';
import { act, pressAct } from '../api/client.ts';
import { createSender, type Values } from '../api/drag.ts';
import type { HouseLook, TryOnLook } from '../api/model.ts';
import { says } from '../app/saving.ts';
import type { Phase } from '../kit/useDragValue.ts';
import { openPanel } from './openPanel.ts';

/** The look the panel shows: being tried on, or on the house (no edit of it yet: its first change makes one). */
export type Subject = { kind: 'item'; item: TryOnLook } | { kind: 'house'; look: HouseLook };

/** A change of the place or the time: one press. */
export interface Change {
  place?: { targets: string[]; except: string[] };
  lifetime?: { for?: string; until?: string };
}

/** What a change names: a look on the house (its edit, made by the change if none) or a new look's item. */
type Target = { edit: string } | { item: string };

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

/** targetOf is what the subject's changes name: a look that is on (chosen, or its edit) by its id, else a new look's item. */
function targetOf(subject: Subject | null): Target | null {
  if (subject?.kind === 'house') return { edit: subject.look.id };
  if (subject?.kind === 'item') return subject.item.edit ? { edit: subject.item.edit } : { item: subject.item.item };
  return null;
}

/** What the panel's changes name: a look that is on by its id (the same before and after its edit is made), or a new look's item. */
export type Open = { kind: 'edit' | 'item'; id: string };

/**
 * panelSubject is what the studio opens the panel as: kind edit with the look's id for a look that is on, the same
 * before and after its edit is made, so decision 28's first-change drag keeps its instance, its queue and its held
 * value; kind item with a new look's item. Another subject is another panel (its key).
 */
export function panelSubject(subject: Subject): Open {
  const t = targetOf(subject) as Target;
  return 'edit' in t ? { kind: 'edit', id: t.edit } : { kind: 'item', id: t.item };
}

/**
 * useEditSender is the panel's controls' one path: every setting's change is
 * tryon.change of the panel's subject, through the one sender. Made once, as
 * another subject is another panel.
 */
/** The panel's one path: a change, and whether nothing of it waits (paced, in flight or queued: Save this travel's gate, D6). */
export type EditSet = ((values: Values, phase: Phase) => void) & { idle(): boolean };

export function useEditSender(open: Open, line: Lines['line']): EditSet {
  const [sender] = useState(() => {
    const target: Target = open.kind === 'edit' ? { edit: open.id } : { item: open.id };
    return createSender(
      (values: Values) => {
        // A bar's end dragged in the stack (D3a) changes the place, on the same queue: tried on first, as a setting is.
        const { place, ...settings } = values as Values & { place?: { targets: string[]; except: string[] } };
        return pressAct('tryon.change', { ...target, ...(place ? { place } : { settings }) });
      },
      { outcome: (k, _values, out) => line(k, says(out)) },
    );
  });
  // The open panel's sender, for Discard (openPanel.ts); the panel goes (or its subject: another panel): what of a
  // gesture was not sent is retired, and an end let go of still goes. At commit (decision 29).
  useLayoutEffect(() => openPanel.hold(sender), [sender]);
  const [send] = useState(() => {
    const f = ((values: Values, phase: Phase) => sender.set(values, phase)) as EditSet;
    f.idle = () => sender.idle();
    return f;
  });
  return send;
}

/** shownOf is what the panel shows of its subject: the server's values and brightness (the try-on item's, or the look's on the house). */
export function shownOf(subject: Subject): { values: Record<string, unknown>; brightness: number } {
  return subject.kind === 'item' ? { values: subject.item.values ?? {}, brightness: subject.item.brightness } : { values: subject.look.values ?? {}, brightness: subject.look.brightness };
}

export interface TryEdit {
  /** The place or the time: one change, at once. */
  change(c: Change, key: 'place' | 'time'): void;
}

/** useTryEdit is the panel's subject's presses: its place and its time. */
export function useTryEdit(open: Open, line: Lines['line']): TryEdit {
  const change = (c: Change, key: 'place' | 'time') => {
    // The place or the time: one press, a choice in the panel's list. The destination last, so nothing of the
    // change can stand in for it (K2c, S1).
    const target: Target = open.kind === 'edit' ? { edit: open.id } : { item: open.id };
    void act('tryon.change', { ...c, ...target }).outcome.then((out) => line(key, says(out)));
  };
  return { change };
}
