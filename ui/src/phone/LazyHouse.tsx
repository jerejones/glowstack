// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The picture of the house, loaded after the first paint (plan 3.4, "Lazy
// loading": the phone's first load is the shell and Tonight). Its place on
// the screen is held meanwhile by the gray outline at the picture's
// height, so nothing moves when it arrives; the renderer itself (three.js)
// loads later still, behind the same outline (HouseStage.tsx).

import { Suspense } from 'react';
import type { HouseStageProps } from '../app/HouseStage.tsx';
import { HouseLoading, Waiting } from '../app/Shape.tsx';
import { later } from '../app/later.ts';

// Preloaded once the page is idle (phone/later.ts); a load that fails leaves the gray outline in its place.
const Stage = later(() => import('../app/HouseStage.tsx').then((m) => m.HouseStage), (p: HouseStageProps) => <HouseLoading desk={p.shell === 'desktop'} />);

export function LazyHouse(props: HouseStageProps) {
  return (
    <Suspense
      fallback={
        <>
          <Waiting />
          <HouseLoading desk={props.shell === 'desktop'} />
        </>
      }
    >
      <Stage {...props} />
    </Suspense>
  );
}
