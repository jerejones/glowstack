// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Travel and Stretch views' figures for one path (GET /overlays/travel,
// made a PathView by pathViewOf): a saved travel by its id, or a definition
// not saved (the Travel paths page's moved path). Read-only. The answer
// shown is the one for the path and the site generation asked: a request overtaken by another path or a
// reload is aborted, and its answer never shown.

import { useEffect, useMemo, useState } from 'react';
import { apiURL, pageAPIBase } from '../../api/base.ts';
import type { PathView, Site } from '../../api/model.ts';
import type { TravelValues } from '../../api/types.gen.ts';
import { pathViewOf } from './path.ts';

/** What a view asks for: a saved travel, or a definition. */
export type PathAsk = { path: string } | { def: Record<string, unknown> };

/** askKey is the query for an ask, which also names it. */
export function askKey(ask: PathAsk | null): string | null {
  if (!ask) return null;
  return 'path' in ask ? `travel=${encodeURIComponent(ask.path)}` : `def=${encodeURIComponent(JSON.stringify(ask.def))}`;
}

/** READ_MS bounds a read of a path's figures: one not answered by then is said to have failed, with a retry (review 1, S7). */
export const READ_MS = 15_000;

/**
 * usePathView reads a path's figures; null until the answer for this ask
 * and the site generation shown is in. A refusal, a read that fails or one
 * not answered within READ_MS is an error, said with retry, which reads it
 * again; an answer clears it (review 1, S7).
 */
export function usePathView(ask: PathAsk | null, site: Site | null): { pv: PathView | null; error: string | null; retry: () => void } {
  const key = askKey(ask);
  const gen = site?.gen ?? 0;
  const travel = ask && 'path' in ask ? ask.path : '';
  const draft = ask && 'def' in ask ? JSON.stringify(ask.def) : null;
  const [got, setGot] = useState<{ key: string; gen: number; tv: TravelValues } | null>(null);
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
    void fetch(apiURL(pageAPIBase(document), `overlays/travel?${key}`), { signal: stop.signal })
      .then(async (r) => {
        if (r.ok) {
          const body = (await r.json()) as { gen: number; data: TravelValues };
          if (stop.signal.aborted) return;
          setGot({ key, gen: body.gen, tv: body.data });
          setError(null);
          return;
        }
        const body = (await r.json().catch(() => null)) as { error?: string } | null;
        failed(body?.error ?? 'Glowstack could not read that path.');
      })
      .catch(() => failed(late ? 'Glowstack did not answer the read of that path.' : 'Glowstack could not be reached to read that path.'))
      .finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [key, gen, tries]);
  const pv = useMemo(() => {
    if (!site || !got || got.key !== key || got.gen !== gen) return null;
    const def = draft !== null ? JSON.parse(draft) : (site.travels?.find((t) => t.id === travel)?.def ?? {});
    return pathViewOf(gen, travel, def, got.tv, site);
  }, [site, got, key, gen, travel, draft]);
  return { pv, error: error && error.key === key ? error.text : null, retry: () => setTries((n) => n + 1) };
}
