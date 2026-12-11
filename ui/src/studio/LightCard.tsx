// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// One light's card at a desk (D3a): /light/{pixel}, in the studio's
// left column (FX10), reached by pressing and holding a light on the house
// (a click chooses its place). What it says is lightCard.ts's: what is
// known of the light and what is on it, never what it shows; Why is it
// dark? opens the light path for its strip, and Choose chooses its place.
// It changes no light.

import { useEffect, useRef, useState } from 'react';
import { apiURL, pageAPIBase } from '../api/base.ts';
import { lightOf } from '../api/site.ts';
import type { Light as WireLight } from '../api/types.gen.ts';
import type { Dimmers, HouseLook, Site, TryOnLook } from '../api/model.ts';
import { Shape } from '../app/Shape.tsx';
import { Button } from '../kit/Button.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { CARD, cardOf, lightFor, type LightRead } from './lightCard.ts';
import type { Lookup } from '../app/placeSet.ts';
import { WORDS } from './words.ts';
import styles from './LightCard.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

/** useLight reads one light from the server, again when the site's generation changes or when asked (again). */
function useLight(pixel: number, site: Site): { light: LightRead; again: () => void } {
  const gen = site.gen;
  const [got, setGot] = useState<{ pixel: number; gen: number; read: Exclude<LightRead, null> } | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let alive = true;
    setGot(null);
    fetch(apiURL(pageAPIBase(document), `lights/${pixel}`))
      .then(async (r) => {
        if (r.status === 404) {
          await r.text(); // read, or the request stays open
          return 'absent' as const;
        }
        if (!r.ok) throw new Error(await r.text());
        return lightOf((await r.json()) as WireLight, site);
      })
      .then(
        (read) => alive && setGot({ pixel, gen, read }),
        () => alive && setGot({ pixel, gen, read: 'failed' }),
      );
    return () => {
      alive = false;
    };
  }, [pixel, site, tries]);
  return { light: lightFor(got, pixel, gen), again: () => setTries((n) => n + 1) };
}

export function LightCard(props: { pixel: number; site: Site; look: Lookup; house: readonly HouseLook[]; mine: readonly TryOnLook[]; dimmers: Dimmers | null | undefined; onChoose: (place: string) => void; onWhy: (strip: string) => void; onClose: () => void }) {
  const { pixel, site, onClose } = props;
  const { light, again } = useLight(pixel, site);
  const card = light && typeof light === 'object' ? cardOf(light, props) : null;
  // The keyboard goes to the card's title as it opens, as the light path's does.
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => head.current?.focus({ preventScroll: true }), [pixel]);
  return (
    <section className={styles.panel} aria-labelledby="light-title" data-panel="light" data-light={pixel}>
      <div className={styles.top}>
        <h2 id="light-title" ref={head} tabIndex={-1} className={cx(text.h, styles.title)}>
          {light === 'absent' ? CARD.noLight : light === 'failed' ? CARD.unread : (card?.title ?? WORDS.lightTitle)}
        </h2>
        <IconButton icon="x" label={WORDS.close} onPress={onClose} />
      </div>
      <div className={styles.scroll}>
        {light === 'absent' ? (
          <p className={cx(text.b, styles.sub)}>{CARD.noLightSays}</p>
        ) : light === 'failed' ? (
          <div data-light-failed>
            <p className={cx(text.b, styles.sub)}>{CARD.unreadSays}</p>
            <Button tone="quiet" size="sm" onPress={again}>
              {CARD.again}
            </Button>
          </div>
        ) : !card ? (
          <div aria-busy="true">
            <Shape kind="list" />
          </div>
        ) : (
          <>
            {card.out && <p className={cx(text.b, styles.sub)}>{CARD.out}</p>}
            <dl className={styles.dl}>
              {card.facts.map(([k, v]) => (
                <div key={k} className={styles.row}>
                  <dt className={cx(text.m, styles.dt)}>{k}</dt>
                  <dd className={cx(text.b, styles.dd)}>{v}</dd>
                </div>
              ))}
            </dl>
            <h3 className={cx(text.cap, styles.cap)}>{CARD.onHouse}</h3>
            {card.onHouse.length > 0 ? (
              <ul className={styles.list} data-light-on="house">
                {card.onHouse.map((n, i) => (
                  <li key={`${i}:${n}`} className={text.b}>
                    {n}
                  </li>
                ))}
              </ul>
            ) : (
              <p className={cx(text.b, styles.sub)} data-light-on="house">
                {CARD.noneOnHouse}
              </p>
            )}
            {card.waiting.length > 0 && (
              <>
                <h3 className={cx(text.cap, styles.cap)}>{CARD.waiting}</h3>
                <ul className={styles.list} data-light-on="screen">
                  {card.waiting.map((n, i) => (
                    <li key={`${i}:${n}`} className={text.b}>
                      {n}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {card.dimmers.length > 0 && (
              <>
                <h3 className={cx(text.cap, styles.cap)}>{CARD.dimmers}</h3>
                <p className={cx(text.b, styles.sub)} data-light-dimmers>
                  {card.dimmers.join(' · ')}
                </p>
              </>
            )}
            <div className={styles.actions}>
              {card.strip && (
                <Button tone="quiet" size="sm" onPress={() => props.onWhy(card.strip as string)}>
                  {CARD.why}
                </Button>
              )}
              {card.place && (
                <Button tone="quiet" size="sm" onPress={() => props.onChoose((card.place as { id: string }).id)}>
                  {CARD.choosePlace(card.place.name)}
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
