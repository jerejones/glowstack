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

import { Subject } from '../kit/subject.ts';
import { TryItem } from './settings/TryItem.tsx';
import { Suspense, useEffect, type ReactNode } from 'react';
import { useTopic } from '../api/useTopic.ts';
import { useMine } from '../api/mine.ts';
import { later, preload } from '../app/later.ts';
import { Button } from 'react-aria-components';
import { ConnectionBar, GateRegion } from '../app/LightsGate.tsx';
import { closeTo, type Location } from '../app/router.ts';
import { heading, parentPath, ROUTES, tileOf, viewName, type Match } from '../app/routes.ts';
import { DeskJob, NotFound, pageKey, pageTitle, Placeholder, usePage, useScreenChange } from '../app/Screens.tsx';
import { Shape, Waiting } from '../app/Shape.tsx';
import { LazyHouse as HouseStage } from './LazyHouse.tsx';
import type { Shape as Kind } from '../app/routes.ts';
import { Icon } from '../kit/Icon.tsx';
import { WORDS } from '../words.ts';
import styles from './PhoneShell.module.css';
import text from '../styles/type.module.css';
import { TabBar } from './TabBar.tsx';
import { FailSurface } from '../app/Failed.tsx';
import { Tonight } from './Tonight.tsx';
import { TryOnBar } from './TryOnBar.tsx';
import { PracticeBar } from '../app/PracticeBar.tsx';
import { cx } from '../styles/cx.ts';
import { lazy } from 'react';
import { leftFor } from './settings/visit.ts';
import { useDevice } from '../app/device.ts';
import { ToolsOff } from '../workshop/ToolsOff.tsx';

// The settings screens of a look that is on (WP5), lazy: none is in the first load.
const MoreSettings = lazy(() => import('./settings/MoreSettings.tsx'));
const SettingScreen = lazy(() => import('./settings/SettingScreen.tsx'));
const TryMoreSettings = lazy(() => import('./settings/MoreSettings.tsx').then((m) => ({ default: m.TryMoreSettings })));
const TrySettingScreen = lazy(() => import('./settings/SettingScreen.tsx').then((m) => ({ default: m.TrySettingScreen })));

// Tonight and the shell are the first load (plan 3.4: at most 300 kB with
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
// The Workshop (W1, W2a): its own chunk, loaded when its tab is first opened.
const Workshop = later(() => import('../workshop/Workshop.tsx').then((m) => m.Workshop), NotLoaded);
const HealthDetail = later(() => import('../workshop/HealthDetail.tsx').then((m) => m.HealthDetail), NotLoaded);
const PhoneViews = later(() => import('../workshop/views/PhoneViews.tsx').then((m) => m.PhoneViews), NotLoaded);
const CalibrateScreen = later(() => import('../workshop/calibrate/Calibrate.tsx').then((m) => m.CalibrateScreen), NotLoaded);
const CalibrateStrips = later(() => import('../workshop/calibrate/Calibrate.tsx').then((m) => m.CalibrateStrips), NotLoaded);
const CalibrateProblem = later(() => import('../workshop/calibrate/Calibrate.tsx').then((m) => m.CalibrateProblem), NotLoaded);
const CalibrateMenu = later(() => import('../workshop/calibrate/Calibrate.tsx').then((m) => m.CalibrateMenu), NotLoaded);
const Dimmers = later(() => import('../app/Dimmers.tsx').then((m) => m.Dimmers), NotLoaded);
// A look that is on: Adjust, its Stays on sheet and Eyes up (WP6).
const Adjust = later(() => import('./Adjust.tsx').then((m) => m.Adjust), NotLoaded);
const StaysOnRows = later(() => import('./Adjust.tsx').then((m) => m.StaysOnRows), NotLoaded);
const EyesUp = later(() => import('./EyesUp.tsx').then((m) => m.EyesUp), NotLoaded);
// A sheet's frame loads after the first paint too; if it cannot, the screen under it stays and Back still works.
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
  const house = useTopic('house');
  // This screen's try-on, for the time address: with nothing tried on it is the try-on's one empty state (below).
  const mine = useMine();
  const page = usePage(loc, 'phone');
  const device = useDevice();
  useScreenChange(pageKey(page, loc), pageTitle(page), loc);
  // A visit to a look's settings ends when the screen leaves them (one undo step each).
  const where = loc.parts.join('/');
  useEffect(() => leftFor(where), [where]);

  let screen;
  let sheet = null;
  let tabs = true;
  let tab: 'tonight' | 'looks' | 'workshop' | undefined;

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
              <Looks forPlace={m.query.for} add={m.query.add === '1'} swap={m.query.swap} />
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
        if (m.route.name === 'workshop') {
          screen = (
            <Suspense fallback={<Shape kind="list" />}>
              <Workshop />
            </Suspense>
          );
          break;
        }
        if (m.route.name === 'health') {
          screen = (
            <Suspense fallback={<Shape kind="list" />}>
              <HealthDetail key={m.params.tile} tile={tileOf(m.params.tile ?? '') ?? 'controllers'} row={m.query.row} />
            </Suspense>
          );
          break;
        }
        if (m.route.name === 'view' && viewName(m.params.view ?? '')) {
          screen = (
            <Suspense fallback={<Shape kind="picture" />}>
              {/* One screen for every view, not keyed: switching views keeps the house and its camera. It sends nothing. */}
              <PhoneViews view={m.params.view ?? 'wiring'} query={m.query} />
            </Suspense>
          );
          break;
        }
        if (m.route.name === 'place' || m.route.name === 'light') {
          const pixel = m.route.name === 'light' ? Number(m.params.pixel) : null;
          screen = (
            <Suspense fallback={<Shape kind="list" />}>
              {/* Not keyed by its place (decision 31 keeps the house's drawing out of what remounts): a tap on the house
                  here chooses another place on the same screen, its picture kept (WP4's P5). It owns no destination: its
                  presses are completed, each naming the place it shows. */}
              {pixel !== null ? <PlaceScreen pixel={Number.isInteger(pixel) && pixel >= 0 ? pixel : -1} /> : <PlaceScreen place={m.params.place ?? ''} strip={m.query.strip} />}
            </Suspense>
          );
          break;
        }
        screen = <Placeholder title={page.heading} shape={m.route.phoneShape} shell="phone" picture={pictureFor(m.route.phoneShape)} />;
        break;
      case 'sheet': {
        const under = parentMatch(m);
        if (under?.route.name === 'try' && mine !== undefined && !mine?.tryon?.looks?.length) {
          // Nothing tried on: the time address is the try-on's one empty state, with the way to the looks, and no sheet
          // over it (FX1b review 1, S3).
          tabs = false;
          screen = (
            <Suspense fallback={<Shape kind="task" />}>
              <TryOnScreen query={{}} />
            </Suspense>
          );
          break;
        }
        if (under?.route.name === 'try') {
          // A sheet over the try-on (the time sheet): the try-on stays under it, with no tab bar.
          tabs = false;
          screen = (
            <Suspense fallback={<Shape kind="task" />}>
              <TryOnScreen query={{}} under />
            </Suspense>
          );
          // With nothing tried on the sheet says so, once, with the way to the looks; the try-on under it draws only its
          // top, not its own empty state again (FX1b, P15).
          sheet = (
            <Suspense fallback={<Waiting />}>
              <Sheet title={page.heading} onClose={close}>
                <FailSurface sheet>
                <Suspense fallback={<Shape kind="list" />}>
                  {/* The sentence resolved (the one named, or the first), its boundary above what is typed (decision 31's addendum, item 2). */}
                  <TryItem named={m.query.item}>
                    <TimeRows />
                  </TryItem>
                </Suspense>
                </FailSurface>
              </Sheet>
            </Suspense>
          );
          break;
        }
        if (under?.route.name === 'calibrate') {
          // A sheet over Calibrate (Can't see it, the menu): the walk stays under it, with no tab bar.
          tabs = false;
          screen = (
            <Suspense fallback={<Shape kind="picture" />}>
              <CalibrateScreen query={{}} />
            </Suspense>
          );
          sheet = (
            <Suspense fallback={<Waiting />}>
              <Sheet title={page.heading} onClose={close} big>
                <FailSurface sheet>
                <Suspense fallback={<Shape kind="list" />}>
                  {m.route.name === 'calibrate-problem' ? <CalibrateProblem close={close} /> : <CalibrateMenu close={close} />}
                </Suspense>
                </FailSurface>
              </Sheet>
            </Suspense>
          );
          break;
        }
        if (under?.route.name === 'look') {
          // A sheet over Adjust (Stays on): Adjust stays under it, with no tab bar.
          tabs = false;
          const id = m.params.look ?? '';
          screen = (
            <Suspense fallback={<Shape kind="task" />}>
              {/* The same boundary as Adjust's own route, so opening Stays on over it does not remount it (decision 31). */}
              <Subject kind="look" id={id}>
                <Adjust />
              </Subject>
            </Suspense>
          );
          sheet = (
            <IfOn look={id}>
              <Suspense fallback={<Waiting />}>
                <Sheet title={page.heading} onClose={close}>
                  <FailSurface sheet>
                  <Suspense fallback={<Shape kind="list" />}>
                    <Subject kind="look" id={id}>
                      <StaysOnRows />
                    </Subject>
                  </Suspense>
                  </FailSurface>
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
          <Suspense fallback={<Waiting />}>
            <Sheet title={page.heading} icon={m.route.name === 'dimmers' ? 'dimmer' : undefined} onClose={close}>
              <FailSurface sheet>
              {m.route.name === 'dimmers' ? (
                <Suspense fallback={<Shape kind="list" />}>
                  <Dimmers />
                </Suspense>
              ) : (
                <>
                  <p className={cx(text.m, styles.sheetLine)}>{WORDS.notBuilt}</p>
                  <Shape kind={m.route.phoneShape} still />
                </>
              )}
              </FailSurface>
            </Sheet>
          </Suspense>
        );
        break;
      }
      case 'task':
        // A task about a look that is no longer on is the "no longer on" screen, which has the way on every screen
        // has: the tabs, under Tonight (FX1 review 1, S2; D23). Only once the house is known: never while loading.
        tabs = m.params.look !== undefined && house !== undefined && !(house.looks ?? []).some((l) => l.id === m.params.look);
        if (tabs) tab = 'tonight';
        if (m.route.name === 'look' || m.route.name === 'eyes-up') {
          const id = m.params.look ?? '';
          screen = (
            <Suspense fallback={<Shape kind="task" />}>
              {/* One look per instance (decision 31): another look's Adjust is another Adjust, with its own sender. */}
              <Subject kind="look" id={id}>
                {m.route.name === 'look' ? <Adjust /> : <EyesUp />}
              </Subject>
            </Suspense>
          );
          break;
        }
        if (m.route.name === 'look-more' || m.route.name === 'look-setting') {
          const id = m.params.look ?? '';
          screen = (
            <Suspense fallback={<Shape kind={m.route.phoneShape} />}>
              <Subject kind="look" id={id}>
                {m.route.name === 'look-more' ? (
                  <MoreSettings />
                ) : (
                  // Then the setting, its name and band (a band's color is a position: a change of it is another screen).
                  <Subject kind="setting" id={`${m.query.name ?? ''}&${m.query.band ?? ''}`}>
                    <SettingScreen name={m.query.name ?? ''} band={m.query.band} />
                  </Subject>
                )}
              </Subject>
            </Suspense>
          );
          break;
        }
        if (m.route.name === 'try-more' || m.route.name === 'try-setting') {
          // A try-on's settings (WP7 review 1, N1): the same screens, cool, sent to the try-on alone.
          screen = (
            <Suspense fallback={<Shape kind="list" />}>
              {/* The sentence's item, once "named or first" is resolved (TryItem), then the setting inside it (decision 31). */}
              <TryItem named={m.query.item}>
                {m.route.name === 'try-more' ? (
                  <TryMoreSettings />
                ) : (
                  <Subject kind="setting" id={`${m.query.name ?? ''}&${m.query.band ?? ''}`}>
                    <TrySettingScreen name={m.query.name ?? ''} band={m.query.band} />
                  </Subject>
                )}
              </TryItem>
            </Suspense>
          );
          break;
        }
        if (m.route.name === 'calibrate') {
          screen = (
            <Suspense fallback={<Shape kind="picture" />}>
              <CalibrateScreen query={m.query} />
            </Suspense>
          );
          break;
        }
        if (m.route.name === 'calibrate-strips') {
          screen = (
            <Suspense fallback={<Shape kind="list" />}>
              <CalibrateStrips open={m.query.strip} />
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
        if (m.route.name === 'why-look' || m.route.name === 'why-strip' || m.route.name === 'why-place') {
          screen = (
            <Suspense fallback={<Shape kind="picture" />}>
              <WhyScreen key={loc.path} look={m.params.look} strip={m.params.strip} place={m.params.place} />
            </Suspense>
          );
          break;
        }
        if (m.route.name === 'try-place' || m.route.name === 'house-places' || m.route.name === 'look-place') {
          const form = m.route.name === 'try-place' ? 'try' : m.route.name === 'house-places' ? 'tonight' : 'look';
          screen = (
            <Suspense fallback={<Shape kind="list" />}>
              {/* What it moves is a subject (decision 31's addendum): the sentence resolved, or the look on the house. */}
              {form === 'try' ? (
                <TryItem named={m.query.item}>
                  <PlacePicker form="try" />
                </TryItem>
              ) : form === 'look' ? (
                <Subject kind="look" id={m.params.look ?? ''}>
                  <PlacePicker form="look" />
                </Subject>
              ) : (
                <PlacePicker form="tonight" />
              )}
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
        screen = <DeskJob title={page.heading} path={m.route.path} />;
        break;
    }
    // One gate for every Workshop route, with owner tools off on this phone (FX3a, WS33): in place of the screen and
    // any sheet, so nothing under it mounts. The three desk-job pages keep their own screen.
    if (!device.tools && (m.route.path === 'workshop' || m.route.path.startsWith('workshop/')) && m.route.phone !== 'deskJob') {
      screen = <ToolsOff title={page.heading} />;
      sheet = null;
    }
  }

  return (
    <div className={styles.column} data-column data-tabs={tabs || undefined}>
      <ConnectionBar shell="phone" />
      <PracticeBar />
      {/* The screen is a surface of its own: a change that did not take here is said in its dock, in view above the
          tab bar (FX1c, PT20); a sheet over it has its own (FailSurface sheet; review 1, M3). */}
      <FailSurface>
        <GateRegion>
          <main id="main" className={styles.main}>
            {screen}
          </main>
        </GateRegion>
        {tabs && <TryOnBar />}
      </FailSurface>
      {tabs && <TabBar current={tab} />}
      {sheet}
    </div>
  );
}
