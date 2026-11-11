// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The app: which shell a window gets, and the routes that have none.
// The phone shell is in the first load; the desktop shell (and with it the
// studio, the show editor and the Workshop's pages) loads only when a
// window is wide enough or ?shell=desktop asks for it, while the screen
// shows the desktop's own shape in gray.

import { loadIcons } from '../kit/Icon.tsx';
import { lazy, Suspense, useLayoutEffect, useSyncExternalStore } from 'react';
import { RouterProvider } from 'react-aria-components';
import { PhoneShell } from '../phone/PhoneShell.tsx';
import { hrefFor, navigate, useLocation, type Location } from './router.ts';
import { match, type Shell } from './routes.ts';
import { GateRegion, LightsGate } from './LightsGate.tsx';
import { pageKey, pageTitle, usePage, useScreenChange } from './Screens.tsx';
import { Shape } from './Shape.tsx';
import { chooseShell, DESKTOP_MIN, DESKTOP_QUERY, readOverride, type Override } from './shell.ts';
import styles from './App.module.css';

// Each asks for the rest of the icon family too, and waits for nothing but itself (kit/Icon.tsx, loadIcons).
const withIcons = <M,>(load: Promise<M>): Promise<M> => {
  void loadIcons().catch(() => undefined);
  return load;
};
const DesktopShell = lazy(() => withIcons(import('../studio/DesktopShell.tsx')));
const KitPage = lazy(() => withIcons(import('../kit/KitPage.tsx')));
// The dashboard card's placeholder: the fallback screens load apart from the first load (app/Pages.tsx).
const Placeholder = lazy(() => withIcons(import('./Pages.tsx')).then((m) => ({ default: m.Placeholder })));

const OVERRIDE_KEY = 'glowstack.shell';

/**
 * readShellOverride takes ?shell= from the address the app was opened at
 * and keeps it for the tab's session, so it survives moving around and a
 * reload. Storage that refuses is not an error: the override then lasts
 * until the page is reloaded.
 */
function readShellOverride(): Override {
  const asked = readOverride(location.search);
  try {
    if (asked === null) sessionStorage.removeItem(OVERRIDE_KEY);
    else if (asked) sessionStorage.setItem(OVERRIDE_KEY, asked);
    const kept = sessionStorage.getItem(OVERRIDE_KEY);
    return kept === 'phone' || kept === 'desktop' ? kept : null;
  } catch {
    return asked ?? null;
  }
}

const override = readShellOverride();
const wide = matchMedia(DESKTOP_QUERY);

/** bootShell is the shell the page starts in, ?shell= included: what the session says this screen is. */
export function bootShell(): Shell {
  return chooseShell(wide.matches ? DESKTOP_MIN : 0, override);
}

function useShell() {
  const isWide = useSyncExternalStore(
    (fn) => {
      wide.addEventListener('change', fn);
      return () => wide.removeEventListener('change', fn);
    },
    () => wide.matches,
  );
  return chooseShell(isWide ? DESKTOP_MIN : 0, override);
}

/** The desktop's shape in gray while its shell loads: the top bar's height, then the studio. */
function DesktopLoading() {
  return (
    <div className={styles.deskLoading}>
      <div className={styles.topLoading}>
        <i className={styles.markLoading} />
      </div>
      <Shape kind="studio" />
    </div>
  );
}

/** A route with no shell: the dashboard card, and every control at /kit. */
function Bare({ loc }: { loc: Location }) {
  const page = usePage(loc, 'phone');
  useScreenChange(pageKey(page, loc), pageTitle(page), loc);
  if (page.kind === 'page' && page.match.route.name === 'kit') {
    return (
      <GateRegion>
        <Suspense fallback={<Shape kind="list" />}>
          <KitPage />
        </Suspense>
      </GateRegion>
    );
  }
  return (
    <GateRegion>
      <main className={styles.card}>
        <Suspense fallback={<Shape kind="card" />}>
          <Placeholder title={pageTitle(page)} shape="card" shell="phone" />
        </Suspense>
      </main>
    </GateRegion>
  );
}

export function App() {
  const loc = useLocation();
  const shell = useShell();
  // The controls take their sizes from the shell: on the phone nothing a
  // thumb hits is under 44 px; at a desk the mockups' sizes (kit/*.css).
  useLayoutEffect(() => {
    document.documentElement.dataset.shell = shell;
  }, [shell]);
  let body;
  if (match(loc.parts)?.route.bare) body = <Bare loc={loc} />;
  else if (shell === 'phone') body = <PhoneShell loc={loc} />;
  else
    body = (
      <Suspense fallback={<DesktopLoading />}>
        <DesktopShell loc={loc} />
      </Suspense>
    );
  return (
    <RouterProvider navigate={(to) => navigate(to)} useHref={hrefFor}>
      {/* Around everything a route draws, so nothing that can change the lights is outside it. */}
      <LightsGate shell={shell}>{body}</LightsGate>
    </RouterProvider>
  );
}
