// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What both shells share about a route: which page a location is, its
// heading, focus and the title when it changes, and the three screens
// every route can fall back on: a placeholder for a screen not built
// yet, "a desk job" and "not found".

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { loadSite } from '../api/site.ts';
import type { Site } from '../api/types.gen.ts';
import { WORDS } from '../words.ts';
import { check, needsSite } from './check.ts';
import { Link } from './Link.tsx';
import type { Location } from './router.ts';
import { documentTitle, heading, match, screenKey, type Match, type Param, type Shape as Kind, type Shell } from './routes.ts';
import { Shape } from './Shape.tsx';
import styles from './Screens.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export type Page =
  | { kind: 'page'; match: Match; heading: string }
  | { kind: 'missing'; match: Match; param: Param; id: string }
  | { kind: 'unknown'; path: string };

/** usePage says which page a location is, looking up the ids it names. */
export function usePage(loc: Location, shell: Shell): Page {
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

  if (m === null) return { kind: 'unknown', path: loc.parts.join('/') };
  const c = check(m, site);
  if (!c.ok) return { kind: 'missing', match: m, param: c.param, id: c.id };
  const name = m.route.name === 'place' && c.names['place'] ? c.names['place'] : heading(m, shell);
  return { kind: 'page', match: m, heading: name };
}

/** pageKey names the screen a page shows (a sheet's is its parent's). */
export function pageKey(page: Page, loc: Location): string {
  return page.kind === 'page' ? screenKey(page.match, loc.path) : 'not-found:' + loc.path;
}

/** pageTitle is the page's name for the document title. */
export function pageTitle(page: Page): string {
  if (page.kind === 'page') return page.heading;
  return 'Not found';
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

const titleStyle = (shell: Shell) => (shell === 'phone' ? text.d1 : text.d2);

/**
 * Placeholder is a screen a later slice builds: its name, one line, and its
 * shape in gray, with the live picture of the house in it where given.
 */
export function Placeholder({ title, shape, shell, lead, picture }: { title: string; shape: Kind; shell: Shell; lead?: ReactNode; picture?: ReactNode }) {
  return (
    <div className={styles.screen} data-shell={shell}>
      <header className={styles.head}>
        {lead}
        <Heading className={titleStyle(shell)}>{title}</Heading>
        <p className={text.m}>{WORDS.notBuilt}</p>
      </header>
      <Shape kind={shape} picture={picture} />
    </div>
  );
}

/** Message is one screen with a name, a line and one way on: "a desk job" and "not found". */
export function Message({ title, line, to, action, shell }: { title: string; line: string; to: string; action: string; shell: Shell }) {
  return (
    <div className={cx(styles.screen, styles.message)} data-shell={shell}>
      <Heading className={text.d1}>{title}</Heading>
      <p className={cx(text.b, styles.line)}>{line}</p>
      <Link to={to} className={cx(text.b, styles.action)}>
        {action}
      </Link>
    </div>
  );
}

/** DeskJob is a page the phone does not do: its name, that it is done at a desk, and the way back. */
export function DeskJob({ title }: { title: string }) {
  return <Message title={title} line={WORDS.deskJob} to="" action={WORDS.backToTonight} shell="phone" />;
}

/** NotFound is an unknown path, or an id that no longer exists: what happened, and a way to Tonight. */
export function NotFound({ page, shell }: { page: Exclude<Page, { kind: 'page' }>; shell: Shell }) {
  let title: string = WORDS.noPage;
  let line = '';
  if (page.kind === 'unknown') line = WORDS.noPageWhy(page.path);
  else if (page.param === 'place') [title, line] = [WORDS.noPlace, WORDS.noPlaceWhy(page.id)];
  else if (page.param === 'strip') [title, line] = [WORDS.noStrip, WORDS.noStripWhy(page.id)];
  else if (page.param === 'view') [title, line] = [WORDS.noView, WORDS.noViewWhy(page.id)];
  return <Message title={title} line={line} to="" action={WORDS.goTo(shell)} shell={shell} />;
}
