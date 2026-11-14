// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The trail of a show inside a show: the shows around the one in the
// editor, outermost first, each with the key of the cue it was opened
// from, since one show can be a cue of another twice (decision 32, item
// 4). It is in the address (`?in=a:c3,b:c9`), so a link, a reload and Back
// keep it; opening a show inside the show and backing out are navigation
// and send nothing. Pure, so node --test runs it.

/** One step of the trail: a show around this one, and its cue this one was opened from. */
export interface Step {
  show: string;
  cue: string;
}

/** parseTrail reads the address's `in`: steps joined by commas, each `show:cue` (an old form with no cue keeps an empty key). */
export function parseTrail(s: string | undefined): Step[] {
  if (!s) return [];
  return s
    .split(',')
    .filter(Boolean)
    .map((part) => {
      const i = part.lastIndexOf(':');
      // A colon at the start is the creation slot's own (":new", show/route.ts), not a cue's.
      return i <= 0 ? { show: part, cue: '' } : { show: part.slice(0, i), cue: part.slice(i + 1) };
    })
    .filter((st) => st.show !== '');
}

/** formatTrail writes steps for the address; none is "". */
export function formatTrail(steps: readonly Step[]): string {
  return steps.map((st) => (st.cue ? `${st.show}:${st.cue}` : st.show)).join(',');
}

/** inside is the trail of the show a cue opens: this trail and this show, at that cue. */
export function inside(steps: readonly Step[], show: string, cue: string): Step[] {
  return [...steps, { show, cue }];
}

/** outOf is where Back out goes: the show directly around, with the trail around it; null at the top. */
export function outOf(steps: readonly Step[]): { show: string; steps: Step[] } | null {
  const last = steps.at(-1);
  return last ? { show: last.show, steps: steps.slice(0, -1) } : null;
}

/** opened is the show the editor was opened for: the outermost, or this one when there is no trail. */
export function opened(steps: readonly Step[], here: string): string {
  return steps[0]?.show ?? here;
}
