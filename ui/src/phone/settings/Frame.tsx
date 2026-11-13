// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The top every settings screen shares (p-more, p-color, p-bands): the
// down arrow, the screen's name with the look's under it, and the warm
// line saying where its changes go: warm, "Changes show on the house as
// you make them", for a look that is on; cool, "Trying on · this screen
// only", for a sentence of a try-on, with the try-on's own picture pinned
// under the line, since these screens cover the try-on's house.

import { useEffect, type ReactNode } from 'react';
import { Button } from '../../kit/Button.tsx';
import { Shape } from '../../app/Shape.tsx';
import { documentTitle } from '../../app/routes.ts';
import { closeTo } from '../../app/router.ts';
import { Heading, Message } from '../../app/Screens.tsx';
import { Link } from '../../app/Link.tsx';
import { cx } from '../../styles/cx.ts';
import { ContextLine } from '../../kit/Notes.tsx';
import { HouseStage } from '../../app/HouseStage.tsx';
import { TaskTop } from '../../kit/Overlays.tsx';
import styles from './Frame.module.css';
import text from '../../styles/type.module.css';

export function Frame({ title, look, back, cool = false, children }: { title: string; look: string; back: string; cool?: boolean; children: ReactNode }) {
  return (
    <div className={styles.screen}>
      <div className={styles.top} data-cool={cool || undefined}>
        <TaskTop close="down" onClose={() => closeTo(back)} title={<Heading className={text.h}>{title}</Heading>} sub={look} />
        <div className={styles.context}>
          <ContextLine cool={cool} />
        </div>
        {/* In the cool context the result is on the screen: the try-on, as this screen alone sees it, kept in view
            under the cool line while the settings scroll (the design's "In the cool context the result has to be on the sheet"). */}
        {cool && (
          <div className={styles.picture}>
            <HouseStage shell="phone" show="mine" keyLine={false} />
          </div>
        )}
      </div>
      <div className={styles.body}>{children}</div>
    </div>
  );
}

const GONE = 'That look is no longer on';

/** Gone is the screen for a look that is no longer on: it ended, or someone took it off. */
export function Gone() {
  // The shell names the page for its route; this screen says what happened instead, in its title too.
  // The shell's own title is set in its effect, which runs after this one, so this waits a turn.
  useEffect(() => {
    queueMicrotask(() => (document.title = documentTitle(GONE)));
  }, []);
  return <Message title={GONE} line="It ended, or it was taken off, so there is nothing here to change." to="" action="Back to Tonight" shell="phone" />;
}

/**
 * TryGone is a try-on's settings screen with no sentence to set: put on, dropped, or the try-on lost. It
 * keeps the screen's name, says so, and leads back to the try-on (which says what is tried on now).
 */
export function TryGone({ title }: { title: string }) {
  return (
    <div className={styles.screen}>
      <div className={styles.top}>
        <TaskTop close="down" onClose={() => closeTo('try')} title={<Heading className={text.h}>{title}</Heading>} />
      </div>
      <div className={styles.body}>
        <p className={text.b}>Nothing is being tried on for these settings now: it was put on, dropped, or the try-on ended.</p>
        <Link to="try" className={cx(text.b, styles.back)}>
          Back to the try-on
        </Link>
      </div>
    </div>
  );
}

/** Waiting is a settings screen's body until it can be drawn: its loading shape, or what failed and Try again. */
export function Waiting({ failed, retry }: { failed: string | null; retry: () => void }) {
  if (!failed) return <Shape kind="list" />;
  return (
    <div className={styles.failed} role="alert">
      <p className={text.b}>The house's settings could not be read. {failed}</p>
      <Button size="md" onPress={retry}>
        Try again
      </Button>
    </div>
  );
}
