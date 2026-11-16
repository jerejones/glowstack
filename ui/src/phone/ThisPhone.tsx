// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// This phone (/device): this device's own settings, kit rows with
// switches and a text field (app/device.ts and app/layers.ts keep them):
//
//   Owner tools on this phone   the Workshop's tab in the tab bar (on for
//                               a new phone; ?tools=off turns it off)
//   This screen's name          what other screens call this one
//   Try changes on screen first a look's arrow on Tonight tries it on here
//                               first, instead of changing it live
//   Show on the picture         the house model's drawing layers this
//                               device draws (FX8; the desk's "Show"
//                               menu's list), where the site has a model
//
// None of them changes the lights, so none waits for the connection; a
// name set while the server is away is sent with the next session. This
// screen is reachable from the foot of Tonight whether or not the
// Workshop's tab is shown.

import { useState, useSyncExternalStore } from 'react';
import { useTopic } from '../api/useTopic.ts';
import { store } from '../api/store.ts';
import { MAX_NAME, renameScreen, setDevice, tryFirstSays, useDevice } from '../app/device.ts';
import { Heading } from '../app/Screens.tsx';
import { LayerList, LAYER_WORDS } from '../app/LayerList.tsx';
import { siteKey } from '../app/layers.ts';
import { useSite } from '../app/useSite.ts';
import { Button } from '../kit/Button.tsx';
import { Switch } from '../kit/Switch.tsx';
import { TextField } from '../kit/TextField.tsx';
import styles from './ThisPhone.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

const SAY = {
  title: 'This phone',
  lead: 'Settings for this phone only. None of them changes the lights.',
  tools: 'Owner tools on this phone',
  toolsSays: 'The Workshop: the house’s health, calibration and the views. Off, this phone shows Tonight and Looks only.',
  name: 'This screen’s name',
  nameSays: (label: string | null) => (label ? `Other screens see this one as ${label}.` : 'Other screens see this one by the name you give it here.'),
  nameNone: 'With no name, other screens call it by its kind and a number.',
  save: 'Save the name',
  saved: 'Saved.',
  savedLater: 'Saved on this phone. Other screens see it once Glowstack answers again.',
  tooLong: `A name is at most ${MAX_NAME} characters.`,
  tryFirst: 'Try changes on screen first',
};

export function ThisPhone() {
  const settings = useDevice();
  const presence = useTopic('presence');
  // This screen's public name for itself (the store's), to find its label among the screens connected.
  const me = useSyncExternalStore(store.subscribe, () => store.getSnapshot().screen);
  const label = presence?.screens?.find((s) => s.screen === me)?.label ?? null;
  const [name, setName] = useState(settings.name);
  const [said, setSaid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const site = useSite();
  const [layerSite] = useState(siteKey);
  const layers = site?.scene.kind === 'model' ? (site.scene.layers ?? []) : [];
  const save = () => {
    if (name.trim().length > MAX_NAME) {
      setError(SAY.tooLong);
      return;
    }
    setError(null);
    setSaid(null);
    setBusy(true);
    void renameScreen(name).then((now) => {
      setBusy(false);
      setSaid(now ? SAY.saved : SAY.savedLater);
    });
  };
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
        <form
          className={styles.name}
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <TextField label={SAY.name} showLabel value={name} error={error} onChange={(v) => { setName(v); setSaid(null); }} />
          <Button tone="gray" size="md" submit busy={busy}>
            {SAY.save}
          </Button>
        </form>
        <p className={cx(text.m, styles.says)} role="status">
          {said ?? SAY.nameSays(label)} {!settings.name && !said && SAY.nameNone}
        </p>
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
