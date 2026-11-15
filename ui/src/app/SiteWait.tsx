// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A screen waiting for the site document (HS review 1, M1). Its gray shape
// stands while the document is on its way; once the request is not answered
// within SITE_BOUND_MS, or fails, the screen says so above its shape with Try
// again, which asks again for every screen of this page at once (api/site.ts,
// retrySite). Another browser tab has its own, and its own Try again.
// While that retry is on its way the button is busy, so a second press does
// nothing, and "Trying again…" is said; once it is answered the screen draws.
//
// Said to a screen reader without moving focus: the words are a polite
// status, and the document's coming back is said by SiteBack, which the app
// keeps mounted, because the screen that waited is replaced as it comes.

import { useEffect, useState } from 'react';
import { retrySite } from '../api/site.ts';
import { Button } from '../kit/Button.tsx';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';
import { WORDS } from '../words.ts';
import { useSiteStatus } from './useSite.ts';
import styles from './SiteWait.module.css';

/** Whether a screen said the site document's trouble since it last came: SiteBack then says it has come. */
let troubleSaid = false;

/** SiteWait is a waiting screen's words and Try again, under trouble; nothing while the document is simply on its way. */
export function SiteWait() {
  const st = useSiteStatus();
  const trouble = st.phase === 'slow' || st.phase === 'failed' || (st.phase === 'loading' && st.retrying);
  useEffect(() => {
    if (trouble) troubleSaid = true;
  }, [trouble]);
  const words = st.retrying ? WORDS.houseTrying : st.phase === 'slow' ? WORDS.siteSlow : st.phase === 'failed' ? WORDS.siteFailed : '';
  return (
    <div className={cx(styles.wait, !trouble && styles.none)} data-site-wait={trouble ? (st.retrying ? 'retrying' : st.phase) : undefined}>
      <p className={cx(text.b, styles.words)} role="status">
        {trouble ? words : ''}
      </p>
      {trouble && (
        <Button tone="gray" size="md" busy={st.retrying} onPress={retrySite}>
          {WORDS.houseTryAgain}
        </Button>
      )}
    </div>
  );
}

/** SiteBack says the site document has come, once a waiting screen said its trouble; the app keeps it mounted. */
export function SiteBack() {
  const st = useSiteStatus();
  const [said, setSaid] = useState('');
  useEffect(() => {
    if (st.phase === 'ready' && troubleSaid) {
      troubleSaid = false;
      setSaid(WORDS.siteBack);
    } else if (st.phase === 'slow' || st.phase === 'failed') setSaid(''); // new trouble: said by the screen; a plain request at a new generation keeps what was said
  }, [st.phase]);
  return (
    <p className={styles.hidden} role="status">
      {said}
    </p>
  );
}
