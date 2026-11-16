// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The desk's "Show" menu on the studio's picture (FX8): a small button on
// the picture's own bottom left corner (HouseStage places it), opening
// the model's layers as switches (LayerList.tsx) beside it, its foot on
// the button's, so it has the picture's height to open into. It is a
// popover with a dialog in it, as Who else is here is (studio/WhoElse.tsx):
// Tab and Shift Tab move in it, Escape or a press outside closes it and
// the keyboard goes back to the button, and it is the studio keys' 'menu'
// (role="dialog"): every key there is its own.

import { Button, Dialog, DialogTrigger, Popover } from 'react-aria-components';
import { GateRegion } from './LightsGate.tsx';
import { LayerList, LAYER_WORDS } from './LayerList.tsx';
import type { ModelLayer } from './layers.ts';
import styles from './ShowLayers.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export function ShowLayers({ site, layers }: { site: string; layers: readonly ModelLayer[] }) {
  return (
    <DialogTrigger>
      <Button className={cx(text.m, styles.button)} aria-label={LAYER_WORDS.title} data-show-layers>
        Show
      </Button>
      <Popover placement="end bottom" offset={6} shouldFlip className={cx(styles.popover)} data-popover data-layers-popover>
        <Dialog aria-labelledby="show-layers-title" className={cx(styles.dialog)}>
          <GateRegion>
            <h2 id="show-layers-title" className={cx(text.h, styles.title)}>
              {LAYER_WORDS.deskTitle}
            </h2>
            <LayerList site={site} layers={layers} />
          </GateRegion>
        </Dialog>
      </Popover>
    </DialogTrigger>
  );
}
