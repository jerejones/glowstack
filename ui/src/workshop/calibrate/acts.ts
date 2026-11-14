// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What Calibrate's presses send (W3a, W3b, W8). Each is a completed press
// (tools/senders.ts's COMPLETED_ACTIONS), named for the point its screen
// showed: the point is the screen's subject (decision 31; <Subject
// kind="cal" id={pointKey(…)}>), so another point is another instance, and
// every press names it in `expect` (decision 19), so a press that reaches
// the server after another screen has moved the session on does nothing
// and the screen shows where it is. The one press that lights anything
// is Start. What each sends, what it lights and what puts the house back
// is in the report and docs/architecture.md (WP17).

import { act } from '../../api/client.ts';
import type { Sent } from '../../api/commands.ts';
import type { Target } from '../../api/types.gen.ts';
import { useSubjectOf } from '../../kit/subject.ts';

/** From: where a point was opened from, so the session returns there afterwards. */
export type From = 'walk' | 'corner' | 'progress';

/** pointKey is a point (and where it was opened from) as a subject's id: another point is another instance. */
export function pointKey(t: Target | null | undefined, from: From = 'walk'): string {
  if (!t) return 'none';
  return [t.kind, t.run ?? '', t.node ?? '', t.end ?? '', t.from ?? '', t.to ?? '', from].join('|');
}

/** targetOf reads a point back from its key; null for none. */
export function targetOf(key: string): { target: Target; from: From } | null {
  const [kind, run, node, end, a, b, from] = key.split('|');
  if (!kind || kind === 'none') return null;
  const t: Target = { kind };
  if (run) t.run = run;
  if (node) t.node = node;
  if (end) t.end = end;
  if (a) t.from = a;
  if (b) t.to = b;
  return { target: t, from: from === 'corner' || from === 'progress' ? from : 'walk' };
}

/**
 * useCalActs are the presses on one point: the screen's subject. Each names
 * the point (and, for a confirm, the light shown) as what its screen
 * showed; the server refuses one that no longer holds, doing nothing.
 */
export function useCalActs() {
  const sub = useSubjectOf(['cal'], 'useCalActs');
  const point = targetOf(sub.id);
  const target = point?.target;
  const from = point?.from ?? 'walk';
  return {
    /** The warm Start: the one press that lights anything (the ruler on this point), from a screen that showed the session idle. */
    start: (): Sent => act('cal.start', { ...(target ? { target } : {}), from, expect: { idle: true } }),
    /** "It's on the corner" / "It's the last light": saves the light the mark was shown on. */
    confirm: (light: number): Sent => act('cal.confirm', { expect: { ...(target ? { target } : {}), light } }),
    /** "That's the gap": saves the length typed, between the two points the session names. */
    confirmGap: (meters: number): Sent => act('cal.confirm', { length: `${Math.round(meters * 10000) / 10000} m`, between: 'points', expect: { ...(target ? { target } : {}) } }),
    /** Skip, "Something is in the way", an end's "No change", a gap's Skip: records nothing. */
    skip: (): Sent => act('cal.skip', { expect: { ...(target ? { target } : {}) } }),
    /** "That light is out" (or, works, "That light works after all"): the light shown. */
    out: (works: boolean, light: number): Sent => act('cal.out', { works, expect: { ...(target ? { target } : {}), light } }),
    /** "The whole strip is dark": records nothing; the walk leaves the strip for now. */
    dark: (): Sent => act('cal.dark', { expect: { ...(target ? { target } : {}) } }),
    /** "Strip ends early": the ruler moves to this strip's far end, opened from this corner. */
    endsEarly: (end: string): Sent => act('cal.aim', { target: { kind: 'end', run: target?.run ?? '', end }, from: 'corner', expect: { ...(target ? { target } : {}), lighting: true } }),
    /** "Use the config's … again": the measurement of this point taken back (a step Undo takes back). */
    restore: (): Sent => act('cal.restore', { ...(target ? { target } : {}), expect: { ...(target ? { target } : {}) } }),
    /** Inside "measure all again", Back takes back the last corner held. */
    back: (): Sent => act('cal.back', { expect: { ...(target ? { target } : {}) } }),
    /** A point tapped in progress by strip while lighting: the ruler moves there. */
    aim: (): Sent => act('cal.aim', { target: target ?? { kind: 'none' }, from, expect: { lighting: true } }),
    /** "Measure all N again" on this point's strip: aims at its first corner and lights nothing that was not lit. */
    pass: (): Sent => act('cal.pass', { run: target?.run ?? '', expect: {} }),
  };
}

/** useSessionActs are the presses on the session as a whole, which name no point. */
export function useSessionActs() {
  return {
    /** The X while lighting, and "Stop calibrating": nothing is lit; nothing measured is lost. */
    stop: (): Sent => act('cal.stop', {}),
    /** "Keep going" in the last minute. */
    keep: (): Sent => act('cal.keep', {}),
    /** Undo of the session's last step, whoever made it: names the step shown (decision 19). */
    undo: (step: number): Sent => act('cal.undo', { expect: { step } }),
    /** Wall photo mode on a scope, or its scope changed (each lights blocks; Off puts the strips back). */
    photo: (scope: 'strip' | 'zone' | 'everything', run: string, zone: string): Sent => act('cal.photo', { scope, run, zone, expect: { lighting: true } }),
    /** "Turn the blocks off". */
    photoOff: (): Sent => act('cal.photo', { off: true }),
  };
}
