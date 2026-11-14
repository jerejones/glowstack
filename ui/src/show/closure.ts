// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What Save and "Put the show on the house" act on (decision 32): the show
// the editor was opened for (the root) and every show inside it, at any
// depth (its closure). Pure, so node --test runs it as a table
// (closure.test.ts).
//
//   - Save keeps every show in the closure that this screen has changed,
//     in one write, naming for each the version shown and the saved
//     revision shown; so a show another screen saved meanwhile refuses the
//     whole save (`changed`), and nothing is lost (review 1, M1). Its words
//     say what it keeps ("Saves Harvest and Ember").
//   - Put on is enabled only by the engine's condition, on the root: no
//     changes not kept in it or in any show inside it (`unsaved`), a saved
//     version, what is drawn being that saved version, and nothing wrong.
//     It names the root's saved version, never an inner show's (review 1,
//     M2), and says which shows must be saved first.

import type { ShowSaveShown, ShowView } from '../api/types.gen.ts';

/** The fields of a view these rules read. */
export type ClosureView = Pick<ShowView, 'show' | 'name' | 'version' | 'draft' | 'changed' | 'unsaved' | 'saved' | 'drawn' | 'problem' | 'contains' | 'source'>;

/** closure is the root's id and every show inside it, at any depth, as its view lists them. */
export function closure(root: ClosureView): string[] {
  return [root.show, ...(root.contains ?? []).filter((s) => s !== root.show)];
}

/**
 * changedIn is every view of the closure with changes of its own not kept (a copy with `changed`), in the
 * closure's order. A copy with nothing changed (made by a change that moved nothing, or undone back to the saved
 * show) is not one: Save does not name it.
 */
export function changedIn(root: ClosureView, viewOf: (show: string) => ClosureView | null): ClosureView[] {
  const out: ClosureView[] = [];
  for (const id of closure(root)) {
    const v = viewOf(id);
    if (v?.draft && v.changed) out.push(v);
  }
  return out;
}

/** saveExpect is what Save names: each changed show of the closure, its version and saved revision shown ("" when it has none). */
export function saveExpect(changed: readonly ClosureView[]): ShowSaveShown[] {
  return changed.map((v) => ({ show: v.show, version: v.version, saved: v.saved?.revision ?? '' }));
}

/** joinNames writes names as a sentence's list: "A", "A and B", "A, B and C". */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * saveHeld is why Save and Save as a new show wait, or null (review 2, M1): Save keeps the closure as shown, so it
 * waits while an end of this screen's work holds the lock (its reason), and while an edit of this screen is on its
 * way (sent and unanswered, or a released value waiting in a drag's sender) or a drag is still held (a press
 * claimed in the editor, not yet released), so it never gets ahead of the person's last action. Nothing is
 * queued to save later: once they settle, Save is pressed again, naming the closure then shown.
 */
export function saveHeld({ lock, unsettled, pressing }: { lock: string | null; unsettled: boolean; pressing: boolean }, wait: string): string | null {
  if (lock) return lock;
  return unsettled || pressing ? wait : null;
}

export type PutOnGate = { ok: true; show: string; expect: string } | { ok: false; why: PutOnWhy };
export type PutOnWhy = { kind: 'gone'; show: string } | { kind: 'new' } | { kind: 'unsaved'; names: string[] } | { kind: 'moved' } | { kind: 'problem'; text: string } | { kind: 'unsaved-unknown' };

/** Opened is the show the editor was opened for, as this screen has it: its view, or gone (review 2, S4). */
export type Opened = { gone: false; view: ClosureView } | { gone: true; show: string };

/**
 * openedOf is the opened show (the root: the outermost of the trail, or the show in view): its view, or gone when
 * the screen has no view of it (deleted, or a trail naming a show that is not there). Never the show in view in its
 * place: its closure and saved version are the root's own, so a missing root holds Save and Put on.
 */
export function openedOf(root: string, inView: ClosureView, viewOf: (show: string) => ClosureView | null): Opened {
  const v = root === inView.show ? (viewOf(root) ?? inView) : viewOf(root);
  return v ? { gone: false, view: v } : { gone: true, show: root };
}

/**
 * putOnGate is the engine's condition on the root (the show the editor was opened for), with why not: a new show
 * is saved first; changes not kept, in it or inside it, are saved first (named, as this screen has them); a saved
 * version not what is drawn (saved elsewhere since) is looked at again; a problem says itself.
 */
export function putOnGate(root: ClosureView, viewOf: (show: string) => ClosureView | null): PutOnGate {
  if (root.source === 'new' || root.saved === null) return { ok: false, why: { kind: 'new' } };
  if (root.unsaved) {
    const names = changedIn(root, viewOf).map((v) => v.name);
    return { ok: false, why: names.length ? { kind: 'unsaved', names } : { kind: 'unsaved-unknown' } };
  }
  if (root.problem) return { ok: false, why: { kind: 'problem', text: root.problem.text } };
  if (root.drawn !== root.saved.version) return { ok: false, why: { kind: 'moved' } };
  return { ok: true, show: root.show, expect: root.saved.version };
}
