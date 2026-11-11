// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The phone shell: a remote for a house you are looking at. One column,
// at most 480 px wide, centered on the page background; the screen, then
// the tab bar in thumb reach. A sheet sits over its parent screen; a task
// screen (Adjust, Trying on, Why is it dark?) has the column to itself and
// closes with the down arrow at its top.
//
// Landmarks: the screen is <main>, the tab bar is a <nav>. The tab bar
// comes after the screen in reading order, so the screen is the first
// thing the keyboard and a screen reader reach.

import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { later, preload } from '../app/later.ts';
import { Button } from 'react-aria-components';
import { ConnectionBar, GateRegion } from '../app/LightsGate.tsx';
import { closeTo, type Location } from '../app/router.ts';
import { heading, parentPath, ROUTES, type Match } from '../app/routes.ts';
import { DeskJob, NotFound, pageKey, pageTitle, Placeholder, usePage, useScreenChange } from '../app/Screens.tsx';
import { Shape } from '../app/Shape.tsx';
import { HouseStage } from '../app/HouseStage.tsx';
import type { Shape as Kind } from '../app/routes.ts';
import { Icon } from '../kit/Icon.tsx';
import { WORDS } from '../words.ts';
import styles from './PhoneShell.module.css';
import text from '../styles/type.module.css';
import { TabBar } from './TabBar.tsx';
import { Tonight } from './Tonight.tsx';
import { cx } from '../styles/cx.ts';
import { leftFor } from './settings/visit.ts';

// A sheet's frame and the try-on's bar are drawn only once there is a
// sheet or a try-on: they load after the first paint too (the first-load
// budget), and are fetched when the page is idle like the rest.
const Sheet = later(() => import('../kit/Sheet.tsx').then((m) => m.Sheet), NotLoadedSheet);
const TryOnBar = later(() => import('./TryOnBar.tsx').then((m) => m.TryOnBar), () => null);

// The settings screens of a look that is on (WP5), lazy: none is in the first load.
const MoreSettings = lazy(() => import('./settings/MoreSettings.tsx'));
const SettingScreen = lazy(() => import('./settings/SettingScreen.tsx'));

// Tonight and the shell are the first load (plan 3.4: at most 200 kB with
// the fonts); the other screens load when they are first opened, as their
// own shapes in gray meanwhile.
const Looks = later(() => import('./Looks.tsx').then((m) => m.Looks), NotLoaded);
const TryOnScreen = later(() => import('./TryOn.tsx').then((m) => m.TryOnScreen), NotLoaded);
const TimeRows = later(() => import('./TryOn.tsx').then((m) => m.TimeRows), NotLoaded);
const PlacePicker = later(() => import('./PlacePicker.tsx').then((m) => m.PlacePicker), NotLoaded);

/** parentMatch is the route a sheet sits over, with the sheet's parameters. */
/** The live picture of the house, on the screens whose shape has it: Tonight, and Tonight under its sheets. */
const pictureFor = (shape: Kind) => (shape === 'tonight' ? <HouseStage shell="phone" /> : undefined);

function parentMatch(m: Match): Match | null {
  const route = ROUTES.find((r) => r.path === m.route.parent);
  return route ? { route, params: m.params, query: {} } : null;
}

/** NotLoaded is a screen whose code could not be fetched: it says so, and the tabs still work. */
function NotLoaded() {
  return <p className={cx(text.b, styles.sheetLine)}>{WORDS.notLoaded}</p>;
}

/** A sheet whose frame could not be loaded: what it would have said, in the screen's place. */
function NotLoadedSheet(_: { title: string; onClose: () => void; children: ReactNode }) {
  return <NotLoaded />;
}

export function PhoneShell({ loc }: { loc: Location }) {
  useEffect(() => preload(), []);
  const page = usePage(loc, 'phone');
  useScreenChange(pageKey(page, loc), pageTitle(page), loc);
  // A visit to a look's settings ends when the screen leaves them (one undo step each).
  const where = loc.parts.join('/');
  useEffect(() => leftFor(where), [where]);

  let screen;
  let sheet = null;
  let tabs = true;
  let tab: 'tonight' | 'looks' | undefined;

  if (page.kind !== 'page') {
    screen = <NotFound page={page} shell="phone" />;
  } else {
    const { match: m } = page;
    const close = () => closeTo(parentPath(m) ?? '');
    tab = m.route.tab;
    switch (m.route.phone) {
      case 'tab':
      case 'screen':
        if (m.route.name === 'tonight') {
          screen = <Tonight />;
          break;
        }
        if (m.route.name === 'looks') {
          screen = (
            <Suspense fallback={<Shape kind="looks" />}>
              <Looks forPlace={m.query['for']} />
            </Suspense>
          );
          break;
        }
        screen = <Placeholder title={page.heading} shape={m.route.phoneShape} shell="phone" picture={pictureFor(m.route.phoneShape)} />;
        break;
      case 'sheet': {
        const under = parentMatch(m);
        if (under?.route.name === 'try') {
          // A sheet over the try-on (the time sheet): the try-on stays under it, with no tab bar.
          tabs = false;
          screen = (
            <Suspense fallback={<Shape kind="task" />}>
              <TryOnScreen query={{}} />
            </Suspense>
          );
          sheet = (
            <Sheet title={page.heading} onClose={close}>
              <Suspense fallback={<Shape kind="list" />}>
                <TimeRows />
              </Suspense>
            </Sheet>
          );
          break;
        }
        screen = under?.route.name === 'tonight' ? <Tonight /> : under && (
          <Placeholder title={heading(under, 'phone')} shape={under.route.phoneShape} shell="phone" picture={pictureFor(under.route.phoneShape)} />
        );
        sheet = (
          <Sheet title={page.heading} onClose={close}>
            <p className={cx(text.m, styles.sheetLine)}>{WORDS.notBuilt}</p>
            <Shape kind={m.route.phoneShape} />
          </Sheet>
        );
        break;
      }
      case 'task':
        tabs = false;
        if (m.route.name === 'look-more' || m.route.name === 'look-setting') {
          const id = m.params['look'] ?? '';
          screen = (
            <Suspense fallback={<Shape kind={m.route.phoneShape} />}>
              {m.route.name === 'look-more' ? <MoreSettings id={id} /> : <SettingScreen key={loc.search} id={id} name={m.query['name'] ?? ''} band={m.query['band']} />}
            </Suspense>
          );
          break;
        }
        if (m.route.name === 'try') {
          screen = (
            <Suspense fallback={<Shape kind="task" />}>
              <TryOnScreen query={m.query} />
            </Suspense>
          );
          break;
        }
        if (m.route.name === 'try-place') {
          screen = (
            <Suspense fallback={<Shape kind="list" />}>
              <PlacePicker />
            </Suspense>
          );
          break;
        }
        screen = (
          <Placeholder
            title={page.heading}
            shape={m.route.phoneShape}
            shell="phone"
            lead={
              <Button className={cx(styles.close)} aria-label={WORDS.close} onPress={close}>
                <Icon name="down" />
              </Button>
            }
          />
        );
        break;
      case 'deskJob':
        screen = <DeskJob title={page.heading} />;
        break;
    }
  }

  return (
    <div className={styles.column} data-column data-tabs={tabs || undefined}>
      <ConnectionBar shell="phone" />
      <GateRegion>
        <main id="main" className={styles.main}>
          {screen}
        </main>
      </GateRegion>
      {tabs && (
        <Suspense fallback={null}>
          <TryOnBar />
        </Suspense>
      )}
      {tabs && <TabBar current={tab} />}
      <Suspense fallback={null}>{sheet}</Suspense>
    </div>
  );
}
