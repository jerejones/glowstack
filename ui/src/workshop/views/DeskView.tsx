// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Wiring view at a desk (slice W2b; d-view-wiring). The Workshop's
// pages at the left with the strip's technical card under them; across the
// top the view's name, its chip and its question; the house from the front
// and from the back (stacked under 1280 px), the key, which wraps and never
// clips, and one card per controller. Nothing on it changes the lights: a
// click in a view chooses what to show.
//
// Pointing at a strip, on either house, shows its card ("You pointed
// at"); a click keeps it ("You chose") until a click on it again or on no
// strip lets it go; a click never widens to its place or zone. The
// keyboard does the same through the key table's row for the house in a
// view (studio/keys.ts, 'view'): the arrows walk the strips, and the strip
// the keyboard is on counts as pointed at; Enter keeps it; Escape lets go,
// then ends the walk. A controller's card chooses it: its strips at full
// strength, the others stepped down, a dotted line to where each strip's
// data comes in.

import { useEffect, useRef, useState } from 'react';
import { Button } from 'react-aria-components';
import { HouseStage, type StageAPI } from '../../app/HouseStage.tsx';
import { Heading } from '../../app/Screens.tsx';
import { Shape } from '../../app/Shape.tsx';
import { Icon } from '../../kit/Icon.tsx';
import { nameList } from '../health.ts';
import { SideList } from '../WorkshopPage.tsx';
import { Badge } from './Badge.tsx';
import { stateLineFor } from '../health.ts';
import { WiringOverlay } from './Overlay.tsx';
import { openFor, StripCard, WiringLegend, WIRING } from './PhoneWiring.tsx';
import { useViewKeys } from './useViewKeys.ts';
import { useWiring } from './useWiring.ts';
import { inks, stripName, unassignedOf } from './wiring.ts';
import styles from './DeskView.module.css';
import desk from '../Desk.module.css';
import text from '../../styles/type.module.css';
import { cx } from '../../styles/cx.ts';
import { count } from '../../words.ts';

export default function DeskView({ title, query }: { title: string; query: { controller?: string; strip?: string } }) {
  const { site, health, now, controllers, colors, progress } = useWiring();
  const asked = site ? openFor(site, controllers, query) : { controller: null, strip: null };
  const [chosen, setChosen] = useState<string | null | undefined>(undefined);
  const [kept, setKept] = useState<number | null | undefined>(undefined);
  const [pointed, setPointed] = useState<number | null>(null);
  const [walk, setWalk] = useState<number | null>(null);
  const stages = useRef<Map<'front' | 'back', StageAPI | null>>(new Map());
  const [, setReady] = useState(0);
  const keptNow = kept === undefined ? asked.strip : kept;
  const strip = keptNow;
  const controller = chosen === undefined ? asked.controller || null : chosen;

  useViewKeys({
    walking: walk !== null,
    chosen: keptNow !== null,
    stage: (canvas) => stages.current.get(canvas.closest<HTMLElement>('[data-side]')?.dataset.side === 'back' ? 'back' : 'front') ?? null,
    walk: setWalk,
    keep: () => {
      if (walk !== null) setKept(walk);
    },
    letGo: () => setKept(null),
    endWalk: () => setWalk(null),
  });
  // Leaving the house ends the walk (the strip the keyboard was on is no longer pointed at).
  useEffect(() => {
    const out = (e: FocusEvent) => {
      if (!(e.target instanceof HTMLCanvasElement)) return;
      setWalk(null);
    };
    document.addEventListener('focusout', out);
    return () => document.removeEventListener('focusout', out);
  }, []);

  if (!site) return <Shape kind="workshop" />;
  // Pointing (the pointer, or the keyboard on a strip) shows a strip; else the kept one.
  const shown = walk ?? pointed ?? strip;
  const heading = shown === null ? null : walk !== null || pointed !== null ? (shown === strip ? 'You chose' : 'You pointed at') : 'You chose';
  const stripOf = (k: number | null) => (k === null ? undefined : site.strips?.[k]);
  const ownerOf = (k: number | null) => {
    const s = stripOf(k);
    const c = s ? site.controllers?.[s.controller] : undefined;
    return c && !c.unassigned ? c.id : null;
  };
  const focus = controller ?? ownerOf(strip);
  const ink = inks(site, controllers, colors, focus);
  const haloOf = stripOf(shown);
  const chosenSpans = haloOf ? [[haloOf.first, haloOf.last] as [number, number]] : null;
  const unassigned = unassignedOf(site);
  const pick = (k: number | null) => {
    if (k === null || k === strip) {
      setKept(null);
      return;
    }
    setKept(k);
    setChosen(ownerOf(k));
  };

  const house = (side: 'front' | 'back') => (
    <figure className={styles.side} data-side={side}>
      <figcaption className={cx(text.cap, styles.sideName)}>{side === 'front' ? 'From the front' : 'From the back'}</figcaption>
      <HouseStage
        shell="desktop"
        show="view"
        ink={ink}
        side={side}
        chosen={chosenSpans}
        keyLine={false}
        keysLabel="Arrows walk the strips, Enter keeps the one you are on, Escape lets it go. Ctrl and an arrow turn the picture."
        onReady={(api) => {
          stages.current.set(side, api);
          setReady((n) => n + 1);
        }}
        onHoverStrip={setPointed}
        onPick={(e) => pick(e.strip)}
        overlay={(project) => <WiringOverlay site={site} controllers={controllers} chosen={focus} project={project} position={stages.current.get(side)?.position ?? null} />}
      />
    </figure>
  );

  const shownStrip = stripOf(shown);
  return (
    <div className={cx(desk.frame, styles.frame)}>
      <SideList
        current="view"
        below={
          <section className={styles.card} aria-label="The strip’s card" aria-live="polite" data-card={shownStrip?.id ?? ''}>
            {shownStrip && shown !== null ? (
              <>
                <span className={text.cap}>{heading}</span>
                <h2 className={cx(text.h, styles.cardName)}>{stripName(site, shown)}</h2>
                <StripCard key={shown} site={site} strip={shown} health={health} progress={progress} />
              </>
            ) : (
              <p className={cx(text.m, styles.cardIdle)}>Point at a strip on either house, or walk them with the arrow keys, to see what feeds it.</p>
            )}
          </section>
        }
      />
      <div className={styles.page}>
        <header className={styles.top}>
          <div className={styles.name}>
            <span className={text.cap}>View</span>
            <Heading className={cx(text.d2, styles.title)}>{title}</Heading>
          </div>
          <span className={cx(text.m, styles.chip)} aria-current="page">
            <Icon name="check" size={14} />
            Wiring
          </span>
          <p className={cx(text.m, styles.question)}>{WIRING.question}</p>
        </header>
        <div className={styles.houses}>
          {house('front')}
          {house('back')}
        </div>
        <div className={styles.legend}>
          <WiringLegend unassigned={unassigned.length > 0} states={controllers.map((c) => c.state)} />
        </div>
        <h2 className={cx(text.cap, styles.label)}>
          {controllers.length === 1 ? 'The one controller' : `The ${count(controllers.length)} controllers`}
          {controllers.every((c) => !c.at) ? ' · where they are is not recorded' : ''}
        </h2>
        {controllers.length === 0 ? (
          <p className={cx(text.b)}>No controllers yet. They are set in the config files.</p>
        ) : (
          <ul className={styles.cards}>
            {controllers.map((c) => {
              const names = nameList(c.strips.map((k) => stripName(site, k)));
              const meta = site.controllers?.find((x) => x.id === c.id);
              const ch = health?.controllers.find((x) => x.id === c.id);
              return (
                <li key={c.id}>
                  <Button className={cx(styles.controller)} aria-pressed={focus === c.id} data-controller={c.id} onPress={() => setChosen(focus === c.id ? null : c.id)}>
                    <span className={styles.cTitle}>
                      <Badge number={c.number} color={c.color} state={c.state} />
                      <span className={cx(text.h)}>{c.name}</span>
                    </span>
                    <span className={cx(text.m)}>Controller {c.number}{ch?.board ? ` · ${ch.board}` : ''} · {meta?.outputs?.length ?? 0} outputs</span>
                    <span className={cx(text.m, styles.state)}>{stateLineFor(health, c.id, now)}</span>
                    <span className={cx(text.m)}>{(meta?.lights ?? 0).toLocaleString('en-US')} lights</span>
                    <span className={cx(text.m, styles.feeds)}>
                      {c.strips.length === 0 ? 'No strips assigned yet' : `Feeds ${names.names.join(', ')}${names.more ? `, and ${names.more} more` : ''}`}
                    </span>
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
