// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Other hands (slice P4b): when someone else changes a look or a dimmer,
// its card pulses once and carries a tag, "{Source} · just now", for one
// minute. This screen's own changes are the ones whose by.screen is its
// own public name; they get neither. A change names ids that may already
// have changed again or gone: the screen finds its card by id and does
// nothing when there is none. Pure, so node --test runs it
// (others.test.ts).

import type { Change } from '../api/types.gen.ts';

/** How long the tag stays. */
export const TAG_MS = 60_000;

/** What a change by someone else marks: a look's card, or a dimmer's row ("" is the whole house). */
export interface Mark {
  kind: 'look' | 'dimmer';
  id: string;
  /** Who: "Home Assistant", "Command line", "Phone 3". */
  label: string;
  /** When it was seen here (ms), so the tag ends a minute later. */
  at: number;
}

const LOOKS = new Set(['change', 'put_on', 'put_back']);

/** marks are what the changes by others mark, in order. */
export function marks(changes: readonly Change[], myScreen: string, now: number): Mark[] {
  const out: Mark[] = [];
  for (const c of changes) {
    if (c.by.kind === 'screen' && c.by.screen === myScreen) continue;
    const kind = c.what === 'dimmer' ? 'dimmer' : LOOKS.has(c.what) ? 'look' : null;
    if (!kind) continue;
    // A change to the whole house's dimmer names no zone: its id is "".
    const ids = kind === 'dimmer' && (c.ids ?? []).length === 0 ? [''] : (c.ids ?? []);
    for (const id of ids) out.push({ kind, id, label: c.by.label || c.by.screen || 'Someone', at: now });
  }
  return out;
}

/** tagText is the tag's words. */
export function tagText(m: Pick<Mark, 'label'>): string {
  return `${m.label} · just now`;
}

/** live keeps the newest mark per thing that is still under a minute old. */
export function live(all: readonly Mark[], now: number): Map<string, Mark> {
  const out = new Map<string, Mark>();
  for (const m of all) if (now - m.at < TAG_MS) out.set(`${m.kind}:${m.id}`, m);
  return out;
}

/**
 * held is the mark a card or a row shows as its tag: the newest (mark) when
 * no control on the screen is being dragged; while one is, the one shown
 * before (was) stays and a new one waits, so nothing moves under the thumb.
 */
export function held(was: Mark | null, mark: Mark | null, touching: boolean): Mark | null {
  return touching ? was : mark;
}

/** tagOf is the words of the tag for the mark shown, or none once its minute is up. */
export function tagOf(shown: Mark | null, now: number): string | null {
  return shown && now - shown.at < TAG_MS ? shown.label : null;
}
