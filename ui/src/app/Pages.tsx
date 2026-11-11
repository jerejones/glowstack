// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The three screens every route can fall back on: a placeholder for a
// screen not built yet, "a desk job" and "not found", and the one-message
// screen the last two are. Tonight's first paint draws none of them, so
// the phone loads them after it (plan 3.4, "Lazy loading").

import type { ReactNode } from 'react';
import { WORDS } from '../words.ts';
import { Link } from './Link.tsx';
import type { Shape as Kind, Shell } from './routes.ts';
import { Heading, type Page } from './Screens.tsx';
import { Shape } from './Shape.tsx';
import styles from './Screens.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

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
