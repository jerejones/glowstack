// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// For diagnostics and the end-to-end tests: the house on screen, read only
// (window.glowstack.house(), main.tsx). It says what the renderer counted
// and what it draws; nothing here changes the house or sends anything.

import type { HouseStats } from '../house/house.ts';
import type { KeyEntry, StripLook } from '../house/states.ts';

export interface FrameNote {
  seq: number;
  /** The frame's time, Unix seconds (the server's clock). */
  time: number;
}

export interface HouseDiag {
  /** What the house shows: the picture, the list instead (no WebGL, no positions, a failure), or still loading. */
  state: 'loading' | 'drawn' | 'fallback';
  /** It is a Workshop view (W2a): it draws its answer, never a frame. */
  view: boolean;
  why: string | null;
  stats(): HouseStats | null;
  /** How many lights the picture marks chosen and pointed at (house.ts's marked). */
  marked(): { chosen: number; highlight: number } | null;
  /** Each drawn strip's middle on the canvas (the stage's stripPoints). */
  stripPoints(): { strip: number; x: number; y: number }[];
  looks(): readonly StripLook[];
  key(): readonly KeyEntry[];
  /** The newest frames given to the house, oldest first (at most 128). */
  frames(): readonly FrameNote[];
  /** The newest taps and holds the house reported, oldest first (at most 32). */
  picks(): readonly { strip: number | null; pixel: number; hold: boolean }[];
  /** What is drawn behind the lights: the scene model, a plan laid flat, or nothing yet. */
  scene(): 'model' | 'plan' | 'none' | null;
  colorAt(pixel: number): [number, number, number] | null;
  /** Where lights are on the canvas, in CSS pixels from its top left. */
  project(points: readonly [number, number, number][]): { x: number; y: number; visible: boolean }[];
  pick(x: number, y: number): { strip: number | null; pixel: number } | null;
  /**
   * Gives the picture a home view as a screen's `home` prop would (HS2), through the same effect, for the reads of it:
   * no screen gives one yet. undefined: the prop's own again.
   */
  home(home: [number, number, number, number, number, number] | 'lights' | null | undefined): void;
  /** Says what the screen draws over the picture as a screen's `covered` prop would (HS3), for its reads. undefined: the prop's own. */
  covered(covered: { top?: number; right?: number; bottom?: number; left?: number } | null | undefined): void;
  /** Whether a person has moved the view from its start (Reset view shows then). */
  moved(): boolean;
  /** The start view as fitted (house.ts's view()): its home as JSON, its revision, the revision drawn, the size fitted at. */
  fitted(): { home: string; covered: string; rev: number; drawn: number; size: [number, number] } | null;
  /** Where the placed lights are, meters with Z up: every one, or an even sample of at most `most`. */
  lights(most?: number): [number, number, number][];
}

// Every picture of the house mounted now, oldest first: a desk's view draws two (review 1, S4).
const all: HouseDiag[] = [];

/** addHouseDiag registers a mounted picture; the function it returns takes it off. */
export function addHouseDiag(d: HouseDiag): () => void {
  all.push(d);
  return () => {
    const i = all.indexOf(d);
    if (i >= 0) all.splice(i, 1);
  };
}

/** houseDiag is the newest picture mounted, or null. */
export function houseDiag(): HouseDiag | null {
  return all.at(-1) ?? null;
}

/** houseDiags is every picture mounted now. */
export function houseDiags(): readonly HouseDiag[] {
  return all.slice();
}

let travelDeletesReader: () => number = () => 0;

/** registerTravelDeletes lets the lazy Workshop Travel Paths module supply window.glowstack.travelDeletes(). */
export function registerTravelDeletes(fn: () => number): void {
  travelDeletesReader = fn;
}

/** travelDeletes is how many travel deletes have decided where the page goes after their answer. */
export function travelDeletes(): number {
  return travelDeletesReader();
}
