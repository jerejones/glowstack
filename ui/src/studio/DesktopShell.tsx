// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The desktop shell: a studio for a house you cannot see. Every desktop
// screen has the same top bar (the design's "Desktop"): Glowstack, then
// the screen's own slot (the command bar in the studio, where you are
// elsewhere), then Undo, who else is here, and one last button, each in
// the same place every time. Undo, the command bar and who else is here
// arrive with the slices that build them; until then their places are
// empty, and the last button is there only where it leads somewhere built.
//
// This module and everything it imports are loaded only on a desktop
// (App.tsx loads it with lazy()), and the show editor and the Workshop's
// pages are lazy again inside it.
//
// Landmarks: a skip link first, the top bar as the banner, the screen as
// <main>.

import { lazy, Suspense, type MouseEvent } from 'react';
import { ConnectionBar, GateRegion } from '../app/LightsGate.tsx';
import { Link } from '../app/Link.tsx';
import type { Location } from '../app/router.ts';
import { pageKey, pageTitle, usePage, useScreenChange, type Page } from '../app/Screens.tsx';
import { NotFound, Placeholder } from '../app/Pages.tsx';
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

/** The top bar's slot: where you are, when it is not the studio (whose slot is the command bar). */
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
  const shape = <Shape kind={route.deskShape} />;
  switch (route.desk) {
    case 'editor':
      return (
        <Suspense fallback={shape}>
          <ShowEditor title={page.heading} />
        </Suspense>
      );
    case 'workshop':
      return (
        <Suspense fallback={shape}>
          <WorkshopPage title={page.heading} />
        </Suspense>
      );
    default:
      // The studio, in whatever state: the live picture of the house in its place.
      return <Placeholder title={page.heading} shape={route.deskShape} shell="desktop" picture={route.deskShape === 'studio' ? <HouseStage shell="desktop" /> : undefined} />;
  }
}

export default function DesktopShell({ loc }: { loc: Location }) {
  const page = usePage(loc, 'desktop');
  useScreenChange(pageKey(page, loc), pageTitle(page), loc);
  // The studio's last button is the Workshop, which arrives with its first page (W4).
  const route = page.kind === 'page' ? page.match.route : null;
  const inStudio = route?.desk === 'studio';
  const atStudio = route?.path === '';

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
        <div className={styles.slot}>
          <Slot page={page} />
        </div>
        <div className={styles.end}>
          {!inStudio && (
            <Link to="" className={cx(styles.last)}>
              <Icon name="home" size={18} />
              {WORDS.theHouse}
            </Link>
          )}
        </div>
      </header>
      <ConnectionBar shell="desktop" />
      <GateRegion>
        <main id="main" className={styles.main} tabIndex={-1}>
          <Screen page={page} />
        </main>
      </GateRegion>
    </div>
  );
}
