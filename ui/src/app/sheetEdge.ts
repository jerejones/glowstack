// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Where a sheet's top edge may stand over the screen under it (phone/ClearRows.tsx). Pure, so node --test runs it.

/** The gap kept between a sheet's top edge and the rows it covers or clears. */
export const EDGE_GAP = 8;

/**
 * sheetEdge says how a sheet's panel must change so its top edge never cuts the Undo and Redo rows behind it (FX1c,
 * PT31): nothing when it covers them already (its top at or above theirs, less the gap) or clears them (at or below
 * their bottom, plus the gap); else it grows to cover them, if it can grow that far (`growable`: how far its top may
 * still rise), or else it is held short to clear them. `top` is where its top stands with nothing added, in the
 * window's px; `rows`, the rows' top and bottom, or null with none showing.
 */
export function sheetEdge(m: { top: number; growable: number; rows: { top: number; bottom: number } | null; gap?: number }): { grow: number } | { shrink: number } | null {
  const gap = m.gap ?? EDGE_GAP;
  if (!m.rows) return null;
  if (m.top <= m.rows.top - gap || m.top >= m.rows.bottom + gap) return null;
  const grow = Math.ceil(m.top - (m.rows.top - gap));
  if (grow <= m.growable) return { grow };
  return { shrink: Math.ceil(m.rows.bottom + gap - m.top) };
}
