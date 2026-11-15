// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Who else is here (D3c; the design's top bar, "2 screens · Home
// Assistant"): the screens connected, by their public names, and the other
// hands that changed something in the last ten minutes, latest first. The
// server says both (the presence topic: no timers, not Glowstack itself);
// this only words it. Pure, so node --test runs it (who.test.ts).

import type { Presence } from '../api/types.gen.ts';

export interface Who {
  /** The button's words: "2 screens · Home Assistant", or "Only this screen". */
  line: string;
  /** Its count, for the narrow top bar: the screens and the other hands. */
  count: number;
  /**
   * Its spoken name, which says it whole: it begins with the words shown (line) and holds the count the narrow top bar
   * shows in their place, so the name contains what is seen in every state (WCAG 2.5.3; the Workshop's review, WS49),
   * then who else is here, each by name.
   */
  label: string;
  /** The list it opens: each screen (this one marked), then each other hand, latest first, with when. */
  screens: { name: string; mine: boolean }[];
  others: { name: string; at: string }[];
}

/** whoOf words the presence topic for the screen whose public name is mine. */
export function whoOf(p: Pick<Presence, 'screens' | 'others'> | undefined, mine: string): Who {
  const screens = (p?.screens ?? []).map((s) => ({ name: s.label || s.screen, mine: s.screen === mine }));
  // The latest change of each hand, latest first.
  const seen = new Map<string, string>();
  for (const a of [...(p?.others ?? [])].sort((x, y) => Date.parse(y.at) - Date.parse(x.at))) {
    const name = a.by.label || a.by.screen || 'Someone';
    if (!seen.has(name)) seen.set(name, a.at);
  }
  const others = [...seen].map(([name, at]) => ({ name, at }));
  const n = screens.length;
  const parts = [n > 1 || (n === 1 && !screens[0]?.mine) ? `${n} ${n === 1 ? 'screen' : 'screens'}` : null, ...others.slice(0, 1).map((o) => o.name), others.length > 1 ? `+${others.length - 1}` : null].filter((x): x is string => x !== null);
  const line = parts.length === 0 ? 'Only this screen' : parts.join(' · ').replace(' · +', ' +');
  const count = Math.max(0, n - 1) + others.length;
  const spoken = [n > 0 ? `${n} ${n === 1 ? 'screen' : 'screens'}` : null, ...others.map((o) => o.name)].filter(Boolean).join(', ');
  const counted = `${line} (${count} ${count === 1 ? 'other' : 'others'})`;
  return { line, count, label: count === 0 ? counted : `${counted}. Who else is here: ${spoken}`, screens, others };
}

/** ago says how long ago a change was, from now: "just now", "4 min ago". */
export function ago(at: string, now: number): string {
  const min = Math.floor((now - Date.parse(at)) / 60000);
  return !(min >= 1) ? 'just now' : `${min} min ago`;
}
