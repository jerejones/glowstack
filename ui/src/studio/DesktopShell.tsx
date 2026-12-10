// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The desktop shell: a studio for a house you cannot see. Every desktop
// screen has the same top bar (the design's "Desktop"): Glowstack, then
// the screen's own slot (the left column's button in the studio, where
// you are elsewhere), then the line that says what Ctrl Z or Ctrl Shift Z did (FX11:
// Undo and Redo have no control, only their keys), who else is here, and one
// last button, each in the same place every time.
//
// The desktop is laid out to the window: the top bar, the state bars
// under it (Reconnecting, Practice mode), then the screen, which takes
// the rest. A window too short for the studio (under about 520 px) lets
// the page scroll instead.
//
// This module and everything it imports are loaded only on a desktop
// (App.tsx loads it with lazy()), and the show editor and the Workshop's
// pages are lazy again inside it.
//
// Landmarks: a skip link first, the top bar as the banner, the screen as
// <main>.

import { lazy, Suspense, useState, type MouseEvent } from 'react';
import { BarSlot } from './barSlot.ts';
import { EditorSlot } from '../app/editorSlot.ts';
import { cameFrom, SHOWS } from '../app/showRoute.ts';
import { useTopic } from '../api/useTopic.ts';
import { HouseSteps, useStepKeys } from './StepLine.tsx';
import { Notice } from '../kit/Notes.tsx';
import Studio from './Studio.tsx';
import { WhoElse } from './WhoElse.tsx';
import { ConnectionBar, GateRegion } from '../app/LightsGate.tsx';
import { Link } from '../app/Link.tsx';
import type { Location } from '../app/router.ts';
import { Message, NotFound, pageKey, pageTitle, Placeholder, usePage, useScreenChange, type Page } from '../app/Screens.tsx';
import { notAtDesk } from '../app/page.ts';
import { Shape } from '../app/Shape.tsx';
import { HouseStage } from '../app/HouseStage.tsx';
import { Icon } from '../kit/Icon.tsx';
import { WORDS } from '../words.ts';
import styles from './DesktopShell.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

const ShowEditor = lazy(() => import('../show/ShowEditor.tsx'));
const WorkshopPage = lazy(() => import('../workshop/WorkshopPage.tsx'));

/** skipToScreen moves the keyboard to the screen's heading, past the top bar. */
function skipToScreen(e: MouseEvent) {
  e.preventDefault(); // a #hash would add a history entry the router does not own
  const target = document.querySelector<HTMLElement>('main [data-heading]') ?? document.getElementById('main');
  target?.focus();
}

/** The top bar's slot: where you are, when it is not the studio (whose slot holds its left column's button). */
function Slot({ page }: { page: Page }) {
  if (page.kind !== 'page') return null;
  switch (page.match.route.desk) {
    case 'workshop':
      return (
        <p className={styles.where}>
          <span className={text.h}>Workshop</span>
          <span className={text.m}>The owner’s tools</span>
        </p>
      );
    case 'editor':
      return (
        <p className={styles.where}>
          <span className={text.h}>Shows</span>
        </p>
      );
    default:
      return null;
  }
}

function Screen({ page }: { page: Page }) {
  if (page.kind !== 'page') return <NotFound page={page} shell="desktop" />;
  const { route } = page.match;
  switch (route.desk) {
    case 'editor':
      return (
        <Suspense fallback={<Shape kind={route.deskShape} />}>
          <ShowEditor title={page.heading} match={page.match} />
        </Suspense>
      );
    case 'workshop':
      return (
        <Suspense fallback={<Shape kind={route.deskShape} />}>
          <WorkshopPage title={page.heading} match={page.match} />
        </Suspense>
      );
    case 'later':
      // Not the studio: a link here says what it is and that its desk view is not built yet (review 1, S4).
      return <Message {...notAtDesk(page.heading, route.name)} shell="desktop" />;
    default:
      // The studio, in whatever state (a row chosen, a try-on): the same screen.
      if (route.deskShape === 'studio') return <Studio match={page.match} title={page.heading} />;
      return <Placeholder title={page.heading} shape={route.deskShape} shell="desktop" picture={<HouseStage shell="desktop" />} />;
  }
}

export default function DesktopShell({ loc }: { loc: Location }) {
  const page = usePage(loc, 'desktop');
  // Every route the studio shows (a try-on, a chosen row, Looks for a place) is one screen: moving between them keeps the keyboard where it is.
  const studioRoute = page.kind === 'page' && page.match.route.desk === 'studio';
  useScreenChange(studioRoute ? 'studio' : pageKey(page, loc), pageTitle(page), loc);
  // The studio's last button is the Workshop (W2b, its first desk page); elsewhere it is The house.
  const route = page.kind === 'page' ? page.match.route : null;
  const inStudio = route?.desk === 'studio';
  const atStudio = route?.path === '';
  const practice = useTopic('server')?.practice ?? false;
  // The slot's element: the studio draws its left column's button there (barSlot.ts).
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  // The show editor's: its trail in the slot, its own Undo where the house's stands (editorSlot.ts).
  const inEditor = route?.desk === 'editor';
  const [undoSlot, setUndoSlot] = useState<HTMLDivElement | null>(null);
  // The house's keys on the desk screens with no dispatcher of their own (the studio's is useKeys, the editor's its own).
  useStepKeys(!inStudio && !inEditor);

  return (
    <div className={styles.desk}>
      <a href={`${loc.path.split('#')[0]}#main`} className={styles.skip} onClick={skipToScreen}>
        {WORDS.skip}
      </a>
      <header className={styles.top}>
        <Link to="" className={cx(styles.brand)} aria-label={WORDS.home} current={atStudio}>
          <span className={styles.mark} aria-hidden="true" />
          <span className={styles.word} aria-hidden="true">
            {WORDS.product}
          </span>
        </Link>
        <div className={styles.slot} ref={setSlot}>
          {!inEditor && <Slot page={page} />}
        </div>
        <div className={styles.end}>
          {inEditor ? (
            <div className={styles.undo} ref={setUndoSlot} />
          ) : (
            // The keys' line, in a box of one width whatever it says, so nothing else moves as it comes and goes (FX11).
            <HouseSteps className={styles.steps} />
          )}
          <WhoElse />
          {inStudio ? (
            <Link to="workshop" className={cx(styles.last)}>
              <Icon name="wrench" size={18} />
              Workshop
            </Link>
          ) : (
            // Out of the editor opened from Looks: back to Looks on the shows, where the show just saved is (FX4, T35).
            <Link to={inEditor && cameFrom.looks ? SHOWS() : ''} className={cx(styles.last)}>
              <Icon name="home" size={18} />
              {WORDS.theHouse}
            </Link>
          )}
        </div>
      </header>
      <ConnectionBar shell="desktop" />
      {practice && (
        <div className={styles.practice}>
          <Notice tone="cool">{WORDS.practice}</Notice>
        </div>
      )}
      <GateRegion>
        <main id="main" className={styles.main} tabIndex={-1} data-studio-main={inStudio || undefined} data-editor-main={inEditor || undefined}>
          <BarSlot.Provider value={inStudio ? slot : null}>
            <EditorSlot.Provider value={inEditor ? { trail: slot, undo: undoSlot } : { trail: null, undo: null }}>
              <Screen page={page} />
            </EditorSlot.Provider>
          </BarSlot.Provider>
        </main>
      </GateRegion>
    </div>
  );
}
