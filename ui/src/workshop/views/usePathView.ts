// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Travel and Stretch views' figures for one path (GET /views/travel):
// a saved travel by its id, or a definition not saved (the Travel paths
// page's moved path). Read-only. The answer shown is the one for the path
// and the site generation asked: a request overtaken by another path or a
// reload is aborted, and its answer never shown.

import { useEffect, useState } from 'react';
import { apiURL, pageAPIBase } from '../../api/base.ts';
import type { PathView } from '../../api/types.gen.ts';

/** What a view asks for: a saved travel, or a definition. */
export type PathAsk = { path: string } | { def: Record<string, unknown> };

/** askKey is the query for an ask, which also names it. */
export function askKey(ask: PathAsk | null): string | null {
  if (!ask) return null;
  return 'path' in ask ? `path=${encodeURIComponent(ask.path)}` : `def=${encodeURIComponent(JSON.stringify(ask.def))}`;
}

/** shownPath is the answer for the ask and the generation shown, or null. */
export function shownPath(got: { key: string; pv: PathView } | null, key: string | null, gen: number): PathView | null {
  return got && key !== null && got.key === key && got.pv.gen === gen ? got.pv : null;
}

/** usePathView reads a path's figures; null until the answer for this ask and generation is in, and on a refusal (error says why). */
export function usePathView(ask: PathAsk | null, gen: number): { pv: PathView | null; error: string | null } {
  const key = askKey(ask);
  const [got, setGot] = useState<{ key: string; pv: PathView } | null>(null);
  const [error, setError] = useState<{ key: string; text: string } | null>(null);
  useEffect(() => {
    if (key === null) return undefined;
    const stop = new AbortController();
    void fetch(apiURL(pageAPIBase(document), `views/travel?${key}&gen=${gen}`), { signal: stop.signal })
      .then(async (r) => {
        if (stop.signal.aborted) return;
        if (r.ok) {
          const pv = (await r.json()) as PathView;
          if (!stop.signal.aborted) setGot({ key, pv });
          return;
        }
        const body = (await r.json().catch(() => null)) as { error?: { text?: string } } | null;
        if (!stop.signal.aborted && r.status !== 409) setError({ key, text: body?.error?.text ?? 'Glowstack could not read that path.' });
      })
      .catch(() => undefined);
    return () => stop.abort();
  }, [key, gen]);
  return { pv: shownPath(got, key, gen), error: error && error.key === key ? error.text : null };
}
