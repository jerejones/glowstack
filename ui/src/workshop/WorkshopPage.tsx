// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Workshop's desktop pages (Health, Calibrate, Views, Places, Travel
// paths, Schedule), loaded only when a desktop opens one (lazy, from the
// desktop shell). Each has the Workshop's pages at the left. The side
// list links only to pages that are built (plan 3.4): Health (W4), Calibrate
// (W8), Views (W2b, W5a, W5b: all six), Places (W6a), Travel paths (W6b) and
// Schedule (W7). The others are later packages'; their routes still answer
// with the placeholder in a Workshop page's shape, and nothing here links to them.

import { lazy, Suspense } from 'react';
import { tileOf, viewName, type Match } from '../app/routes.ts';
import { Placeholder } from '../app/Screens.tsx';
import { Shape } from '../app/Shape.tsx';
import { SideList } from './SideList.tsx';
import styles from './Desk.module.css';

const DeskHealth = lazy(() => import('./DeskHealth.tsx'));
const DeskViews = lazy(() => import('./views/DeskViews.tsx'));
const DeskCalibrate = lazy(() => import('./calibrate/DeskCalibrate.tsx'));
const DeskPlaces = lazy(() => import('./DeskPlaces.tsx'));
const TravelPaths = lazy(() => import('./paths/TravelPaths.tsx'));
const DeskSchedule = lazy(() => import('./DeskSchedule.tsx'));

export default function WorkshopPage({ title, match }: { title: string; match: Match }) {
  const name = match.route.name;
  if (name === 'workshop' || name === 'health') {
    return (
      <div className={styles.frame}>
        <SideList current={name} />
        <Suspense fallback={<Shape kind="workshop" />}>
          <DeskHealth key={`${match.params.tile ?? ''}?${match.query.row ?? ''}`} title={title} tile={name === 'health' ? tileOf(match.params.tile ?? '') : null} row={match.query.row} />
        </Suspense>
      </div>
    );
  }
  if (name === 'calibrate' || name === 'calibrate-strips' || name === 'calibrate-problem' || name === 'calibrate-menu') {
    return (
      <Suspense fallback={<Shape kind="workshop" />}>
        <DeskCalibrate title={title} match={match} />
      </Suspense>
    );
  }
  if (name === 'view' && viewName(match.params.view ?? '')) {
    return (
      <Suspense fallback={<Shape kind="workshop" />}>
        {/* One page for every view, not keyed by the view or its address: switching views keeps the pictures and
            their cameras. It sends nothing; what the address names is what it shows (DeskViews reads the address). */}
        <DeskViews title={title} view={match.params.view ?? 'wiring'} query={match.query} />
      </Suspense>
    );
  }
  if (name === 'travel') {
    return (
      <Suspense fallback={<Shape kind="workshop" />}>
        <TravelPaths title={title} query={match.query} />
      </Suspense>
    );
  }
  if (name === 'places') {
    return (
      <Suspense fallback={<Shape kind="workshop" />}>
        <DeskPlaces title={title} />
      </Suspense>
    );
  }
  if (name === 'schedule') {
    return (
      <Suspense fallback={<Shape kind="workshop" />}>
        {/* One instance per day asked for: a link to another day is a fresh page (decision 31). */}
        <DeskSchedule key={match.query.date ?? ''} title={title} date={match.query.date ?? null} />
      </Suspense>
    );
  }
  return <Placeholder title={title} shape="workshop" shell="desktop" />;
}
