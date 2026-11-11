// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What every settings screen of a look that is on reads: the look and its
// edit (useLookEdit), the site document (its pattern's schema, palettes,
// travels), the look's lights per meter, the look under it, and how its
// See-through reads (the house topic's answer, from the engine: E2).

import { useEffect, useMemo, useState } from 'react';
import { loadSite } from '../../api/site.ts';
import type { Pattern, Setting, Site } from '../../api/types.gen.ts';
import { useTopic } from '../../api/useTopic.ts';
import type { Reading } from '../../kit/seeThrough.ts';
import { perMeter as perMeterOf } from './perMeter.ts';
import { useLookEdit, type LookEdit } from './useLookEdit.ts';

export interface LookScreen extends LookEdit {
  site: Site | null;
  pattern: Pattern | undefined;
  /** The pattern's settings, then every look's. */
  schema: Setting[];
  perMeter: number;
  /** The name of the look under it on the house, or null. */
  underneath: string | null;
  reading: (prefix: string) => Reading;
}

export function useLookScreen(id: string): LookScreen {
  const edit = useLookEdit(id);
  const house = useTopic('house');
  const [site, setSite] = useState<Site | null>(null);
  useEffect(() => {
    let live = true;
    loadSite().then((s) => live && setSite(s), () => undefined);
    return () => {
      live = false;
    };
  }, []);
  const look = edit.look;
  const pattern = site?.patterns?.find((p) => p.id === look?.pattern);
  const schema = useMemo(() => [...(pattern?.settings ?? []), ...(site?.common_settings ?? [])], [pattern, site]);
  const perMeter = useMemo(() => perMeterOf(site?.strips ?? [], look?.place.spans ?? []), [site, look?.place.spans]);
  const looks = house?.looks ?? [];
  const at = looks.findIndex((l) => l.id === id);
  const underneath = at >= 0 ? (looks[at + 1]?.name ?? null) : null;
  const gaps = look?.see_through?.gaps ?? null;
  const reading = (prefix: string): Reading => ({ leavesGaps: prefix === '' ? gaps : null, replaceBelowFull: 'over' });
  return { ...edit, site, pattern, schema, perMeter, underneath, reading };
}
