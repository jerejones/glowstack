// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Who else is here (D3c), in the top bar between Undo and the last
// button: a quiet button, "2 screens · Home Assistant" (its icon and a
// count under 1024 px, its words then its spoken name), that opens a list
// of the screens connected and the other hands that changed something in
// the last ten minutes (who.ts words the presence topic). It changes
// nothing, so it is never disabled.

import { useState, useSyncExternalStore } from 'react';
import { Dialog, DialogTrigger, Popover } from 'react-aria-components';
import { store } from '../api/store.ts';
import { useTopic } from '../api/useTopic.ts';
import { GateRegion } from '../app/LightsGate.tsx';
import { Button } from '../kit/Button.tsx';
import { ago, whoOf } from './who.ts';
import styles from './WhoElse.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

const SAY = {
  screens: 'Screens here now',
  others: 'Changed something in the last ten minutes',
  none: 'Nobody else, in the last ten minutes.',
  thisScreen: 'this screen',
  title: 'Who else is here',
};

export function WhoElse() {
  const presence = useTopic('presence');
  const mine = useSyncExternalStore(store.subscribe, () => store.getSnapshot().screen);
  const w = whoOf(presence, mine);
  // When it was opened: the list's "4 min ago" is as of then.
  const [now, setNow] = useState(() => Date.now());
  return (
    <DialogTrigger onOpenChange={(open) => open && setNow(Date.now())}>
      <Button tone="quiet" size="sm" icon="screens" label={w.label} className={styles.button}>
        <span className={styles.words}>{w.line}</span>
        <span className={styles.count} aria-hidden="true">
          {w.count}
        </span>
      </Button>
      <Popover placement="bottom end" offset={8} className={cx(styles.popover)} data-popover data-who-popover>
        <Dialog aria-labelledby="who-title" className={cx(styles.dialog)}>
          <GateRegion>
            <h2 id="who-title" className={cx(text.h, styles.title)}>
              {SAY.title}
            </h2>
            <h3 className={cx(text.cap, styles.head)}>{SAY.screens}</h3>
            <ul className={styles.list}>
              {w.screens.map((s) => (
                <li key={s.name} className={cx(text.b, styles.item)}>
                  {s.name}
                  {s.mine && <span className={cx(text.m, styles.mine)}> · {SAY.thisScreen}</span>}
                </li>
              ))}
            </ul>
            <h3 className={cx(text.cap, styles.head)}>{SAY.others}</h3>
            {w.others.length === 0 ? (
              <p className={cx(text.b, styles.none)}>{SAY.none}</p>
            ) : (
              <ul className={styles.list}>
                {w.others.map((o) => (
                  <li key={o.name} className={cx(text.b, styles.item)}>
                    {o.name}
                    <span className={cx(text.m, styles.mine)}> · {ago(o.at, now)}</span>
                  </li>
                ))}
              </ul>
            )}
          </GateRegion>
        </Dialog>
      </Popover>
    </DialogTrigger>
  );
}
