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

/** READ_MS bounds a read of a path's figures: one not answered by then is said to have failed, with a retry (review 1, S7). */
export const READ_MS = 15_000;

/**
 * usePathView reads a path's figures; null until the answer for this ask
 * and generation is in. A refusal, a read that fails or one not answered
 * within READ_MS is an error, said with retry, which reads it again; an
 * answer clears it (review 1, S7). A 409 (the site changed under the read)
 * is no error: the new generation's read follows.
 */
export function usePathView(ask: PathAsk | null, gen: number): { pv: PathView | null; error: string | null; retry: () => void } {
  const key = askKey(ask);
  const [got, setGot] = useState<{ key: string; pv: PathView } | null>(null);
  const [error, setError] = useState<{ key: string; text: string } | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (key === null) return undefined;
    const stop = new AbortController();
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      stop.abort();
    }, READ_MS);
    const failed = (text: string) => {
      if (late || !stop.signal.aborted) setError({ key, text });
    };
    void fetch(apiURL(pageAPIBase(document), `views/travel?${key}&gen=${gen}`), { signal: stop.signal })
      .then(async (r) => {
        if (r.ok) {
          const pv = (await r.json()) as PathView;
          if (stop.signal.aborted) return;
          setGot({ key, pv });
          setError(null);
          return;
        }
        const body = (await r.json().catch(() => null)) as { error?: { text?: string } } | null;
        if (r.status !== 409) failed(body?.error?.text ?? 'Glowstack could not read that path.');
      })
      .catch(() => failed(late ? 'Glowstack did not answer the read of that path.' : 'Glowstack could not be reached to read that path.'))
      .finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [key, gen, tries]);
  return { pv: shownPath(got, key, gen), error: error && error.key === key ? error.text : null, retry: () => setTries((n) => n + 1) };
}
