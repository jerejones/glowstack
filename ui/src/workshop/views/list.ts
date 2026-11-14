// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A view's list on the phone (slices W2a, W5b; p-view-list): rows inside
// rows, one open at each level. Opening a row closes the rows beside it
// and whatever was open inside them; tapping an open row closes it and
// what is inside it. The halo on the house is around the strips of the
// innermost open row (W5b, S9): a strip's own row puts it on that strip
// alone, and closing it gives the halo back to the row above. A tap on a
// strip on the house opens every row above its own, then its row, so the
// halo ends on that strip. Pure (list.test.ts).

/** A row of a view's list: its id, the strips it stands for, and the rows inside it. */
export interface ListRow {
  id: string;
  strips: readonly number[];
  rows?: readonly ListRow[];
  /** A strip's own row (or a row that is one strip): its card opens under it. */
  strip?: number;
}

/** What is open: one row id per level, outermost first. */
export type Open = readonly string[];

/** toggle opens a row at a level (closing those beside it and inside them), or closes it when it is open. */
export function toggle(open: Open, level: number, id: string): Open {
  if (open[level] === id) return open.slice(0, level);
  return [...open.slice(0, level), id];
}

/** rowsAt are the rows open along the path, outermost first, as far as the path is still in the list. */
export function openRows(rows: readonly ListRow[], open: Open): ListRow[] {
  const out: ListRow[] = [];
  let level: readonly ListRow[] = rows;
  for (const id of open) {
    const r = level.find((x) => x.id === id);
    if (!r) break;
    out.push(r);
    level = r.rows ?? [];
  }
  return out;
}

/** halo is the strips of the innermost open row, or none. */
export function halo(rows: readonly ListRow[], open: Open): readonly number[] {
  const path = openRows(rows, open);
  return path.length === 0 ? [] : path[path.length - 1]!.strips;
}

/** pathTo is the open path that ends on a strip's own row, the first such in the list's order, or null when it has none. */
export function pathTo(rows: readonly ListRow[], strip: number): string[] | null {
  for (const r of rows) {
    if (r.strip === strip && !(r.rows && r.rows.length)) return [r.id];
    if (r.rows && r.strips.includes(strip)) {
      const inner = pathTo(r.rows, strip);
      if (inner) return [r.id, ...inner];
    }
  }
  return null;
}

/** startOpen is what is open when nothing is asked: the one outer row, when there is only one. */
export function startOpen(rows: readonly ListRow[]): Open {
  return rows.length === 1 && rows[0]!.rows ? [rows[0]!.id] : [];
}
