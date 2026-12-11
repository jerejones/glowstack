// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the shell knows about a route: which page a location is, its
// heading, focus and the title when it changes, and the screen every route
// can fall back on: "not found".

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { loadSite } from '../api/site.ts';
import type { Site } from '../api/model.ts';
import { needsSite } from './check.ts';
import { Link } from './Link.tsx';
import type { Location } from './router.ts';
import { notFound, pageOf, type Message as MessageWords, type Page } from './page.ts';
import { documentTitle, match } from './routes.ts';
import { useTopic } from '../api/useTopic.ts';
import styles from './Screens.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export { pageKey, pageTitle, type Page } from './page.ts';

/** usePage says which page a location is, looking up the ids it names (pageOf). */
export function usePage(loc: Location): Page {
  const m = useMemo(() => match(loc.parts, loc.search), [loc.parts, loc.search]);
  const wantSite = m !== null && needsSite(m);
  const [site, setSite] = useState<Site | null>(null);
  useEffect(() => {
    if (!wantSite || site) return;
    let live = true;
    // A site that cannot be fetched leaves the ids unchecked: the page is drawn and says what it can.
    loadSite().then((s) => live && setSite(s), () => undefined);
    return () => {
      live = false;
    };
  }, [wantSite, site]);
  // A look's light path and list of places are named by the look, from the house topic.
  const looks = useTopic('house')?.looks ?? null;
  return pageOf(m, loc.parts.join('/'), site, looks);
}

// Focus moves to the new screen's heading when the screen changes, never
// on the first load (the browser's own start is right there). A screen
// can arrive late (a lazy chunk), so the request waits until a Heading
// mounts and takes it.
let focusWanted = false;

/**
 * useScreenChange keeps the document title, and when moving to another
 * screen asks for focus on the new heading and scrolls to the top (or,
 * going back, to where that screen was). A sheet opening or closing is
 * not another screen, and neither is a page finding out, after it loaded,
 * that its id does not exist: the keyboard stays where it is.
 */
export function useScreenChange(key: string, title: string, loc: Location): void {
  const last = useRef<{ key: string; path: string } | null>(null);
  useEffect(() => {
    document.title = documentTitle(title);
  }, [title]);
  useLayoutEffect(() => {
    const was = last.current;
    last.current = { key, path: loc.path };
    if (was === null || was.path === loc.path || was.key === key) return;
    window.scrollTo(0, loc.how === 'pop' ? loc.scroll : 0);
    // The new screen has drawn by now (a shell's effects run after its
    // screen's), so its heading is there, unless the screen is a lazy
    // chunk still loading: then its Heading takes focus when it mounts.
    const h = document.querySelector<HTMLElement>('[data-heading]');
    if (h) h.focus({ preventScroll: true });
    else focusWanted = true;
  }, [key, loc]);
}

/**
 * useTitle names the document after a screen's own heading, where it says
 * more than its route's name ("Why is Porch rail dark?", "Porch rail ·
 * light 72"). The shell names it after the route first; the screen loads
 * after that and its name wins.
 */
export function useTitle(name: string | null): void {
  useEffect(() => {
    if (name) document.title = documentTitle(name);
  }, [name]);
}

/** Heading is a screen's h1: the place focus goes when the screen changes. */
export function Heading({ className, children }: { className: string | undefined; children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (focusWanted && ref.current) {
      focusWanted = false;
      ref.current.focus({ preventScroll: true });
    }
  });
  return (
    <h1 ref={ref} className={cx(className, styles.heading)} tabIndex={-1} data-heading>
      {children}
    </h1>
  );
}

/** Message is one screen with a name, a line and one way on: "not found", or a thing that is gone. */
export function Message({ title, line, to, action }: MessageWords) {
  return (
    <div className={cx(styles.screen, styles.message)}>
      <Heading className={text.d1}>{title}</Heading>
      <p className={cx(text.b, styles.line)}>{line}</p>
      <Link to={to} className={cx(text.b, styles.action)}>
        {action}
      </Link>
    </div>
  );
}

/** NotFound is a page that is not there: what is missing, and the way back (page.ts, notFound). */
export function NotFound({ page }: { page: Exclude<Page, { kind: 'page' }> }) {
  return <Message {...notFound(page)} />;
}
