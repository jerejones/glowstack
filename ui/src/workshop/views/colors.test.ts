// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The controllers' colors (W2a: "six or more controllers told apart with
// color vision simulated"): every pair of --wire-* tokens at least 8 apart
// in OKLab ×100 (2 is just noticeable) in normal vision and as protan,
// deutan and tritan vision see them (Machado, Oliveira and Fernandes 2009,
// severity 1), the floor the design sets for its view scales. Grayscale is
// not asked of the colors: the number on each badge, row and card carries
// it.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rootTokens, parseColor } from '../../../tools/tokens.ts';
import { WIRE_COLORS } from './wiring.ts';

const SIM: Record<string, number[][]> = {
  normal: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};

const lin = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

function oklab([r, g, b]: number[]): number[] {
  const l = Math.cbrt(0.4122214708 * r! + 0.5363325363 * g! + 0.0514459929 * b!);
  const m = Math.cbrt(0.2119034982 * r! + 0.6806995451 * g! + 0.1073969566 * b!);
  const s = Math.cbrt(0.0883024619 * r! + 0.2817188376 * g! + 0.6299787005 * b!);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

/** seen is a color as a kind of vision sees it, in OKLab. */
function seen(css: string, kind: string): number[] {
  const c = parseColor(css)!;
  const v = [lin(c.r), lin(c.g), lin(c.b)];
  return oklab(SIM[kind]!.map((row) => Math.min(1, Math.max(0, row[0]! * v[0]! + row[1]! * v[1]! + row[2]! * v[2]!))));
}

test('the controllers\' colors are at least 8 apart in every kind of vision', () => {
  const tokens = rootTokens(readFileSync(join(import.meta.dirname, '../../styles/tokens.css'), 'utf8'));
  const colors = Array.from({ length: WIRE_COLORS }, (_, i) => tokens.get(`--wire-${i + 1}`));
  assert.ok(colors.every(Boolean), 'one token for each color');
  let least = Infinity;
  let where = '';
  for (const kind of Object.keys(SIM)) {
    for (let i = 0; i < colors.length; i++) {
      for (let j = i + 1; j < colors.length; j++) {
        const d = 100 * Math.hypot(...seen(colors[i]!, kind).map((x, k) => x - seen(colors[j]!, kind)[k]!));
        if (d < least) [least, where] = [d, `${kind}: --wire-${i + 1} and --wire-${j + 1}`];
      }
    }
  }
  assert.ok(least >= 8, `the closest pair is ${least.toFixed(1)} apart (${where})`);
});
