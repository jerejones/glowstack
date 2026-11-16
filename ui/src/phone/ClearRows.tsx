// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A sheet's content, kept so the sheet's top edge never cuts the Undo and Redo rows of the screen under it (FX1c,
// PT31): the sheet grows to cover them, or is held short to clear them (app/sheetEdge.ts). Outside the kit's Sheet,
// around what each phone sheet holds.

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { sheetEdge } from '../app/sheetEdge.ts';
import { FailSurface } from '../app/Failed.tsx';
import { vars } from '../styles/vars.ts';
import styles from './ClearRows.module.css';

type Edge = { grow: number } | { shrink: number; content: number } | null;

export function ClearRows({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState<Edge>(null);
  // What is applied now, so each measure starts from the sheet as it would be with nothing added.
  const applied = useRef({ grow: 0, shrink: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    const panel = el?.closest('dialog')?.firstElementChild;
    if (!el || !(panel instanceof HTMLElement) || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      // The panel stands at the window's foot: its top is the window less its height, wherever its slide is.
      const height = panel.offsetHeight - applied.current.grow + applied.current.shrink;
      const most = parseFloat(getComputedStyle(panel).maxHeight) || window.innerHeight;
      const shown = [...document.querySelectorAll('[data-undo]')].filter((r) => !panel.contains(r)).map((r) => r.getBoundingClientRect()).filter((r) => r.height > 0);
      const rows = shown.length ? { top: Math.min(...shown.map((r) => r.top)), bottom: Math.max(...shown.map((r) => r.bottom)) } : null;
      const found = sheetEdge({ top: window.innerHeight - height, growable: most - height, rows });
      // What this measure was made against (data-edge-at): a reader takes "settled" only while these still stand, so a
      // window resized but not yet measured is never read as done.
      el.dataset.edgeAt = `${window.innerHeight}|${rows ? `${Math.round(rows.top)}|${Math.round(rows.bottom)}` : '-'}`;
      // Held short: what it holds at its own height (scrollHeight, whatever it is held to), less the shrink.
      const next: Edge = found && 'shrink' in found ? { ...found, content: el.scrollHeight } : found;
      const was = applied.current;
      applied.current = { grow: next && 'grow' in next ? next.grow : 0, shrink: next && 'shrink' in next ? next.shrink : 0 };
      setEdge((had) => (JSON.stringify(had) === JSON.stringify(next) ? had : next));
      // Whether the edge is done (FX1c, review 1, M2): "settled" once a measure of the sheet as it stands changes
      // nothing; a change is confirmed by a measure of the layout it makes. A reader waits for the state.
      const changed = was.grow !== applied.current.grow || was.shrink !== applied.current.shrink;
      el.dataset.edge = changed ? 'fitting' : 'settled';
      if (changed) {
        cancelAnimationFrame(confirm);
        confirm = requestAnimationFrame(() => measure());
      }
    };
    let confirm = 0;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    // The rows watched, and those that come or go after the sheet (WP21): Tonight's row comes once its topic has a step
    // and its lazy part has loaded, which on a slow phone is after the sheet is drawn. A row that comes is watched and
    // measured against, so the edge is never left as measured with no rows.
    const watched = new Set<Element>();
    const track = () => {
      let moved = false;
      for (const r of document.querySelectorAll('[data-undo]')) {
        if (!watched.has(r)) {
          watched.add(r);
          watch.observe(r);
          moved = true;
        }
      }
      for (const r of watched) {
        if (!r.isConnected) {
          watched.delete(r);
          watch.unobserve(r);
          moved = true;
        }
      }
      return moved;
    };
    track();
    const arrivals = new MutationObserver(() => {
      if (track()) measure();
    });
    arrivals.observe(document.body, { childList: true, subtree: true });
    // A taller or shorter window moves the sheet's top (and its 88% cap) without resizing anything watched.
    window.addEventListener('resize', measure);
    measure();
    return () => {
      cancelAnimationFrame(confirm);
      arrivals.disconnect();
      watch.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);
  const grow = edge && 'grow' in edge ? edge.grow : 0;
  const held = edge && 'shrink' in edge ? Math.max(0, edge.content - edge.shrink) : null;
  return (
    <div ref={ref} data-clear-rows className={held !== null ? styles.held : styles.clear} style={vars({ '--grow': `${grow}px`, '--held': held !== null ? `${held}px` : 'none' })}>
      {/* A sheet is its own surface for what did not take: said in its own dock, inside the sheet (FX1c, review 1, M3). */}
      <FailSurface sheet>{children}</FailSurface>
    </div>
  );
}
