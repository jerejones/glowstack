// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// One meaning, one mark (WR24). The dot-cross-dot (stripgap) is the design's
// mark for a light that is out, and it means only that. A gap between two
// strips (the length Calibrate measures) and strips with no controller yet
// each have a mark of their own in the same family. The screens name the mark
// by its meaning here, never by a shape. Pure, so the screens' tested modules
// can use it; kit/Icon.tsx draws the shapes.

export type MarkIcon = 'stripgap' | 'gap' | 'unwired';

export const MARKS = {
  /** A light that is out: the strip, and a cross where a light is dark. The design's own mark. */
  lightOut: { icon: 'stripgap', word: 'A light that is out' },
  /** A gap between two strips: two strips' ends, each closed by a bar, facing an empty space. */
  gap: { icon: 'gap', word: 'A gap between strips' },
  /** Strips with no controller yet: a strip whose lead ends in a plug with nothing to go in. */
  noController: { icon: 'unwired', word: 'No controller yet' },
} as const satisfies Record<string, { icon: MarkIcon; word: string }>;
