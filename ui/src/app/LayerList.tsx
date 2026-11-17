// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The house model's drawing layers as switches (FX8): one row a layer, its
// name in words (layers.ts, layerLabel) and its state in words beside the
// switch ("Shown", "Hidden"); then, only while something differs from how
// the site config marks them, one row that puts every layer back. The
// desk's "Show" menu on the studio's picture (ShowLayers.tsx) and This
// phone draw this same list. A switch changes this device's pictures at
// once and nothing else: nothing is sent.

import { useRef } from 'react';
import { Button } from '../kit/Button.tsx';
import { Switch } from '../kit/Switch.tsx';
import { changeChoice, choose, differs, isShown, layerLabel, NOT_WIRED, useChoice, type ModelLayer } from './layers.ts';
import styles from './LayerList.module.css';
import { cx } from '../styles/cx.ts';

export const LAYER_WORDS = {
  title: 'Show on the picture',
  /** The desk menu's title: what it changes, and where (only this device's pictures; the lights never). */
  deskTitle: 'Show on this device',
  asSite: 'Show as the site has it',
  states: ['Hidden', 'Shown'] as const,
  /** The runs not wired yet (the key's "Not wired yet"), one more switch after the layers (FX13). */
  notWired: 'Runs not wired yet',
};

export function LayerList({ site, layers, className }: { site: string; layers: readonly ModelLayer[]; className?: string | undefined }) {
  const choice = useChoice(site);
  const list = useRef<HTMLUListElement>(null);
  const changed = differs(layers, choice);
  return (
    <div className={cx(styles.list, className)} data-layer-list>
      <ul ref={list} className={styles.rows}>
        {[...layers, NOT_WIRED].map((l) => {
          const on = isShown(l, choice);
          return (
            <li key={l.name} className={styles.row} data-layer={l.name} data-shown={on}>
              <Switch label={l === NOT_WIRED ? LAYER_WORDS.notWired : layerLabel(l.name, l.kind)} on={on} words={LAYER_WORDS.states} onChange={(next) => changeChoice(site, (c) => choose(layers, c, l.name, next))} />
            </li>
          );
        })}
      </ul>
      {changed && (
        <Button
          tone="quiet"
          size="sm"
          className={styles.reset}
          onPress={() => {
            changeChoice(site, () => ({}));
            // The row goes with what it put back: the keyboard stays in the list, on its first switch.
            list.current?.querySelector<HTMLElement>('[role="switch"]')?.focus();
          }}
        >
          {LAYER_WORDS.asSite}
        </Button>
      )}
    </div>
  );
}
