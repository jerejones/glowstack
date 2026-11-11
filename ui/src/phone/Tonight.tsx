// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Tonight, the phone's home screen: what is the house wearing?
//
// The house has its space to itself, with the key one line beneath it.
// Then what is on, read top down as a short paragraph: each look a card
// (its name, where it is, the time it has left and its brightness), the
// cards joined by the words "on top of". Beyond three looks the newest two
// stay whole and the rest fold to one line each, under "on top of N more";
// nothing is cut off and a long place wraps. With nothing on, the screen
// says the house is dark and offers the favorites. The favorites (or, with
// none, the first looks) sit at the end in thumb reach; tapping one starts
// a try-on, which changes no lights. Undo stays until the next change.
//
// Everything here is read from the topics (house, dimmers, looks, server)
// and follows them live, whoever made the change. While the topics have
// not come, the screen is its own shape in gray.

import { useEffect, useState } from 'react';
import { useLink } from '../api/connection.ts';
import { send, useUndo } from '../api/client.ts';
import type { HouseLook, LibraryLook, Site } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';
import { loadSite } from '../api/site.ts';
import { HouseStage } from '../app/HouseStage.tsx';
import { Link } from '../app/Link.tsx';
import { navigate } from '../app/router.ts';
import { Heading } from '../app/Screens.tsx';
import { Shape } from '../app/Shape.tsx';
import { LookRibbon, LookThumb } from '../app/Thumb.tsx';
import { placeLine } from '../app/placeLine.ts';
import { Button } from '../kit/Button.tsx';
import { Card } from '../kit/Card.tsx';
import { ChipRow } from '../kit/Chip.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Tag } from '../kit/Notes.tsx';
import { ConfirmDialog } from '../kit/Overlays.tsx';
import type { ThumbOf } from '../api/thumbs.ts';
import { pathTo } from '../app/routes.ts';
import { clock, WORDS } from '../words.ts';
import { favoritesRow, fold, onTheHouse, percent, timeLeft } from './tonight.ts';
import { vars } from '../styles/vars.ts';
import styles from './Tonight.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

/** useSite is the site document, once it has come. */
function useSite(): Site | null {
  const gen = useTopic('server')?.gen;
  const [site, setSite] = useState<Site | null>(null);
  useEffect(() => {
    let live = true;
    loadSite(gen).then((s) => live && setSite(s), () => undefined);
    return () => {
      live = false;
    };
  }, [gen]);
  return site;
}

/** useNow is the time of day, again every 15 s: enough for "9 min left". */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** thumbFor is the picture of a look on the house: its saved look's thumbnail when it has one. */
export function thumbFor(l: HouseLook, library: readonly LibraryLook[] | null | undefined): ThumbOf | null {
  const saved = l.look ? library?.find((x) => x.id === l.look) : undefined;
  if (saved) return { url: saved.thumb };
  return l.look ? { look: l.look } : null;
}

/** The look's brightness as a still picture: its dots, lit up to the level. P4a makes it the strip a thumb drags. */
function Level({ of, value, off }: { of: ThumbOf | null; value: number; off: boolean }) {
  return (
    <span className={cx(styles.level)} aria-hidden="true">
      <Icon name="sun" size={18} className={cx(styles.sun)} />
      <span className={cx(styles.trough)}>
        <span className={cx(styles.fill)} style={vars({ '--at': String(Math.max(0, Math.min(1, value))) })}>
          <LookRibbon of={of} width={400} height={20} round off={off} />
        </span>
      </span>
    </span>
  );
}

function LookCard({ look, of, place, now, stale }: { look: HouseLook; of: ThumbOf | null; place: string; now: number; stale: boolean }) {
  const left = timeLeft(look.until, now, clock);
  return (
    <Card className={cx(styles.card)}>
      <p className={cx(styles.title)}>
        <span className={cx(text.h, styles.name)}>{look.name}</span> <span className={cx(text.b, styles.on)}>on {place}</span>
        {left && (
          <>
            {' '}
            <Tag>{left}</Tag>
          </>
        )}
      </p>
      <p className={cx(styles.bright)}>
        <Level of={of} value={look.brightness} off={stale} />
        <span className={cx(text.h, styles.pct)}>
          <span className={cx(styles.hide)}>Brightness </span>
          {percent(look.brightness)}
        </span>
      </p>
    </Card>
  );
}

function LookLine({ look, of, place, now, stale }: { look: HouseLook; of: ThumbOf | null; place: string; now: number; stale: boolean }) {
  const left = timeLeft(look.until, now, clock);
  return (
    <div className={cx(styles.line)}>
      <LookRibbon of={of} width={28} height={20} round={false} off={stale} />
      <p className={cx(text.b, styles.lineWords)}>
        <span className={cx(styles.lineName)}>{look.name}</span> on {place}
        {left && ` · ${left}`}
      </p>
      <span className={cx(text.b, styles.linePct)}>
        <span className={cx(styles.hide)}>Brightness </span>
        {percent(look.brightness)}
      </span>
    </div>
  );
}

/** Over is the words between two cards: the stack's order, said in place. */
function Over({ more }: { more?: number }) {
  return <p className={cx(text.m, styles.over)}>{more ? `on top of ${more} more` : 'on top of'}</p>;
}

/** The Dimmers button: the whole house's level, amber when a dimmer is at 0%. */
function DimmersButton() {
  const dimmers = useTopic('dimmers');
  const house = dimmers?.house.level ?? 1;
  const anyOff = house === 0 || (dimmers?.zones ?? []).some((z) => z.level === 0);
  return (
    <Button tone="pill" size="sm" icon="sun" trail="right" warn={anyOff} onPress={() => navigate(pathTo('dimmers'))}>
      {WORDS.dimmersPill(percent(house))}
    </Button>
  );
}

/** UndoButton takes back this screen's newest change; it asks first when someone else changed it since. */
function UndoButton() {
  const undo = useUndo();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ask, setAsk] = useState<{ text: string; fix: string } | null>(null);
  if (!undo.text && !undo.restarted) return null;
  const go = (confirm: boolean) => {
    setBusy(true);
    setError(null);
    setAsk(null);
    void send('undo', {}, confirm ? { confirm: true } : {}).outcome.then((out) => {
      setBusy(false);
      if (out.kind === 'refused' && out.code === 'needs_confirm') setAsk({ text: out.text, fix: out.fix ?? WORDS.undoAnyway });
      else if (out.kind === 'refused' && out.code !== 'nothing_to_undo') setError(out.fix ? `${out.text} ${out.fix}` : out.text);
      else if (out.kind === 'unconfirmed') setError(WORDS.undoUnconfirmed);
    });
  };
  return (
    <div className={cx(styles.undo)}>
      <Button
        tone="quiet"
        size="sm"
        icon="undo"
        busy={busy}
        error={error}
        changesLights
        disabled={undo.text ? null : WORDS.restartedUndo}
        onPress={() => go(false)}
      >
        {undo.text ? WORDS.undoWhat(undo.text) : WORDS.nothingToUndo}
      </Button>
      <ConfirmDialog
        open={ask !== null}
        title={WORDS.undoAskTitle}
        confirm={ask?.fix ?? WORDS.undoAnyway}
        onConfirm={() => go(true)}
        onCancel={() => setAsk(null)}
      >
        {ask?.text}
      </ConfirmDialog>
    </div>
  );
}

function Favorites({ looks, onHouse }: { looks: readonly LibraryLook[] | null | undefined; onHouse: boolean }) {
  const row = favoritesRow(looks);
  const tryOn = (l: LibraryLook) => pathTo('try', {}, { look: l.id });
  if (!onHouse) {
    // Nothing on: the favorites large, then every look.
    return (
      <section className={cx(styles.dark)} aria-labelledby="tonight-favs">
        <h2 id="tonight-favs" className={cx(text.cap, styles.cap)}>
          {row.title}
        </h2>
        <ul className={cx(styles.tiles)}>
          {row.looks.slice(0, 3).map((l) => (
            <li key={l.id}>
              <Link to={tryOn(l)} className={cx(styles.tile)}>
                <span className={cx(styles.tileThumb)}>
                  <LookThumb of={{ url: l.thumb }} />
                </span>
                <span className={cx(text.b, styles.tileName)}>{l.name}</span>
              </Link>
            </li>
          ))}
        </ul>
        <Link to={pathTo('looks')} className={cx(text.b, styles.seeAll)}>
          <Icon name="looks" size={22} />
          {WORDS.seeAllLooks}
        </Link>
      </section>
    );
  }
  return (
    <section className={cx(styles.favs)} aria-label={row.title}>
      <ChipRow label={row.title}>
        <Link to={pathTo('looks')} className={cx(text.m, styles.fv, styles.fvAll)}>
          <Icon name="plus" size={18} />
          {WORDS.putOnChip}
        </Link>
        {row.looks.map((l) => (
          <Link key={l.id} to={tryOn(l)} className={cx(text.m, styles.fv)} aria-label={WORDS.tryOnLook(l.name)}>
            <LookRibbon of={{ url: l.thumb }} width={32} height={32} />
            {l.name}
          </Link>
        ))}
        {row.choose && (
          <Link to={pathTo('looks')} className={cx(text.m, styles.fv, styles.fvAll)}>
            <Icon name="star" size={18} />
            {WORDS.chooseFavorites}
          </Link>
        )}
      </ChipRow>
    </section>
  );
}

export function Tonight() {
  const house = useTopic('house');
  const library = useTopic('looks');
  const link = useLink();
  const site = useSite();
  const now = useNow();
  const stale = link.kind === 'lost';
  const looks = house?.looks ?? null;
  const places = site?.places ?? null;
  const where = (l: HouseLook) => placeLine(l.place, { places });

  let body;
  if (!house) {
    body = <Shape kind="tonight" picture={<></>} />;
  } else if (!looks || looks.length === 0) {
    body = (
      <div className={cx(styles.empty)}>
        <h2 className={cx(text.d2, styles.darkTitle)}>{WORDS.houseDark}</h2>
        <p className={cx(text.b, styles.darkLine)}>{WORDS.nothingOn}</p>
      </div>
    );
  } else {
    const { full, folded } = fold(looks);
    body = (
      <section className={cx(styles.stack)} aria-labelledby="tonight-on">
        <div className={cx(styles.between)}>
          <h2 id="tonight-on" className={cx(text.cap, styles.cap)}>
            {onTheHouse(looks.length)}
          </h2>
          <DimmersButton />
        </div>
        <ol className={cx(styles.cards)} aria-label={WORDS.topFirst}>
          {full.map((l, i) => (
            <li key={l.id} data-look={l.id}>
              {i > 0 && <Over />}
              <LookCard look={l} of={thumbFor(l, library?.looks)} place={where(l)} now={now} stale={stale} />
            </li>
          ))}
          {folded.map((l, i) => (
            <li key={l.id} data-look={l.id}>
              {i === 0 && <Over more={folded.length} />}
              <LookLine look={l} of={thumbFor(l, library?.looks)} place={where(l)} now={now} stale={stale} />
            </li>
          ))}
        </ol>
      </section>
    );
  }

  return (
    <div className={cx(styles.screen)}>
      <header className={cx(styles.head)}>
        <Heading className={text.d1}>{WORDS.tonight}</Heading>
        <UndoButton />
      </header>
      <HouseStage shell="phone" />
      {body}
      {house && <Favorites looks={library?.looks} onHouse={(looks?.length ?? 0) > 0} />}
    </div>
  );
}
