// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The stack beside the column on a wide screen: every look on the house by
// place, and what the house shows. Its own chunk, loaded only on a wide
// screen. A click on a row opens that look's screen in the column (through
// a try-on first where this device tries changes first; a row being tried
// on, the try-on), on a place its screen, on a dark place its light path;
// the column does the work, so the stack keeps nothing of its own but the
// column under the pointer. The house's Undo and Redo sit above it.

import { useCallback, useMemo, useState } from 'react';
import { useTopic } from '../api/useTopic.ts';
import { useDevice } from '../app/device.ts';
import { HouseSteps } from '../app/HouseSteps.tsx';
import { Link } from '../app/Link.tsx';
import { pathTo } from '../app/routes.ts';
import { navigate, useLocation } from '../app/router.ts';
import { useShownTryOn } from '../app/saving.ts';
import { useNow } from '../app/useNow.ts';
import { useSite } from '../app/useSite.ts';
import { Stack } from './stack/Stack.tsx';
import { model as stackModel, type Row } from './stack/stack.ts';
import styles from './Shell.module.css';

export default function Desk() {
  const site = useSite();
  const strips = useTopic('strips');
  const house = useTopic('house');
  const shown = useShownTryOn() ?? null;
  const now = useNow(10_000);
  const loc = useLocation();
  const [hot, setHot] = useState<number | null>(null);
  const { tryFirst } = useDevice();
  const model = useMemo(
    () => (site && house ? stackModel({ site, strips: strips?.strips, house: house.looks ?? [], tryon: shown, now }) : null),
    [site, strips, house, shown, now],
  );
  const chosen = loc.parts[0] === 'look' ? (loc.parts[1] ?? null) : null;
  const onChoose = useCallback(
    (r: Row) => {
      if (r.id === null || r.edit) navigate(pathTo('try'));
      else navigate(tryFirst ? pathTo('try', {}, { edit: r.id }) : pathTo('look', { look: r.id }));
    },
    [tryFirst],
  );
  const onHot = useCallback((col: number | null) => setHot(col), []);
  const onPlace = useCallback((place: string) => navigate(pathTo('place', { place })), []);
  const onWhy = useCallback((place: string) => navigate(pathTo('why-place', { place })), []);
  const dimmersButton = useCallback(
    (words: string, spoken: string) => (
      <Link to={pathTo('dimmers')} aria-label={spoken}>
        {words}
      </Link>
    ),
    [],
  );
  if (!model) return null;
  return (
    <aside className={styles.desk} aria-label="Every look on the house">
      <HouseSteps buttons className={styles.steps} />
      <Stack
        model={model}
        chosen={chosen}
        onChoose={onChoose}
        hot={hot}
        onHot={onHot}
        onPlace={onPlace}
        dimmersButton={dimmersButton}
        onWhy={onWhy}
      />
    </aside>
  );
}
