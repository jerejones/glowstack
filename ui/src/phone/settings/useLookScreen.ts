// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What every settings screen of a look that is on reads: the look and its
// edit (useLookEdit), the site document (its pattern's schema, palettes,
// travels), the look's lights per meter (the renderer's, from the house), the look under it, and how its
// See-through reads (the house topic's answer, from the engine: E2).

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { forgetSite, loadSite } from '../../api/site.ts';
import { store } from '../../api/store.ts';
import type { Pattern, Setting, Site } from '../../api/types.gen.ts';
import { useTopic } from '../../api/useTopic.ts';
import type { Reading } from '../../kit/seeThrough.ts';
import { useSubjectOf } from '../../kit/subject.ts';
import { useLookEdit, type LookEdit } from './useLookEdit.ts';

export interface LookScreen extends LookEdit {
  site: Site | null;
  /** The site document could not be read: what to say; retry asks again. */
  siteFailed: string | null;
  retry: () => void;
  pattern: Pattern | undefined;
  /** The pattern's settings, then every look's. */
  schema: Setting[];
  /** Lights per meter, as the renderer converts them for this look (1 / its pitch); null while unknown. */
  perMeter: number | null;
  /** The name of the look under it on the house, or null. */
  underneath: string | null;
  reading: (prefix: string) => Reading;
}

/** The site document for a settings screen: read once, read again when the config's generation moves past it, and Try again. */
export function useSiteDoc(): { site: Site | null; siteFailed: string | null; retry: () => void } {
  const [site, setSite] = useState<Site | null>(null);
  const [siteFailed, setSiteFailed] = useState<string | null>(null);
  const [asks, setAsks] = useState(0);
  // The config generation the state describes: a reload past the document held fetches it again.
  const gen = useSyncExternalStore(store.subscribe, () => store.getSnapshot().gen);
  useEffect(() => {
    let live = true;
    setSiteFailed(null);
    loadSite().then(
      (s) => live && setSite(s),
      (e: unknown) => live && setSiteFailed(e instanceof Error ? e.message : 'It could not be fetched.'),
    );
    return () => {
      live = false;
    };
  }, [asks]);
  useEffect(() => {
    if (site && gen > 0 && site.gen !== gen) {
      forgetSite();
      setAsks((n) => n + 1);
    }
  }, [site, gen]);
  const retry = useCallback(() => {
    forgetSite();
    setAsks((n) => n + 1);
  }, []);
  return { site, siteFailed, retry };
}

/** useLookScreen is a settings screen's view of the look open here (its subject, decision 31). */
export function useLookScreen(): LookScreen {
  const { id } = useSubjectOf(['look'], 'useLookScreen');
  const edit = useLookEdit();
  const house = useTopic('house');
  const { site, siteFailed, retry } = useSiteDoc();
  const look = edit.look;
  const pattern = site?.patterns?.find((p) => p.id === look?.pattern);
  const schema = useMemo(() => [...(pattern?.settings ?? []), ...(site?.common_settings ?? [])], [pattern, site]);
  // One conversion, the engine's: the pitch the renderer gives this look's lengths in lights (WP5.8).
  const perMeter = look?.pitch ? 1 / look.pitch : null;
  const looks = house?.looks ?? [];
  const at = looks.findIndex((l) => l.id === id);
  const underneath = at >= 0 ? (looks[at + 1]?.name ?? null) : null;
  const gaps = look?.see_through?.gaps ?? null;
  const reading = (prefix: string): Reading => ({ leavesGaps: prefix === '' ? gaps : null, replaceBelowFull: 'over' });
  return { ...edit, site, siteFailed, retry, pattern, schema, perMeter, underneath, reading };
}
