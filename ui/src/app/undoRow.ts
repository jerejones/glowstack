// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Whether a screen mounts the phone's Undo row (app/UndoButton.tsx, layout
// "row"), which is loaded only once it is wanted (Tonight is the first load).

import { useLayoutEffect, useRef } from 'react';
import { useUndo } from '../api/client.ts';
import { useMine } from '../api/mine.ts';

/** rowWanted says whether the row has anything to say now: a step to undo, a restart that took them, or a redo offered. */
export function rowWanted(undo: { text: string | null; restarted: boolean }, redo: string | null | undefined): boolean {
  return Boolean(undo.text || undo.restarted || redo);
}

/**
 * useUndoRow is whether a screen mounts the row: from the first moment it has
 * something to say (rowWanted), then for as long as the screen is there, so
 * the row itself says "Undone: …" after the last undo and offers Redo after
 * it (FX1b review 1, M4: the card unmounted the row once no undo was left,
 * losing both). A screen opened, or reloaded, with a redo offered and no undo
 * mounts it too. The latch is kept from the commit (decision 34), never
 * written in a render.
 */
export function useUndoRow(): boolean {
  const undo = useUndo();
  const redo = useMine()?.redo_label;
  const seen = useRef(false);
  const wanted = seen.current || rowWanted(undo, redo);
  useLayoutEffect(() => {
    if (wanted) seen.current = true;
  });
  return wanted;
}
