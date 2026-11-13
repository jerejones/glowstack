// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A try-on's look, playing, as a strip under the cool line of its settings
// screens (WP7 review 2, S2): these screens cover the try-on's house, so the
// result is drawn on them, from the frames this screen's own feed already
// gets (the try-on, flagged this screen's only), at the sentence's lights
// (strip.ts). Nothing is asked of the server that the try-on's house does
// not ask.

import { useEffect, useState } from 'react';
import { feed } from '../../api/feed.ts';
import { Ribbon, type RGB } from '../../kit/Ribbon.tsx';
import { stripOf } from './strip.ts';
import styles from './Frame.module.css';

/** How many dots the strip has, and how often it is drawn again. */
const DOTS = 48;
const FPS = 10;

export function TryStrip({ spans }: { spans: readonly (readonly [number, number])[] }) {
  const [colors, setColors] = useState<RGB[]>([]);
  const key = JSON.stringify(spans);
  useEffect(() => {
    const at = JSON.parse(key) as [number, number][];
    return feed.want(FPS, (frame, watching) => setColors(stripOf(frame.rgb, watching.ranges ?? [], at, DOTS)), 'mine');
  }, [key]);
  return (
    <div className={styles.strip} data-try-strip={colors.length}>
      <Ribbon colors={colors.length ? colors : [[0, 0, 0]]} height={30} fill />
    </div>
  );
}
