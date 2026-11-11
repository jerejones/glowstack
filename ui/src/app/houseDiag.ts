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
  /** The probed light's color in this frame (probe()), or null. */
  probe: [number, number, number] | null;
}

export interface HouseDiag {
  /** What the house shows: the picture, the list instead (no WebGL, no positions, a failure), or still loading. */
  state: 'loading' | 'drawn' | 'fallback';
  why: string | null;
  stats(): HouseStats | null;
  looks(): readonly StripLook[];
  key(): readonly KeyEntry[];
  /** The newest frames given to the house, oldest first (at most 128). */
  frames(): readonly FrameNote[];
  /** The newest taps and holds the house reported, oldest first (at most 32). */
  picks(): readonly { strip: number | null; pixel: number; hold: boolean }[];
  /** What is drawn behind the lights: the scene model, a plan laid flat, or nothing yet. */
  scene(): 'model' | 'plan' | 'none' | null;
  colorAt(pixel: number): [number, number, number] | null;
  /** probe notes one light's color in every frame from now on (null: none). */
  probe(pixel: number | null): void;
  /** Where lights are on the canvas, in CSS pixels from its top left. */
  project(points: readonly [number, number, number][]): { x: number; y: number; visible: boolean }[];
  pick(x: number, y: number): { strip: number | null; pixel: number } | null;
}

let current: HouseDiag | null = null;

export function setHouseDiag(d: HouseDiag | null): void {
  current = d;
}

export function houseDiag(): HouseDiag | null {
  return current;
}
