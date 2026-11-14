// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a Wiring screen reads: the site, the health topic (what each
// controller is doing), the looks on the house (a strip's "Showing now"),
// the controllers in the list's order, each strip's corners (calibration), and their colors as the renderer
// takes them (read from the tokens, decision F1b.2).

import { useMemo } from 'react';
import { useTopic, useWorkshopTopic } from '../../api/useTopic.ts';
import { useSite } from '../../app/useSite.ts';
import { parseColor } from '../../styles/color.ts';
import { useHealth } from '../useHealth.ts';
import { controllersOf, WIRE_COLORS } from './wiring.ts';

/** wireColors reads --wire-1 to --wire-10 from the page, 0 to 255 each. */
export function wireColors(el: Element = document.documentElement): [number, number, number][] {
  const style = getComputedStyle(el);
  return Array.from({ length: WIRE_COLORS }, (_, i) => {
    const c = parseColor(style.getPropertyValue(`--wire-${i + 1}`));
    return c ? [c.r, c.g, c.b] : [200, 200, 200];
  });
}

export function useWiring() {
  const site = useSite();
  const { health, now } = useHealth();
  const looks = useTopic('house')?.looks ?? [];
  const controllers = useMemo(() => (site ? controllersOf(site, health) : []), [site, health]);
  const colors = useMemo(() => wireColors(), []);
  // A strip's corners, for its card (the calibration topic, watched while a view is open).
  const progress = useWorkshopTopic('calibration')?.session.strips ?? null;
  return { site, health, now, looks, controllers, colors, progress };
}
