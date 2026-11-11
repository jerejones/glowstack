// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The top every settings screen shares (p-more, p-color, p-bands): the
// down arrow, the screen's name with the look's under it, and the warm
// line saying where its changes go. "Changes show on the house as you make
// them": these screens edit a look that is on. The cool form, for a
// try-on, comes with the try-on's settings (WP3's screens pass `cool`).

import { useEffect, type ReactNode } from 'react';
import { Button } from '../../kit/Button.tsx';
import { Shape } from '../../app/Shape.tsx';
import { documentTitle } from '../../app/routes.ts';
import { closeTo } from '../../app/router.ts';
import { Heading } from '../../app/Screens.tsx';
import { Message } from '../../app/Pages.tsx';
import { ContextLine } from '../../kit/Notes.tsx';
import { TaskTop } from '../../kit/Overlays.tsx';
import styles from './Frame.module.css';
import text from '../../styles/type.module.css';

export function Frame({ title, look, back, cool = false, children }: { title: string; look: string; back: string; cool?: boolean; children: ReactNode }) {
  return (
    <div className={styles.screen}>
      <div className={styles.top}>
        <TaskTop close="down" onClose={() => closeTo(back)} title={<Heading className={text.h}>{title}</Heading>} sub={look} />
        <div className={styles.context}>
          <ContextLine cool={cool} />
        </div>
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
