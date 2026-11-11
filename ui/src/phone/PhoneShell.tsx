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

import { Suspense, useEffect, type ReactNode } from 'react';
import { useTopic } from '../api/useTopic.ts';
import { later, preload } from './later.ts';
import { Button } from 'react-aria-components';
import { ConnectionBar, GateRegion } from '../app/LightsGate.tsx';
import { closeTo, type Location } from '../app/router.ts';
import { heading, parentPath, ROUTES, type Match } from '../app/routes.ts';
import { pageKey, pageTitle, usePage, useScreenChange } from '../app/Screens.tsx';
import { Shape } from '../app/Shape.tsx';
import { LazyHouse as HouseStage } from './LazyHouse.tsx';
import type { Shape as Kind } from '../app/routes.ts';
import { Icon } from '../kit/Icon.tsx';
import { WORDS } from '../words.ts';
import styles from './PhoneShell.module.css';
import text from '../styles/type.module.css';
import { TabBar } from './TabBar.tsx';
import { Tonight } from './Tonight.tsx';
import { Link } from '../app/Link.tsx';
import { PracticeBar } from '../app/PracticeBar.tsx';
import { cx } from '../styles/cx.ts';

// The screens a route falls back on (a placeholder, a desk job, not found): never on Tonight's first paint.
const Placeholder = later(() => import('../app/Pages.tsx').then((m) => m.Placeholder), () => null);
const DeskJob = later(() => import('../app/Pages.tsx').then((m) => m.DeskJob), NotLoaded);
const NotFound = later(() => import('../app/Pages.tsx').then((m) => m.NotFound), NotLoaded);

// Tonight and the shell are the first load (plan 3.4: at most 200 kB with
// the fonts); the other screens load when they are first opened, as their
// own shapes in gray meanwhile.
const Looks = later(() => import('./Looks.tsx').then((m) => m.Looks), NotLoaded);
const ThisPhone = later(() => import('./ThisPhone.tsx').then((m) => m.ThisPhone), NotLoaded);
const ManageLooks = later(() => import('./ManageLooks.tsx').then((m) => m.ManageLooks), NotLoaded);
const TryOnScreen = later(() => import('./TryOn.tsx').then((m) => m.TryOnScreen), NotLoaded);
const TimeRows = later(() => import('./TryOn.tsx').then((m) => m.TimeRows), NotLoaded);
const PlacePicker = later(() => import('./PlacePicker.tsx').then((m) => m.PlacePicker), NotLoaded);
const PlaceScreen = later(() => import('./Place.tsx').then((m) => m.PlaceScreen), NotLoaded);
const WhyScreen = later(() => import('./Why.tsx').then((m) => m.WhyScreen), NotLoaded);
const Dimmers = later(() => import('./Dimmers.tsx').then((m) => m.Dimmers), NotLoaded);
// A look that is on: Adjust, its Stays on sheet and Eyes up (WP6).
const Adjust = later(() => import('./Adjust.tsx').then((m) => m.Adjust), NotLoaded);
const StaysOnRows = later(() => import('./Adjust.tsx').then((m) => m.StaysOnRows), NotLoaded);
const EyesUp = later(() => import('./EyesUp.tsx').then((m) => m.EyesUp), NotLoaded);
// The settings screens of a look that is on (WP5).
const MoreSettings = later(() => import('./settings/MoreSettings.tsx').then((m) => m.default), NotLoaded);
const SettingScreen = later(() => import('./settings/SettingScreen.tsx').then((m) => m.default), NotLoaded);
// A sheet's frame loads after the first paint too; if it cannot, the screen under it stays and Back still works.
// The try-on's bar above the tabs: there only once something is tried on, so it loads after the first paint.
const TryOnBar = later(() => import('./TryOnBar.tsx').then((m) => m.TryOnBar), (_: { Link: typeof Link }) => null);
const Sheet = later(() => import('../kit/Sheet.tsx').then((m) => m.Sheet), () => null);

/** parentMatch is the route a sheet sits over, with the sheet's parameters. */
/** The live picture of the house, on the screens whose shape has it: Tonight, and Tonight under its sheets. */
const pictureFor = (shape: Kind) => (shape === 'tonight' ? <HouseStage shell="phone" /> : undefined);

function parentMatch(m: Match): Match | null {
  const route = ROUTES.find((r) => r.path === m.route.parent);
  return route ? { route, params: m.params, query: {} } : null;
}

/** IfOn draws its children only while the look is on the house: a sheet over a look that is not on does not open (Adjust says so). */
function IfOn({ look, children }: { look: string; children: ReactNode }) {
  const house = useTopic('house');
  return house?.looks?.some((l) => l.id === look) ? children : null;
}

/** NotLoaded is a screen whose code could not be fetched: it says so, and the tabs still work. */
function NotLoaded() {
  return <p className={cx(text.b, styles.sheetLine)}>{WORDS.notLoaded}</p>;
}

export function PhoneShell({ loc }: { loc: Location }) {
  useEffect(() => preload(), []);
  const page = usePage(loc, 'phone');
  useScreenChange(pageKey(page, loc), pageTitle(page), loc);
  // A visit to a look's settings ends when the screen leaves them (one undo step each). The visit's
  // module comes with those screens, not in the first load; told after it has loaded, it is told in
  // order, before any later screen of a look can ask it for a group.
  const where = loc.parts.join('/');
  useEffect(() => {
    void import('./settings/visit.ts').then((m) => m.leftFor(where));
  }, [where]);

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
              <Looks forPlace={m.query['for']} add={m.query['add'] === '1'} swap={m.query['swap']} />
            </Suspense>
          );
          break;
        }
        if (m.route.name === 'device') {
          screen = (
            <Suspense fallback={<Shape kind="list" />}>
              <ThisPhone />
            </Suspense>
          );
          break;
        }
        if (m.route.name === 'place' || m.route.name === 'light') {
          const pixel = m.route.name === 'light' ? Number(m.params['pixel']) : null;
          screen = (
            <Suspense fallback={<Shape kind="list" />}>
              {pixel !== null ? <PlaceScreen pixel={Number.isInteger(pixel) && pixel >= 0 ? pixel : -1} /> : <PlaceScreen place={m.params['place'] ?? ''} strip={m.query['strip']} />}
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
            <Suspense fallback={null}>
              <Sheet title={page.heading} onClose={close}>
                <Suspense fallback={<Shape kind="list" />}>
                  <TimeRows item={m.query['item']} />
                </Suspense>
              </Sheet>
            </Suspense>
          );
          break;
        }
        if (under?.route.name === 'look') {
          // A sheet over Adjust (Stays on): Adjust stays under it, with no tab bar.
          tabs = false;
          const id = m.params['look'] ?? '';
          screen = (
            <Suspense fallback={<Shape kind="task" />}>
              <Adjust id={id} />
            </Suspense>
          );
          sheet = (
            <IfOn look={id}>
              <Suspense fallback={null}>
                <Sheet title={page.heading} onClose={close}>
                  <Suspense fallback={<Shape kind="list" />}>
                    <StaysOnRows id={id} />
                  </Suspense>
                </Sheet>
              </Suspense>
            </IfOn>
          );
          break;
        }
        screen = under?.route.name === 'tonight' ? <Tonight /> : under && (
          <Placeholder title={heading(under, 'phone')} shape={under.route.phoneShape} shell="phone" picture={pictureFor(under.route.phoneShape)} />
        );
        sheet = (
          <Suspense fallback={null}>
            <Sheet title={page.heading} onClose={close}>
              {m.route.name === 'dimmers' ? (
                <Suspense fallback={<Shape kind="list" />}>
                  <Dimmers />
                </Suspense>
              ) : (
                <>
                  <p className={cx(text.m, styles.sheetLine)}>{WORDS.notBuilt}</p>
                  <Shape kind={m.route.phoneShape} />
                </>
              )}
            </Sheet>
          </Suspense>
        );
        break;
      }
      case 'task':
        tabs = false;
        if (m.route.name === 'look' || m.route.name === 'eyes-up') {
          const id = m.params['look'] ?? '';
          screen = (
            <Suspense fallback={<Shape kind="task" />}>
              {m.route.name === 'look' ? <Adjust id={id} /> : <EyesUp id={id} />}
            </Suspense>
          );
          break;
        }
        if (m.route.name === 'look-more' || m.route.name === 'look-setting') {
          const id = m.params['look'] ?? '';
          screen = (
            <Suspense fallback={<Shape kind={m.route.phoneShape} />}>
              {m.route.name === 'look-more' ? <MoreSettings id={id} /> : <SettingScreen key={loc.search} id={id} name={m.query['name'] ?? ''} band={m.query['band']} />}
            </Suspense>
          );
          break;
        }
        if (m.route.name === 'looks-manage') {
          screen = (
            <Suspense fallback={<Shape kind="list" />}>
              <ManageLooks />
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
        if (m.route.name === 'why-look' || m.route.name === 'why-strip') {
          screen = (
            <Suspense fallback={<Shape kind="picture" />}>
              <WhyScreen key={loc.path} look={m.params['look']} strip={m.params['strip']} />
            </Suspense>
          );
          break;
        }
        if (m.route.name === 'try-place' || m.route.name === 'house-places' || m.route.name === 'look-place') {
          const form = m.route.name === 'try-place' ? 'try' : m.route.name === 'house-places' ? 'tonight' : 'look';
          screen = (
            <Suspense fallback={<Shape kind="list" />}>
              <PlacePicker form={form} look={m.params['look']} item={m.query['item']} />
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
      <PracticeBar />
      <GateRegion>
        <main id="main" className={styles.main}>
          <Suspense fallback={<Shape kind={page.kind === 'page' ? page.match.route.phoneShape : 'list'} />}>{screen}</Suspense>
        </main>
      </GateRegion>
      {tabs && (
        <Suspense fallback={null}>
          <TryOnBar Link={Link} />
        </Suspense>
      )}
      {tabs && <TabBar current={tab} />}
      {sheet}
    </div>
  );
}
