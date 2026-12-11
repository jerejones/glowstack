// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The app: the one shell (pages/Shell.tsx), on every screen, and the route
// that has none, the dashboard card.

import { lazy, Suspense } from 'react';
import { RouterProvider } from 'react-aria-components';
import { Shell } from '../pages/Shell.tsx';
import { hrefFor, navigate, useLocation, type Location } from './router.ts';
import { match } from './routes.ts';
import { GateRegion, LightsGate } from './LightsGate.tsx';
import { SiteBack } from './SiteWait.tsx';
import { pageKey, pageTitle, usePage, useScreenChange } from './Screens.tsx';
import { Shape } from './Shape.tsx';
import { useShell } from './useShell.ts';
import styles from './App.module.css';

// The dashboard card (pages/DashCard.tsx): no house, so no three.js; it loads apart from the first load.
const DashCard = lazy(() => import('../pages/DashCard.tsx').then((m) => ({ default: m.DashCard })));

/** A route with no shell: the dashboard card. */
function Bare({ loc }: { loc: Location }) {
  const page = usePage(loc);
  useScreenChange(pageKey(page, loc), pageTitle(page), loc);
  return (
    <GateRegion>
      <main className={styles.card}>
        <Suspense fallback={<Shape kind="card" />}>
          <DashCard />
        </Suspense>
      </main>
    </GateRegion>
  );
}

export function App() {
  const loc = useLocation();
  const shell = useShell();
  return (
    <RouterProvider navigate={(to) => navigate(to)} useHref={hrefFor}>
      {/* Around everything a route draws, so nothing that can change the lights is outside it. */}
      <LightsGate shell={shell}>{match(loc.parts)?.route.bare ? <Bare loc={loc} /> : <Shell loc={loc} />}</LightsGate>
      {/* The site document come back after a screen said it was slow or failed (HS review 1, M2): said, not shown. */}
      <SiteBack />
    </RouterProvider>
  );
}
