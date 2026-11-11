// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The site document for a screen (api/site.ts), fetched again after a reload.

import { useEffect, useState } from 'react';
import { loadSite } from '../api/site.ts';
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
