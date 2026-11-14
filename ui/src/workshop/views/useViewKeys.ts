// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The keys of the house in a view (W2b): the dispatcher of a view's page,
// reading the studio's one table (studio/keys.ts, its 'view' row). It acts
// only while the keyboard is on a view's house; everywhere else a key is
// the focused control's. Nothing it does changes the lights: the arrows
// walk the strips (the strip the keyboard is on counts as pointed at),
// Enter keeps it, Escape lets go and then ends the walk, Ctrl and an arrow
// hand the plain arrow to the picture to turn it.

import { useEffect, useRef, useLayoutEffect } from 'react';
import type { StageAPI } from '../../app/HouseStage.tsx';
import { keyFor } from '../../studio/keys.ts';
import { factsOf, keyOf, passOn } from '../../studio/useKeys.ts';
import { whereOf } from '../../studio/keys.ts';
import { directionOf, step } from '../../studio/walk.ts';

export interface ViewKeys {
  walking: boolean;
  chosen: boolean;
  /** The picture the keyboard is on. */
  stage: (canvas: HTMLCanvasElement) => StageAPI | null;
  walk: (strip: number | null) => void;
  keep: () => void;
  letGo: () => void;
  endWalk: () => void;
}

export function useViewKeys(keys: ViewKeys): void {
  const ref = useRef(keys);
  useLayoutEffect(() => {
    ref.current = keys;
  });
  const at = useRef<number | null>(null);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented || passOn.has(e)) return;
      const el = document.activeElement;
      if (!(el instanceof HTMLCanvasElement) || whereOf(factsOf(el)) !== 'view') return;
      const key = keyOf(e);
      if (!key) return;
      const k = ref.current;
      if (!k.walking) at.current = null;
      const a = keyFor(key, 'view', { waiting: false, canPutOn: false, pending: false, sub: false, chosen: k.chosen, holding: false, walking: k.walking, place: false });
      if (a === 'native') return;
      e.preventDefault();
      e.stopPropagation();
      if (a === 'walk') {
        const dir = directionOf(e.key);
        const pts = k.stage(el)?.stripPoints();
        if (!dir || !pts) return;
        at.current = step(at.current, dir, pts.points, pts.middle);
        k.walk(at.current);
      } else if (a === 'keep') k.keep();
      else if (a === 'unchoose') k.letGo();
      else if (a === 'endWalk') {
        at.current = null;
        k.endWalk();
      } else if (a === 'turn') {
        const own = new KeyboardEvent('keydown', { key: e.key, code: e.code, bubbles: true, cancelable: true });
        passOn.add(own);
        el.dispatchEvent(own);
      }
    };
    window.addEventListener('keydown', down, true);
    return () => window.removeEventListener('keydown', down, true);
  }, []);
}
