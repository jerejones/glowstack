// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// One subject per instance (decision 31): a destination is named only by
// opening a subject, and opening a subject is keying.
//
// <Subject kind id> is a keyed fragment that also provides what it opens.
// Its key is the path of every subject open above it and its own, so
// everything under it is unmounted and mounted again whenever any of them
// changes: an instance under a boundary has one subject for its whole
// life. A different subject is a different instance; the old one's unmount
// ends its presses (useGated), lapses its settings (useSetting) and leaves
// its sender (the sender hooks' layout cleanup), and the new one makes its
// own. Boundaries nest (a look, then a setting's name and band; a list,
// then a member's shape).
//
// Every hook that owns a destination (a setting, a held stepper, a sender,
// a live value) asks for its subject: useSubject when it needs only that
// one is open, useSubjectOf when it sends to it and needs its id. Neither
// has a fallback: with no subject open they throw, in production too,
// naming the hook that asked, so a screen without its boundary fails on
// its first render, on any route. tools/subjects.ts lists every <Subject>
// site with what its id is.

import { createContext, createElement, Fragment, useContext, type ReactNode } from 'react';

/** One open subject: what kind of thing it is (a look on the house, a try-on's item, …) and its id. */
export interface Frame {
  readonly kind: string;
  readonly id: string;
}

/** The subjects open here, outermost first. */
const Open = createContext<readonly Frame[] | null>(null);

/** keyOf is a boundary's key: the path of every subject open, so a change anywhere above remounts it too. */
export const keyOf = (frames: readonly Frame[]): string => frames.map((f) => `${f.kind}:${f.id}`).join('/');

/** Subject opens a subject: its children are one instance per (kind, id), with every subject above it. */
export function Subject({ kind, id, children }: { kind: string; id: string; children: ReactNode }) {
  const above = useContext(Open) ?? [];
  const frames = [...above, { kind, id }];
  // <Open value={frames}><Fragment key={keyOf(frames)}>{children}</Fragment></Open>, without JSX: node --test runs this file.
  return createElement(Open, { value: frames }, createElement(Fragment, { key: keyOf(frames) }, children));
}

/** The error a hook throws outside its subject: who asked, and what to do. */
export class NoSubject extends Error {
  constructor(who: string, kinds?: readonly string[]) {
    super(
      kinds
        ? `${who} sends to a subject of kind ${kinds.join(' or ')}, and none is open here: open it with <Subject kind="${kinds[0]}" id={…}> (ui/src/kit/subject.ts) around the screen or part that changes it, and list the site in ui/tools/subjects.ts's SUBJECTS (decision 31)`
        : `${who} owns a destination, and no subject is open here: open what it changes with <Subject kind=… id={…}> (ui/src/kit/subject.ts) around the screen or part that changes it, and list the site in ui/tools/subjects.ts's SUBJECTS (decision 31)`,
    );
    this.name = 'NoSubject';
  }
}

/** useSubject is the subjects open here, outermost first; it throws when there is none (who: the hook asking). */
export function useSubject(who: string): readonly Frame[] {
  const frames = useContext(Open);
  if (!frames || frames.length === 0) throw new NoSubject(who);
  return frames;
}

/**
 * useSubjectIn is the nearest open subject of one of these kinds, or null: for a component one of whose forms names
 * no destination (a list of places that only opens one). What it sends to is still only what this returns.
 */
export function useSubjectIn(kinds: readonly string[]): Frame | null {
  const frames = useContext(Open);
  return (frames ? [...frames].reverse().find((x) => kinds.includes(x.kind)) : undefined) ?? null;
}

/** useSubjectPath is the key of every subject open here (keyOf), or '' with none: an instance's, for its life. */
export function useSubjectPath(): string {
  return keyOf(useContext(Open) ?? []);
}

/** useSubjectOf is the nearest open subject of one of these kinds; it throws when there is none. */
export function useSubjectOf(kinds: readonly string[], who: string): Frame {
  const frames = useContext(Open);
  const f = frames ? [...frames].reverse().find((x) => kinds.includes(x.kind)) : undefined;
  if (!f) throw new NoSubject(who, kinds);
  return f;
}
