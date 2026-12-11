// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// This device (/device): this device's own settings, kit rows with
// switches and a text field (app/device.ts and app/layers.ts keep them):
//
//   Owner tools on this device   the Workshop's tab in the tab bar (on for
//                               a new phone; ?tools=off turns it off)
//   Try changes on screen first a look's arrow on Tonight tries it on here
//                               first, instead of changing it live
//   Show on the picture         the house model's drawing layers this
//                               device draws (FX8; the desk's "Show"
//                               menu's list), where the site has a model
//
// None of them changes the lights, so none waits for the connection. This
// screen is reachable from the foot of Tonight whether or not the
// Workshop's tab is shown.

import { useState } from 'react';
import { setDevice, tryFirstSays, useDevice } from '../app/device.ts';
import { Heading } from '../app/Screens.tsx';
import { LayerList, LAYER_WORDS } from '../app/LayerList.tsx';
import { siteKey } from '../app/layers.ts';
import { useSite } from '../app/useSite.ts';
import { Switch } from '../kit/Switch.tsx';
import styles from './ThisPhone.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

const SAY = {
  title: 'This device',
  lead: 'Settings for this device only. None of them changes the lights.',
  tools: 'Owner tools on this device',
  toolsSays: 'The Workshop: the house’s health, calibration and the views. Off, this device shows Tonight and Looks only.',
  tryFirst: 'Try changes on screen first',
};

export function ThisPhone() {
  const settings = useDevice();
  const site = useSite();
  const [layerSite] = useState(siteKey);
  const layers = site?.scene.kind === 'model' ? (site.scene.layers ?? []) : [];
  return (
    <div className={styles.screen}>
      <header className={styles.head}>
        <Heading className={text.d1}>{SAY.title}</Heading>
        <p className={cx(text.b, styles.lead)}>{SAY.lead}</p>
      </header>
      <section className={styles.row}>
        <Switch label={SAY.tools} on={settings.tools} onChange={(on) => setDevice({ tools: on })} />
        <p className={cx(text.m, styles.says)}>{SAY.toolsSays}</p>
      </section>
      <section className={styles.row}>
        <Switch label={SAY.tryFirst} on={settings.tryFirst} onChange={(on) => setDevice({ tryFirst: on })} />
        <p className={cx(text.m, styles.says)}>{tryFirstSays(settings.tryFirst)}</p>
      </section>
      {layers.length > 0 && (
        <section className={styles.row} aria-labelledby="this-phone-layers" data-this-phone-layers>
          <h2 id="this-phone-layers" className={cx(text.h, styles.rowTitle)}>
            {LAYER_WORDS.title}
          </h2>
          <LayerList site={layerSite} layers={layers} />
        </section>
      )}
    </div>
  );
}
