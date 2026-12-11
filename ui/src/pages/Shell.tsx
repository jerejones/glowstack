// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The shell, on every screen: a remote for a house you are looking at. One
// column, at most 480 px wide, centered on the page background; the screen,
// then the tab bar in thumb reach. A sheet sits over its parent screen; a
// task screen (Adjust, Trying on, Why is it dark?) has the column to itself
// and closes with the down arrow at its top.
//
// On a wide screen (useShell) the column keeps its width at the left and
// the stack of every look on the house fills the room beside it (Desk.tsx,
// its own chunk); the Workshop's pages and the show editor take the whole
// width instead. A desk has the house's Undo and Redo (app/HouseSteps.tsx):
// its keys everywhere but the show editor, which keeps its own history; its
// buttons and line in the stack, or at the top of a whole-width page.
//
// Landmarks: the screen is <main>, the tab bar is a <nav>. The tab bar
// comes after the screen in reading order, so the screen is the first
// thing the keyboard and a screen reader reach.

import { TryItem } from './settings/TryItem.tsx';
import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { useTopic } from '../api/useTopic.ts';
import { useMine } from '../api/client.ts';
import { later, preload } from '../app/later.ts';
import { ConnectionBar, GateRegion } from '../app/LightsGate.tsx';
import { HouseSteps, useStepKeys } from '../app/HouseSteps.tsx';
import { closeTo, type Location } from '../app/router.ts';
import { parentPath, ROUTES, tileOf, viewName, type Match } from '../app/routes.ts';
import { NotFound, pageKey, pageTitle, usePage, useScreenChange } from '../app/Screens.tsx';
import { Shape, Waiting } from '../app/Shape.tsx';
import { WORDS } from '../words.ts';
import styles from './Shell.module.css';
import text from '../styles/type.module.css';
import { TabBar } from './TabBar.tsx';
import { FailSurface } from '../app/Failed.tsx';
import { Tonight } from './Tonight.tsx';
import { TryOnBar } from './TryOnBar.tsx';
import { PracticeBar } from '../app/PracticeBar.tsx';
import { cx } from '../styles/cx.ts';
import { leftFor } from './settings/visit.ts';
import { useDevice } from '../app/device.ts';
import { ToolsOff } from '../app/ToolsOff.tsx';
import { useShell } from '../app/useShell.ts';

// The settings screens of a look that is on (WP5), lazy: none is in the first load.
const MoreSettings = lazy(() => import('./settings/MoreSettings.tsx'));
const SettingScreen = lazy(() => import('./settings/SettingScreen.tsx'));
const TryMoreSettings = lazy(() => import('./settings/MoreSettings.tsx').then((m) => ({ default: m.TryMoreSettings })));
const TrySettingScreen = lazy(() => import('./settings/SettingScreen.tsx').then((m) => ({ default: m.TrySettingScreen })));

// Tonight and the shell are the first load (plan 3.4: at most 300 kB with
// the fonts); the other screens load when they are first opened, as their
// own shapes in gray meanwhile.
// Looks (and Manage looks): its own chunk, with the try-on's and the studio's words it shares.
const LooksPage = later(() => import('./LooksPage.tsx').then((m) => m.LooksPage), NotLoaded);
const ThisPhone = later(() => import('./ThisPhone.tsx').then((m) => m.ThisPhone), NotLoaded);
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
// The Workshop's editing pages (Places, Travel paths, Schedule), each its own chunk.
const DeskPlaces = later(() => import('../workshop/DeskPlaces.tsx').then((m) => m.default), NotLoaded);
const TravelPaths = later(() => import('../workshop/paths/TravelPaths.tsx').then((m) => m.default), NotLoaded);
const DeskSchedule = later(() => import('../workshop/DeskSchedule.tsx').then((m) => m.default), NotLoaded);
// The show editor: its own chunk, never in the first load.
const ShowEditor = later(() => import('../show/ShowEditor.tsx').then((m) => m.default), NotLoaded);
// The stack beside the column on a wide screen: its own chunk, loaded only there.
const Desk = later(() => import('./Desk.tsx').then((m) => m.default), () => null);
const Sheet = later(() => import('../kit/Sheet.tsx').then((m) => m.Sheet), () => null);

/** parentMatch is the route a sheet sits over, with the sheet's parameters. */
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

export function Shell({ loc }: { loc: Location }) {
  useEffect(() => preload(), []);
  const house = useTopic('house');
  // This screen's try-on, for the time address: with nothing tried on it is the try-on's one empty state (below).
  const mine = useMine();
  const page = usePage(loc);
  const shell = useShell();
  const device = useDevice();
  useScreenChange(pageKey(page, loc), pageTitle(page), loc);
  // A visit to a look's settings ends when the screen leaves them (one undo step each).
  const where = loc.parts.join('/');
  useEffect(() => leftFor(where), [where]);

  let screen;
  let sheet = null;
  let tabs = true;
  let tab: 'tonight' | 'looks' | 'workshop' | undefined;
  // The Workshop's pages and the show editor take the whole width of a wide screen; the rest keep the column, the stack beside it.
  let full = false;

  if (page.kind !== 'page') {
    screen = <NotFound page={page} />;
  } else {
    const { match: m } = page;
    const close = () => closeTo(parentPath(m) ?? '');
    tab = m.route.tab;
    full = m.route.name === 'show' || m.route.path === 'workshop' || m.route.path.startsWith('workshop/');
    switch (m.route.form) {
      case 'tab':
      case 'screen':
        if (m.route.name === 'tonight') {
          screen = <Tonight />;
          break;
        }
        if (m.route.name === 'looks') {
          screen = (
            <Suspense fallback={<Shape kind="looks" />}>
              <LooksPage forPlace={m.query.for} add={m.query.add === '1'} swap={m.query.swap} only={m.query.only === 'shows' ? 'shows' : undefined} />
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
        if (m.route.name === 'places') {
          screen = (
            <Suspense fallback={<Shape kind="list" />}>
              <DeskPlaces title={page.heading} />
            </Suspense>
          );
          break;
        }
        if (m.route.name === 'travel') {
          screen = (
            <Suspense fallback={<Shape kind="list" />}>
              <TravelPaths title={page.heading} query={m.query} />
            </Suspense>
          );
          break;
        }
        if (m.route.name === 'schedule') {
          screen = (
            <Suspense fallback={<Shape kind="list" />}>
              {/* One instance per day asked for: a link to another day is a fresh page (decision 31). */}
              <DeskSchedule key={m.query.date ?? ''} title={page.heading} date={m.query.date ?? null} />
            </Suspense>
          );
          break;
        }
        // A view with no such name is not found (page.ts); every other screen is drawn above.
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
                  <TryItem named={m.query.item}>{(item) => <TimeRows item={item} />}</TryItem>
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
              {/* The same key as Adjust's own route, so opening Stays on over it does not remount it. */}
              <Adjust key={id} id={id} />
            </Suspense>
          );
          sheet = (
            <IfOn look={id}>
              <Suspense fallback={<Waiting />}>
                <Sheet title={page.heading} onClose={close}>
                  <FailSurface sheet>
                  <Suspense fallback={<Shape kind="list" />}>
                    <StaysOnRows key={id} id={id} />
                  </Suspense>
                  </FailSurface>
                </Sheet>
              </Suspense>
            </IfOn>
          );
          break;
        }
        // Dimmers, over Tonight.
        screen = <Tonight />;
        sheet = (
          <Suspense fallback={<Waiting />}>
            <Sheet title={page.heading} icon="dimmer" onClose={close}>
              <FailSurface sheet>
                <Suspense fallback={<Shape kind="list" />}>
                  <Dimmers />
                </Suspense>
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
              {/* One look per instance: another look's Adjust is another Adjust, with its own sender. */}
              {m.route.name === 'look' ? <Adjust key={id} id={id} /> : <EyesUp key={id} id={id} />}
            </Suspense>
          );
          break;
        }
        if (m.route.name === 'look-more' || m.route.name === 'look-setting') {
          const id = m.params.look ?? '';
          screen = (
            <Suspense fallback={<Shape kind={m.route.shape} />}>
              {m.route.name === 'look-more' ? (
                <MoreSettings key={id} id={id} />
              ) : (
                // Keyed by the look, the setting and its band (a band's color is a position: a change of it is another screen).
                <SettingScreen key={`${id}&${m.query.name ?? ''}&${m.query.band ?? ''}`} id={id} name={m.query.name ?? ''} band={m.query.band} />
              )}
            </Suspense>
          );
          break;
        }
        if (m.route.name === 'try-more' || m.route.name === 'try-setting') {
          // A try-on's settings (WP7 review 1, N1): the same screens, cool, sent to the try-on alone.
          screen = (
            <Suspense fallback={<Shape kind="list" />}>
              {/* The sentence's item, once "named or first" is resolved (TryItem), then the setting for it. */}
              <TryItem named={m.query.item}>
                {(item) =>
                  m.route.name === 'try-more' ? (
                    <TryMoreSettings item={item} />
                  ) : (
                    <TrySettingScreen key={`${m.query.name ?? ''}&${m.query.band ?? ''}`} item={item} name={m.query.name ?? ''} band={m.query.band} />
                  )
                }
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
            <Suspense fallback={<Shape kind="looks" />}>
              <LooksPage forPlace={undefined} manage />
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
              {/* What it moves: the sentence resolved, or the look on the house. */}
              {form === 'try' ? (
                <TryItem named={m.query.item}>{(item) => <PlacePicker form="try" id={item} />}</TryItem>
              ) : form === 'look' ? (
                <PlacePicker key={m.params.look ?? ''} form="look" id={m.params.look ?? ''} />
              ) : (
                <PlacePicker form="tonight" />
              )}
            </Suspense>
          );
          break;
        }
        if (m.route.name === 'show') {
          screen = (
            <Suspense fallback={<Shape kind="editor" />}>
              <ShowEditor title={page.heading} match={m} />
            </Suspense>
          );
          break;
        }
        break;
    }
    // One gate for every Workshop route, with owner tools off on this device (FX3a, WS33): in place of the screen and
    // any sheet, so nothing under it mounts.
    if (!device.tools && (m.route.path === 'workshop' || m.route.path.startsWith('workshop/'))) {
      screen = <ToolsOff title={page.heading} />;
      sheet = null;
    }
  }

  const side = shell === 'desktop' && !full && page.kind === 'page';
  const show = page.kind === 'page' && page.match.route.name === 'show';
  useStepKeys(shell === 'desktop' && !show);
  return (
    <div className={styles.frame} data-full={full || undefined} data-side={side || undefined}>
    <div className={styles.column} data-column data-tabs={tabs || undefined}>
      <ConnectionBar shell={shell} />
      <PracticeBar />
      {shell === 'desktop' && !side && !show && <HouseSteps buttons className={styles.steps} />}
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
      {side && (
        <Suspense fallback={null}>
          <Desk />
        </Suspense>
      )}
    </div>
  );
}
