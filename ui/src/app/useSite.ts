// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The site document for a screen (api/site.ts), fetched again after a reload.

import { useEffect, useRef, useState } from 'react';
import { GenChanged, loadSite } from '../api/site.ts';
import type { Site } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';

/** useSite is the site document, once it has come; null until then. */
export function useSite(): Site | null {
  const gen = useTopic('server')?.gen;
  const [site, setSite] = useState<Site | null>(null);
  useEffect(() => {
    let live = true;
    loadSite(gen).then((s) => live && setSite(s), () => undefined);
    return () => {
      live = false;
    };
  }, [gen]);
  return site;
}

/** What a screen that must say so knows of its site document (WP18c review 1, M3): it, and its latest request's fate. */
export interface SiteLoad {
  /** The newest document drawn, or null until one has come. */
  site: Site | null;
  /** The server's generation now (its topic's), which the document lags while a request is on the way. */
  gen: number | undefined;
  /** Why the latest request failed, or null: on the way, or answered. */
  failed: string | null;
  /** Asks again, replacing the latest request, failed or never answered. */
  retry: () => void;
}

/**
 * useSiteLoad is useSite with the request's fate, for a screen that waits on the document (Places): a failure is
 * said, not swallowed, and retry replaces the request, failed or stuck, with a new one. Only the latest request's
 * answer or failure is taken: an older one's changes nothing. A 409 (the server reloaded past the generation asked
 * for) is no failure: the topic's newer generation asks again.
 */
export function useSiteLoad(): SiteLoad {
  const gen = useTopic('server')?.gen;
  const [site, setSite] = useState<Site | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const asked = useRef(0);
  useEffect(() => {
    let live = true;
    const fresh = attempt !== asked.current;
    asked.current = attempt;
    setFailed(null);
    loadSite(gen, undefined, fresh).then(
      (s) => live && setSite(s),
      (err: unknown) => {
        if (live && !(err instanceof GenChanged)) setFailed(err instanceof Error ? err.message : String(err));
      },
    );
    return () => {
      live = false;
    };
  }, [gen, attempt]);
  return { site, gen, failed, retry: () => setAttempt((a) => a + 1) };
}
