// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// This screen's moves of each path as they go to the server, kept outside
// the components that send them (WP16 review 2, R2-M1). A path deleted on
// another screen unmounts its handle and its sender while a move may still
// be on its way, or ends queued behind it; their answers come after. So
// each move sent is counted here by the path it moves until it is
// answered, and the last that was not kept (refused, or not confirmed) is
// remembered, with its reason, until this screen ends the path's draft
// (Save as a new path, Discard) or shows the path again. Travel paths'
// Gone panel reads it: it waits for every outstanding answer before Save
// as a new path, and says which move was not kept and that only the last
// accepted one can be recovered. It marks nothing on the server and
// changes no version or sequence: the server's draft is what it accepted.

import type { Outcome } from '../../api/commands.ts';

/** A path's moves as this screen knows them: how many are unanswered, and the last not kept, in words. */
export interface PathMoves {
  out: number;
  /** The last move not kept: why ("Drift isn't a saved travel…"), and whether the server refused it or it could not be confirmed. */
  lost: { why: string; refused: boolean } | null;
}

const NONE: PathMoves = { out: 0, lost: null };

export interface MovesStore {
  /** A move of path is sent: count it until its answer (outcome) settles. */
  sent(path: string, outcome: Promise<Outcome>): void;
  /** This screen ended the path's draft, or shows it again: forget what was lost. */
  forget(path: string): void;
  get(path: string): PathMoves;
  subscribe(fn: () => void): () => void;
}

/** createMoves makes a store (one for the page: moves below; a test's own). */
export function createMoves(): MovesStore {
  const by = new Map<string, PathMoves>();
  const listeners = new Set<() => void>();
  const set = (path: string, m: PathMoves) => {
    if (m.out === 0 && !m.lost) by.delete(path);
    else by.set(path, m);
    for (const fn of [...listeners]) fn();
  };
  const get = (path: string) => by.get(path) ?? NONE;
  return {
    sent(path, outcome) {
      set(path, { ...get(path), out: get(path).out + 1 });
      void outcome.then(
        (o) => {
          const was = get(path);
          // A later move kept after one refused replaces it: the draft then holds the later one.
          const lost = o.kind === 'done' ? (o.reply.skipped ? was.lost : null) : o.kind === 'refused' ? { why: [o.text, o.fix].filter(Boolean).join(' '), refused: true } : { why: o.kind === 'restarted' ? 'Glowstack restarted.' : 'We couldn’t confirm it reached Glowstack.', refused: false };
          set(path, { out: Math.max(0, was.out - 1), lost });
        },
        () => set(path, { ...get(path), out: Math.max(0, get(path).out - 1) }),
      );
    },
    forget(path) {
      set(path, { ...get(path), lost: null });
    },
    get,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/** The page's moves: one for every Travel paths page this screen shows. */
export const pathMoves = createMoves();

/**
 * goneWords are what Gone says of this screen's move of a deleted path: while a move is unanswered, that it waits;
 * a move not kept, which and why, and that only the last one accepted (if any) can be recovered; else that the move
 * kept is the last this screen made that Glowstack accepted.
 */
export function goneWords(m: PathMoves, kept: boolean): string {
  if (m.out > 0) return `Waiting for the answer to this screen’s last ${m.out === 1 ? 'move' : `${m.out} moves`} of it before it can be saved.`;
  if (m.lost) {
    const what = m.lost.refused ? 'This screen’s last move of it was not kept' : 'This screen’s last move of it may not have been kept';
    return kept
      ? `${what}: ${m.lost.why} Only the last move Glowstack accepted is kept here; Save as a new path keeps that one.`
      : `${what}: ${m.lost.why} No move of it was kept, so there is nothing to save.`;
  }
  return 'The last move of it this screen made that Glowstack accepted is kept here, and changes no light. Save it as a new path, or discard it.';
}
