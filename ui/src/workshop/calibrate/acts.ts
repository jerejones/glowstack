// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What Calibrate's presses send (W3a, W3b, W8). Each is a completed press,
// named for the point its screen
// showed: <Point id={pointKey(…)}> opens it, keyed so another point is
// another instance, and every press names it in `expect` (decision 19), so a press that reaches
// the server after another screen has moved the session on does nothing
// and the screen shows where it is. A press that changes a measurement or
// the walk also names the session's revision shown (`rev`; review 1, M4):
// two screens pressing on the same view, the second is refused. Stop, Keep
// going and Turn the blocks off name nothing: each means "now, whatever is
// shown" and does nothing when there is nothing to stop, renew or turn off;
// a photo scope names that the screen showed Calibrate lighting, its
// brightness the scope shown; Undo the step shown. The one press that lights anything
// is Start. What each sends, what it lights and what puts the house back
// is in the report and docs/architecture.md (WP17).

import { act } from '../../api/client.ts';
import type { Sent } from '../../api/http.ts';
import type { Target } from '../../api/model.ts';
import { createContext, createElement, Fragment, useContext, type ReactNode } from 'react';

/** From: where a point was opened from, so the session returns there afterwards; strip, along a strip from progress by strip (FX3b, WS5). */
export type From = 'walk' | 'corner' | 'progress' | 'strip';

/** OpenedFrom is what a Start names it was opened from (cal.start's own field: no command's form changes). */
export type OpenedFrom = Exclude<From, 'strip'>;

/** fromOf reads a session's origin as a From; the old API's none is the walk. */
export function fromOf(origin: string | undefined): From {
  return origin === 'corner' || origin === 'progress' || origin === 'strip' ? origin : 'walk';
}

/** pointKey is a point (and where it was opened from) as one string: another point is another instance. */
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
  return { target: t, from: fromOf(from) };
}

const PointId = createContext<string | null>(null);

/** Point opens one point (its pointKey) for the presses under it: keyed, so another point is another instance. */
export function Point({ id, children }: { id: string; children: ReactNode }) {
  return createElement(PointId.Provider, { value: id }, createElement(Fragment, { key: id }, children));
}

/** usePointKey is the open point's key; it throws outside a Point. */
export function usePointKey(): string {
  const id = useContext(PointId);
  if (id === null) throw new Error('no calibrate point open here: wrap the screen in <Point id={pointKey(…)}>');
  return id;
}

/**
 * useCalActs are the presses on one point: the open Point's. Each names
 * the point (and, for a confirm, the light shown) as what its screen
 * showed; the server refuses one that no longer holds, doing nothing.
 */
export function useCalActs() {
  // The point's key (pointKey), carried as it is: the server reads it (calibrate.PointOf).
  const id = usePointKey();
  return {
    /** The warm Start: the one press that lights anything (the ruler on this point), naming the idle view it was pressed on (its revision; review 2, M1): after any Start, Stop or lease in between it is refused. */
    start: (from: OpenedFrom, rev: number): Sent => act('cal.start', { point: id, from, expect: { idle: true, rev } }),
    /** "It's on the corner" / "It's the last light": saves the light the mark was shown on. */
    confirm: (light: number, rev: number): Sent => act('cal.confirm', { expect: { point: id, light, rev } }),
    /** "That's the gap": saves the length on the screen, between the two points the session names. */
    confirmGap: (meters: number, rev: number): Sent => act('cal.confirm', { length: `${Math.round(meters * 10000) / 10000} m`, between: 'points', expect: { point: id, rev } }),
    /** Skip, "Something is in the way", an end's "No change", a gap's Skip: records nothing. */
    skip: (rev: number): Sent => act('cal.skip', { expect: { point: id, rev } }),
    /** "That light is out" (or, works, "That light works after all"): the light shown. */
    out: (works: boolean, light: number, rev: number): Sent => act('cal.out', { works, expect: { point: id, light, rev } }),
    /** "The whole strip is dark": records nothing; the walk leaves the strip for now. */
    dark: (rev: number): Sent => act('cal.dark', { expect: { point: id, rev } }),
    /** "Strip ends early": the ruler moves to this point's strip's far end, opened from this corner. */
    endsEarly: (end: string): Sent => act('cal.aim', { target: { kind: 'end' }, point: id, end, from: 'corner', expect: { point: id, lighting: true } }),
    /** "Use the config's … again": the measurement of this point taken back (a step Calibrate's Undo takes back). */
    restore: (rev: number): Sent => act('cal.restore', { point: id, expect: { point: id, rev } }),
    /** Inside "measure all again", Back takes back the last corner held. */
    back: (rev: number): Sent => act('cal.back', { expect: { point: id, rev } }),
    /** A point tapped in progress by strip while lighting: the ruler moves there. */
    aim: (): Sent => act('cal.aim', { target: { kind: 'none' }, point: id, from: 'progress', expect: { lighting: true } }),
    /** "Measure all N again" on this point's strip: aims at its first corner and lights nothing that was not lit. */
    pass: (rev: number): Sent => act('cal.pass', { point: id, expect: { rev } }),
  };
}

/** useSessionActs are the presses on the session as a whole, which name no point. */
export function useSessionActs() {
  return {
    /** The X while lighting, and "Stop calibrating": its lights go off; nothing measured is lost. */
    stop: (): Sent => act('cal.stop', {}),
    /** "Keep going" in the last minute. */
    keep: (): Sent => act('cal.keep', {}),
    /** Wall photo mode on a scope, or its scope changed (each lights blocks; Off puts the strips back). */
    photo: (scope: 'strip' | 'zone' | 'everything', run: string, zone: string): Sent => act('cal.photo', { scope, run, zone, expect: { lighting: true } }),
    /** "Turn the blocks off". */
    photoOff: (): Sent => act('cal.photo', { off: true }),
  };
}
